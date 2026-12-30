//! Read local development listeners from the active SSH target's own OS.
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{collections::BTreeSet, process::Stdio, time::Duration};
use tokio::process::Command;

// Filter before the SSH boundary: don't transfer peer addresses, processes,
// or arbitrary user input. The marker distinguishes no listeners from a shell
// that failed to run the command or emitted only its login banner.
const LISTENERS: &str = r#"set -e
case "$(uname -s)" in
  Linux)
    set -- /proc/net/tcp
    if test -r /proc/net/tcp6; then set -- "$@" /proc/net/tcp6; fi
    awk '$4 == "0A" {
      split($2, local_address, ":")
      addr = local_address[1]
      if (addr == "0100007F" || addr ~ /^0+$/ || addr == "00000000000000000000000001000000")
        print "hex:" local_address[2]
    }' "$@"
    ;;
  Darwin)
    sockets=$(/usr/sbin/lsof -nP -iTCP -sTCP:LISTEN -Fn) || test "$?" = 1
    printf '%s\n' "$sockets" | awk -F: '/^n(127\.0\.0\.1|\[::1\]|\*):[0-9]+$/ { print "port:" $NF }'
    ;;
  *) exit 2 ;;
esac
printf 'nsh-listeners-ok\n'"#;

fn parse(output: &[u8]) -> Result<Value> {
    let text = std::str::from_utf8(output).context("listeners/invalid-reply")?;
    ensure!(
        text.lines().last() == Some("nsh-listeners-ok"),
        "listeners/incomplete"
    );
    let ports: BTreeSet<u16> = text
        .lines()
        .filter_map(|line| {
            if let Some(hex) = line.strip_prefix("hex:") {
                u16::from_str_radix(hex, 16).ok()
            } else {
                line.strip_prefix("port:")?.parse().ok()
            }
        })
        .filter(|port| *port >= 1024)
        .collect();
    Ok(json!({ "ports": ports }))
}

pub(super) async fn detect(mut cmd: Command) -> Result<Value> {
    let output = tokio::time::timeout(
        Duration::from_secs(12),
        cmd.arg(LISTENERS)
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await
    .context("listeners/timeout")?
    .context("listeners/unavailable")?;
    ensure!(output.status.success(), "listeners/failed");
    parse(&output.stdout)
}

#[test]
fn only_unique_development_ports_survive_valid_complete_results() -> Result<()> {
    assert_eq!(
        parse(b"banner\nhex:0BB8\nhex:0016\nport:3000\nport:65536\nport:5173\nnsh-listeners-ok\n")?,
        json!({"ports":[3000,5173]})
    );
    assert_eq!(parse(b"nsh-listeners-ok\r\n")?, json!({"ports":[]}));
    assert!(parse(b"hex:0BB8\n").is_err());
    Ok(())
}
