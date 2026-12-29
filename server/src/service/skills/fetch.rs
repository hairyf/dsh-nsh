use anyhow::{Context, Result, bail, ensure};
use std::net::IpAddr;
use std::time::Duration;
use url::Url;

const INVALID: &str = "skills/invalid-source";

pub(super) fn endpoint(url: &Url) -> Result<&str> {
    let host = url.domain().context(INVALID)?;
    ensure!(
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && host.contains('.')
            && !host.ends_with(".local")
            && !host.ends_with(".localhost")
            && !host.ends_with('.')
            && url.fragment().is_none(),
        INVALID
    );
    Ok(host)
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            !ip.is_private()
                && !ip.is_loopback()
                && !ip.is_link_local()
                && !ip.is_documentation()
                && !matches!(
                    ip.octets(),
                    [0 | 224..=255, ..]
                        | [100, 64..=127, ..]
                        | [192, 0, 0, _]
                        | [192, 88, 99, _]
                        | [198, 18..=19, ..]
                )
        }
        IpAddr::V6(ip) => {
            matches!(ip.segments()[0], 0x2000..=0x3fff)
                && !matches!(
                    ip.segments(),
                    [0x2001, 0..=0x1ff | 0xdb8, ..] | [0x2002, ..] | [0x3fff, ..]
                )
        }
    }
}

// Validate and pin DNS answers at every hop, including object storage redirects.
// Use an anonymous client so device credentials and proxy settings stay local.
pub(super) async fn fetch(url: Url, limit: usize) -> Result<Vec<u8>> {
    download(url, limit, None).await
}

pub(super) async fn download(
    mut url: Url,
    limit: usize,
    progress: Option<&super::progress::Progress>,
) -> Result<Vec<u8>> {
    if let Some(p) = progress {
        p.set("downloading", 0, None);
    }
    for _ in 0..4 {
        let host = endpoint(&url)?;
        let addrs: Vec<_> = tokio::net::lookup_host((host, url.port().unwrap_or(443)))
            .await?
            .filter(|addr| public_ip(addr.ip()))
            .collect();
        ensure!(!addrs.is_empty(), INVALID);
        // A CDN can publish several addresses even when one edge is unavailable.
        // Retry connection establishment on a different validated address only.
        let mut response = None;
        for addr in addrs.iter().take(3) {
            let client = reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(4))
                .read_timeout(Duration::from_secs(20))
                .resolve(host, *addr)
                .build()?;
            let result = client.get(url.clone()).send().await;
            let retry = result
                .as_ref()
                .is_err_and(|err| err.is_connect() || err.is_timeout());
            response = Some(result);
            if !retry {
                break;
            }
        }
        let mut response = response
            .context(INVALID)?
            .map_err(reqwest::Error::without_url)?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .context(INVALID)?
                .to_str()?;
            url = url.join(location)?;
            continue;
        }
        ensure!(
            response.status().is_success(),
            "skills/http-{}",
            response.status().as_u16()
        );
        ensure!(
            response.content_length().unwrap_or(0) <= limit as u64,
            "skills/too-large"
        );
        let total = response
            .content_length()
            .filter(|size| *size > 0)
            .map(|n| n as usize);
        if let Some(p) = progress {
            p.set("downloading", 0, total);
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(reqwest::Error::without_url)?
        {
            ensure!(bytes.len() + chunk.len() <= limit, "skills/too-large");
            bytes.extend_from_slice(&chunk);
            if let Some(p) = progress {
                p.set("downloading", bytes.len(), total);
            }
        }
        return Ok(bytes);
    }
    bail!(INVALID)
}

#[test]
fn reject_private_destinations() {
    for ip in [
        "127.0.0.1",
        "10.25.1.99",
        "169.254.169.254",
        "192.168.2.3",
        "100.64.0.1",
        "::ffff:10.1.2.3",
        "::1",
        "fc00::1",
    ] {
        assert!(!public_ip(ip.parse().unwrap()));
    }
    assert!(public_ip("1.1.1.1".parse().unwrap()));
}
