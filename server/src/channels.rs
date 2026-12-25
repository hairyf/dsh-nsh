use crate::types::{ChannelProtocol, ChannelTestResult, ModelChannel};
use anyhow::{Result, anyhow, bail};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::time::Instant;

#[derive(Debug, Clone)]
pub struct CanonicalMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone)]
pub struct CanonicalChatRequest {
    pub model: String,
    pub system: Option<String>,
    pub messages: Vec<CanonicalMessage>,
    pub max_tokens: u64,
    pub temperature: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct CanonicalChatResponse {
    pub id: String,
    pub model: String,
    pub text: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
}

pub fn parse_inbound_request(
    protocol: &ChannelProtocol,
    body: &Value,
    _path_model: Option<&str>,
) -> Result<CanonicalChatRequest> {
    match protocol {
        ChannelProtocol::AnthropicMessages => {
            let model = body
                .get("model")
                .and_then(Value::as_str)
                .unwrap_or("claude-sonnet-4-5")
                .to_owned();
            let system = body.get("system").and_then(Value::as_str).map(str::to_owned);
            let max_tokens = body.get("max_tokens").and_then(Value::as_u64).unwrap_or(4096);
            let temperature = body.get("temperature").and_then(Value::as_f64);
            let mut messages = Vec::new();
            if let Some(arr) = body.get("messages").and_then(Value::as_array) {
                for m in arr {
                    let role = m.get("role").and_then(Value::as_str).unwrap_or("user").to_owned();
                    let content = flatten_content(m.get("content"));
                    messages.push(CanonicalMessage { role, content });
                }
            }
            Ok(CanonicalChatRequest {
                model,
                system,
                messages,
                max_tokens,
                temperature,
            })
        }
        ChannelProtocol::OpenaiChat => {
            let model = body
                .get("model")
                .and_then(Value::as_str)
                .unwrap_or("deepseek-chat")
                .to_owned();
            let max_tokens = body
                .get("max_completion_tokens")
                .or_else(|| body.get("max_tokens"))
                .and_then(Value::as_u64)
                .unwrap_or(4096);
            let temperature = body.get("temperature").and_then(Value::as_f64);
            let mut system = None;
            let mut messages = Vec::new();
            if let Some(arr) = body.get("messages").and_then(Value::as_array) {
                for m in arr {
                    let role = m.get("role").and_then(Value::as_str).unwrap_or("user");
                    let content = flatten_content(m.get("content"));
                    if role == "system" {
                        system = Some(content);
                    } else {
                        messages.push(CanonicalMessage {
                            role: role.to_owned(),
                            content,
                        });
                    }
                }
            }
            Ok(CanonicalChatRequest {
                model,
                system,
                messages,
                max_tokens,
                temperature,
            })
        }
        ChannelProtocol::OpenaiResponses => {
            let model = body
                .get("model")
                .and_then(Value::as_str)
                .unwrap_or("gpt-5.4")
                .to_owned();
            let system = body
                .get("instructions")
                .and_then(Value::as_str)
                .map(str::to_owned);
            let max_tokens = body
                .get("max_output_tokens")
                .and_then(Value::as_u64)
                .unwrap_or(4096);
            let temperature = body.get("temperature").and_then(Value::as_f64);
            let mut messages = Vec::new();
            match body.get("input") {
                Some(Value::String(s)) => messages.push(CanonicalMessage {
                    role: "user".to_owned(),
                    content: s.clone(),
                }),
                Some(Value::Array(arr)) => {
                    for item in arr {
                        let role = item
                            .get("role")
                            .and_then(Value::as_str)
                            .unwrap_or("user")
                            .to_owned();
                        let content = flatten_content(item.get("content"));
                        messages.push(CanonicalMessage { role, content });
                    }
                }
                _ => {}
            }
            Ok(CanonicalChatRequest {
                model,
                system,
                messages,
                max_tokens,
                temperature,
            })
        }
    }
}

pub fn encode_outbound_request(
    protocol: &ChannelProtocol,
    req: &CanonicalChatRequest,
) -> Value {
    match protocol {
        ChannelProtocol::AnthropicMessages => {
            let msgs: Vec<Value> = req
                .messages
                .iter()
                .map(|m| json!({ "role": m.role, "content": m.content }))
                .collect();
            let mut out = json!({
                "model": req.model,
                "max_tokens": req.max_tokens,
                "messages": msgs
            });
            if let Some(sys) = &req.system {
                out["system"] = Value::String(sys.clone());
            }
            if let Some(t) = req.temperature {
                out["temperature"] = json!(t);
            }
            out
        }
        ChannelProtocol::OpenaiChat => {
            let mut msgs = Vec::new();
            if let Some(sys) = &req.system {
                msgs.push(json!({ "role": "system", "content": sys }));
            }
            for m in &req.messages {
                msgs.push(json!({ "role": m.role, "content": m.content }));
            }
            let mut out = json!({
                "model": req.model,
                "max_tokens": req.max_tokens,
                "messages": msgs
            });
            if let Some(t) = req.temperature {
                out["temperature"] = json!(t);
            }
            out
        }
        ChannelProtocol::OpenaiResponses => {
            let input: Vec<Value> = req
                .messages
                .iter()
                .map(|m| json!({ "role": m.role, "content": [{ "type": "input_text", "text": m.content }] }))
                .collect();
            let mut out = json!({
                "model": req.model,
                "max_output_tokens": req.max_tokens,
                "input": input
            });
            if let Some(sys) = &req.system {
                out["instructions"] = Value::String(sys.clone());
            }
            out
        }
    }
}

pub fn parse_outbound_response(
    protocol: &ChannelProtocol,
    body: &Value,
    fallback_model: &str,
) -> CanonicalChatResponse {
    let id = body
        .get("id")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .unwrap_or_else(|| format!("msg_{}", uuid::Uuid::new_v4()));
    let model = body
        .get("model")
        .and_then(Value::as_str)
        .unwrap_or(fallback_model)
        .to_owned();

    match protocol {
        ChannelProtocol::AnthropicMessages => {
            let text = flatten_content(body.get("content"));
            let input_tokens = body.pointer("/usage/input_tokens").and_then(Value::as_u64).unwrap_or(0);
            let output_tokens = body.pointer("/usage/output_tokens").and_then(Value::as_u64).unwrap_or(0);
            CanonicalChatResponse { id, model, text, input_tokens, output_tokens }
        }
        ChannelProtocol::OpenaiChat => {
            let text = body
                .pointer("/choices/0/message/content")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned();
            let input_tokens = body.pointer("/usage/prompt_tokens").and_then(Value::as_u64).unwrap_or(0);
            let output_tokens = body.pointer("/usage/completion_tokens").and_then(Value::as_u64).unwrap_or(0);
            CanonicalChatResponse { id, model, text, input_tokens, output_tokens }
        }
        ChannelProtocol::OpenaiResponses => {
            let text = body
                .get("output_text")
                .and_then(Value::as_str)
                .map(str::to_owned)
                .or_else(|| {
                    body.pointer("/output/0/content/0/text")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
                .unwrap_or_default();
            let input_tokens = body.pointer("/usage/input_tokens").and_then(Value::as_u64).unwrap_or(0);
            let output_tokens = body.pointer("/usage/output_tokens").and_then(Value::as_u64).unwrap_or(0);
            CanonicalChatResponse { id, model, text, input_tokens, output_tokens }
        }
    }
}

pub fn encode_inbound_response(
    protocol: &ChannelProtocol,
    resp: &CanonicalChatResponse,
) -> Value {
    match protocol {
        ChannelProtocol::AnthropicMessages => json!({
            "id": resp.id,
            "type": "message",
            "role": "assistant",
            "model": resp.model,
            "content": [{ "type": "text", "text": resp.text }],
            "stop_reason": "end_turn",
            "usage": {
                "input_tokens": resp.input_tokens,
                "output_tokens": resp.output_tokens
            }
        }),
        ChannelProtocol::OpenaiChat => json!({
            "id": resp.id,
            "object": "chat.completion",
            "model": resp.model,
            "choices": [{
                "index": 0,
                "message": { "role": "assistant", "content": resp.text },
                "finish_reason": "stop"
            }],
            "usage": {
                "prompt_tokens": resp.input_tokens,
                "completion_tokens": resp.output_tokens,
                "total_tokens": resp.input_tokens + resp.output_tokens
            }
        }),
        ChannelProtocol::OpenaiResponses => json!({
            "id": resp.id,
            "object": "response",
            "model": resp.model,
            "output_text": resp.text,
            "output": [{
                "type": "message",
                "role": "assistant",
                "content": [{ "type": "output_text", "text": resp.text }]
            }],
            "usage": {
                "input_tokens": resp.input_tokens,
                "output_tokens": resp.output_tokens
            }
        }),
    }
}

pub async fn forward_with_fallback(
    inbound_protocol: &ChannelProtocol,
    channel: &ModelChannel,
    all_channels: &[ModelChannel],
    body: &Value,
    path_model: Option<&str>,
) -> Result<Value> {
    let mut canonical = parse_inbound_request(inbound_protocol, body, path_model)?;
    let mut chain = vec![channel];
    for fid in &channel.fallback_ids {
        if let Some(fb) = all_channels.iter().find(|c| c.id == *fid && c.enabled) {
            chain.push(fb);
        }
    }

    let client = reqwest::Client::new();
    let mut last_err = anyhow!("no enabled channel in route");
    for target in chain {
        if let Some(mapped) = target.slots.get(&canonical.model).or_else(|| target.slots.get("default"))
            && !mapped.is_empty()
        {
            canonical.model = mapped.clone();
        }
        let outbound_body = encode_outbound_request(&target.protocol, &canonical);
        let endpoint = outbound_endpoint(&target.base_url, &target.protocol, &canonical.model);

        let mut req = client.post(&endpoint).json(&outbound_body);
        if let Some(key) = target.api_key.as_deref()
            && !key.is_empty()
        {
            match target.protocol {
                ChannelProtocol::AnthropicMessages => {
                    req = req
                        .header("x-api-key", key)
                        .header("anthropic-version", "2023-06-01");
                }
                _ => {
                    req = req.bearer_auth(key);
                }
            }
        }
        for (k, v) in &target.headers {
            req = req.header(k, v);
        }

        match req.send().await {
            Ok(resp) if resp.status().is_success() => {
                let raw: Value = resp.json().await?;
                let parsed = parse_outbound_response(&target.protocol, &raw, &canonical.model);
                return Ok(encode_inbound_response(inbound_protocol, &parsed));
            }
            Ok(resp) => {
                let code = resp.status();
                let text = resp.text().await.unwrap_or_default();
                last_err = anyhow!("upstream {} returned {code}: {text}", target.name);
            }
            Err(err) => {
                last_err = err.into();
            }
        }
    }
    Err(last_err)
}

pub async fn test_channel(channel: &ModelChannel) -> ChannelTestResult {
    let start = Instant::now();
    let client = reqwest::Client::new();
    let base = channel.base_url.trim_end_matches('/');
    let url = format!("{base}/models");
    let mut req = client.get(&url);
    if let Some(key) = channel.api_key.as_deref()
        && !key.is_empty()
    {
        match channel.protocol {
            ChannelProtocol::AnthropicMessages => {
                req = req
                    .header("x-api-key", key)
                    .header("anthropic-version", "2023-06-01");
            }
            _ => {
                req = req.bearer_auth(key);
            }
        }
    }

    match req.send().await {
        Ok(resp) => {
            let status = resp.status();
            let latency_ms = start.elapsed().as_millis() as u64;
            if !status.is_success() {
                let err = resp.text().await.unwrap_or_default();
                return ChannelTestResult {
                    ok: false,
                    latency_ms,
                    status_code: Some(status.as_u16()),
                    discovered_models: Vec::new(),
                    error: Some(err.chars().take(240).collect()),
                };
            }
            let body: Value = resp.json().await.unwrap_or(Value::Null);
            let models = extract_model_ids(&body);
            ChannelTestResult {
                ok: true,
                latency_ms,
                status_code: Some(status.as_u16()),
                discovered_models: models,
                error: None,
            }
        }
        Err(err) => ChannelTestResult {
            ok: false,
            latency_ms: start.elapsed().as_millis() as u64,
            status_code: None,
            discovered_models: Vec::new(),
            error: Some(err.to_string()),
        },
    }
}

pub fn build_agent_env_for_channel(
    server_base: &str,
    channel: &ModelChannel,
) -> BTreeMap<String, String> {
    let mut env = channel.extra_env.clone();
    let gw_root = format!("{}/gateway/{}", server_base.trim_end_matches('/'), channel.id);
    if channel.transport == "gateway" {
        env.insert("ANTHROPIC_BASE_URL".to_owned(), gw_root.clone());
        env.insert("OPENAI_BASE_URL".to_owned(), format!("{gw_root}/v1"));
        env.insert("ANTHROPIC_API_KEY".to_owned(), "dsh-nsh-gateway".to_owned());
        env.insert("OPENAI_API_KEY".to_owned(), "dsh-nsh-gateway".to_owned());
    } else {
        env.insert("OPENAI_BASE_URL".to_owned(), channel.base_url.clone());
        env.insert("ANTHROPIC_BASE_URL".to_owned(), channel.base_url.clone());
        if let Some(key) = &channel.api_key {
            env.insert("OPENAI_API_KEY".to_owned(), key.clone());
            env.insert("ANTHROPIC_API_KEY".to_owned(), key.clone());
        }
    }
    env
}

fn outbound_endpoint(base_url: &str, protocol: &ChannelProtocol, _model: &str) -> String {
    let clean = base_url.trim_end_matches('/');
    match protocol {
        ChannelProtocol::AnthropicMessages => format!("{clean}/v1/messages"),
        ChannelProtocol::OpenaiChat => {
            if clean.ends_with("/v1") {
                format!("{clean}/chat/completions")
            } else {
                format!("{clean}/v1/chat/completions")
            }
        }
        ChannelProtocol::OpenaiResponses => {
            if clean.ends_with("/v1") {
                format!("{clean}/responses")
            } else {
                format!("{clean}/v1/responses")
            }
        }
    }
}

fn flatten_content(val: Option<&Value>) -> String {
    match val {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|p| p.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn extract_model_ids(body: &Value) -> Vec<String> {
    if let Some(arr) = body.get("data").and_then(Value::as_array) {
        return arr
            .iter()
            .filter_map(|m| m.get("id").and_then(Value::as_str).map(str::to_owned))
            .collect();
    }
    if let Some(arr) = body.get("models").and_then(Value::as_array) {
        return arr
            .iter()
            .filter_map(|m| {
                m.get("name")
                    .or_else(|| m.get("id"))
                    .and_then(Value::as_str)
                    .map(|s| s.trim_start_matches("models/").to_owned())
            })
            .collect();
    }
    Vec::new()
}

pub fn validate_channel_url(url: &str) -> Result<()> {
    let parsed = url::Url::parse(url)?;
    if !matches!(parsed.scheme(), "http" | "https") {
        bail!("channel base URL must use http or https");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_between_supported_protocols() {
        let anthropic_in = json!({
            "model": "claude-sonnet-4-5",
            "system": "Be brief.",
            "max_tokens": 512,
            "messages": [{ "role": "user", "content": "Hello" }]
        });
        let canon = parse_inbound_request(&ChannelProtocol::AnthropicMessages, &anthropic_in, None)
            .unwrap();
        assert_eq!(canon.system.as_deref(), Some("Be brief."));
        assert_eq!(canon.messages[0].content, "Hello");

        let openai_req = encode_outbound_request(&ChannelProtocol::OpenaiChat, &canon);
        assert_eq!(openai_req["messages"][0]["role"], "system");
        assert_eq!(openai_req["messages"][1]["content"], "Hello");

        let responses_req = encode_outbound_request(&ChannelProtocol::OpenaiResponses, &canon);
        assert_eq!(responses_req["input"][0]["content"][0]["text"], "Hello");

        let openai_resp = json!({
            "id": "chatcmpl-1",
            "model": "deepseek-chat",
            "choices": [{ "message": { "content": "Hi there" } }],
            "usage": { "prompt_tokens": 10, "completion_tokens": 5 }
        });
        let canon_resp =
            parse_outbound_response(&ChannelProtocol::OpenaiChat, &openai_resp, "deepseek-chat");
        let anthropic_out =
            encode_inbound_response(&ChannelProtocol::AnthropicMessages, &canon_resp);
        assert_eq!(anthropic_out["content"][0]["text"], "Hi there");
        assert_eq!(anthropic_out["usage"]["output_tokens"], 5);
    }
}
