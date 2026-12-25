//! DSH Remote uses a separate server, identity and account, even when DSH is offline.
//! Adapted from dsh-go da15c4d8, packages/dsh_remote (DSH Remote contributors, MIT).
mod api;
mod device;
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
    hosts: Vec<Value>,
    generation: u64,
    pending: Option<(&'static str, AbortHandle)>,
    error: Option<&'static str>,
}

impl Drop for RemoteAccountState {
    fn drop(&mut self) {
        if let Ok(mut state) = self.0.lock() {
            state.retire();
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
            "serverUrl": self.server(), "signedIn":profile.is_some(),
            "account": profile.map(|p| &p.0), "deviceId":profile.map(|p| &p.1), "provider":profile.map(|p| &p.2),
            "providers":self.providers.iter().map(|p| json!({"id":p.id,"displayName":p.name})).collect::<Vec<_>>(),
            "hosts":self.hosts, "needs2fa":self.challenge.is_some(), "waitingForBrowser":self.browser.is_some(),
            "busy":self.pending.as_ref().map(|p| p.0), "error":self.error,
        })
    }

    fn retire(&mut self) {
        self.generation += 1;
        if let Some((_, handle)) = self.pending.take() {
            handle.abort();
        }
        self.challenge = None;
        self.browser = None;
        self.error = None;
    }

    fn clear_account(&mut self) {
        self.profile = None;
        self.device = None;
        self.hosts.clear();
    }
}

enum Operation {
    Providers,
    Login(Value),
    Verify(Value),
    Browser(Provider),
    Logout(Device),
    Refresh(Device),
}

impl DshNshService {
    pub(super) async fn remote_account(&self, action: &str, params: Value) -> Result<Value> {
        let shared = &self.remote_account.0;
        let mut state = shared.lock().unwrap();
        if state.device.as_ref().is_some_and(Device::expired) && action != "remote/accountLogout" {
            state.clear_account();
            state.error = Some("SESSION_EXPIRED");
        }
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
        let worker = Worker {
            shared: shared.clone(),
            generation: state.generation,
            server: state.server().into(),
        };
        let task = tokio::spawn(async move {
            let result = worker.run(operation).await;
            worker.commit(|state| {
                state.browser = None;
                state.pending = None;
                state.error = result.err();
                if state.device.is_none() {
                    state.clear_account();
                }
            });
        });
        state.pending = Some((kind, task.abort_handle()));
        Ok(state.snapshot())
    }
}

struct Worker {
    shared: Arc<Mutex<State>>,
    generation: u64,
    server: String,
}

impl Worker {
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
                return device.revoke(&api).await.map_err(|_| "REVOKE_FAILED");
            }
            Operation::Refresh(device) => device,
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
                Device::register(&api, &login, "password".into()).await?
            }
            Operation::Verify(body) => {
                let login = api
                    .request(Method::POST, "/api/v1/auth/2fa/verify", None, Some(body))
                    .await?;
                self.commit(|state| state.challenge = None);
                Device::register(&api, &login, "password".into()).await?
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
        let rows = device.list(&api).await;
        if matches!(rows, Err("AUTH_INVALID" | "DEVICE_REVOKED")) {
            return Err("SESSION_EXPIRED");
        }
        self.commit(|state| state.device = Some(device));
        let hosts = rows?;
        self.commit(|state| state.hosts = hosts);
        Ok(())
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
