use super::{DshConnection, DshNshService, require_str};
use anyhow::{Result, anyhow, bail, ensure};
use futures_util::{FutureExt, future::BoxFuture};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use tokio::task::JoinHandle;
use tokio::time::{Duration, sleep, timeout};
use url::Url;
use uuid::Uuid;

fn callback_origin(base: &str) -> Result<String> {
    let url = Url::parse(base)?;
    ensure!(
        url.scheme() == "http"
            && crate::runtime::is_loopback_url(&url)
            && url.port().is_some_and(|p| p != 0)
            && url.username().is_empty()
            && url.password().is_none()
            && url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none(),
        "account: local DSH callback unavailable"
    );
    Ok(url.origin().ascii_serialization())
}

// Preserve decimal precision; never forward extra fields from the account service.
fn balance(raw: &Value) -> Result<Value> {
    if raw.is_null() { return Ok(Value::Null); }
    if raw["status"] != "ready" { return Ok(json!({"status":"failed"})); }
    let wallets = |key: &str| -> Result<Vec<Value>> {
        let rows = raw[key].as_array().ok_or_else(|| anyhow!("account: invalid wallets"))?;
        rows.iter().map(|row| {
            let currency = row["currency"].as_str().unwrap_or_default();
            let amount = row["balance"].as_str().unwrap_or_default();
            ensure!(matches!(currency, "CNY" | "USD") && amount.len() <= 128
                && !amount.starts_with('+') && amount.bytes().all(|b| matches!(b, b'0'..=b'9' | b'.' | b'+' | b'-' | b'e' | b'E'))
                && amount.parse::<f64>().is_ok(), "account: invalid wallet");
            Ok(json!({"currency":currency,"balance":amount}))
        }).collect()
    };
    Ok(json!({"status":"ready","value":wallets("value")?,"bonusWallets":wallets("bonusWallets")?}))
}

fn client(p: &Value) -> Result<Value> {
    let tz = p["timezoneOffsetSeconds"]
        .as_i64()
        .ok_or_else(|| anyhow!("account: missing timezone"))?;
    Ok(
        json!({"version":crate::VERSION, "locale":require_str(p,"locale")?, "timezoneOffsetSeconds":tz}),
    )
}

// The Host validates its Platform origin. Only forward the matching browser page, never
// an arbitrary URL, a raw error body or fields from the Host's credential record.
fn authorization(view: &Value) -> Option<String> {
    let origin = Url::parse(
        view["links"]["usageUrl"]
            .as_str()
            .unwrap_or("https://platform.deepseek.com"),
    )
    .ok()?;
    let url = Url::parse(view["attempt"]["authorizeUrl"].as_str()?).ok()?;
    (url.scheme() == "https"
        && url.origin() == origin.origin()
        && url.path() == "/dsh/authorize"
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none())
    .then(|| url.to_string())
}

fn account_view(raw: &Value) -> Result<Value> {
    let v = match raw["type"].as_str() {
        Some("snapshot" | "credentials-changed") => &raw["state"],
        _ => raw,
    };
    ensure!(
        matches!(
            v["status"].as_str(),
            Some("credential-stored" | "signed-out")
        ),
        "account: invalid state"
    );
    let mut state = json!({"status":v["status"], "attempt":null});
    let a = &v["attempt"];
    if a.is_null() {
        return Ok(state);
    }
    let phase = require_str(a, "phase")?;
    ensure!(
        matches!(
            phase.as_str(),
            "initializing"
                | "waiting-browser"
                | "exchanging"
                | "committing"
                | "succeeded"
                | "cancelled"
                | "expired"
                | "failed"
        ),
        "account: invalid login phase"
    );
    let mut attempt = json!({"id":require_str(a,"id")?, "phase":phase});
    if let Some(expires) = a["expiresAt"].as_u64() {
        attempt["expiresAt"] = expires.into();
    }
    if matches!(
        a["errorCode"].as_str(),
        Some("network" | "no-response" | "protocol" | "expired" | "storage")
    ) {
        attempt["errorCode"] = a["errorCode"].clone();
    }
    if phase == "waiting-browser"
        && v["status"] == "signed-out"
        && let Some(url) = authorization(v)
    {
        attempt["authorizeUrl"] = Value::String(url);
    }
    state["attempt"] = attempt;
    Ok(state)
}

