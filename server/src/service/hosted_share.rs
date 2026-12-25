//! Only the explicit publish, download and revoke actions may contact the host.
use super::{DshNshService, build_share_replay, require_str};
use crate::types::{TranscriptState, now_ms};
use anyhow::{Result, anyhow, bail, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{path::{Path, PathBuf}, sync::Mutex, time::{Duration, Instant}};

mod codec;
mod links;
#[cfg(windows)]
#[path = "gateway_runtime/private_dir.rs"]
mod private_dir;

const ORIGIN: &str = "https://go.chimneys.ai";
const API: &str = "https://go.chimneys.ai/api/v1/c";

fn valid_id(id: &str) -> bool {
    id.len() == 10 && id.bytes().all(|c| c.is_ascii_alphanumeric())
}

// Never use the incoming URL as the request target, even for legacy links.
fn parse_link(text: &str) -> Result<(&str, Vec<u8>)> {
    let invalid = || anyhow!("Invalid or untrusted hosted link");
    let (scheme, rest) = text.trim().split_once("://").ok_or_else(invalid)?;
    let (host, path) = rest.split_once("/c/").ok_or_else(invalid)?;
    ensure!(matches!(scheme, "https" | "dshgo") && matches!(host, "go.chimneys.ai" | "go.dshtui.com"), "Untrusted hosted link");
    let (path, key) = path.split_once("#k=").ok_or_else(invalid)?;
    let id = path.strip_suffix('/').unwrap_or(path);
    ensure!(valid_id(id) && key.len() == 43, "Invalid hosted link");
    let bytes = B64.decode(key).map_err(|_| invalid())?;
    ensure!(bytes.len() == 32, "Invalid link key");
    Ok((id, bytes))
}

fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder().https_only(true).redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(90)).build()?)
}

