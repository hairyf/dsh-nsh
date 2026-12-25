use super::DshNshService;
use crate::remote::gateway::{command, state};
use anyhow::{Result, anyhow, bail, ensure};
use reqwest::{Client, Request, Url, redirect::Policy};
use serde::Deserialize;
use serde_json::Value;
use std::{path::PathBuf, time::Duration};

const GATEWAY: &str = "/dsh-go/v1/gateway";
const UNAVAILABLE: &str = "gateway/unavailable: start the local dsh-go-agent-host and retry";

/// The running agent host publishes this descriptor in its own data directory.
/// No URL, auth header or filesystem path can be supplied via the UI/HTTP RPC.
struct Instance {
    url: Url,
    token: String,
}

fn data_dir(managed: PathBuf, selected: Option<std::ffi::OsString>) -> Result<PathBuf> {
    match selected {
        Some(value) if value == "off" => bail!("gateway/unavailable: discovery disabled"),
        Some(value) => {
            let dir = PathBuf::from(value);
            ensure!(
                dir.is_absolute(),
                "gateway/unavailable: expected absolute agent host directory"
            );
            Ok(dir)
        }
        // Never switch to a different running host on failure. An existing
        // dsh-go installation can be selected explicitly with its --data path.
        None => Ok(managed),
    }
}

impl Instance {
    async fn discover(dir: PathBuf) -> Result<Self> {
        #[derive(Deserialize)]
        struct Descriptor {
            url: String,
            token: String,
        }
        let bytes = tokio::fs::read(dir.join("host.json"))
            .await
            .map_err(|_| anyhow!(UNAVAILABLE))?;
        let descriptor: Descriptor =
            serde_json::from_slice(&bytes).map_err(|_| anyhow!(UNAVAILABLE))?;
        let host = Self {
            url: Url::parse(&descriptor.url).map_err(|_| anyhow!(UNAVAILABLE))?,
            token: descriptor.token,
        };
        ensure!(
            host.url.scheme() == "http"
                && matches!(host.url.host_str(), Some("127.0.0.1" | "[::1]"))
                && host.url.port().is_some_and(|p| p != 0)
                && host.url.username().is_empty()
                && host.url.password().is_none()
                && host.url.path() == "/"
                && host.url.query().is_none()
                && host.url.fragment().is_none()
                && !host.token.is_empty(),
            UNAVAILABLE
        );
        Ok(host)
    }

    fn request(&self, client: &Client, path: &str, body: Option<&Value>) -> Result<Request> {
        let mut url = self.url.clone();
        url.set_path(path);
        let request = match body {
            Some(data) => client.post(url).json(data).timeout(Duration::from_secs(30)),
            None => client
                .get(url)
                .timeout(Duration::from_secs(if path == "/" { 3 } else { 20 })),
        };
        request
            .bearer_auth(&self.token)
            .build()
            .map_err(|_| anyhow!(UNAVAILABLE))
    }
}

// A gateway error can contain text from a remote relay. Never echo a transport
// body, a pairing link or the original request into the UI's error log.
fn answer(status: u16, data: Value) -> Result<Value> {
    if status == 200 {
        return Ok(data);
    }
    if status == 503 {
        bail!(UNAVAILABLE);
    }
    let code = data["error"]["code"].as_str().unwrap_or_default();
    let message = data["error"]["message"]
        .as_str()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if status == 502
        && ["unauthorized", "relay-auth", "relay token", "invalid token"]
            .iter()
            .any(|&needle| message.contains(needle))
    {
        bail!("gateway/relay-auth: relay authentication failed");
    }
    let code = match code {
        "bad-link" | "bad-request" | "not-found" | "unauthorized" | "relay-auth"
        | "relay-error" | "timeout" | "closed" | "busy" | "unreachable" | "version" | "unknown"
        | "expired" => code,
        _ => "refused",
    };
    bail!("gateway/{code}: agent host HTTP {status}")
}

async fn send(client: &Client, request: Request) -> Result<Value> {
    let mut response = client
        .execute(request)
        .await
        .map_err(|_| anyhow!(UNAVAILABLE))?;
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| anyhow!(UNAVAILABLE))? {
        ensure!(
            bytes.len() + chunk.len() <= 1024 * 1024,
            "gateway/protocol: response too large"
        );
        bytes.extend_from_slice(&chunk);
    }
    let data = serde_json::from_slice(&bytes).map_err(|_| anyhow!(UNAVAILABLE))?;
    answer(status, data)
}

async fn exchange<F, Fut>(
    host: &Instance,
    client: &Client,
    body: Option<Value>,
    mut execute: F,
) -> Result<Value>
where
    F: FnMut(Request) -> Fut,
    Fut: std::future::Future<Output = Result<Value>>,
{
    // Like agent-host/lib/instance.js, verify the running host before mutating it:
    // host.json may survive a crash or an upgrade and its port may have changed.
    let identity = execute(host.request(client, "/", None)?).await?;
    ensure!(identity["name"] == "dsh-go-agent-host", UNAVAILABLE);
    let mut reply = execute(host.request(client, GATEWAY, body.as_ref())?).await?;
    // An older host can acknowledge a mutation without including its state.
    // Read it once; never repeat a POST on a dropped or ambiguous response.
    if body.is_some() && reply.get("id").is_none() {
        reply = execute(host.request(client, GATEWAY, None)?).await?;
    }
    state(reply)
}

