use super::{
    fetch,
    package::{MAX_PACKAGE, Package, component},
    progress::Progress,
};
use anyhow::{Context, Result, ensure};
use std::{collections::BTreeMap, io::Cursor, time::Duration};
use tokio::time::timeout;
use url::Url;
use zip::ZipArchive;

const INVALID: &str = "skills/invalid-repository";
pub(super) const ORIGIN: &str = ".dsh-nsh-repository";

pub(super) fn origin(folder: &std::path::Path) -> Option<String> {
    use std::io::Read;
    let path = folder.join(ORIGIN);
    if !path.is_file() {
        return None;
    }
    let mut value = String::new();
    super::open_drop(&path)?
        .take(2100)
        .read_to_string(&mut value)
        .ok()?;
    parse_url(&value).ok()?;
    Some(value.trim().into())
}

fn repository_key(url: &str) -> Result<String> {
    let (endpoint, _) = parse_url(url)?;
    let segments = endpoint.path_segments().context(INVALID)?;
    Ok(segments
        .take(2)
        .collect::<Vec<_>>()
        .join("/")
        .to_ascii_lowercase())
}

pub(super) fn remove(home: &std::path::Path, url: &str, names: Vec<String>) -> Result<()> {
    use std::collections::HashSet;
    const CHANGED: &str = "skills/repository-changed";
    let key = repository_key(url)?;
    let mut expected: HashSet<_> = names.iter().collect();
    ensure!(
        !expected.is_empty() && expected.len() == names.len(),
        CHANGED
    );
    let trash = tempfile::Builder::new()
        .prefix(".remove-repository-")
        .tempdir_in(home)?;
    let mut moves = Vec::new();
    for root in [home.join("skills"), home.join("skills-disabled")] {
        if !root.try_exists()? {
            continue;
        }
        ensure!(super::open_drop(&root).is_some(), CHANGED);
        for entry in std::fs::read_dir(&root)? {
            let dir = entry?.path();
            if !origin(&dir)
                .is_some_and(|saved| repository_key(&saved).is_ok_and(|candidate| candidate == key))
            {
                continue;
            }
            let manifest = dir.join("SKILL.md");
            let content = super::read_markdown(&manifest)?;
            let skill = super::parse(&content, "", &manifest, "user", true)?;
            ensure!(
                expected.remove(&skill.entry.name)
                    && dir.file_name().and_then(|s| s.to_str()) == Some(skill.entry.name.as_str()),
                CHANGED
            );
            moves.push((dir, trash.path().join(moves.len().to_string())));
        }
    }
    ensure!(expected.is_empty(), CHANGED);
    super::package::publish(&moves)
}

fn parse_url(raw: &str) -> Result<(Url, String)> {
    // Parse the original path before any URL normalization can remove dot segments.
    let path = raw
        .trim()
        .strip_prefix("https://github.com/")
        .context(INVALID)?;
    ensure!(
        path.len() <= 2048 && !path.contains(['?', '#', '\\']),
        INVALID
    );
    let mut parts = path.trim_end_matches('/').split('/');
    let valid = |s: &&str| {
        component(s)
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    };
    let owner = parts.next().filter(valid).context(INVALID)?;
    let repo = parts.next().context(INVALID)?;
    let repo = if repo.to_ascii_lowercase().ends_with(".git") {
        &repo[..repo.len() - 4]
    } else {
        repo
    };
    ensure!(valid(&repo), INVALID);
    let mut url = Url::parse(&format!("https://codeload.github.com/{owner}/{repo}/zip/"))?;
    let mut folder = String::new();
    if let Some(route) = parts.next() {
        ensure!(route == "tree", INVALID);
        let reference = parts.next().filter(valid).context(INVALID)?;
        url.path_segments_mut()
            .unwrap()
            .pop_if_empty()
            .push(reference);
        for part in parts {
            let encoded = format!("p={}", part.replace('+', "%2B").replace('&', "%26"));
            let (_, part) = url::form_urlencoded::parse(encoded.as_bytes())
                .next()
                .context(INVALID)?;
            ensure!(component(&part) && !part.contains('\u{fffd}'), INVALID);
            folder.push_str(&part);
            folder.push('/');
        }
    } else {
        url.path_segments_mut().unwrap().pop_if_empty().push("HEAD");
    }
    Ok((url, folder))
}

