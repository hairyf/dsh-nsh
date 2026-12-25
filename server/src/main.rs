use anyhow::Result;
use dsh_nsh_server::http::start_http_server;
use dsh_nsh_server::migrate::{preview_all_migrations, run_migration};
use dsh_nsh_server::service::DshNshService;
use dsh_nsh_server::workspace::run_doctor;
use serde_json::json;
use std::path::PathBuf;
use std::sync::Arc;

#[tokio::main]
async fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("serve");

    let home = PathBuf::from(dsh_nsh_server::default_home());
    let profile = flag_value(&args, "--profile")
        .unwrap_or_else(|| dsh_nsh_server::DEFAULT_PROFILE.to_owned());
    let port: u16 = flag_value(&args, "--port")
        .and_then(|s| s.parse().ok())
        .unwrap_or(dsh_nsh_server::DEFAULT_PORT);
    let safe_mode = args.iter().any(|a| a == "--safe" || a == "--rescue");

    match cmd {
        "serve" => {
            let host = flag_value(&args, "--host").unwrap_or_else(|| "127.0.0.1".to_owned());
            let svc = Arc::new(DshNshService::new(home, profile, port)?);
            let (addr, _handle) = start_http_server(Arc::clone(&svc), &host, port).await?;
            println!(
                "{}",
                json!({
                    "event": "ready",
                    "url": format!("http://{addr}"),
                    "token": svc.auth_token,
                    "profile": svc.runtime.profile(),
                    "safeMode": safe_mode
                })
            );
            if args.iter().any(|a| a == "--auto-dsh") {
                let _ = svc.ensure_dsh_connected(safe_mode).await;
            }
            tokio::signal::ctrl_c().await?;
            let _ = svc.stop_dsh().await;
        }
        "doctor" => {
            let report = run_doctor(&home, &profile);
            println!("{}", serde_json::to_string_pretty(&report)?);
        }
        "safe" => {
            let svc = DshNshService::new(home, profile, port)?;
            let rescue_profile = svc.runtime.ensure_profile_initialized(true)?;
            println!(
                "{}",
                serde_json::to_string_pretty(&json!({
                    "ok": true,
                    "rescueProfile": rescue_profile,
                    "doctor": run_doctor(svc.runtime.dsh_home(), &rescue_profile)
                }))?
            );
        }
        "migrate" => {
            let dry_run = args.iter().any(|a| a == "--dry-run");
            if let Some(src) = args.get(1).filter(|s| !s.starts_with('-')) {
                let res = run_migration(src, &home, dry_run, None)?;
                println!("{}", serde_json::to_string_pretty(&res)?);
            } else {
                let previews = preview_all_migrations();
                println!("{}", serde_json::to_string_pretty(&previews)?);
            }
        }
        "run" | "-p" => {
            let prompt = args
                .iter()
                .skip(1)
                .filter(|a| !a.starts_with('-'))
                .cloned()
                .collect::<Vec<_>>()
                .join(" ");
            let svc = DshNshService::new(home, profile, port)?;
            let backend = if prompt.starts_with('!') { "shell" } else {
                svc.ensure_dsh_connected(safe_mode).await?;
                "dsh"
            };
            let created = svc.dispatch("sessions/create", json!({ "title": "CLI Run", "backend":backend })).await?;
            let sid = created["id"].as_str().ok_or_else(|| anyhow::anyhow!("missing session ID"))?;
            let mut tr = svc
                .dispatch("sessions/prompt", json!({ "sessionId": sid, "text": prompt, "mode": "queue" }))
                .await?;
            while tr["running"] == true {
                tokio::time::sleep(std::time::Duration::from_millis(150)).await;
                tr = match svc.dispatch("sessions/get", json!({"sessionId":sid})).await {
                    Err(e) if e.to_string() == "session/snapshot-pending" => continue,
                    result => result?,
                };
                if ["approvals", "questions"].iter().any(|&k| tr[k].as_array().is_some_and(|a| !a.is_empty())) {
                    anyhow::bail!("This turn needs interaction. Open session {sid} in the app.");
                }
            }
            if let Some(error) = tr["turnError"].as_str() { anyhow::bail!("{error}"); }
            println!("{}", serde_json::to_string_pretty(&tr)?);
        }
        "sessions" | "models" | "skills" | "mcp" | "capabilities" => {
            let svc = DshNshService::new(home, profile, port)?;
            let snap = svc.bootstrap_snapshot();
            let key = match cmd {
                "sessions" => "sessions",
                "models" => "models",
                "skills" => "skills",
                "mcp" => "mcpServers",
                _ => "backends",
            };
            println!("{}", serde_json::to_string_pretty(&snap[key])?);
        }
        _ => {
            println!(
                "dsh-nsh-server {} — usage: serve | run <prompt> | doctor | safe | migrate [source] [--dry-run] | sessions | models | skills | mcp | capabilities",
                dsh_nsh_server::VERSION
            );
        }
    }

    Ok(())
}

fn flag_value(args: &[String], name: &str) -> Option<String> {
    args.windows(2)
        .find(|w| w[0] == name)
        .map(|w| w[1].clone())
}
