use std::time::Duration;

use anyhow::{Result, anyhow, bail, ensure};
use reqwest::{
    Client, Request, Url,
    header::{HeaderMap, HeaderName, HeaderValue},
    redirect::Policy,
};
use serde_json::{Value, json};

const MAX_BODY: usize = 64 * 1024;
const PROMPT: &str = "Reply only with OK.";

pub(super) async fn test(profile: &Value, model: &str, key: Option<&str>) -> Result<()> {
    let client = Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| anyhow!("无法初始化连接测试"))?;
    let api = profile["api"].as_str().unwrap_or_default();
    let request = build_request(&client, api, profile, model.trim(), key)?;
    let mut response = client.execute(request).await.map_err(network_error)?;
    let status = response.status();
    ensure!(
        status.is_success(),
        "模型测试失败（HTTP {}）",
        status.as_u16()
    );
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        ensure!(chunk.len() <= MAX_BODY - body.len(), "模型测试响应过大");
        body.extend_from_slice(&chunk);
    }
    let reply: Value =
        serde_json::from_slice(&body).map_err(|_| anyhow!("模型测试未返回有效 JSON"))?;
    ensure!(
        valid_reply(api, &reply),
        "未收到有效的模型响应，请检查接口和模型配置"
    );
    Ok(())
}

// Never surface reqwest errors (which may contain URLs) or upstream error bodies.
fn network_error(error: reqwest::Error) -> anyhow::Error {
    if error.is_timeout() {
        anyhow!("模型连接测试超时")
    } else {
        anyhow!("模型请求失败，请检查服务地址和网络")
    }
}

fn build_request(
    client: &Client,
    api: &str,
    profile: &Value,
    model: &str,
    key: Option<&str>,
) -> Result<Request> {
    ensure!(!model.is_empty(), "请选择测试模型");
    let base = profile["baseURL"].as_str().unwrap_or_default().trim();
    let mut url = Url::parse(base).map_err(|_| anyhow!("服务地址无效"))?;
    ensure!(
        matches!(url.scheme(), "http" | "https")
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none(),
        "服务地址无效"
    );
    let mut headers = HeaderMap::new();
    if !profile["headers"].is_null() {
        let custom = profile["headers"]
            .as_object()
            .ok_or_else(|| anyhow!("请求头无效"))?;
        ensure!(custom.len() <= 64, "请求头过多");
        for (name, value) in custom {
            let name =
                HeaderName::from_bytes(name.as_bytes()).map_err(|_| anyhow!("请求头名称无效"))?;
            ensure!(
                !matches!(
                    name.as_str(),
                    "host"
                        | "content-length"
                        | "transfer-encoding"
                        | "connection"
                        | "upgrade"
                        | "proxy-authorization"
                ),
                "不支持此请求头"
            );
            let value = value.as_str().ok_or_else(|| anyhow!("请求头无效"))?;
            headers.insert(name, sensitive(value)?);
        }
    }
    let path = url.path().trim_end_matches('/');
    let root = path.is_empty();
    let versioned = path.ends_with("/v1");
    let mut segments = url
        .path_segments_mut()
        .map_err(|_| anyhow!("服务地址无效"))?;
    segments.pop_if_empty();
    let messages = json!([{"role":"user", "content":PROMPT}]);
    let (auth, body) = match api {
        "openai-completions" | "openai-responses" => {
            if root {
                segments.push("v1");
            }
            let body = if api == "openai-responses" {
                segments.push("responses");
                json!({"model":model,"input":PROMPT,"max_output_tokens":16,"store":false})
            } else {
                segments.extend(["chat", "completions"]);
                json!({"model":model,"messages":messages,"max_completion_tokens":16})
            };
            ("authorization", body)
        }
        "anthropic-messages" => {
            if !versioned {
                segments.push("v1");
            }
            segments.push("messages");
            headers
                .entry("anthropic-version")
                .or_insert(HeaderValue::from_static("2023-06-01"));
            (
                "x-api-key",
                json!({"model":model,"messages":messages,"max_tokens":16}),
            )
        }
        "google-generative-ai" => {
            let id = model.strip_prefix("models/").unwrap_or(model);
            ensure!(
                !id.is_empty()
                    && id
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c)),
                "Google 模型名称无效"
            );
            if root {
                segments.push("v1beta");
            }
            segments
                .push("models")
                .push(&format!("{id}:generateContent"));
            (
                "x-goog-api-key",
                json!({"contents":[{"role":"user","parts":[{"text":PROMPT}]}],"generationConfig":{"maxOutputTokens":16}}),
            )
        }
        _ => bail!("暂不支持此接口的连接测试"),
    };
    drop(segments);
    if let Some(key) = key.map(str::trim).filter(|s| !s.is_empty()) {
        let value = if auth == "authorization" {
            sensitive(&format!("Bearer {key}"))?
        } else {
            sensitive(key)?
        };
        headers.insert(auth, value);
    }
    client
        .post(url)
        .headers(headers)
        .json(&body)
        .build()
        .map_err(|_| anyhow!("无法构建模型测试请求"))
}

