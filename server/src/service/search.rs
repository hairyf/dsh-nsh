// SPDX-FileCopyrightText: 2026 DeepSeek
// SPDX-License-Identifier: MIT
// Port of dsh-go's session_search.dart, session_api.dart and session_deletion_api.dart.
use super::*;
use futures_util::{StreamExt, stream};
use std::cmp::Reverse;
use std::collections::BTreeSet;
use std::time::{Duration, SystemTime};
use tokio::time::{Instant, timeout, timeout_at};

const LIMIT: usize = 20;

#[derive(Default)]
pub(super) struct SearchState {
    owner: Mutex<Option<Owner>>,
    job: Mutex<Option<Job>>,
    pub(super) registry: tokio::sync::Mutex<()>,
}

struct Owner {
    cookie: String,
    base_url: String,
    id: String,
    cache: Arc<Mutex<Cache>>,
}

#[derive(Default)]
struct Cache {
    disabled: bool,
    rows: Vec<Row>,
    disk: BTreeMap<String, (SystemTime, u64, Corpus)>,
    remote: BTreeMap<String, (u64, Corpus)>,
}

struct Job {
    id: String,
    owner: String,
    task: tokio::task::JoinHandle<Value>,
}

impl SearchState {
    fn client(&self, conn: &DshConnection) -> (String, Arc<Mutex<Cache>>) {
        let mut slot = self.owner.lock().unwrap();
        if slot
            .as_ref()
            .is_some_and(|o| o.cookie != conn.cookie || o.base_url != conn.base_url)
        {
            *slot = None;
        }
        let owner = slot.get_or_insert_with(|| Owner {
            cookie: conn.cookie.clone(),
            base_url: conn.base_url.clone(),
            id: uuid::Uuid::new_v4().to_string(),
            cache: Default::default(),
        });
        (owner.id.clone(), owner.cache.clone())
    }
}

impl DshNshService {
    // The native bridge is synchronous. Only collect a finished task on the UI thread.
    pub(super) async fn session_search(&self, action: &str, params: Value) -> Result<Value> {
        if action == "sessions/searchCancel" {
            let mut slot = self.search.job.lock().unwrap();
            if let Some(job) = slot.take_if(|j| params["id"] == j.id) {
                job.task.abort();
            }
            return Ok(json!(true));
        }
        let conn = self.host_connection().await?;
        let (owner, cache) = self.search.client(&conn);
        if params["inventory"] == true {
            let cache = cache.lock().unwrap();
            return Ok(
                json!({"titles":cache.rows.iter().map(|s| (&s.id, &s.title)).collect::<Vec<_>>() }),
            );
        }
        if action == "sessions/searchPoll" {
            let finished = {
                let mut slot = self.search.job.lock().unwrap();
                let Some(job) = slot
                    .as_ref()
                    .filter(|j| params["id"] == j.id && j.owner == owner)
                else {
                    return Ok(json!({"status":"retired"}));
                };
                if !job.task.is_finished() {
                    return Ok(json!({"status":"pending"}));
                }
                slot.take().unwrap()
            };
            return Ok(finished.task.await?);
        }
        let query = require_str(&params, "query")?.trim().to_owned();
        if query.is_empty() || query.encode_utf16().count() > 500 {
            bail!("gateway/bad-request: expected 1 to 500 characters");
        }
        let id = uuid::Uuid::new_v4().to_string();
        let path = self.dsh_home.join("storages/session_projcache/sessions");
        let han = params["han"] == true;
        let continuation = params["continuation"] == true;
        let task = tokio::spawn(async move {
            match content_search(conn, cache, path, query, han, continuation).await {
                Ok(page) => page,
                Err(_) => json!({"status":"failed"}),
            }
        });
        let job = Job {
            id: id.clone(),
            owner,
            task,
        };
        if let Some(old) = self.search.job.lock().unwrap().replace(job) {
            old.task.abort();
        }
        Ok(json!({"id":id}))
    }

