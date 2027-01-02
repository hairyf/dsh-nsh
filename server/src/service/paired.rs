use super::DshNshService;
use crate::remote::gateway_client::{
    ActiveGatewayTunnel, GatewayIdentity, computer_id_from_key, connect_paired_computer,
};
use crate::store::{StateStore, write_atomic};
use crate::types::PairedComputer;
use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{fs, io::ErrorKind, path::PathBuf};

// Keep relay tokens out of device records, channel credentials, backups and RPC responses.
#[derive(Deserialize, Serialize)]
struct RelaySecret {
    public_key: String,
    url: String,
    token: String,
}

fn secret_path(store: &StateStore, computer: &PairedComputer) -> PathBuf {
    let id = computer_id_from_key(&computer.public_key);
    store
        .root()
        .join("relay-secrets")
        .join(format!("{id}.json"))
}

fn saved_token(store: &StateStore, computer: &PairedComputer) -> Option<String> {
    let url = computer.relay_url.as_ref()?;
    let data = fs::read(secret_path(store, computer)).ok()?;
    let secret: RelaySecret = serde_json::from_slice(&data).ok()?;
    (secret.public_key == computer.public_key && secret.url == *url).then_some(secret.token)
}

pub(super) fn clear_token(store: &StateStore, computer: &PairedComputer) -> Result<()> {
    match fs::remove_file(secret_path(store, computer)) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error.into()),
        _ => Ok(()),
    }
}

impl DshNshService {
    // Caller holds the lifecycle lock through authentication and persistence.
    pub(super) async fn dial_computer(
        &self,
        computer: &mut PairedComputer,
        params: &Value,
        pair_secret: Option<&str>,
    ) -> Result<(ActiveGatewayTunnel, u16)> {
        let identity = GatewayIdentity::load_or_create(self.store.root())?;
        let device_name = params["deviceName"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("dsh-nsh mobile");
        let supplied = params["relayToken"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        // A paired row can be replaced while the user is entering a token.
        if supplied.is_some() && pair_secret.is_none() {
            ensure!(
                params["relayUrl"].as_str() == computer.relay_url.as_deref(),
                "gateway/identity-changed"
            );
        }
        let saved = saved_token(&self.store, computer);
        let result = connect_paired_computer(
            computer,
            &identity,
            supplied.or(saved.as_deref()),
            device_name,
            std::env::consts::OS,
            pair_secret,
            &self.iroh_client,
        )
        .await;
        let (tunnel, port, direct) = match result {
            Err(error) if saved.is_some() && error.to_string() == "gateway/relay-auth" => {
                clear_token(&self.store, computer)?;
                return Err(error);
            }
            other => other?,
        };
        let transport = match direct.as_deref() {
            Some(address) if address.starts_with("iroh://") => "iroh",
            Some(address) if address.starts_with("https://") => "tunnel",
            Some(_) => "lan",
            None => "relay",
        };
        self.runtime
            .logs
            .transport(transport, &tunnel.session.host.platform);
        if let (None, Some(token), Some(url)) = (&direct, supplied, &computer.relay_url) {
            let secret = RelaySecret {
                public_key: computer.public_key.clone(),
                url: url.clone(),
                token: token.to_owned(),
            };
            write_atomic(
                &secret_path(&self.store, computer),
                &serde_json::to_vec(&secret)?,
                true,
            )?;
        } else if pair_secret.is_some() && saved.is_none() {
            clear_token(&self.store, computer)?;
        }
        if let Some(address) = direct {
            computer.addresses.retain(|a| a != &address);
            computer.addresses.insert(0, address);
        }
        Ok((tunnel, port))
    }
}