fn sensitive(value: &str) -> Result<HeaderValue> {
    let mut header = HeaderValue::from_str(value).map_err(|_| anyhow!("请求头或密钥无效"))?;
    header.set_sensitive(true);
    Ok(header)
}

fn valid_reply(api: &str, reply: &Value) -> bool {
    if !reply["error"].is_null() {
        return false;
    }
    match api {
        "openai-completions" => reply["choices"][0]["message"].is_object(),
        "openai-responses" => {
            reply["output"].is_array()
                && matches!(reply["status"].as_str(), Some("completed" | "incomplete"))
        }
        "anthropic-messages" => reply["type"] == "message" && reply["content"].is_array(),
        "google-generative-ai" => {
            reply["candidates"][0]["content"].is_object()
                || reply["candidates"][0]["finishReason"] == "MAX_TOKENS"
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inference_requests_use_protocol_specific_auth_and_paths() {
        let client = Client::new();
        for (api, base, path, name, value, input) in [
            (
                "openai-completions",
                "/v1/",
                "/v1/chat/completions",
                "authorization",
                "Bearer dummy",
                "/messages/0/content",
            ),
            (
                "openai-responses",
                "/proxy/v1",
                "/proxy/v1/responses",
                "authorization",
                "Bearer dummy",
                "/input",
            ),
            (
                "anthropic-messages",
                "",
                "/v1/messages",
                "x-api-key",
                "dummy",
                "/messages/0/content",
            ),
            (
                "google-generative-ai",
                "/v1beta",
                "/v1beta/models/demo:generateContent",
                "x-goog-api-key",
                "dummy",
                "/contents/0/parts/0/text",
            ),
        ] {
            let profile = json!({"baseURL":format!("https://example.org{base}"),"headers":{"X-Test":"custom"}});
            let request = build_request(&client, api, &profile, "demo", Some("dummy")).unwrap();
            assert_eq!(request.url().path(), path);
            assert!(request.url().query().is_none());
            assert_eq!(request.headers()[name], value);
            assert!(request.headers()[name].is_sensitive());
            assert_eq!(request.headers()["x-test"], "custom");
            let body: Value =
                serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
            assert_eq!(body.pointer(input).unwrap(), PROMPT);
        }
    }

    #[tokio::test]
    async fn keyless_inference_and_safe_failures() {
        use axum::{
            Router,
            http::{HeaderMap, StatusCode},
            response::Redirect,
            routing::post,
        };
        let app = Router::new()
            .route(
                "/v1/chat/completions",
                post(|headers: HeaderMap| async move {
                    if headers.contains_key("authorization") {
                        return "{}";
                    }
                    r#"{"choices":[{"message":{"content":"OK"}}]}"#
                }),
            )
            .route(
                "/redirect/chat/completions",
                post(|| async { Redirect::temporary("/v1/chat/completions") }),
            )
            .route(
                "/error/chat/completions",
                post(|| async { (StatusCode::UNAUTHORIZED, "private") }),
            )
            .route(
                "/large/chat/completions",
                post(|| async { "x".repeat(MAX_BODY + 1) }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let profile = |path: &str| json!({"api":"openai-completions","baseURL":format!("http://{addr}/{path}?test=private")});
        test(&profile("v1"), "demo", None).await.unwrap();
        for (path, expected) in [("redirect", "307"), ("error", "401"), ("large", "过大")] {
            let err = test(&profile(path), "demo", None)
                .await
                .unwrap_err()
                .to_string();
            assert!(err.contains(expected));
            assert!(!err.contains("private"));
        }
        server.abort();
    }

    #[test]
    fn rejects_error_envelopes_and_unrelated_json() {
        assert!(!valid_reply(
            "openai-responses",
            &json!({"output":[],"status":"failed"})
        ));
        assert!(!valid_reply(
            "anthropic-messages",
            &json!({"type":"message","content":[],"error":"private"})
        ));
        assert!(!valid_reply("google-generative-ai", &json!({"models":[]})));
    }
}
