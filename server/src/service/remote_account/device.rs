// DSH Remote contributors (MIT): device registration and rotating device credentials.
use super::{ApiResult, INVALID, Worker, api::Api};
use crate::remote::{gateway_client::GatewayIdentity, noise_ik::X25519KeyPair};
use crate::types::now_ms;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::Path;

pub(super) const VERSION: &str = concat!(env!("CARGO_PKG_VERSION"), "+dsh-nsh.1");

#[derive(Serialize, Deserialize)]
struct Identity {
    id: String,
    key: GatewayIdentity,
}

fn identity(path: &Path, reset: bool) -> anyhow::Result<Identity> {
    if !reset && path.exists() {
        let saved: Identity = serde_json::from_slice(&std::fs::read(path)?)?;
        anyhow::ensure!(saved.key.keypair()?.public_key_b64() == saved.key.public_key);
        return Ok(saved);
    }
    let pair = X25519KeyPair::generate()?;
    let saved = Identity {
        id: uuid::Uuid::now_v7().to_string(),
        key: GatewayIdentity {
            private_key: pair.private_key_b64(),
            public_key: pair.public_key_b64(),
        },
    };
    crate::store::write_atomic(path, &serde_json::to_vec(&saved)?, true)?;
    Ok(saved)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Tokens {
    access_token: String,
    refresh_token: String,
    access_token_expires_at: u64,
    refresh_token_expires_at: u64,
}

impl Tokens {
    fn parse(body: Value) -> ApiResult<Self> {
        let pair: Self = serde_json::from_value(body).map_err(|_| INVALID)?;
        let valid_time = 1..=9_007_199_254_740_991;
        if !(16..=8192).contains(&pair.access_token.len())
            || !(16..=8192).contains(&pair.refresh_token.len())
            || !valid_time.contains(&pair.access_token_expires_at)
            || !valid_time.contains(&pair.refresh_token_expires_at)
        {
            return Err(INVALID);
        }
        Ok(pair)
    }
}

// Not Debug, Clone or Serialize. Only the public descriptor crosses the bridge.
pub(super) struct Device {
    pub id: String,
    pub account: String,
    pub provider: String,
    pub key: GatewayIdentity,
    pub host: Option<Box<Device>>,
    tokens: Tokens,
}

impl Device {
    pub async fn register(
        api: &Api,
        login: &Value,
        provider: String,
        worker: &Worker,
    ) -> ApiResult<Self> {
        let mut client = Self::enroll(api, login, provider.clone(), worker, "client").await?;
        if worker.host_name.is_some() {
            client.host = Some(Box::new(
                Self::enroll(api, login, provider, worker, "host").await?,
            ));
        }
        Ok(client)
    }

    async fn enroll(
        api: &Api,
        login: &Value,
        provider: String,
        worker: &Worker,
        role: &str,
    ) -> ApiResult<Self> {
        let token = login["token"]
            .as_str()
            .filter(|v| v.len() >= 16)
            .ok_or(INVALID)?;
        let account = login["account"]
            .as_str()
            .filter(|v| !v.is_empty())
            .ok_or(INVALID)?;
        let scope = Sha256::digest(json!([worker.server, account, role]).to_string());
        let path = worker
            .root
            .join("remote-identities")
            .join(format!("{scope:x}.json"));
        for attempt in 0..2 {
            let Identity { id, key } =
                identity(&path, attempt != 0).map_err(|_| "IDENTITY_FAILED")?;
            let name = worker.host_name.as_deref().unwrap_or("DSH NSH");
            let descriptor = json!({"v":1,"device":{
                "deviceId": id, "name":name, "role":role, "platform": std::env::consts::OS,
                "identityKey": key.public_key, "clientVersion":VERSION
            }});
            let result = api
                .request(
                    Method::POST,
                    "/api/v1/devices/register",
                    Some(token),
                    Some(descriptor),
                )
                .await;
            if attempt == 0 && matches!(result, Err("DEVICE_REVOKED" | "PEER_IDENTITY_MISMATCH")) {
                continue;
            }
            return Ok(Self {
                id,
                account: account.into(),
                provider,
                key,
                host: None,
                tokens: Tokens::parse(result?)?,
            });
        }
        unreachable!()
    }

    pub fn access(&self) -> &str {
        &self.tokens.access_token
    }

    pub async fn rotate(&mut self, api: &Api, force: bool) -> ApiResult<()> {
        if !force && self.tokens.access_token_expires_at > now_ms() + 60_000 {
            return Ok(());
        }
        if self.tokens.refresh_token_expires_at <= now_ms() {
            return Err("AUTH_INVALID");
        }
        let result = api
            .request(
                Method::POST,
                "/api/v1/auth/refresh",
                None,
                Some(json!({"deviceId":self.id,"refreshToken":self.tokens.refresh_token})),
            )
            .await;
        self.tokens = match result.and_then(Tokens::parse) {
            Ok(next) => next,
            Err(reason @ ("RATE_LIMITED" | "CONNECTION_FAILED")) => return Err(reason),
            Err(_) => return Err("AUTH_INVALID"),
        };
        Ok(())
    }

    pub async fn revoke(mut self, api: &Api) -> ApiResult<()> {
        let host = match self.host.take() {
            Some(mut host) => host.revoke_one(api).await,
            None => Ok(()),
        };
        self.revoke_one(api).await.and(host)
    }

    async fn revoke_one(&mut self, api: &Api) -> ApiResult<()> {
        self.rotate(api, false).await?;
        api.request(
            Method::DELETE,
            "/api/v1/devices/self",
            Some(&self.tokens.access_token),
            None,
        )
        .await?;
        Ok(())
    }

    pub async fn list(&mut self, api: &Api) -> ApiResult<Vec<Value>> {
        self.rotate(api, false).await?;
        let mut result = api
            .request(
                Method::GET,
                "/api/v1/devices",
                Some(&self.tokens.access_token),
                None,
            )
            .await;
        if result == Err("AUTH_INVALID") {
            self.rotate(api, true).await?;
            result = api
                .request(
                    Method::GET,
                    "/api/v1/devices",
                    Some(&self.tokens.access_token),
                    None,
                )
                .await;
        }
        let body = result?;
        let mut hosts = Vec::new();
        for item in body["items"].as_array().ok_or(INVALID)? {
            if item["role"] != "host"
                || !item["deviceId"].is_string()
                || !item["platform"].is_string()
                || !item["name"].is_string()
                || item["membershipId"].as_str().is_none_or(str::is_empty)
            {
                continue;
            }
            hosts.push(json!({
                "deviceId":item["deviceId"], "membershipId":item["membershipId"], "name":item["name"],
                "platform":item["platform"], "online":item["online"] == true,
                "clientVersion":item["clientVersion"].as_str(), "harnessVersion":item["harnessVersion"].as_str(),
                "lastSeenAt":item["lastSeenAt"].as_u64().filter(|v| *v > 0),
            }));
        }
        Ok(hosts)
    }
}