impl DshNshService {
    pub(super) fn agent_host_dir(&self) -> PathBuf {
        self.store.root().join("agent-host")
    }

    pub(super) async fn gateway(&self, action: &str, params: Value) -> Result<Value> {
        let body = command(action, &params)?;
        let dir = data_dir(
            self.agent_host_dir(),
            std::env::var_os("DSH_NSH_AGENT_HOST_DIR"),
        )?;
        let host = Instance::discover(dir).await?;
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .build()?;
        exchange(&host, &client, body, |req| send(&client, req)).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::future::ready;

    #[test]
    fn discovery_never_falls_back_to_another_host() {
        let dir = tempfile::tempdir().unwrap();
        let managed = dir.path().join("agent-host");
        let external = dir.path().join("agents");
        assert_eq!(data_dir(managed.clone(), None).unwrap(), managed);
        assert_eq!(
            data_dir(managed.clone(), Some(external.clone().into_os_string())).unwrap(),
            external
        );
        assert!(data_dir(managed.clone(), Some("off".into())).is_err());
        assert!(data_dir(managed, Some("relative".into())).is_err());
    }

    #[tokio::test]
    async fn discovery_requires_a_local_agent_host_descriptor() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("host.json");
        assert!(Instance::discover(dir.path().to_owned()).await.is_err());
        for url in [
            "https://example.invalid:1234",
            "http://127.0.0.1:1234/?token=bad",
            "http://127.0.0.1:1234/path",
            "http://0.0.0.0:1234",
            "http://user@127.0.0.1:1234",
        ] {
            std::fs::write(&path, json!({"url":url,"token":"local-only"}).to_string()).unwrap();
            assert!(Instance::discover(dir.path().to_owned()).await.is_err());
        }
        for url in ["http://127.0.0.1:1234", "http://[::1]:1234"] {
            std::fs::write(
                &path,
                json!({"v":1,"url":url,"token":"local-only"}).to_string(),
            )
            .unwrap();
            assert!(Instance::discover(dir.path().to_owned()).await.is_ok());
        }
    }

    // No sockets, listeners or real host discovery: inspect the actual reqwest requests in memory.
    fn fixture() -> (Instance, Client) {
        let host = Instance {
            url: Url::parse("http://127.0.0.1:1234").unwrap(),
            token: "local-only".into(),
        };
        (host, Client::builder().no_proxy().build().unwrap())
    }

    #[tokio::test]
    async fn mutation_ack_reads_back_state_without_reposting() {
        let (host, client) = fixture();
        let body = command("remote/gatewayForget", &json!({"id":"phone"})).unwrap();
        let mut step = 0;
        let result = exchange(&host, &client, body, |request| {
            step += 1;
            assert_eq!(request.headers()["authorization"], "Bearer local-only");
            assert!(request.url().query().is_none());
            assert_eq!(request.url().path(), if step == 1 { "/" } else { GATEWAY });
            assert_eq!(
                request.method().as_str(),
                if step == 2 { "POST" } else { "GET" }
            );
            ready(Ok(match step {
                1 => json!({"name":"dsh-go-agent-host"}),
                2 => {
                    let payload = request.body().unwrap().as_bytes().unwrap();
                    assert_eq!(
                        serde_json::from_slice::<Value>(payload).unwrap(),
                        json!({"action":"remove","id":"phone"})
                    );
                    json!({"ok":true})
                }
                3 => json!({"id":"pc","name":"Host","listening":false,"devices":[]}),
                _ => unreachable!(),
            }))
        })
        .await
        .unwrap();
        assert_eq!(step, 3);
        assert_eq!(result["devices"], json!([]));
        assert!(result["pairing"].is_null());
    }

    #[tokio::test]
    async fn wrong_identity_or_refusal_never_retries_or_echoes_secrets() {
        let (host, client) = fixture();
        for valid in [false, true] {
            let mut calls = 0;
            let body = command("remote/gatewayPair", &json!({})).unwrap();
            let error = exchange(&host, &client, body, |_| {
                calls += 1;
                ready(match calls {
                    1 => Ok(json!({"name":if valid { "dsh-go-agent-host" } else { "other" }})),
                    2 if valid => answer(
                        502,
                        json!({"error":{"code":"relay-auth","message":"private-data"}}),
                    ),
                    _ => unreachable!(),
                })
            })
            .await
            .unwrap_err()
            .to_string();
            assert_eq!(calls, if valid { 2 } else { 1 });
            assert!(error.starts_with(if valid {
                "gateway/relay-auth"
            } else {
                "gateway/unavailable"
            }));
            assert!(!error.contains("private-data"));
        }
    }
}