    // session/list contains both partitions; workspace/follow owns membership.
    pub(super) async fn sync_search_registry(&self, conn: &DshConnection, remote: &Value) {
        let (_, cache) = self.search.client(conn);
        let rows: Vec<_> = remote["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|s| s["origin"] != "subagent" && s["blank"] != true)
            .filter_map(|s| {
                Some(Row {
                    id: s["sessionId"].as_str()?.to_owned(),
                    title: s["projections"]["values"]["title"]
                        .as_str()
                        .or_else(|| s["projectionValues"]["title"].as_str())
                        .unwrap_or_default()
                        .to_owned(),
                    updated: s["updatedAt"].as_u64().unwrap_or_default(),
                    corpus: Corpus::extract(&s["projections"]["values"], false),
                })
            })
            .collect();
        {
            let ids: BTreeSet<_> = rows.iter().map(|r| &r.id).collect();
            let mut cache = cache.lock().unwrap();
            cache.disk.retain(|id, _| ids.contains(id));
            cache.remote.retain(|id, _| ids.contains(id));
            cache.rows = rows;
        }
        let _guard = self.search.registry.lock().await;
        // Do not erase a known registry if an older Host has no workspace stream.
        let _ = self.refresh_workspaces(conn).await;
    }

    pub(super) async fn refresh_workspaces(&self, conn: &DshConnection) -> Result<()> {
        let baseline = timeout(Duration::from_secs(8), workspace_baseline(conn)).await??;
        if let Ok(ids) = archived_ids(&baseline) {
            self.set_registry(ids);
        }
        let (rows, membership) = workspaces::decode(&baseline)?;
        let mut state = self.state.lock().unwrap();
        state.workspaces = rows;
        state.workspace_membership = membership;
        Ok(())
    }

    fn set_registry(&self, mut ids: BTreeSet<String>) {
        let mut st = self.state.lock().unwrap();
        for s in &mut st.local_sessions {
            if s.backend == "dsh" {
                s.archived = ids.contains(&s.id);
            } else if s.archived {
                ids.insert(s.id.clone());
            }
        }
        st.archived_sessions = ids;
    }

    pub(super) async fn session_archive(&self, action: &str, params: Value) -> Result<Value> {
        let deleting = action == "sessions/delete";
        let sid = if deleting {
            let Some([Value::String(id)]) = params["sessionIds"].as_array().map(Vec::as_slice)
            else {
                bail!("session/delete: expected exactly one confirmed session");
            };
            id.clone()
        } else {
            require_str(&params, "sessionId")?
        };
        let session = self.session_summary(&sid)?;
        let stopping = action == "sessions/archive" && params["stopActivity"] == true;
        if stopping && (session.backend != "dsh" || params["value"] != true || !params["owner"].is_string()) {
            bail!("session/invalid-archive-confirmation");
        }
        if session.backend != "dsh" {
            return match action {
                "sessions/searchArchive" => Ok(json!({"canDelete":false,"owner":"history"})),
                "sessions/delete" => bail!("session/history-only"),
                _ => self.toggle_session_flag(params, "archive"),
            };
        }
        // Hold a read lease through the reply. The UI receives only an opaque generation id.
        let lease = self.connection.read().await;
        let conn = lease
            .as_ref()
            .ok_or_else(|| anyhow!("runtime/not-connected"))?;
        let (owner, _) = self.search.client(conn);
        let opening = action == "sessions/openArchiveDirectory";
        if (deleting || opening || params.get("owner").is_some()) && params["owner"] != owner
        {
            bail!("session/host-changed");
        }
        if action == "sessions/searchArchive" {
            let can_delete = self.deletion_api(conn, &session, params["archivedOnly"] == true).await.is_ok();
            return Ok(json!({"owner":owner, "canDelete":can_delete}));
        }
        let _guard = self.search.registry.lock().await;
        if opening {
            return self.open_archive_directory(conn, &self.session_summary(&sid)?).await;
        }
        if deleting {
            let api = self.deletion_api(conn, &self.session_summary(&sid)?, params["archivedOnly"] == true).await?;
            delete_confirmed(conn, api, &sid).await?;
            return self.delete_sessions(params);
        }
        let archive = params["value"].as_bool().unwrap_or(!session.archived);
        let mut request = json!({"sessionId":sid});
        let method = if archive {
            if let Some(stop) = params["stopActivity"].as_bool() {
                request["stopActivity"] = json!(stop);
            }
            "workspace/archiveSession"
        } else {
            "workspace/unarchiveSession"
        };
        let result = match conn.rpc_call(method, json!({"request":request})).await {
            Ok(result) => result,
            Err(err) if archive && !stopping && params.get("stopActivity").is_none() => {
                if let Some(active) = err.downcast_ref::<crate::connection::ActiveSession>() {
                    return archive_confirmation(&active.0, &sid, &owner);
                }
                return Err(err);
            }
            Err(err) => return Err(err),
        };
        let ids = archived_ids(&result)?;
        if ids.contains(&sid) != archive {
            bail!("workspace/archive-mismatch");
        }
        self.set_registry(ids);
        self.store.save(&self.state.lock().unwrap())?;
        Ok(json!({"sessionId":sid,"value":archive,"flag":"archive"}))
    }
}

fn archive_confirmation(details: &Value, sid: &str, owner: &str) -> Result<Value> {
    let activity = details["activity"].as_array().filter(|rows| !rows.is_empty())
        .ok_or_else(|| anyhow!("workspace/missing-activity"))?;
    if details["sessionId"] != sid || activity.iter().any(|row| !row["kind"].is_string()) {
        bail!("workspace/invalid-activity");
    }
    Ok(json!({"sessionId":sid,"owner":owner,"flag":"session-active","activity":activity}))
}

fn archived_ids(value: &Value) -> Result<BTreeSet<String>> {
    Ok(serde_json::from_value(value["archivedSessionIds"].clone())?)
}

async fn workspace_baseline(conn: &DshConnection) -> Result<Value> {
    super::management::watch_snapshot(conn, "workspace/follow").await
}

fn deletion_http() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()?)
}

