//! Export-only transformations. Walk the serialized snapshot so secondary copies
//! (tool metadata, diffs, timeline, translated reasoning) cannot bypass masking.
use crate::types::TranscriptState;
use serde_json::Value;

mod credentials;
mod markdown;

pub(super) fn replay(source: &TranscriptState) -> serde_json::Result<TranscriptState> {
    let mut snapshot = serde_json::to_value(source)?;
    // Pending drafts / interactions aren't part of a replay.
    for key in ["queue", "approvals", "questions"] {
        snapshot[key] = Value::Array(Vec::new());
    }
    if let Some(items) = snapshot["items"].as_array_mut() {
        for item in items {
            // Don't export executable blocks or local attachment references.
            item["dshAppBlocks"] = Value::Array(Vec::new());
            item["dshUiBlocks"] = Value::Array(Vec::new());
            if let Some(files) = item["attachments"].as_array_mut() {
                for file in files {
                    file["path"] = Value::Null;
                }
            }
        }
    }
    scrub(&mut snapshot, false);
    serde_json::from_value(snapshot)
}

pub(crate) fn scrub(value: &mut Value, metadata: bool) {
    match value {
        Value::String(s) => {
            *s = text(s);
            if metadata && s.chars().nth(2000).is_some() {
                let head = s.char_indices().nth(1200).unwrap().0;
                let tail = s.char_indices().rev().nth(799).unwrap().0;
                s.replace_range(head..tail, "\n…\n");
            }
        }
        Value::Array(list) => {
            if metadata {
                list.truncate(200);
            }
            for child in list {
                scrub(child, metadata);
            }
        }
        Value::Object(map) => {
            let limit = if metadata { 200 } else { map.len() };
            for (key, mut child) in std::mem::take(map).into_iter().take(limit) {
                let nested = metadata || matches!(key.as_str(), "metadata" | "resultMeta");
                if metadata && !child.is_null() && (credentials::sensitive(&key)
                    || key.eq_ignore_ascii_case("authorization")
                    || key.eq_ignore_ascii_case("proxy-authorization")) {
                    child = Value::String("••••••".into());
                } else {
                    scrub(&mut child, nested);
                }
                map.insert(if metadata { text(&key) } else { key }, child);
            }
        }
        _ => {}
    }
}

fn text(input: &str) -> String {
    if !input.contains("<dsh-note>") {
        return clean(input);
    }
    let mut rest = input;
    let mut visible = String::new();
    while let Some((before, note)) = rest.split_once("<dsh-note>") {
        visible.push_str(before);
        rest = note.split_once("</dsh-note>").map_or("", |(_, after)| {
            after.strip_prefix('\n').unwrap_or(after)
        });
    }
    visible.push_str(rest);
    clean(&visible)
}

fn clean(visible: &str) -> String {
    let masked = credentials::mask(visible);
    if !masked.contains("![") && !masked.contains(['/', '\\']) {
        return masked;
    }
    let plain = markdown::without_images(&masked);
    paths(&plain)
}

fn paths(s: &str) -> String {
    let mut out = String::new();
    let mut start = 0;
    for (i, c) in s.char_indices() {
        if i < start || !(c == '/' || c.is_ascii_alphabetic()) {
            continue;
        }
        let tail = &s[i..];
        let prev = s[..i].chars().next_back().unwrap_or(' ');
        let word = prev.is_ascii_alphanumeric() || prev == '_';
        let valid = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '_');
        let (prefix, len, mark) = if let Some(data) = tail.strip_prefix("/data/") {
            let package = data.strip_prefix("data/").or_else(|| {
                let (id, package) = data.strip_prefix("user/")?.split_once('/')?;
                (!id.is_empty() && id.bytes().all(|b| b.is_ascii_digit())).then_some(package)
            });
            let Some(package) = package else { continue };
            (tail.len() - package.len(), package.chars().take_while(|&c| valid(c)).count(), '…')
        } else if !word && !matches!(prev, '.' | '~' | '-')
            && let Some(name) = tail.strip_prefix("/home/").or_else(|| tail.strip_prefix("/Users/"))
        {
            let len = name.chars().take_while(|&c| valid(c) || c == '-').count();
            (tail.len() - name.len(), len, '~')
        } else if !word && c.is_ascii_alphabetic() && tail[1..].starts_with(":\\") {
            let path = tail[2..].trim_start_matches('\\');
            if !path.get(..6).is_some_and(|p| p.eq_ignore_ascii_case("users\\")) {
                continue;
            }
            let name = path[6..].trim_start_matches('\\');
            let len = name.find(|c: char| c.is_whitespace() || "\\/\"<>|:*?".contains(c)).unwrap_or(name.len());
            (tail.len() - name.len(), len, '~')
        } else {
            continue;
        };
        if len > 0 {
            out.push_str(&s[start..i]);
            out.push(mark);
            start = i + prefix + len;
        }
    }
    out.push_str(&s[start..]);
    out
}

#[cfg(test)]
mod tests;
