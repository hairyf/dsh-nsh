//! DSH Remote uses a separate server, identity and account, even when DSH is offline.
//! Adapted from dsh-go da15c4d8, packages/dsh_remote (DSH Remote contributors, MIT).
mod api;
mod device;
mod plugin_stream;
mod relay;
#[cfg(test)]
mod tests;

use super::DshNshService;
use crate::types::now_ms;
use anyhow::{Result, bail};
use api::{Api, DEFAULT_SERVER, Provider, origin};
use device::Device;
use reqwest::Method;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::task::AbortHandle;

type ApiResult<T> = std::result::Result<T, &'static str>;
const INVALID: &str = "INVALID_MESSAGE";

#[derive(Default)]
pub(super) struct RemoteAccountState(Arc<Mutex<State>>);

#[derive(Default)]
struct State {
    server: Option<String>,
    providers: Vec<Provider>,
    challenge: Option<String>,
    browser: Option<String>,
    device: Option<Device>,
    profile: Option<(String, String, String)>,
    host_name: Option<String>,
    retired_host: Option<(String, &'static str)>,
    hosting: bool,
    online: bool,
    maintenance: Option<AbortHandle>,
    relay: Option<AbortHandle>,
    refreshed: Arc<tokio::sync::Notify>,
    hosts: Vec<Value>,
    removed_host: Option<(String, Value)>,
    generation: u64,
    pending: Option<(&'static str, AbortHandle)>,
    error: Option<&'static str>,
}

impl RemoteAccountState {
    // During rotation the worker owns the only valid credential pair. A tap
    // racing that refresh must neither report a logout nor lose a sign-out.
    async fn ready(&self) -> std::sync::MutexGuard<'_, State> {
        loop {
            let refreshed = {
                let state = self.0.lock().unwrap();
                if !matches!(state.pending, Some(("refresh" | "remove", _))) {
                    return state;
                }
                state.refreshed.clone().notified_owned()
            };
            refreshed.await;
        }
    }
}

impl Drop for RemoteAccountState {
    fn drop(&mut self) {
        if let Ok(mut state) = self.0.lock() {
            state.retire();
            state.clear_account();
        }
    }
}

impl State {
    fn server(&self) -> &str {
        self.server.as_deref().unwrap_or(DEFAULT_SERVER)
    }

    fn snapshot(&self) -> Value {
        let profile = self.profile.as_ref();
        json!({
            "serverUrl": self.server(), "signedIn":profile.is_some(), "hosting":self.hosting,"online":self.online,
            "hostError":self.retired_host.as_ref().map(|(_, reason)| reason),
            "account": profile.map(|p| &p.0), "deviceId":profile.map(|p| &p.1), "provider":profile.map(|p| &p.2),
            "providers":self.providers.iter().map(|p| json!({"id":p.id,"displayName":p.name})).collect::<Vec<_>>(),
            "hosts":self.hosts, "needs2fa":self.challenge.is_some(), "waitingForBrowser":self.browser.is_some(),
            "busy":self.pending.as_ref().map(|p| p.0), "error":self.error,
        })
    }

    fn retire(&mut self) {
        self.generation += 1;
        self.refreshed.notify_waiters();
        if let Some((_, handle)) = self.pending.take() {
            handle.abort();
        }
        self.challenge = None;
        self.browser = None;
        self.error = None;
    }

    fn clear_account(&mut self) {
        if let Some(relay) = self.relay.take() {
            relay.abort();
        }
        if let Some(task) = self.maintenance.take() {
            task.abort();
        }
        self.hosting = false;
        self.online = false;
        self.host_name = None;
        self.retired_host = None;
        self.profile = None;
        self.device = None;
        self.hosts.clear();
        self.removed_host = None;
    }
}

enum Operation {
    Providers,
    Login(Value),
    Verify(Value),
    Browser(Provider),
    Logout(Device),
    Refresh(Device),
    Remove(Device, String, Value),
}

impl DshNshService {
    pub(super) async fn remote_account(&self, action: &str, params: Value) -> Result<Value> {
        if action == "remote/accountConnect" {
            return Box::pin(self.connect_account(&params, None)).await;
        }
        if action == "remote/accountRemoveHost" {
            let _guard = self.lifecycle.lock().await;
            let id = params["deviceId"].as_str().unwrap_or_default();
            let computer = format!("remote-{id}");
            let started = self.account_action(action, params).await?;
            if started["busy"] != "remove" {
                return Ok(started);
            }
            let result = self.remote_account.ready().await.snapshot();
            if result["error"].is_null()
                && self
                    .active_gateway
                    .lock()
                    .unwrap()
                    .as_ref()
                    .is_some_and(|t| t.computer_id == computer)
            {
                // Local cleanup cannot undo a confirmed server revocation.
                let _ = self.disconnect_gateway_locked().await;
            }
            return Ok(result);
        }
        self.account_action(action, params).await
    }