async fn send(request: reqwest::RequestBuilder, expected: u16, max: usize) -> Result<Vec<u8>> {
    let network = |_| anyhow!("Share host unavailable or timed out");
    let mut reply = request.send().await.map_err(network)?;
    match reply.status().as_u16() {
        404 if expected == 204 => return Ok(Vec::new()),
        404 => bail!("Link expired or revoked"),
        401 | 403 => bail!("Share permission denied"),
        413 => bail!("Share too large"),
        429 => bail!("Share rate limit reached; try again later"),
        status => ensure!(status == expected, "Share host returned HTTP {status}"),
    }
    ensure!(reply.content_length().unwrap_or(0) <= max as u64, "Share too large");
    let mut bytes = Vec::new();
    while let Some(chunk) = reply.chunk().await.map_err(network)? {
        ensure!(chunk.len() <= max - bytes.len(), "Share too large");
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn revoke(id: &str, token: &str) -> Result<()> {
    ensure!(valid_id(id) && !token.is_empty(), "Invalid local share");
    send(client()?.delete(format!("{API}/{id}")).bearer_auth(token), 204, 0).await?;
    Ok(())
}

// Keep only a short-lived digest, not the conversation. A review is single-use
// and bound to this service, session, lifetime and exact redacted payload.
struct Review { token: String, digest: [u8; 32], at: Instant }
static REVIEWS: Mutex<Vec<Review>> = Mutex::new(Vec::new());

fn review(service: &str, sid: &str, ttl: &str, body: &Value, consume: Option<&str>) -> Result<String> {
    let digest: [u8; 32] = Sha256::digest(serde_json::to_vec(&(service, sid, ttl, body))?).into();
    let mut pending = REVIEWS.lock().map_err(|_| anyhow!("Review unavailable"))?;
    pending.retain(|r| r.at.elapsed() < Duration::from_secs(600));
    if let Some(token) = consume {
        let index = pending.iter().position(|r| r.token == token && r.digest == digest)
            .ok_or_else(|| anyhow!("Review expired or conversation changed; review again"))?;
        return Ok(pending.remove(index).token);
    }
    if pending.len() >= 64 { pending.remove(0); }
    let token = uuid::Uuid::new_v4().to_string();
    pending.push(Review { token: token.clone(), digest, at: Instant::now() });
    Ok(token)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Receipt { id: String, delete_token: String, expires_at: Option<String> }

async fn publish(root: &Path, body: Value, ttl: String) -> Result<Value> {
    let (key, blob) = codec::seal(&codec::file(&body)?)?;
    links::preflight(root)?;
    let created_at = now_ms();
    let request = client()?.post(API).query(&[("ttl", &ttl)])
        .header("Content-Type", "application/octet-stream").body(blob);
    let receipt: Receipt = serde_json::from_slice(&send(request, 201, 8192).await?)
        .map_err(|_| anyhow!("Invalid share receipt; upload status unknown"))?;
    ensure!(valid_id(&receipt.id) && !receipt.delete_token.is_empty(), "Invalid share receipt; upload status unknown");
    let link = links::Link {
        id: receipt.id, key, token: receipt.delete_token, ttl, created_at,
        expires_at: receipt.expires_at.as_deref().and_then(links::utc_ms),
    };
    if links::insert(root, &link).is_err() {
        // A published link must not silently lose its revocation capability.
        if revoke(&link.id, &link.token).await.is_err() {
            if links::insert(root, &link).is_ok() { return Ok(link.public(now_ms())); }
            bail!("Could not save or revoke uploaded ciphertext ({})", link.id);
        }
        bail!("Local save failed; upload was revoked");
    }
    Ok(link.public(now_ms()))
}

impl DshNshService {
    pub(super) async fn hosted_share_action(&self, action: &str, params: Value) -> Result<Value> {
        ensure!(params.get("origin").is_none() && params.get("endpoint").is_none()
            && (action == "share/hostedDownload" || params.get("url").is_none()), "Custom share destinations are not allowed");
        let root = self.store.root().join("hosted-shares");
        if matches!(action, "share/hostedPublish" | "share/hostedRevoke") {
            ensure!(params["confirmed"] == true, "Explicit confirmation required");
        }
        match action {
            "share/hostedReview" | "share/hostedPublish" => {
                let sid = require_str(&params, "sessionId")?;
                let ttl = require_str(&params, "ttl")?;
                let tr = self.reducers.lock().unwrap().get(&sid).ok_or_else(|| anyhow!("Session not loaded"))?.state.clone();
                let body = codec::conversation(tr, &ttl)?;
                if action == "share/hostedReview" {
                    let token = review(&self.auth_token, &sid, &ttl, &body, None)?;
                    return Ok(json!({"review":token,"sessionId":sid,"ttl":ttl,"preview":body}));
                }
                review(&self.auth_token, &sid, &ttl, &body, Some(&require_str(&params, "review")?))?;
                publish(&root, body, ttl).await
            }
            "share/hostedDownload" => {
                let url = require_str(&params, "url")?;
                let (id, key) = parse_link(&url)?;
                let blob = send(client()?.get(format!("{API}/{id}")), 200, codec::MAX_BLOB).await?;
                codec::preview(blob, &key).map_err(|_| anyhow!("Invalid, damaged or unsupported conversation"))
            }
            "share/hostedLinks" | "share/hostedClearExpired" => links::list(&root, now_ms(), action == "share/hostedClearExpired"),
            "share/hostedCopy" => {
                let link = links::find(&root, &require_str(&params, "id")?)?;
                ensure!(!link.expired(now_ms()), "Link expired");
                Ok(json!({"url":format!("{ORIGIN}/c/{}#k={}",link.id,link.key)}))
            }
            "share/hostedRevoke" => {
                let link = links::find(&root, &require_str(&params, "id")?)?;
                revoke(&link.id, &link.token).await?;
                links::remove(&root, &link)?;
                Ok(json!({"ok":true}))
            }
            _ => bail!("Unknown hosted share action"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strict_trusted_links() {
        let key = B64.encode([1; 32]);
        for origin in [ORIGIN, "dshgo://go.dshtui.com"] {
            assert!(parse_link(&format!("{origin}/c/123456789a/#k={key}")).is_ok());
        }
        for origin in ["http://go.chimneys.ai", "https://go.chimneys.ai:443", "https://user@go.chimneys.ai",
            "https://go.chimneys.ai.invalid", "https://localhost", "https://go.chimneys.ai/.."] {
            assert!(parse_link(&format!("{origin}/c/123456789a#k={key}")).is_err());
        }
        for path in ["a", "123456789a?url=x", "123456789a/..", "123456789%"] {
            assert!(parse_link(&format!("{ORIGIN}/c/{path}#k={key}")).is_err());
        }
    }
    #[test]
    fn review_is_scoped_and_single_use() -> Result<()> {
        let body = json!({"entries":[]});
        let token = review("a", "s", "7d", &body, None)?;
        let check = |ttl, data: &Value| review("a", "s", ttl, data, Some(&token));
        assert!(check("forever", &body).is_err());
        assert!(check("7d", &Value::Null).is_err());
        check("7d", &body)?;
        assert!(check("7d", &body).is_err());
        Ok(())
    }
}
