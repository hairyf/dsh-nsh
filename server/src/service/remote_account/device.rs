// DSH Remote contributors (MIT): device registration and rotating device credentials.
use super::{ApiResult, INVALID, Worker, api::Api};
use crate::remote::{gateway_client::GatewayIdentity, noise_ik::X25519KeyPair};
use crate::types::now_ms;
use futures_util::{StreamExt, stream};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::Path;

pub(super) const VERSION: &str = concat!(env!("CARGO_PKG_VERSION"), "+dsh-nsh.1");

pub(super) fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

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
    // The login grant stays in the native client, separate from both device tokens.
    account_token: Option<String>,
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
                account_token: (role == "client").then(|| token.to_owned()),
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
            Err(
                reason @ ("RATE_LIMITED" | "CONNECTION_FAILED" | "DEVICE_REVOKED"
                | "DEVICE_NOT_FOUND"),
            ) => return Err(reason),
            Err(_) => return Err("AUTH_INVALID"),
        };
        Ok(())
    }

    pub async fn revoke(mut self, api: &Api) -> ApiResult<()> {
        let host = match self.host.take() {
            Some(mut host) => match host.revoke_one(api).await {
                Err("DEVICE_REVOKED" | "DEVICE_NOT_FOUND") => Ok(()),
                result => result,
            },
            None => Ok(()),
        };
        self.revoke_one(api).await.and(host)
    }

    async fn revoke_one(&mut self, api: &Api) -> ApiResult<()> {
        self.device_request(api, Method::DELETE, "/api/v1/devices/self")
            .await?;
        Ok(())
    }

    async fn device_request(&mut self, api: &Api, method: Method, path: &str) -> ApiResult<Value> {
        self.rotate(api, false).await?;
        let result = api
            .request(method.clone(), path, Some(self.access()), None)
            .await;
        if result == Err("AUTH_INVALID") {
            // A recently removed device loses its access token immediately.
            // Refresh distinguishes revocation from a renewable expired bearer.
            self.rotate(api, true).await?;
            return api.request(method, path, Some(self.access()), None).await;
        }
        result
    }

    pub async fn list(&mut self, api: &Api) -> ApiResult<Vec<Value>> {
        let body = self
            .device_request(api, Method::GET, "/api/v1/devices")
            .await?;
        let mut hosts = Vec::new();
        for item in body["items"].as_array().ok_or(INVALID)? {
            if item["role"] != "host"
                || !item["deviceId"].as_str().is_some_and(valid_id)
                || !item["platform"].is_string()
                || !item["name"].is_string()
                || item["membershipId"].as_str().is_none_or(str::is_empty)
            {
                continue;
            }
            hosts.push(json!({
                "deviceId":item["deviceId"], "membershipId":item["membershipId"], "name":item["name"],
                "platform":item["platform"], "online":item["online"].as_bool(),
                "clientVersion":item["clientVersion"].as_str(), "harnessVersion":item["harnessVersion"].as_str(),
                "lastSeenAt":item["lastSeenAt"].as_u64().filter(|v| *v > 0),
            }));
        }
        // Directory rows may be cached. Resolve each current membership while
        // retaining list-only servers and bounding simultaneous requests.
        let access = self.access();
        Ok(stream::iter(hosts)
            .map(|mut row| async move {
                let id = row["deviceId"].as_str().unwrap();
                match api.descriptor(access, id, &row["membershipId"]).await {
                    Ok(info) => {
                        if let Ok(online) = api.online(access, id, &info).await {
                            row["online"] = json!(online);
                        }
                        for field in ["clientVersion", "harnessVersion"] {
                            if info[field].is_string() {
                                row[field] = info[field].clone();
                            }
                        }
                        if info["lastSeenAt"].as_u64().is_some_and(|v| v > 0) {
                            row["lastSeenAt"] = info["lastSeenAt"].clone();
                        }
                    }
                    Err("HOST_OFFLINE") => row["online"] = json!(false),
                    Err("PEER_UNAVAILABLE" | "DEVICE_NOT_FOUND" | "DEVICE_REVOKED") => return None,
                    Err("NOT_FOUND") if row["online"].is_null() => {
                        row["online"] = json!(api.presence(access, id).await.ok());
                    }
                    Err(_) => (),
                }
                Some(row)
            })
            .buffered(6)
            .filter_map(std::future::ready)
            .collect()
            .await)
    }

    // Read the raw directory. A failed descriptor or presence lookup can hide a
    // visible row from list(), so the rendered list cannot prove deletion.
    async fn membership_present(
        &mut self,
        api: &Api,
        id: &str,
        membership: &Value,
    ) -> ApiResult<bool> {
        let body = self
            .device_request(api, Method::GET, "/api/v1/devices")
            .await?;
        for row in body["items"].as_array().ok_or(INVALID)? {
            if row["deviceId"].as_str().ok_or(INVALID)? == id {
                if row["role"] != "host" || row["membershipId"] != *membership {
                    return Err("PEER_UNAVAILABLE");
                }
                return Ok(true);
            }
        }
        if !body["nextCursor"].is_null() {
            return Err(INVALID);
        }
        Ok(false)
    }

    pub async fn remove_host(&mut self, api: &Api, id: &str, membership: &Value) -> ApiResult<()> {
        self.rotate(api, false).await?;
        match api.descriptor(self.access(), id, membership).await {
            Ok(_) => (),
            Err("HOST_OFFLINE" | "NOT_FOUND" | "DEVICE_REVOKED" | "DEVICE_NOT_FOUND") => {
                match self.membership_present(api, id, membership).await {
                    Ok(false) => return Ok(()),
                    Ok(true) => (),
                    Err(_) => return Err("REMOVE_FAILED"),
                }
            }
            Err(_) => return Err("REMOVE_FAILED"),
        }
        let token = self
            .account_token
            .as_deref()
            .ok_or("REMOVE_LOGIN_REQUIRED")?;
        match api
            .request(
                Method::DELETE,
                &format!("/api/v1/account/devices/{id}"),
                Some(token),
                None,
            )
            .await
        {
            Ok(body) if body.is_null() || body["status"] == "revoked" => Ok(()),
            Err("AUTH_INVALID") => Err("REMOVE_LOGIN_REQUIRED"),
            Err("RATE_LIMITED") => Err("RATE_LIMITED"),
            // A server can commit the revocation and lose the response. Read
            // once with the client grant and never replay the account DELETE.
            _ => match self.membership_present(api, id, membership).await {
                Ok(false) => Ok(()),
                Ok(true) => Err("REMOVE_FAILED"),
                Err(_) => Err("REMOVE_UNCONFIRMED"),
            },
        }
    }
}