    async fn account_action(&self, action: &str, params: Value) -> Result<Value> {
        let _logout = if action == "remote/accountLogout" {
            let guard = self.lifecycle.lock().await;
            if self
                .active_gateway
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|t| t.computer_id.starts_with("remote-"))
            {
                self.disconnect_gateway_locked().await?;
            }
            Some(guard)
        } else {
            None
        };
        let host = if matches!(action, "remote/accountLogin" | "remote/accountOAuth")
            && params["host"] == true
        {
            let state = self.start_gateway().await?;
            Some(state["name"].as_str().unwrap_or("DSH NSH").to_owned())
        } else {
            None
        };
        let shared = &self.remote_account.0;
        let mut state = if matches!(action, "remote/accountLogout" | "remote/accountRemoveHost") {
            self.remote_account.ready().await
        } else {
            shared.lock().unwrap()
        };
        match action {
            "remote/accountStatus" => return Ok(state.snapshot()),
            "remote/accountOpen" => {
                let Some(url) = state.browser.as_ref() else {
                    bail!("LOGIN_EXPIRED");
                };
                return Ok(json!({"loginUrl":url}));
            }
            "remote/accountCancel"
                if state.profile.is_none() && !matches!(state.pending, Some(("logout", _))) =>
            {
                state.retire();
                return Ok(state.snapshot());
            }
            _ => (),
        }
        // A single worker owns this server's credentials until it commits them.
        // In particular, polling status never starts a second token rotation.
        if matches!(state.pending, Some(("providers", _)))
            && matches!(action, "remote/accountSetServer" | "remote/accountLogin")
        {
            state.retire();
        }
        if state.pending.is_some() {
            return Ok(state.snapshot());
        }
        state.error = None;
        if matches!(
            action,
            "remote/accountSetServer"
                | "remote/accountProviders"
                | "remote/accountLogin"
                | "remote/accountOAuth"
        ) {
            if state.profile.is_some() {
                bail!("SIGN_OUT_FIRST");
            }
            let Ok(server) = origin(params["serverUrl"].as_str().unwrap_or(state.server())) else {
                state.error = Some("INVALID_SERVER");
                return Ok(state.snapshot());
            };
            if server != state.server() {
                state.retire();
                state.providers.clear();
                state.server = Some(server);
            }
        }
        let (kind, operation) = match action {
            "remote/accountSetServer" | "remote/accountProviders" => {
                state.providers.clear();
                ("providers", Operation::Providers)
            }
            "remote/accountLogin" => {
                state.host_name = host;
                let email = params["email"].as_str().unwrap_or_default().trim();
                let password = params["password"].as_str().unwrap_or_default();
                if email.is_empty() || password.is_empty() {
                    bail!("LOGIN_REQUIRED");
                }
                state.challenge = None;
                (
                    "login",
                    Operation::Login(json!({"email":email,"password":password})),
                )
            }
            "remote/accountVerify" => {
                let Some(challenge) = state.challenge.as_ref() else {
                    bail!("LOGIN_EXPIRED");
                };
                let code = params["code"].as_str().unwrap_or_default().trim();
                if code.is_empty() {
                    bail!("CODE_REQUIRED");
                }
                (
                    "verify",
                    Operation::Verify(json!({"challenge":challenge,"code":code})),
                )
            }
            "remote/accountOAuth" => {
                state.host_name = host;
                let Some(provider) = state
                    .providers
                    .iter()
                    .find(|p| params["providerId"] == p.id)
                    .cloned()
                else {
                    bail!("OAUTH_PROVIDER_UNAVAILABLE");
                };
                state.challenge = None;
                ("oauth", Operation::Browser(provider))
            }
            "remote/accountRefresh" => {
                let Some(device) = state.device.take() else {
                    bail!("SIGN_IN_FIRST");
                };
                ("refresh", Operation::Refresh(device))
            }
            "remote/accountRemoveHost" => {
                let id = params["deviceId"].as_str().unwrap_or_default();
                let membership = &params["membershipId"];
                if state
                    .removed_host
                    .as_ref()
                    .is_some_and(|(removed, member)| removed == id && member == membership)
                {
                    return Ok(state.snapshot());
                }
                let eligible = device::valid_id(id)
                    && state.device.as_ref().is_some_and(|client| {
                        client.id != id && client.host.as_ref().is_none_or(|host| host.id != id)
                    })
                    && state
                        .hosts
                        .iter()
                        .any(|row| row["deviceId"] == id && row["membershipId"] == *membership);
                if !eligible {
                    state.error = Some("REMOVE_FAILED");
                    return Ok(state.snapshot());
                }
                (
                    "remove",
                    Operation::Remove(
                        state.device.take().unwrap(),
                        id.to_owned(),
                        membership.clone(),
                    ),
                )
            }
            "remote/accountLogout" => {
                state.retire();
                let device = state.device.take();
                state.clear_account();
                let Some(device) = device else {
                    return Ok(state.snapshot());
                };
                ("logout", Operation::Logout(device))
            }
            _ => bail!("Unknown DSH Remote account action"),
        };
        state.generation += 1;
        if let Some(handle) = state.maintenance.take() {
            handle.abort();
        }
        let worker = Worker {
            shared: shared.clone(),
            generation: state.generation,
            server: state.server().into(),
            root: self.store.root().to_owned(),
            host_name: state.host_name.clone(),
            gateway: self.gateway_process.clone(),
        };
        let task = tokio::spawn(worker.maintain(operation));
        state.maintenance = Some(task.abort_handle());
        state.pending = Some((kind, task.abort_handle()));
        Ok(state.snapshot())
    }
}

