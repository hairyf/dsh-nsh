use anyhow::{Result, ensure};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

#[derive(Clone, Copy, Serialize)]
struct Snapshot {
    stage: &'static str,
    completed: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    total: Option<usize>,
}
const PENDING: Snapshot = Snapshot {
    stage: "pending",
    completed: 0,
    total: None,
};

#[derive(Clone, Default)]
pub(in crate::service) struct Imports(Arc<Mutex<HashMap<String, Progress>>>);

#[derive(Clone)]
pub(super) struct Progress(Arc<Mutex<Snapshot>>);

impl Progress {
    pub(super) fn set(&self, stage: &'static str, completed: usize, total: Option<usize>) {
        let mut state = self.0.lock().unwrap();
        if !matches!(state.stage, "done" | "failed") {
            *state = Snapshot {
                stage,
                completed,
                total,
            };
        }
    }
}

fn validate(id: &str) -> Result<()> {
    ensure!(
        (1..=128).contains(&id.len())
            && id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_')),
        "skills/invalid-request"
    );
    Ok(())
}

impl Imports {
    pub(super) fn start(&self, id: &str) -> Result<Import> {
        validate(id)?;
        let mut table = self.0.lock().unwrap();
        ensure!(
            table.len() < 128 && !table.contains_key(id),
            "skills/import-busy"
        );
        let progress = Progress(Arc::new(Mutex::new(PENDING)));
        table.insert(id.into(), progress.clone());
        Ok(Import {
            imports: self.clone(),
            id: id.into(),
            progress,
        })
    }

    pub(super) fn read(&self, id: &str) -> Result<Value> {
        validate(id)?;
        let table = self.0.lock().unwrap();
        let snapshot = table
            .get(id)
            .map(|p| *p.0.lock().unwrap())
            .unwrap_or(PENDING);
        Ok(serde_json::to_value(snapshot)?)
    }
}

pub(super) struct Import {
    imports: Imports,
    id: String,
    pub(super) progress: Progress,
}

impl Drop for Import {
    fn drop(&mut self) {
        // Errors and cancelled RPCs end the observation even if a blocking worker
        // is still unwinding. Keep final values briefly for an in-flight poll.
        let mut state = self.progress.0.lock().unwrap();
        if state.stage != "done" {
            state.stage = "failed";
        }
        let imports = Arc::downgrade(&self.imports.0);
        let id = std::mem::take(&mut self.id);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(30)).await;
            if let Some(table) = imports.upgrade() {
                table.lock().unwrap().remove(&id);
            }
        });
    }
}
