//! dsh-go conversation v2 → .dshgo → gzip → DSG1. Never serialize a whole transcript.
use super::*;
use flate2::{Compression, read::{DeflateDecoder, GzDecoder}, write::{DeflateEncoder, GzEncoder}};
use ring::{aead, rand::{SecureRandom, SystemRandom}};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};

const MB: usize = 1024 * 1024;
pub(super) const MAX_BLOB: usize = 20 * MB;
const MAX_BODY: usize = 16 * MB;

pub(super) fn conversation(tr: TranscriptState, ttl: &str) -> Result<Value> {
    use crate::types::MessageRole;
    let days = match ttl { "7d" => 7, "30d" => 30, "forever" => 0, _ => bail!("Invalid expiry") };
    let safe = build_share_replay(&tr, days)?.transcript;
    let mut entries = Vec::new();
    let mut start = None;
    for item in safe.items {
        let role = match item.role {
            MessageRole::User => "user",
            MessageRole::Assistant => "reply",
            _ => continue,
        };
        if item.text.trim().is_empty() { continue; }
        ensure!(!item.streaming, "Wait for the reply to finish");
        ensure!(entries.len() < 20000 && item.text.encode_utf16().count() <= 400000, "Conversation too large");
        let offset = item.timestamp.saturating_sub(*start.get_or_insert(item.timestamp));
        entries.push(json!({"t":offset, "type":role, "text":item.text}));
    }
    ensure!(!entries.is_empty(), "No messages to share");
    // Relative timing only. Do not expose the original wall clock, session id or title.
    Ok(json!({"v":2, "schema":1, "kind":"conversation", "title":"Conversation",
        "start":"1970-01-01T00:00:00.000Z", "include":{"thinking":false,"tools":false}, "entries":entries}))
}

fn checksum(body: &[u8]) -> String { B64.encode(&Sha256::digest(body)[..6]) }

pub(super) fn file(body: &Value) -> Result<Vec<u8>> {
    let bytes = serde_json::to_vec(body)?;
    ensure!(bytes.len() <= MAX_BODY, "Conversation too large");
    let mut deflate = DeflateEncoder::new(Vec::new(), Compression::best());
    deflate.write_all(&bytes)?;
    let code = format!("{}.{}", B64.encode(deflate.finish()?), checksum(&bytes));
    ensure!(code.len() <= 6 * MB, "Conversation code too large");
    Ok(serde_json::to_vec(&json!({"dshgo":2,"kind":"conversation","name":body["title"],"code":code}))?)
}

fn limited(input: impl Read, max: usize) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    input.take(max as u64 + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= max, "Share too large");
    Ok(bytes)
}

fn cipher(key: &[u8]) -> Result<aead::LessSafeKey> {
    let inner = aead::UnboundKey::new(&aead::AES_256_GCM, key).map_err(|_| anyhow!("Invalid key"))?;
    Ok(aead::LessSafeKey::new(inner))
}

pub(super) fn seal(file: &[u8]) -> Result<(String, Vec<u8>)> {
    let mut gzip = GzEncoder::new(Vec::new(), Compression::default());
    gzip.write_all(file)?;
    let mut packed = gzip.finish()?;
    let mut key = [0; 32];
    let mut iv = [0; 12];
    let rng = SystemRandom::new();
    rng.fill(&mut key).and_then(|_| rng.fill(&mut iv)).map_err(|_| anyhow!("Randomness unavailable"))?;
    cipher(&key)?.seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(iv), aead::Aad::empty(), &mut packed)
        .map_err(|_| anyhow!("Encryption failed"))?;
    ensure!(packed.len() + 16 <= MAX_BLOB, "Share too large");
    let mut blob = b"DSG1".to_vec();
    blob.extend(iv);
    blob.extend(packed);
    Ok((B64.encode(key), blob))
}

fn open(mut blob: Vec<u8>, key: &[u8]) -> Result<Vec<u8>> {
    ensure!((32..=MAX_BLOB).contains(&blob.len()) && blob.starts_with(b"DSG1"), "Invalid share");
    let iv = aead::Nonce::try_assume_unique_for_key(&blob[4..16]).map_err(|_| anyhow!("Invalid IV"))?;
    let packed = cipher(key)?.open_in_place(iv, aead::Aad::empty(), &mut blob[16..])
        .map_err(|_| anyhow!("Damaged share or wrong key"))?;
    limited(GzDecoder::new(&packed[..]), 64 * MB)
}

#[derive(Deserialize)]
struct Envelope { dshgo: u8, kind: String, code: String }
#[derive(Deserialize)]
struct Body { v: u8, schema: u8, kind: String, start: String, title: Option<String>, entries: Vec<Entry> }
#[derive(Deserialize)]
struct Entry {
    #[serde(rename = "type")]
    kind: String,
    text: Option<String>,
    t: Option<u64>,
}

pub(super) fn preview(blob: Vec<u8>, key: &[u8]) -> Result<Value> {
    let envelope: Envelope = serde_json::from_slice(&open(blob, key)?)?;
    ensure!(envelope.dshgo == 2 && envelope.kind == "conversation" && envelope.code.len() <= 6 * MB, "Invalid conversation");
    let (data, sum) = envelope.code.split_once('.').ok_or_else(|| anyhow!("Missing checksum"))?;
    let bytes = limited(DeflateDecoder::new(B64.decode(data)?.as_slice()), MAX_BODY)?;
    ensure!(checksum(&bytes) == sum, "Invalid checksum");
    let body: Body = serde_json::from_slice(&bytes)?;
    ensure!((1..=2).contains(&body.v) && body.schema == 1 && body.kind == "conversation"
        && !body.start.is_empty() && body.entries.len() <= 20000, "Unsupported conversation");
    let mut entries = Vec::new();
    for entry in body.entries {
        if matches!(entry.kind.as_str(), "user" | "reply") && let Some(text) = entry.text {
            entries.push(json!({"type":entry.kind,"text":text.chars().take(400000).collect::<String>(),"t":entry.t.unwrap_or(0)}));
        }
    }
    ensure!(!entries.is_empty(), "No text messages");
    Ok(json!({"title":body.title.unwrap_or_default().chars().take(120).collect::<String>(),"entries":entries}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dart_webcrypto_fixture_and_tamper() {
        use base64::engine::general_purpose::STANDARD;
        let key = B64.decode("BxQhLjtIVWJvfImWo7C9ytfk8f4LGCUyP0xZZnOAjZo").unwrap();
        let mut blob = STANDARD.decode("RFNHMQckQV57mLXS7wwpRgyklIFk2HrWuqvK3d46r4TL8CUgiDG1qN05Ie3omscvBgNNSA==").unwrap();
        assert!(open(blob.clone(), &key).unwrap().is_empty());
        blob[20] ^= 1;
        assert!(open(blob, &key).is_err());
    }
    #[test]
    fn text_only_round_trip() -> Result<()> {
        let body = json!({"v":2,"schema":1,"kind":"conversation","start":"2026-01-01T00:00:00Z",
            "entries":[{"type":"tool","text":"private"},{"type":"reply","text":"你好","think":"private"}]});
        let (key, blob) = seal(&file(&body)?)?;
        let view = preview(blob, &B64.decode(key)?)?;
        assert_eq!(view["entries"][0]["text"], "你好");
        assert!(!view.to_string().contains("private"));
        assert!(limited(&b"123"[..], 2).is_err());
        Ok(())
    }
}