struct Worker {
    shared: Arc<Mutex<State>>,
    generation: u64,
    server: String,
    root: std::path::PathBuf,
    host_name: Option<String>,
    gateway: super::gateway_runtime::GatewayProcess,
}

impl Worker {
    async fn maintain(self, mut operation: Operation) {
        loop {
            let result = self.run(operation).await;
            let delay = {
                let mut state = self.shared.lock().unwrap();
                if state.generation != self.generation {
                    return;
                }
                state.browser = None;
                state.pending = None;
                state.refreshed.notify_waiters();
                state.error = result.err();
                if state.device.is_none() {
                    if state.challenge.is_none() {
                        state.clear_account();
                    }
                    return;
                }
                if state.hosting && !state.online && result.is_ok() {
                    3
                } else {
                    20
                }
            };
            tokio::time::sleep(Duration::from_secs(delay)).await;
            let mut state = self.shared.lock().unwrap();
            if state.generation != self.generation {
                return;
            }
            let Some(device) = state.device.take() else {
                return;
            };
            operation = Operation::Refresh(device);
            state.pending = state.maintenance.clone().map(|handle| ("refresh", handle));
        }
    }

    fn commit(&self, change: impl FnOnce(&mut State)) {
        let mut state = self.shared.lock().unwrap();
        if state.generation == self.generation {
            change(&mut state);
        }
    }

    async fn run(&self, operation: Operation) -> ApiResult<()> {
        let api = Api::new(self.server.clone())?;
        let mut device = match operation {
            Operation::Providers => {
                let providers = api.providers().await?;
                self.commit(|state| state.providers = providers);
                return Ok(());
            }
            Operation::Logout(device) => {
                if device.host.is_some() {
                    self.gateway
                        .send(json!({"account":null}))
                        .await
                        .map_err(|_| "REVOKE_FAILED")?;
                }
                return device.revoke(&api).await.map_err(|_| "REVOKE_FAILED");
            }
            Operation::Refresh(device) => device,
            Operation::Remove(mut device, id, membership) => {
                let result = device.remove_host(&api, &id, &membership).await;
                self.commit(|state| {
                    if result.is_ok() {
                        state.hosts.retain(|row| {
                            row["deviceId"] != id || row["membershipId"] != membership
                        });
                        state.removed_host = Some((id, membership));
                    }
                    state.device = Some(device);
                });
                return result;
            }
            Operation::Login(body) => {
                let login = api
                    .request(Method::POST, "/api/v1/auth/login", None, Some(body))
                    .await?;
                let challenge = ["challenge", "challengeToken"]
                    .iter()
                    .find_map(|k| login[*k].as_str().filter(|s| !s.is_empty()));
                if (login["token"].as_str().is_none_or(str::is_empty) && challenge.is_some())
                    || login["requires2fa"] == true
                    || login["needs2fa"] == true
                    || login["twoFactorRequired"] == true
                    || login["status"] == "2fa_required"
                {
                    let challenge = challenge.ok_or(INVALID)?.to_owned();
                    self.commit(|state| state.challenge = Some(challenge));
                    return Ok(());
                }
                Device::register(&api, &login, "password".into(), self).await?
            }
            Operation::Verify(body) => {
                let login = api
                    .request(Method::POST, "/api/v1/auth/2fa/verify", None, Some(body))
                    .await?;
                self.commit(|state| state.challenge = None);
                Device::register(&api, &login, "password".into(), self).await?
            }
            Operation::Browser(provider) => self.browser_login(&api, provider).await?,
        };
        self.commit(|state| {
            state.profile = Some((
                device.account.clone(),
                device.id.clone(),
                device.provider.clone(),
            ));
            if let Some((kind, _)) = &mut state.pending {
                *kind = "refresh";
            }
        });
        let result = self.refresh(&api, &mut device).await;
        if matches!(
            result,
            Err("AUTH_INVALID" | "DEVICE_REVOKED" | "DEVICE_NOT_FOUND")
        ) {
            if device.host.is_some() {
                let _ = self.gateway.send(json!({"account":null})).await;
            }
            return Err("SESSION_EXPIRED");
        }
        self.commit(|state| state.device = Some(device));
        result
    }

