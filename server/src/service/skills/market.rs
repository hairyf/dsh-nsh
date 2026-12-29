use super::{
    fetch::{endpoint, fetch},
    package::{MAX_PACKAGE, Package},
};
use anyhow::{Context, Result, bail, ensure};
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeSet, HashSet},
    fs, io,
    path::Path,
    time::Duration,
};
use tokio::time::timeout;
use url::Url;

const CONFIG: &str = "dsh-nsh/skill-sources.json";
const INVALID: &str = "skills/invalid-source";

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "kebab-case")]
enum Provider {
    SkillsSh,
    Skillhub,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Source {
    id: String,
    name: String,
    provider: Provider,
    url: String,
    enabled: bool,
}

fn coordinate(s: &str) -> bool {
    !matches!(s, "" | "." | "..")
        && s.len() <= 128
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

fn validate(mut sources: Vec<Source>) -> Result<Vec<Source>> {
    let mut ids = HashSet::new();
    ensure!(sources.len() <= 12, INVALID);
    for source in &mut sources {
        let url = Url::parse(source.url.trim())?;
        endpoint(&url)?;
        ensure!(
            coordinate(&source.id)
                && ids.insert(source.id.clone())
                && !source.name.trim().is_empty()
                && source.name.len() <= 128
                && source.url.len() <= 1024
                && url.query().is_none(),
            INVALID
        );
        source.url = url.as_str().trim_end_matches('/').into();
    }
    Ok(sources)
}

pub(super) fn sources(home: &Path) -> Result<Vec<Source>> {
    match fs::read(home.join(CONFIG)) {
        Ok(bytes) => validate(serde_json::from_slice(&bytes)?),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(vec![Source {
            id: "skills-sh".into(),
            name: "skills.sh".into(),
            provider: Provider::SkillsSh,
            url: "https://skills.sh".into(),
            enabled: true,
        }]),
        Err(e) => Err(e.into()),
    }
}

pub(super) fn save(home: &Path, value: Value) -> Result<Value> {
    let sources = validate(serde_json::from_value(value)?)?;
    crate::store::write_atomic(&home.join(CONFIG), &serde_json::to_vec(&sources)?, true)?;
    Ok(json!(sources))
}

fn hub_parts(slug: &str) -> Option<(&str, &str)> {
    let (namespace, name) = slug.split_once("--").unwrap_or(("global", slug));
    (coordinate(namespace) && coordinate(name)).then_some((namespace, name))
}

impl Source {
    fn prefix(&self) -> String {
        let kind = if self.provider == Provider::SkillsSh {
            "skills-sh"
        } else {
            "skillhub"
        };
        format!("{}:{kind}:{}#", self.id, self.url)
    }

    fn item(&self, row: &Value) -> Option<Value> {
        let (package, name, source, description, path) = match self.provider {
            Provider::SkillsSh => {
                let source = row["source"].as_str()?;
                let (owner, repo) = source.split_once('/')?;
                let name = row["name"].as_str()?;
                let slug = row["skillId"].as_str().unwrap_or(name);
                if !coordinate(owner) || !coordinate(repo) || !coordinate(slug) {
                    return None;
                }
                (
                    format!("{source}/{slug}"),
                    name,
                    source,
                    &row["description"],
                    format!("{source}/{slug}"),
                )
            }
            Provider::Skillhub => {
                let slug = row["slug"].as_str()?;
                let (ns, name) = hub_parts(slug)?;
                (
                    slug.to_owned(),
                    row["displayName"].as_str().unwrap_or(name),
                    self.url.as_str(),
                    &row["summary"],
                    format!("space/{ns}/{name}"),
                )
            }
        };
        Some(
            json!({"id": format!("{}{package}", self.prefix()), "name": name,
            "source":source,"sourceId":self.id,"marketName":self.name,"description":description.as_str().unwrap_or_default(),
            "installs":row["installs"].as_u64().unwrap_or(0),"url":format!("{}/{path}",self.url)}),
        )
    }

    async fn search(&self, query: &str, limit: usize, page: usize) -> Result<(Vec<Value>, bool)> {
        if self.provider == Provider::SkillsSh
            && self.url == "https://skills.sh"
            && query.is_empty()
        {
            // skills.sh has no empty-query feed and a literal "skill" search can return
            // just a few hits. Interleave independent categories for the initial page.
            let per_topic = limit.div_ceil(3);
            let results = join_all(
                ["skill", "design", "development"]
                    .iter()
                    .map(|q| self.request(q, per_topic, 0)),
            )
            .await;
            let mut lists = Vec::new();
            let mut error = None;
            let mut more = false;
            for result in results {
                match result {
                    Ok((items, available)) => {
                        more |= available;
                        lists.push(items.into_iter());
                    }
                    Err(err) => error = Some(err),
                }
            }
            let mut seen = HashSet::new();
            let mut items = Vec::new();
            for _ in 0..per_topic {
                for list in &mut lists {
                    if let Some(item) = list.next()
                        && seen.insert(item["name"].as_str().unwrap_or_default().to_lowercase())
                    {
                        items.push(item);
                    }
                }
            }
            if items.is_empty()
                && let Some(error) = error
            {
                return Err(error);
            }
            return Ok((items, more));
        }
        self.request(query, limit, page).await
    }

    async fn request(&self, query: &str, limit: usize, page: usize) -> Result<(Vec<Value>, bool)> {
        let (route, key) = if self.provider == Provider::SkillsSh {
            ("api/search", "skills")
        } else {
            ("api/v1/search", "results")
        };
        let mut url = Url::parse(&format!("{}/{route}", self.url))?;
        let query = if self.provider == Provider::SkillsSh && query.is_empty() {
            "skill"
        } else {
            query
        };
        url.query_pairs_mut()
            .append_pair("q", query)
            .append_pair("limit", &limit.to_string());
        if self.provider == Provider::Skillhub {
            url.query_pairs_mut().append_pair("page", &page.to_string());
        }
        let body = timeout(Duration::from_secs(15), fetch(url, 1024 * 1024)).await??;
        let data: Value = serde_json::from_slice(&body)?;
        let rows = data[key].as_array().context("skills/invalid-result")?;
        let more = rows.len() >= limit;
        let items = rows
            .iter()
            .filter_map(|row| self.item(row))
            .take(limit)
            .collect();
        Ok((items, more))
    }
}

const PAGE: usize = 8;
const STALE: &str = "skills/market-changed";

#[derive(Serialize, Deserialize)]
struct Cursor {
    source: String,
    query: String,
    page: usize,
    seen: BTreeSet<String>,
}

impl Source {
    async fn page(
        &self,
        query: &str,
        cursor: Option<&str>,
    ) -> Result<(Vec<Value>, Option<String>)> {
        let mut cursor = if let Some(raw) = cursor {
            ensure!(raw.len() <= 65536, STALE);
            let parsed: Cursor = serde_json::from_str(raw).context(STALE)?;
            ensure!(
                parsed.source == self.prefix()
                    && parsed.query == query
                    && parsed.page < 64
                    && parsed.seen.len() <= 512,
                STALE
            );
            parsed
        } else {
            Cursor {
                source: self.prefix(),
                query: query.into(),
                page: 0,
                seen: BTreeSet::new(),
            }
        };
        // skills.sh ignores page/offset and can rerank a larger result window.
        // Requery only this source and skip identities returned by previous pages.
        let mut items = Vec::new();
        let mut more = false;
        for _ in 0..3 {
            let limit = if self.provider == Provider::Skillhub {
                PAGE
            } else {
                PAGE * (cursor.page + 1)
            };
            let (rows, available) = self.search(query, limit, cursor.page).await?;
            cursor.page += 1;
            more = available;
            for row in rows {
                let key = if query.is_empty() && self.provider == Provider::SkillsSh {
                    row["name"].as_str().context(INVALID)?.to_lowercase()
                } else {
                    row["id"]
                        .as_str()
                        .context(INVALID)?
                        .strip_prefix(&cursor.source)
                        .context(INVALID)?
                        .to_owned()
                };
                if cursor.seen.contains(&key) {
                    continue;
                }
                if items.len() == PAGE {
                    more = true;
                    break;
                }
                cursor.seen.insert(key);
                items.push(row);
            }
            if items.len() == PAGE
                || !more
                || cursor.page >= 64
                || self.provider == Provider::Skillhub
            {
                break;
            }
        }
        let next = if more && !items.is_empty() && cursor.page < 64 {
            Some(serde_json::to_string(&cursor)?)
        } else {
            None
        };
        Ok((items, next))
    }
}

pub(super) async fn page(sources: &[Source], params: &Value) -> Result<Value> {
    let query = params["query"].as_str().unwrap_or_default().trim();
    ensure!(query.len() <= 512, "skills/query-too-long");
    let id = params["sourceId"].as_str();
    let cursor = params["cursor"].as_str().filter(|s| !s.is_empty());
    ensure!(cursor.is_none() || id.is_some(), STALE);
    let enabled: Vec<_> = sources
        .iter()
        .filter(|s| s.enabled && id.is_none_or(|v| v == s.id))
        .collect();
    ensure!(id.is_none() || !enabled.is_empty(), STALE);
    let results = join_all(enabled.iter().map(|s| s.page(query, cursor))).await;
    let mut items = Vec::new();
    let mut next = json!({});
    let mut errors = json!({});
    for (source, result) in enabled.into_iter().zip(results) {
        match result {
            Ok((rows, cursor)) => {
                items.extend(rows);
                if let Some(cursor) = cursor {
                    next[&source.id] = json!(cursor);
                }
            }
            Err(err) => {
                errors[&source.id] = json!({"marketName":source.name,"error":err.to_string()})
            }
        }
    }
    Ok(json!({"items":items,"next":next,"errors":errors}))
}

pub(super) async fn search(sources: &[Source], query: &str) -> Result<Value> {
    ensure!(query.len() <= 512, "skills/query-too-long");
    let enabled: Vec<_> = sources.iter().filter(|s| s.enabled).collect();
    let results = join_all(enabled.iter().map(|s| s.search(query.trim(), 24, 0))).await;
    let mut rows = Vec::new();
    let mut errors = Vec::new();
    let mut seen = HashSet::new();
    for (source, result) in enabled.into_iter().zip(results) {
        match result {
            Ok((list, _)) => rows.extend(
                list.into_iter()
                    .filter(|item| seen.insert(item["id"].clone())),
            ),
            Err(err) => errors.push(format!("{}: {err}", source.name)),
        }
    }
    ensure!(
        !rows.is_empty() || errors.is_empty(),
        "{}",
        errors.join("\n")
    );
    Ok(Value::Array(rows))
}

pub(super) fn resolve(sources: &[Source], id: &str) -> Result<(Url, Option<String>)> {
    for source in sources.iter().filter(|s| s.enabled) {
        let Some(package) = id.strip_prefix(&source.prefix()) else {
            continue;
        };
        return match source.provider {
            Provider::SkillsSh => {
                let mut parts = package.split('/');
                let owner = parts.next().filter(|s| coordinate(s)).context(INVALID)?;
                let repo = parts.next().filter(|s| coordinate(s)).context(INVALID)?;
                let slug = parts.next().filter(|s| coordinate(s)).context(INVALID)?;
                ensure!(parts.next().is_none(), INVALID);
                Ok((
                    Url::parse(&format!(
                        "https://codeload.github.com/{owner}/{repo}/zip/HEAD"
                    ))?,
                    Some(slug.into()),
                ))
            }
            Provider::Skillhub => {
                let (ns, name) = hub_parts(package).context(INVALID)?;
                Ok((
                    Url::parse(&format!(
                        "{}/api/v1/skills/{ns}/{name}/download",
                        source.url
                    ))?,
                    None,
                ))
            }
        };
    }
    bail!("skills/market-changed")
}

pub(super) async fn download(sources: &[Source], id: &str) -> Result<Package> {
    let (url, slug) = resolve(sources, id)?;
    let bytes = timeout(Duration::from_secs(60), fetch(url, MAX_PACKAGE)).await??;
    tokio::task::spawn_blocking(move || Package::archive(bytes, slug.as_deref())).await?
}
