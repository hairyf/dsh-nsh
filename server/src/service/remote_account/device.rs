// DSH Remote contributors (MIT): device registration and rotating device credentials.
use super::{ApiResult, INVALID, api::Api};
use crate::types::now_ms;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::Method;
use ring::{
    agreement::{EphemeralPrivateKey, X25519},
    rand::SystemRandom,
};
use serde::Deserialize;
use serde_json::{Value, json};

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
    _identity: EphemeralPrivateKey,
    tokens: Tokens,
}

impl Device {
    pub async fn register(api: &Api, login: &Value, provider: String) -> ApiResult<Self> {
        let token = login["token"]
            .as_str()
            .filter(|v| v.len() >= 16)
            .ok_or(INVALID)?;
        let account = login["account"]
            .as_str()
            .filter(|v| !v.is_empty())
            .ok_or(INVALID)?;
        for attempt in 0..2 {
            let id = uuid::Uuid::now_v7().to_string();
            let identity = EphemeralPrivateKey::generate(&X25519, &SystemRandom::new())
                .map_err(|_| "IDENTITY_FAILED")?;
            let public = identity
                .compute_public_key()
                .map_err(|_| "IDENTITY_FAILED")?;
            let descriptor = json!({"v":1,"device":{
                "deviceId": id, "name":"DSH NSH", "role":"client", "platform": std::env::consts::OS,
                "identityKey": URL_SAFE_NO_PAD.encode(public.as_ref()), "clientVersion":env!("CARGO_PKG_VERSION")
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
                _identity: identity,
                tokens: Tokens::parse(result?)?,
            });
        }
        unreachable!()
    }

    pub fn expired(&self) -> bool {
        self.tokens.refresh_token_expires_at <= now_ms() + 30_000
    }

    async fn rotate(&mut self, api: &Api, force: bool) -> ApiResult<()> {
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
