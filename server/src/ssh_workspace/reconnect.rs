//! A transport retry belongs to the live workspace, never to a saved password
//! or to an operation that might already have taken effect on the server.
use super::*;
use tokio::sync::oneshot;

pub(super) struct Target {
    identity: Value,
    // Dropping the connection cancels both backoff and an in-flight ssh child.
    pending: Option<oneshot::Sender<()>>,
}

impl Target {
    pub(super) fn new(identity: Value) -> Self {
        Self {
            identity,
            pending: None,
        }
    }
}

pub(super) fn identity(host: &RemoteHost) -> Result<Value> {
    let Some(alias) = host.id.strip_prefix("config:") else {
        return Ok(Value::String(endpoint(host)));
    };
    ssh_config::aliases()?
        .as_array()
        .and_then(|rows| rows.iter().find(|row| row["alias"] == alias))
        .cloned()
        .context("ssh/host-not-found")
}

pub(super) fn check_target(service: &DshNshService, c: &Connection) -> Result<()> {
    let target = c.recovery.as_ref().context("ssh/project-required")?;
    let current = if c.host.id.starts_with("config:") {
        identity(&c.host)?
    } else {
        let host = service
            .remote_host(&c.host.id)
            .context("ssh/host-not-found")?;
        validate_host(&host)?;
        identity(&host)?
    };
    ensure!(current == target.identity, "ssh/host-changed");
    Ok(())
}

async fn retry<T, F: Future<Output = Result<T>>>(
    mut attempt: impl FnMut() -> F,
    interval: Duration,
) -> Result<T> {
    let mut delay = interval;
    loop {
        tokio::time::sleep(delay).await;
        let error = match attempt().await {
            Ok(value) => return Ok(value),
            Err(error) => error,
        };
        let message = error.to_string();
        if delay >= interval * 8
            || !matches!(
                message.split(':').next(),
                Some("ssh/network-error" | "ssh/timeout" | "ssh/disconnected")
            )
        {
            return Err(error);
        }
        delay *= 2;
    }
}

pub(super) async fn recover(
    service: &DshNshService,
    cell: &Mutex<Option<Connection>>,
) -> Result<Value> {
    let (cancel, cancelled) = oneshot::channel();
    let (root, home) = {
        let mut guard = cell.lock().await;
        let c = guard.as_mut().context("ssh/disconnected")?;
        let target = c.recovery.as_mut().context("ssh/project-required")?;
        ensure!(target.pending.is_none(), "ssh/reconnecting");
        let channel = c.sftp.as_ref().context("ssh/project-required")?;
        c._project.as_ref().context("ssh/project-required")?.pause();
        target.pending = Some(cancel);
        (channel.root.clone(), channel.home.clone())
    };
    let connect = || async {
        let mut cmd = {
            let guard = cell.lock().await;
            let c = guard.as_ref().context("ssh/cancelled")?;
            check_target(service, c)?;
            command(&c.host, c.config_file.as_deref(), c.password.as_ref(), true)?
        };
        cmd.arg("sftp");
        let channel = sftp::Channel::start(cmd, &root).await?;
        ensure!(
            channel.root == root && channel.home == home,
            "ssh/host-changed"
        );
        Ok(channel)
    };
    let result = tokio::select! {
        biased;
        _ = cancelled => bail!("ssh/cancelled"),
        result = timeout(Duration::from_secs(45), retry(connect, Duration::from_secs(1))) => result,
    };
    let mut guard = cell.lock().await;
    let c = guard.as_mut().context("ssh/cancelled")?;
    c.recovery.as_mut().context("ssh/project-required")?.pending = None;
    let channel = result.context("ssh/timeout")??;
    check_target(service, c)?;
    c.sftp = Some(Arc::new(channel));
    c._project
        .as_ref()
        .context("ssh/project-required")?
        .resume();
    Ok(json!({}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn retries_transient_failures_only_and_stops_at_four() {
        let tick = Duration::from_millis(1);
        for (reason, attempts) in [
            ("ssh/network-error", 4),
            ("ssh/timeout", 4),
            ("ssh/disconnected: reset", 4),
            ("ssh/authentication-failed", 1),
            ("ssh/host-key-verification-failed", 1),
            ("ssh/host-changed", 1),
            ("not-found: directory", 1),
        ] {
            let mut calls = 0;
            let result: Result<()> = retry(
                || {
                    calls += 1;
                    std::future::ready(Err(anyhow!(reason)))
                },
                tick,
            )
            .await;
            assert_eq!(result.unwrap_err().to_string(), reason);
            assert_eq!(calls, attempts);
        }
        let mut calls = 0;
        let result = retry(
            || {
                calls += 1;
                std::future::ready(if calls < 2 {
                    Err(anyhow!("ssh/timeout"))
                } else {
                    Ok(calls)
                })
            },
            tick,
        )
        .await;
        assert_eq!(result.unwrap(), 2);
    }
}