pub(super) async fn download(url: &str, progress: Option<Progress>) -> Result<Vec<Package>> {
    let (endpoint, folder) = parse_url(url)?;
    let bytes = timeout(
        Duration::from_secs(180),
        fetch::download(endpoint, MAX_PACKAGE, progress.as_ref()),
    )
    .await
    .context("skills/import-timeout")?
    .map_err(|err| {
        if err
            .downcast_ref::<reqwest::Error>()
            .is_some_and(reqwest::Error::is_timeout)
        {
            anyhow::anyhow!("skills/import-timeout")
        } else {
            err
        }
    })?;
    let mut packages =
        tokio::task::spawn_blocking(move || unpack(bytes, &folder, progress.as_ref())).await??;
    for package in &mut packages {
        package.repository = Some(url.trim().to_owned());
    }
    Ok(packages)
}

pub(super) fn unpack(
    bytes: Vec<u8>,
    folder: &str,
    progress: Option<&Progress>,
) -> Result<Vec<Package>> {
    let mut zip = ZipArchive::new(Cursor::new(bytes))?;
    ensure!(zip.len() <= 32768, "skills/too-large");
    let mut packages = BTreeMap::new();
    if let Some(p) = progress {
        p.set("extracting", 0, Some(zip.len()));
    }
    for name in zip.file_names() {
        let Some((_, relative)) = name.split_once('/') else {
            continue;
        };
        if !relative.starts_with(folder) || !relative.ends_with("SKILL.md") {
            continue;
        }
        let (prefix, file) = name.rsplit_once('/').context(INVALID)?;
        if file != "SKILL.md" {
            continue;
        }
        ensure!(prefix.split('/').all(component), INVALID);
        packages.insert(prefix.to_owned(), Package::default());
        ensure!(packages.len() <= 128, "skills/too-large");
    }
    ensure!(!packages.is_empty(), "skills/manifest-not-found");
    // Each file belongs to the nearest enclosing manifest, including nested skills.
    let mut remaining = MAX_PACKAGE;
    for index in 0..zip.len() {
        if let Some(p) = progress {
            p.set("extracting", index, Some(zip.len()));
        }
        let entry = zip.by_index(index)?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().to_owned();
        let Some((prefix, _)) = name
            .rmatch_indices('/')
            .find(|(pos, _)| packages.contains_key(&name[..*pos]))
        else {
            continue;
        };
        let package = packages.get_mut(&name[..prefix]).context(INVALID)?;
        ensure!(entry.is_file(), "skills/invalid-package");
        package.add(&name[prefix + 1..], entry, &mut remaining)?;
    }
    if let Some(p) = progress {
        p.set("extracting", zip.len(), Some(zip.len()));
    }
    Ok(packages.into_values().collect())
}

#[test]
fn github_repositories_only() {
    let (url, folder) = parse_url("https://github.com/acme/tools.git").unwrap();
    assert_eq!(
        url.as_str(),
        "https://codeload.github.com/acme/tools/zip/HEAD"
    );
    assert!(folder.is_empty());
    let (url, folder) =
        parse_url("https://github.com/acme/tools/tree/v1.2/skills/my%20skill").unwrap();
    assert_eq!(
        url.as_str(),
        "https://codeload.github.com/acme/tools/zip/v1.2"
    );
    assert_eq!(folder, "skills/my skill/");
    for url in [
        "https://github.com@example.com/acme/tools",
        "https://github.com/acme/tools?key=a",
        "https://github.com/acme/tools/tree/main/%2e%2e",
        "https://github.com/acme/tools/tree/main/../foo",
        "https://github.com/acme/tools/blob/main/abc",
    ] {
        assert!(parse_url(url).is_err(), "{url}");
    }
}