    async fn publish(&self, api: &Api, host: &mut Device) -> ApiResult<()> {
        host.rotate(api, false).await?;
        let gateway = match api.host_gateway(host.access()).await {
            Err("AUTH_INVALID") => {
                // A stale bearer may be recoverable. Never enroll or replace
                // the host identity outside an explicit account sign-in.
                host.rotate(api, true).await?;
                api.host_gateway(host.access()).await?
            }
            result => result?,
        };
        let config = json!({"server":gateway,"deviceId":host.id,"clientVersion":device::VERSION,
            "privateKey":host.key.private_key,"accessToken":host.access()});
        self.gateway
            .send(json!({"account":config}))
            .await
            .map_err(|_| "GATEWAY_FAILED")
    }

    async fn refresh(&self, api: &Api, device: &mut Device) -> ApiResult<()> {
        // Directory access belongs to the client. Publishing this computer
        // can fail independently and must never suppress the other computers.
        let mut host = device.host.take();
        let (rows, published) = tokio::join!(device.list(api), async {
            match host.as_mut() {
                Some(host) => self.publish(api, host).await,
                None => Ok(()),
            }
        });
        let retired = match published {
            Err("DEVICE_REVOKED" | "DEVICE_NOT_FOUND") => Some("HOST_REVOKED"),
            Err("AUTH_INVALID") => Some("HOST_LOGIN_REQUIRED"),
            _ => None,
        };
        if let Some(reason) = retired
            && let Some(removed) = host.take()
        {
            // The client grant remains usable, including for sign-out. Drop
            // the host grant now so neither refresh nor logout reuses it.
            let _ = self.gateway.send(json!({"account":null})).await;
            self.commit(|state| {
                state.retired_host = Some((removed.id, reason));
                state.hosting = false;
                state.online = false;
            });
        }
        device.host = host;
        let mut rows = rows?;
        if let Some(host) = device.host.as_ref().map(|h| h.id.clone()) {
            let mut online = rows
                .iter()
                .any(|r| r["deviceId"] == host && r["online"] == true);
            if published.is_ok() && !online && !self.shared.lock().unwrap().online {
                for _ in 0..4 {
                    tokio::time::sleep(Duration::from_millis(250)).await;
                    if api.presence(device.access(), &host).await == Ok(true) {
                        online = true;
                        break;
                    }
                }
            }
            rows.retain(|r| r["deviceId"] != host);
            self.commit(|state| {
                state.hosting = true;
                state.online = online;
            });
        }
        self.commit(|state| {
            if let Some((id, _)) = &state.retired_host {
                rows.retain(|row| row["deviceId"] != *id);
            }
            if state.removed_host.as_ref().is_some_and(|(id, membership)| {
                rows.iter()
                    .any(|row| row["deviceId"] == *id && row["membershipId"] == *membership)
            }) {
                state.removed_host = None;
            }
            state.hosts = rows;
        });
        match published {
            Ok(()) => Ok(()),
            Err(_) if retired.is_some() => Ok(()),
            Err("RATE_LIMITED") => Err("RATE_LIMITED"),
            Err("PEER_UNAVAILABLE") => Err("HOST_ACCESS_DENIED"),
            Err("INVALID_MESSAGE") => Err("INVALID_MESSAGE"),
            Err(_) => Err("GATEWAY_FAILED"),
        }
    }

    async fn browser_login(&self, api: &Api, provider: Provider) -> ApiResult<Device> {
        let login = api.start(&provider).await?;
        self.commit(|state| state.browser = Some(login.url));
        while now_ms() < login.expires {
            match api.request(Method::GET, &login.poll, None, None).await {
                Ok(body) => match body["status"].as_str() {
                    Some("complete") => {
                        self.commit(|state| state.browser = None);
                        let token = body["token"]
                            .as_str()
                            .filter(|s| s.len() >= 16)
                            .ok_or(INVALID)?;
                        let me = api
                            .request(Method::GET, "/api/v1/auth/me", Some(token), None)
                            .await?;
                        return Device::register(
                            api,
                            &json!({"account":me["account"],"token":token}),
                            provider.id,
                            self,
                        )
                        .await;
                    }
                    Some("pending") => (),
                    Some("expired") => break,
                    _ => return Err(INVALID),
                },
                Err("RATE_LIMITED" | "CONNECTION_FAILED") => (),
                Err(reason) => return Err(reason),
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
        Err("LOGIN_EXPIRED")
    }
}