impl DshNshService {
    async fn deletion_api(&self, conn: &DshConnection, session: &SessionSummary, archived_only: bool) -> Result<&'static str> {
        const LEGACY: &str = "/dsh-go/v1/sessions";
        if session.archived && self.local_archive_host(conn) && deletion_supported(conn, extensions::ARCHIVE_API).await? {
            return Ok(extensions::ARCHIVE_API);
        }
        if !archived_only && deletion_supported(conn, LEGACY).await? {
            return Ok(LEGACY);
        }
        bail!("unavailable: session deletion is not supported")
    }
}

async fn deletion_supported(conn: &DshConnection, api: &str) -> Result<bool> {
    let response = deletion_http()?
        .get(format!("{}{api}/deletion", conn.base_url))
        .header(reqwest::header::COOKIE, &conn.cookie)
        .timeout(Duration::from_secs(8))
        .send()
        .await?;
    match response.status().as_u16() {
        404 | 405 | 501 => return Ok(false),
        200 => (),
        code => bail!("session deletion capability HTTP {code}"),
    }
    let body = deletion_body(response).await?;
    Ok(body["version"] == 1 && body["supported"] == true)
}

async fn deletion_body(mut response: reqwest::Response) -> Result<Value> {
    let mime = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .unwrap_or_default();
    if !mime.trim().eq_ignore_ascii_case("application/json") {
        bail!("session deletion: expected JSON");
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if bytes.len() + chunk.len() > 8192 {
            bail!("session deletion: oversized reply");
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(serde_json::from_slice(&bytes)?)
}

async fn delete_confirmed(conn: &DshConnection, api: &str, id: &str) -> Result<()> {
    if id.is_empty() || id.encode_utf16().count() > 256 || id.bytes().any(|b| b < 32 || b == 127) {
        bail!("session/delete: invalid id");
    }
    // No retries: a lost response does not mean the Host declined the deletion.
    let response = deletion_http()?
        .post(format!("{}{api}/delete", conn.base_url))
        .header(reqwest::header::COOKIE, &conn.cookie)
        .json(&json!({"sessionId":id}))
        .timeout(Duration::from_secs(30))
        .send()
        .await?;
    let status = response.status();
    let body = deletion_body(response).await?;
    if status != reqwest::StatusCode::OK {
        let code = body["error"]["code"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 80)
            .unwrap_or("session/delete-failed");
        bail!("{code}: session deletion HTTP {status}");
    }
    if body["deleted"] != true || body["sessionId"] != id {
        bail!("session/delete: reply did not confirm the requested session");
    }
    Ok(())
}

fn unsupported(error: &str) -> bool {
    let lower = error.to_lowercase();
    [
        "gateway/invocation-unavailable",
        "gateway/method-unavailable",
        "gateway/service-unavailable",
        "gateway/lookup-unavailable",
        "search is disabled",
        "search is unavailable",
        "search_disabled",
    ]
    .iter()
    .any(|s| lower.contains(*s))
}

struct SearchPage {
    items: Vec<Value>,
    more: bool,
    indexing: bool,
}

async fn search_stream(
    conn: &DshConnection,
    query: &str,
    continuation: bool,
) -> Result<Option<SearchPage>> {
    let mut items = Vec::new();
    let mut page = None;
    let mut args = json!({"request":{"query":query,"archived":"include"}});
    if continuation {
        args["request"]["continuation"] = true.into();
    }
    remote_stream::consume(conn, "search", "session/searchStream", args, |mut frame| {
        match frame["type"].as_str() {
            Some("matches") => {
                let batch = frame["items"]
                    .as_array_mut()
                    .ok_or_else(|| anyhow!("invalid search batch"))?;
                items.append(batch);
                Ok(false)
            }
            Some("done") => {
                if frame["available"] == true {
                    page = Some(SearchPage {
                        items: std::mem::take(&mut items),
                        more: frame["hasMore"] == true,
                        indexing: frame["complete"] == false
                            && (frame["progress"].is_null()
                                || frame["progress"]["state"] == "indexing"),
                    });
                }
                Ok(true)
            }
            _ => bail!("invalid search frame"),
        }
    })
    .await?;
    Ok(page)
}

async fn content_search(
    conn: DshConnection,
    cache: Arc<Mutex<Cache>>,
    path: PathBuf,
    query: String,
    han: bool,
    continuation: bool,
) -> Result<Value> {
    let deadline = Instant::now() + Duration::from_secs(20);
    let disabled = cache.lock().unwrap().disabled;
    let mut host = None;
    if !disabled {
        match timeout_at(deadline, search_stream(&conn, &query, continuation)).await? {
            Ok(None) => (),
            Ok(Some(page)) => {
                let hits = page.items;
                if page.indexing || !han || page.more || hits.len() >= LIMIT {
                    return Ok(
                        json!({"status":"ready","items":hits,"hasMore":page.more,"indexing":page.indexing}),
                    );
                }
                host = Some(hits);
            }
            Err(error) if unsupported(&error.to_string()) => cache.lock().unwrap().disabled = true,
            Err(error) => return Err(error),
        }
    }
    // A slow Han supplement must never discard an already successful FTS page.
    let extra = timeout_at(deadline, search_corpus(&conn, cache, path, &query)).await;
    let (extra, more) = match extra {
        Ok(Some(page)) => page,
        _ if host.is_some() => (Vec::new(), false),
        Ok(None) => return Ok(json!({"status":"unsupported"})),
        Err(e) => return Err(e.into()),
    };
    let mut items = host.unwrap_or_default();
    let mut seen: BTreeSet<_> = items
        .iter()
        .map(|h| h["sessionId"].as_str().unwrap_or_default().to_owned())
        .collect();
    items.extend(
        extra
            .into_iter()
            .filter(|h| seen.insert(h["sessionId"].as_str().unwrap().to_owned())),
    );
    let more = more || items.len() > LIMIT;
    items.truncate(LIMIT);
    Ok(json!({"status":"ready","items":items,"hasMore":more}))
}

#[derive(Clone)]
struct Row {
    id: String,
    title: String,
    updated: u64,
    corpus: Corpus,
}

#[derive(Clone, Default)]
struct Corpus {
    user: Vec<String>,
    assistant: Vec<String>,
}

fn push(target: &mut Vec<String>, text: &str) {
    let text = text.trim();
    if !text.is_empty() && !target.iter().any(|s| s == text) {
        target.push(text.to_owned());
    }
}

impl Corpus {
    fn extract(rows: &Value, checkpoint: bool) -> Self {
        let value = |name: &str| rows[name].get("val").unwrap_or(&rows[name]);
        let first = if checkpoint {
            value("titleInput")["first"]["text"]
                .as_str()
                .unwrap_or_default()
                .trim()
        } else {
            ""
        };
        let outline = value("turnOutline");
        let turns = outline
            .get("turns")
            .unwrap_or(outline)
            .as_array()
            .map_or(&[][..], Vec::as_slice);
        let mut out = Self::default();
        for slot in ["next-step", "next-turn"] {
            for msg in value("inbox")[slot].as_array().into_iter().flatten().rev() {
                if !matches!(msg["source"]["kind"].as_str(), Some("user" | "user-rpc")) {
                    continue;
                }
                let text = msg["content"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|b| b["type"] == "text")
                    .filter_map(|b| b["text"].as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n");
                push(&mut out.user, &text);
            }
        }
        for (i, turn) in turns.iter().enumerate().rev() {
            let prompt = turn["prompt"].as_str().unwrap_or_default().trim();
            let prefix = prompt.strip_suffix('…').unwrap_or(prompt).trim_end();
            if i != 0 || first.is_empty() || !first.starts_with(prefix) {
                push(&mut out.user, prompt);
            }
            push(
                &mut out.assistant,
                turn["response"].as_str().unwrap_or_default(),
            );
        }
        push(&mut out.user, first);
        out
    }

    fn empty(&self) -> bool {
        self.user.is_empty() && self.assistant.is_empty()
    }
}

// Deserialize only the three searchable projection rows, skipping large context timelines.
#[derive(serde::Deserialize)]
struct Checkpoint {
    record: Record,
}
#[derive(serde::Deserialize)]
struct Record {
    rows: SearchRows,
}
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchRows {
    #[serde(default)]
    title_input: Value,
    #[serde(default)]
    turn_outline: Value,
    #[serde(default)]
    inbox: Value,
}

async fn disk_corpus(path: &Path, id: &str, cache: &Mutex<Cache>) -> Option<Corpus> {
    if id.is_empty() || id.contains(['/', '\\', ':']) {
        return None;
    }
    let file = path.join(format!("{id}.json"));
    let stat = tokio::fs::symlink_metadata(&file).await.ok()?;
    if !stat.is_file() {
        return None;
    }
    let (modified, size) = (stat.modified().ok()?, stat.len());
    if let Some((time, len, entry)) = cache.lock().unwrap().disk.get(id) {
        if *time == modified && *len == size {
            return Some(entry.clone());
        }
    }
    let json = tokio::fs::read(file).await.ok()?;
    let data: Checkpoint = serde_json::from_slice(&json).ok()?;
    let entry = Corpus::extract(&serde_json::to_value(data.record.rows).ok()?, true);
    let mut cache = cache.lock().unwrap();
    if cache.disk.len() < 512 || cache.disk.contains_key(id) {
        cache
            .disk
            .insert(id.to_owned(), (modified, size, entry.clone()));
    }
    Some(entry)
}

async fn search_corpus(
    conn: &DshConnection,
    cache: Arc<Mutex<Cache>>,
    path: PathBuf,
    query: &str,
) -> Option<(Vec<Value>, bool)> {
    let mut rows = cache.lock().unwrap().rows.clone();
    if rows.is_empty() {
        return None;
    }
    let mut missing = Vec::new();
    for (index, row) in rows.iter_mut().enumerate() {
        if let Some(entry) = disk_corpus(&path, &row.id, &cache).await {
            for text in entry.user {
                push(&mut row.corpus.user, &text);
            }
            for text in entry.assistant {
                push(&mut row.corpus.assistant, &text);
            }
        }
        if !row.corpus.empty() {
            continue;
        }
        let cache = cache.lock().unwrap();
        if let Some((_, entry)) = cache
            .remote
            .get(&row.id)
            .filter(|(updated, _)| *updated == row.updated)
        {
            row.corpus = entry.clone();
        } else if missing.len() < 30 {
            missing.push((index, row.id.clone()));
        }
    }
    let mut pending = stream::iter(missing)
        .map(|(index, id)| async move {
            let reply = conn
                .rpc_call("session/projections", json!({"request":{"sessionId":id}}))
                .await;
            (index, reply)
        })
        .buffer_unordered(4);
    while let Some((index, reply)) = pending.next().await {
        if let Ok(value) = reply {
            let row = &mut rows[index];
            row.corpus = Corpus::extract(&value["values"], false);
            cache
                .lock()
                .unwrap()
                .remote
                .insert(row.id.clone(), (row.updated, row.corpus.clone()));
        }
    }
    Some(rank(query, &rows))
}

// Keep UTF-16 offsets identical to the original so snippets never split surrogate pairs.
fn fold(text: &str) -> String {
    text.chars()
        .map(|c| match c {
            '\u{3000}' => ' ',
            '\u{ff01}'..='\u{ff5e}' => ((c as u32 - 0xfee0) as u8 as char).to_ascii_lowercase(),
            _ => {
                let mut lower = c.to_lowercase();
                let first = lower.next().unwrap();
                if lower.next().is_none() && first.len_utf16() == c.len_utf16() {
                    first
                } else {
                    c
                }
            }
        })
        .collect()
}

fn snippet(text: &str, terms: &BTreeMap<&str, usize>) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let units: Vec<_> = text.encode_utf16().collect();
    if units.len() <= 240 {
        return text;
    }
    let folded = fold(&text);
    let at = terms
        .keys()
        .filter_map(|term| folded.find(*term))
        .min()
        .unwrap_or_default();
    let mut start = folded[..at].encode_utf16().count().saturating_sub(80);
    if (0xdc00..=0xdfff).contains(&units[start]) {
        start -= 1;
    }
    let mut end = (start + 239 - usize::from(start > 0)).min(units.len());
    if end == units.len() {
        start = end - 239;
        if (0xdc00..=0xdfff).contains(&units[start]) {
            start += 1;
        }
    } else if (0xd800..=0xdbff).contains(&units[end - 1]) {
        end -= 1;
    }
    let mut result = if start == 0 {
        String::new()
    } else {
        "…".to_owned()
    };
    result.push_str(&String::from_utf16_lossy(&units[start..end]));
    if end < units.len() {
        result.push('…');
    }
    result
}

fn best<'a>(
    messages: impl Iterator<Item = &'a String>,
    terms: &BTreeMap<&str, usize>,
    combined: bool,
) -> Option<(usize, &'a str)> {
    let mut remaining = terms.clone();
    let mut chosen = None;
    let mut score = (0, 0, Reverse(usize::MAX));
    for message in messages {
        let text = fold(message);
        let (mut distinct, mut count, mut full) = (0, 0, true);
        for (&term, &needed) in terms {
            let n = text.matches(term).count();
            if n > 0 {
                distinct += 1;
                count += n;
            }
            full &= n >= needed;
            let left = remaining.get_mut(term).unwrap();
            *left = left.saturating_sub(n);
        }
        if distinct == 0 || (!combined && !full) {
            continue;
        }
        let next = (distinct, count, Reverse(message.encode_utf16().count()));
        if next > score {
            score = next;
            chosen = Some((count, message.as_str()));
        }
    }
    if remaining.values().any(|n| *n != 0) {
        None
    } else {
        chosen
    }
}

fn rank(query: &str, rows: &[Row]) -> (Vec<Value>, bool) {
    let query = fold(query);
    let mut terms = BTreeMap::new();
    for term in query.split_whitespace() {
        *terms.entry(term).or_default() += 1;
    }
    let multi = terms.values().sum::<usize>() > 1;
    let mut hits = Vec::new();
    for row in rows {
        let c = &row.corpus;
        let found = best(c.user.iter(), &terms, false)
            .map(|v| (0, v))
            .or_else(|| {
                if multi {
                    best(c.user.iter(), &terms, true).map(|v| (1, v))
                } else {
                    None
                }
            })
            .or_else(|| best(c.assistant.iter(), &terms, false).map(|v| (2, v)))
            .or_else(|| {
                if multi {
                    best(c.user.iter().chain(&c.assistant), &terms, true).map(|v| (2, v))
                } else {
                    None
                }
            });
        if let Some((tier, (count, text))) = found {
            // Projection outlines do not carry stable transcript IDs. A role
            // still distinguishes the prompt from an identical quoted reply.
            let role = if tier < 2 || c.user.iter().any(|s| s == text) {
                "user"
            } else {
                "assistant"
            };
            hits.push((
                tier,
                Reverse(count),
                text.encode_utf16().count(),
                Reverse(row.updated),
                &row.id,
                text,
                role,
            ));
        }
    }
    hits.sort_unstable();
    let more = hits.len() > LIMIT;
    let items = hits
        .into_iter()
        .take(LIMIT)
        .map(|(_, _, _, _, id, text, role)| {
            json!({"sessionId":id, "snippet":snippet(text,&terms), "role":role})
        })
        .collect();
    (items, more)
}

#[cfg(test)]
mod tests {
    #[test]
    fn archive_review_requires_matching_session_and_activity() {
        let details = serde_json::json!({"sessionId":"s", "activity":[{"kind":"turn"},
            {"kind":"subagent","items":[{"id":"a","label":"Review"}]}]});
        let reply = super::archive_confirmation(&details, "s", "generation").unwrap();
        assert_eq!(reply["owner"], "generation");
        assert_eq!(reply["activity"], details["activity"]);
        assert_eq!(reply["flag"], "session-active");
        assert!(super::archive_confirmation(&details, "other", "generation").is_err());
        assert!(super::archive_confirmation(&serde_json::json!({"sessionId":"s","activity":[]}), "s", "generation").is_err());
    }

    use super::*;

    #[tokio::test]
    async fn search_collects_ranked_batches_until_done() {
        use axum::extract::ws::{Message, WebSocketUpgrade};
        use axum::{Router, routing::get};
        let (_dir, service) = host_tests::service();
        let app = Router::new().route(
            "/api/remote.mux",
            get(|ws: WebSocketUpgrade| async move {
                ws.on_upgrade(|mut socket| async move {
                    for endpoint in ["$events", "session/searchStream"] {
                        let open = socket.recv().await.unwrap().unwrap().into_text().unwrap();
                        let request: Value = serde_json::from_str(&open).unwrap();
                        assert_eq!(request["endpoint"], endpoint);
                        let frames = if endpoint == "$events" {
                            vec![json!({"type":"ready"})]
                        } else {
                            assert_eq!(
                                request["payload"]["args"]["request"],
                                json!({"query":"test","archived":"include"})
                            );
                            vec![
                                json!({"type":"matches","items":[{"sessionId":"b"}]}),
                                json!({"type":"matches","items":[{"sessionId":"a"}]}),
                                json!({"type":"done","available":true,"hasMore":true,"complete":false,"progress":{"state":"indexing"}}),
                            ]
                        };
                        for value in frames {
                            let item =
                                json!({"type":"item","streamId":request["streamId"],"value":value});
                            socket
                                .send(Message::Text(item.to_string().into()))
                                .await
                                .unwrap();
                        }
                    }
                })
            }),
        );
        let handle = host_tests::attach(&service, app).await;
        let conn = service.host_connection().await.unwrap();
        let result = search_stream(&conn, "test", false).await.unwrap().unwrap();
        assert_eq!(
            result.items,
            [json!({"sessionId":"b"}), json!({"sessionId":"a"})]
        );
        assert!(result.more);
        assert!(result.indexing);
        handle.abort();
    }

    fn row(id: &str, user: &[&str], assistant: &[&str]) -> Row {
        Row {
            id: id.to_owned(),
            title: String::new(),
            updated: 0,
            corpus: Corpus {
                user: user.iter().map(|s| s.to_string()).collect(),
                assistant: assistant.iter().map(|s| s.to_string()).collect(),
            },
        }
    }

    #[test]
    fn checkpoint_keeps_full_first_prompt_and_human_inbox_only() {
        let entry = Corpus::extract(
            &json!({
                "titleInput":{"val":{"first":{"text":"启动卡死在健康检查"}}},
                "turnOutline":{"val":{"turns":[{"prompt":"启动卡死…","response":"第一条"},
                                                {"prompt":"补测试","response":"第二条"}]}},
                "inbox":{"val":{"next-turn":[
                    {"source":{"kind":"user-rpc"},"content":[{"type":"text","text":"排队"}]},
                    {"source":{"kind":"runtime-context"},"content":[{"type":"text","text":"忽略"}]}
                ]}}
            }),
            true,
        );
        assert_eq!(entry.user, ["排队", "补测试", "启动卡死在健康检查"]);
        assert_eq!(entry.assistant, ["第二条", "第一条"]);
    }

    #[test]
    fn content_tiers_and_repeated_terms_match_dsh_go() {
        let rows = [
            row("a", &["帮我看看"], &["可以通过 Shizuku 执行 Shell"]),
            row("b", &["接上 Shizuku", "执行 Shell"], &[]),
            row("c", &["用 Shizuku 调用 Ｓｈｅｌｌ"], &[]),
            row("d", &["word"], &["word"]),
        ];
        let (items, more) = rank("shizuku shell", &rows);
        assert!(!more);
        assert_eq!(
            items
                .iter()
                .map(|h| h["sessionId"].as_str().unwrap())
                .collect::<Vec<_>>(),
            ["c", "b", "a"]
        );
        assert_eq!(rank("word word", &rows).0[0]["sessionId"], "d");
        assert!(rank("word word word", &rows).0.is_empty());
        assert_eq!(items[0]["role"], "user");
        assert_eq!(items[2]["role"], "assistant");
        assert_eq!(rank("word word", &rows).0[0]["role"], "user");
    }

    #[test]
    fn search_cap_and_snippet_use_utf16_without_splitting_surrogates() {
        let text = format!("{}健康检查{}", "😄".repeat(130), "😄".repeat(140));
        let rows: Vec<_> = (0..21)
            .map(|i| row(&i.to_string(), &[&text], &[]))
            .collect();
        let (items, more) = rank("康检", &rows);
        assert!(more);
        assert_eq!(items.len(), 20);
        let s = items[0]["snippet"].as_str().unwrap();
        assert!(s.contains("健康检查") && !s.contains('�') && s.encode_utf16().count() <= 240);
    }
}