fn profile(v: &Value) -> Value {
    if v.is_null() {
        return Value::Null;
    }
    if v["status"] != "ready" || !v["value"].is_object() {
        return json!({"status":"failed"});
    }
    let text = |key: &str| {
        v["value"][key]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    let mut result = json!({"status":"ready","value":{"name":text("name"),"contact":text("contact")}});
    if let Some(url) = text("avatarUrl").and_then(|s| Url::parse(s).ok())
        && url.scheme() == "https"
        && url.username().is_empty() && url.password().is_none() && url.port().is_none()
        && url.domain().is_some()
    {
        result["value"]["avatarUrl"] = url.as_str().into();
    }
    result
}

async fn rpc(conn: &DshConnection, method: &str, args: Value) -> Result<Value> {
    timeout(Duration::from_secs(15), conn.rpc_call(method, args))
        .await
        .map_err(|_| anyhow!("{method}: time limit exceeded"))?
        .map_err(|_| anyhow!("{method}: Host request failed"))
}

#[derive(Default)]
struct Snapshot {
    revision: u64,
    credentials_revision: u64,
    state: Value,
    profile: Value,
    problem: Option<&'static str>,
}

impl Snapshot {
    fn replace(&mut self, state: Value, problem: Option<&'static str>) {
        self.state = state;
        self.problem = problem;
        self.profile = Value::Null;
        self.revision += 1;
    }
}

struct Watch {
    subscriptions: HashSet<String>,
    data: Arc<Mutex<Snapshot>>,
    task: JoinHandle<()>,
}
impl Drop for Watch {
    fn drop(&mut self) {
        self.task.abort();
    }
}

// Sharing one subscription also covers the desktop and compact drawers during a resize.
#[derive(Default)]
pub(super) struct AccountFeed(Mutex<Option<Watch>>);

impl AccountFeed {
    pub(super) fn clear(&self) {
        self.0.lock().unwrap().take();
    }

    fn unwatch(&self, id: &str) {
        let mut slot = self.0.lock().unwrap();
        if let Some(watch) = slot.as_mut() {
            watch.subscriptions.remove(id);
            if watch.subscriptions.is_empty() {
                slot.take();
            }
        }
    }

    fn read(&self, conn: DshConnection, p: &Value) -> Result<Value> {
        let mut slot = self.0.lock().unwrap();
        let subscriber = p["subscription"].as_str();
        let id = subscriber
            .map(str::to_owned)
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        if slot.is_none() || p["refresh"] == true {
            let metadata = client(p)?;
            let mut initial = Snapshot::default();
            let subscriptions = slot
                .take()
                .map(|mut w| {
                    let previous = w.data.lock().unwrap();
                    initial.revision = previous.revision + 1;
                    initial.credentials_revision = previous.credentials_revision;
                    std::mem::take(&mut w.subscriptions)
                })
                .unwrap_or_default();
            let data = Arc::new(Mutex::new(initial));
            let task = tokio::spawn(observe(conn, metadata, data.clone()));
            *slot = Some(Watch {
                subscriptions,
                data,
                task,
            });
        }
        let watch = slot.as_mut().unwrap();
        watch.subscriptions.insert(id.clone());
        let snapshot = watch.data.lock().unwrap();
        Ok(
            json!({"subscription":id,"revision":snapshot.revision,"state":snapshot.state,
            "credentialsRevision":snapshot.credentials_revision,
            "profile":snapshot.profile,"problem":snapshot.problem}),
        )
    }
}

async fn observe(conn: DshConnection, metadata: Value, data: Arc<Mutex<Snapshot>>) {
    let mut retry = 1;
    loop {
        let problem = match subscribe(&conn, &metadata, &data, &mut retry).await {
            Ok(()) => "unsupported",
            Err(_) => "disconnected",
        };
        data.lock().unwrap().replace(Value::Null, Some(problem));
        if problem == "unsupported" {
            return;
        }
        sleep(Duration::from_secs(retry)).await;
        retry = (retry * 2).min(30);
    }
}

async fn subscribe(
    conn: &DshConnection,
    metadata: &Value,
    data: &Mutex<Snapshot>,
    retry: &mut u64,
) -> Result<()> {
    let (tx, mut rx) = timeout(Duration::from_secs(15), conn.open_mux()).await??;
    let open = |endpoint: &str| -> Result<String> {
        let id = Uuid::new_v4().to_string();
        tx.send(json!({"type":"open","streamId":id,"endpoint":endpoint,"payload":{"args":{}}}))?;
        Ok(id)
    };
    let events = open("$events")?;
    let mut watch = None;
    let mut received = false;
    let mut query: Option<BoxFuture<'_, Result<Value>>> = None;
    loop {
        // Dropping the previous read whenever an account snapshot arrives prevents a
        // delayed profile from crossing an identity change or restoring a signed-out name.
        let frame = tokio::select! {
            biased;
            frame = async { if received { Ok(rx.recv().await) } else { timeout(Duration::from_secs(15), rx.recv()).await } } => frame?,
            value = async { query.as_mut().unwrap().await }, if query.is_some() => {
                query = None;
                let mut snapshot = data.lock().unwrap();
                snapshot.profile = match value {Ok(v) => profile(&v), Err(_) => json!({"status":"failed"})};
                snapshot.revision += 1;
                continue;
            }
        };
        let frame = frame.ok_or_else(|| anyhow!("account: watch ended"))?;
        if frame.stream_id == events {
            ensure!(frame.kind == "item", "account: Host events ended");
            if watch.is_none() {
                ensure!(
                    frame.value.unwrap_or_default()["type"] == "ready",
                    "account: missing Host ready"
                );
                watch = Some(open("account/watch")?);
            }
            continue;
        }
        if watch.as_ref() != Some(&frame.stream_id) {
            continue;
        }
        if frame.kind != "item" {
            if frame.error.unwrap_or_default()["code"] == "gateway/invocation-unavailable" {
                return Ok(());
            }
            bail!("account: stream ended");
        }
        let update = frame.value.unwrap_or_default();
        let state = account_view(&update)?;
        received = true;
        *retry = 1;
        query = (state["status"] == "credential-stored")
            .then(|| rpc(conn, "account/getProfile", json!({"client":metadata})).boxed());
        let mut snapshot = data.lock().unwrap();
        if update["type"] == "credentials-changed" {
            snapshot.credentials_revision += 1;
        }
        snapshot.replace(state, None);
    }
}

impl DshNshService {
    pub(super) async fn account(&self, action: &str, params: Value) -> Result<Value> {
        if action == "account/unwatch" {
            self.account_feed
                .unwatch(&require_str(&params, "subscription")?);
            return Ok(json!({"ok":true}));
        }
        let conn = self.host_connection().await?;
        let args = match action {
            "account/watch" => return self.account_feed.read(conn, &params),
            "account/getState" => json!({}),
            "account/startSignIn" => {
                json!({"client":client(&params)?,"callbackOrigin":callback_origin(&conn.base_url)?,"loginSource":"web"})
            }
            "account/cancelSignIn" => json!({"attemptId":require_str(&params,"attemptId")?}),
            "account/signOut" => json!({"client":client(&params)?}),
            "account/hasRunningAccountTasks" => {
                let value = rpc(&conn, action, json!({})).await?;
                ensure!(value.is_boolean(), "account: invalid task status");
                return Ok(value);
            }
            "account/getBalance" => {
                return balance(&rpc(&conn, action, json!({"client":client(&params)?})).await?);
            }
            "account/getProfile" => {
                return Ok(profile(
                    &rpc(&conn, action, json!({"client":client(&params)?})).await?,
                ));
            }
            "account/initializeDefaultModel" => {
                rpc(&conn, "models/initializeDefaultModel", json!({})).await?;
                return Ok(json!({"ok":true}));
            }
            _ => bail!("account: unknown action"),
        };
        account_view(&rpc(&conn, action, args).await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn callback_uses_only_the_local_host_origin() {
        assert_eq!(
            callback_origin("http://127.0.0.1:9000/").unwrap(),
            "http://127.0.0.1:9000"
        );
        assert_eq!(
            callback_origin("http://[::1]:9000").unwrap(),
            "http://[::1]:9000"
        );
        for bad in [
            "http://localhost",
            "https://localhost:444",
            "http://localhost:0",
            "http://test.invalid:9000",
            "http://localhost:9000/application",
            "http://localhost:9000/?extra=1",
        ] {
            assert!(callback_origin(bad).is_err());
        }
        assert_eq!(
            client(&json!({"locale":"zh-CN","timezoneOffsetSeconds":28800,"version":"untrusted"}))
                .unwrap(),
            json!({"locale":"zh-CN","timezoneOffsetSeconds":28800,"version":crate::VERSION})
        );
    }

    #[test]
    fn account_watch_forwards_only_named_display_fields() {
        let link = "https://platform.test/dsh/authorize?example=1";
        let mut raw = json!({"status":"signed-out", "private":"ignored", "links":{"usageUrl":"https://platform.test/usage"},
            "attempt":{"id":"synthetic","phase":"waiting-browser","authorizeUrl":link,"expiresAt":42,"internal":"ignored"}});
        let safe = json!({"status":"signed-out","attempt":{"id":"synthetic","phase":"waiting-browser","authorizeUrl":link,"expiresAt":42}});
        assert_eq!(account_view(&raw).unwrap(), safe);
        for kind in ["snapshot", "credentials-changed"] {
            assert_eq!(
                account_view(&json!({"type":kind,"state":raw})).unwrap(),
                safe
            );
        }
        for bad in [
            "http://platform.test/dsh/authorize",
            "https://outside.test/dsh/authorize",
            "https://platform.test/other",
            "https://platform.test/dsh/authorize#unexpected",
        ] {
            raw["attempt"]["authorizeUrl"] = json!(bad);
            assert!(
                account_view(&raw).unwrap()["attempt"]
                    .get("authorizeUrl")
                    .is_none()
            );
        }
        raw["attempt"]["authorizeUrl"] = json!(link);
        raw["attempt"]["phase"] = json!("expired");
        assert!(
            account_view(&raw).unwrap()["attempt"]
                .get("authorizeUrl")
                .is_none()
        );
        assert!(account_view(&json!({"type":"snapshot","state":{}})).is_err());
    }

    #[test]
    fn profile_projection_drops_stale_or_private_details() {
        let picture = "https://cdn.deepseek.com/avatar/a.jpg";
        assert_eq!(profile(&json!({"status":"ready","value":{"avatarUrl":picture}}))["value"]["avatarUrl"], picture);
        for url in ["file:///tmp/local", "https://user:pass@example.org/pic", "http://example.org", "https://127.0.0.1/admin"] {
            assert!(profile(&json!({"status":"ready","value":{"avatarUrl":url}}))["value"].get("avatarUrl").is_none());
        }
        assert_eq!(profile(&Value::Null), Value::Null);
        assert_eq!(
            profile(&json!({"status":"failed","value":{"name":"stale"}})),
            json!({"status":"failed"})
        );
        assert_eq!(
            profile(
                &json!({"status":"ready","value":{"name":" Sample ","contact":"***","id":"not-shown"}})
            ),
            json!({"status":"ready","value":{"name":"Sample","contact":"***"}})
        );
        let mut snapshot = Snapshot {
            profile: json!({"name":"stale"}),
            ..Snapshot::default()
        };
        snapshot.replace(json!({"status":"signed-out"}), None);
        assert_eq!(snapshot.profile, Value::Null);
    }

    #[tokio::test]
    async fn local_host_owns_authorization_and_named_cancellation() {
        use axum::{
            Json, Router,
            routing::{get, post},
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let app = Router::new()
            .route("/", get(|| async { (axum::http::StatusCode::SEE_OTHER, [("set-cookie", "dsh-auth-test=local; Path=/")], "") }))
            .route("/api/{*method}", post({
                let origin=origin.clone();
                move |axum::extract::Path(method): axum::extract::Path<String>, Json(req): Json<Value>| async move {
                    assert_eq!(req["method"],method);
                    let args=&req["payload"]["args"];
                    let metadata=json!({"locale":"en","timezoneOffsetSeconds":0,"version":crate::VERSION});
                    let value=match method.as_str(){
                        "account/startSignIn"=>{
                            assert_eq!(args,&json!({"client":metadata,"callbackOrigin":origin,"loginSource":"web"}));
                            json!({"status":"signed-out","attempt":{"phase":"initializing","id":"example"}})
                        }
                        "account/cancelSignIn"=>{
                            assert_eq!(args,&json!({"attemptId":"example"}));
                            json!({"status":"signed-out","attempt":{"phase":"cancelled","id":"example"}})
                        }
                        "account/hasRunningAccountTasks"=>{assert_eq!(args,&json!({}));json!(true)}
                        "account/signOut"=>{
                            assert_eq!(args,&json!({"client":metadata}));
                            json!({"status":"signed-out","attempt":null})
                        }
                        "models/initializeDefaultModel"=>{assert_eq!(args,&json!({}));Value::Null}
                        _=>panic!("unexpected method"),
                    };
                    Json(json!({"rpcId":req["rpcId"],"result":{"ok":true,"value":value}}))
                }
            }));
        let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let temp = tempfile::tempdir().unwrap();
        let service = DshNshService::new(temp.path().to_owned(), "test".into(), 4820).unwrap();
        *service.connection.write().await = Some(
            DshConnection::connect(&origin, "fixture", true)
                .await
                .unwrap(),
        );
        let params = json!({"locale":"en","timezoneOffsetSeconds":0,"callbackOrigin":"https://untrusted.invalid"});
        let start = service
            .account("account/startSignIn", params.clone())
            .await
            .unwrap();
        assert_eq!(start["attempt"]["phase"], "initializing");
        let end = service
            .account(
                "account/cancelSignIn",
                json!({"attemptId":start["attempt"]["id"]}),
            )
            .await
            .unwrap();
        assert_eq!(end["attempt"]["phase"], "cancelled");
        assert_eq!(
            service
                .account("account/hasRunningAccountTasks", json!({}))
                .await
                .unwrap(),
            true
        );
        assert_eq!(
            service.account("account/signOut", params).await.unwrap()["status"],
            "signed-out"
        );
        assert_eq!(
            service
                .account("account/initializeDefaultModel", json!({}))
                .await
                .unwrap(),
            json!({"ok":true})
        );
        handle.abort();
    }
}
