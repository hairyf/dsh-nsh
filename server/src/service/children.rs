// SPDX-FileCopyrightText: Hairyf <wwu710632@gmail.com>
// SPDX-License-Identifier: AGPL-3.0-only
// dsh-go agents_state.dart::buildLineage and agents_api.dart; dsh-tui
// channel/subagent-projection.ts::onParentEvent (durable catalog rows).
use crate::types::{SubagentNode, TranscriptState};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, Weak};

#[cfg(test)]
mod tests;

fn text(value: &Value) -> Option<&str> {
    value.as_str().map(str::trim).filter(|s| !s.is_empty())
}

fn mode(value: &Value) -> &'static str {
    match value.as_str() {
        Some("continuable") => "continuable",
        Some("one-shot") => "one-shot",
        Some("external") => "external",
        _ => "unknown",
    }
}

#[derive(Clone)]
struct Entry {
    id: String,
    label: Option<String>,
    name: Option<String>,
    mode: &'static str,
    created_at: Option<u64>,
}

impl Entry {
    fn read(row: &Value, id: &str, created: &str) -> Option<Self> {
        Some(Self {
            id: text(&row[id])?.into(),
            label: text(&row["label"]).map(str::to_owned),
            name: text(&row["name"]).map(str::to_owned),
            mode: mode(&row["mode"]),
            created_at: row[created].as_u64(),
        })
    }
}

#[derive(Clone, Default)]
struct Catalog {
    seq: Option<u64>,
    entries: Vec<Entry>,
}

impl Catalog {
    fn read(projections: &Value) -> Option<Self> {
        let rows = projections["values"]["subagentCatalog"].as_array()?;
        Some(Self {
            seq: projections["asOfSeq"].as_u64(),
            entries: rows
                .iter()
                .filter_map(|v| Entry::read(v, "id", "createdAt"))
                .collect(),
        })
    }
}

#[derive(Clone)]
struct Child {
    parent: String,
    identity: Entry,
    title: Option<String>,
    running: bool,
    completed: Option<bool>,
    elapsed_ms: Option<u64>,
    updated_at: u64,
    model: String,
    tokens: u64,
}

impl Child {
    fn read(row: &Value) -> Option<Self> {
        if row["origin"] != "subagent" {
            return None;
        }
        let values = &row["projections"]["values"];
        let timing = &values["subagentTiming"];
        let identity = &values["subagent"];
        let models = &values["modelSelection"];
        let usage = &values["tokenUsage"];
        let elapsed_ms = timing.as_object().map(|_| {
            let active = &timing["active"];
            let open = active["through"]
                .as_u64()
                .zip(active["since"].as_u64())
                .map_or(0, |(through, since)| through.saturating_sub(since));
            timing["settledMs"]
                .as_u64()
                .unwrap_or_default()
                .saturating_add(open)
        });
        Some(Self {
            parent: text(&row["parentSessionId"])?.into(),
            identity: Entry {
                id: text(&row["sessionId"])?.into(),
                label: text(&identity["label"]).map(str::to_owned),
                mode: mode(&identity["mode"]),
                name: None,
                created_at: None,
            },
            title: text(&values["title"]).map(str::to_owned),
            running: row["running"] == true,
            completed: timing["lastTurnCompleted"].as_bool(),
            elapsed_ms,
            updated_at: row["updatedAt"].as_u64().unwrap_or_default(),
            model: text(&models["next"]["model"])
                .or_else(|| text(&models["lastUsed"]["model"]))
                .unwrap_or_default()
                .into(),
            tokens: [
                "uncachedInputTokens",
                "cacheReadTokens",
                "cacheWriteTokens",
                "outputTokens",
            ]
            .iter()
            .filter_map(|key| usage[*key].as_u64())
            .fold(0, u64::saturating_add),
        })
    }
}

#[derive(Default)]
pub(super) struct Lineage {
    catalogs: BTreeMap<String, Catalog>,
    children: BTreeMap<String, Child>,
    by_parent: BTreeMap<String, Vec<String>>,
    roots: BTreeSet<String>,
}

impl Lineage {
    pub(super) fn from_rows(rows: &[Value]) -> Self {
        let mut tree = Self::default();
        for row in rows {
            let Some(id) = text(&row["sessionId"]) else {
                continue;
            };
            if tree.children.contains_key(id) || tree.roots.contains(id) {
                continue;
            }
            if let Some(catalog) = Catalog::read(&row["projections"]) {
                tree.catalogs.insert(id.into(), catalog);
            }
            if let Some(child) = Child::read(row) {
                tree.by_parent
                    .entry(child.parent.clone())
                    .or_default()
                    .push(id.into());
                tree.children.insert(id.into(), child);
            } else if row["origin"] != "subagent" {
                tree.roots.insert(id.into());
            }
        }
        for siblings in tree.by_parent.values_mut() {
            siblings.sort_by_key(|id| tree.children[id].updated_at);
        }
        tree
    }

    fn remove(&mut self, id: &str) -> bool {
        let Some(old) = self.children.remove(id) else {
            return false;
        };
        if let Some(ids) = self.by_parent.get_mut(&old.parent) {
            ids.retain(|key| key != id);
        }
        self.catalogs.remove(id);
        true
    }

    fn apply(&mut self, change: Change) -> bool {
        match change {
            Change::Added(child, catalog) => {
                let id = child.identity.id.clone();
                self.remove(&id);
                self.roots.remove(&id);
                if let Some(catalog) = catalog {
                    self.catalogs.insert(id.clone(), catalog);
                }
                let siblings = self.by_parent.entry(child.parent.clone()).or_default();
                let at = siblings
                    .partition_point(|key| self.children[key].updated_at <= child.updated_at);
                siblings.insert(at, id.clone());
                self.children.insert(id, *child);
            }
            Change::Removed(id) => return self.remove(&id),
            Change::Settled(id, completed, ended) => {
                let Some(child) = self.children.get_mut(&id) else { return false; };
                if child.running || ended.is_some_and(|t| t < child.updated_at) {
                    return false;
                }
                child.completed = Some(completed);
                if let Some(time) = ended { child.updated_at = time; }
            }
            Change::Status(id, running) => {
                let Some(child) = self.children.get_mut(&id) else {
                    return false;
                };
                if child.running == running {
                    return false;
                }
                child.running = running;
                // A stop says nothing about the closed turn's outcome. Only
                // subagentTiming from a fresh projection may attest to it.
                child.completed = None;
            }
            Change::Catalog(parent, catalog) => {
                if self
                    .catalogs
                    .get(&parent)
                    .is_some_and(|old| old.seq > catalog.seq)
                {
                    return false;
                }
                self.catalogs.insert(parent, catalog);
            }
            Change::Created(parent, seq, entry) => {
                let catalog = self.catalogs.entry(parent).or_default();
                if catalog.seq.is_some_and(|at| seq <= at) {
                    return false;
                }
                catalog.seq = Some(seq);
                if catalog.entries.iter().any(|e| e.id == entry.id) {
                    return false;
                }
                catalog.entries.push(entry);
            }
        }
        true
    }

    fn walk(
        &self,
        parent: &str,
        depth: usize,
        seen: &mut BTreeSet<String>,
        out: &mut Vec<SubagentNode>,
    ) {
        if depth > 8 {
            return;
        }
        let named = self
            .catalogs
            .get(parent)
            .into_iter()
            .flat_map(|c| &c.entries);
        let listed = self
            .by_parent
            .get(parent)
            .into_iter()
            .flatten()
            .map(|id| &self.children[id].identity);
        for entry in named.chain(listed) {
            let child = self.children.get(&entry.id);
            // An older catalog must not attach another parent's child or a
            // forked root to this conversation. Missing history stays idle.
            if self.roots.contains(&entry.id)
                || child.is_some_and(|c| c.parent != parent)
                || !seen.insert(entry.id.clone())
            {
                continue;
            }
            let mode = if entry.mode == "unknown" {
                child.map_or("unknown", |c| c.identity.mode)
            } else {
                entry.mode
            };
            let title = child.and_then(|c| c.title.as_deref());
            let label = entry
                .label
                .as_deref()
                .or_else(|| child.and_then(|c| c.identity.label.as_deref()))
                .or(title)
                .unwrap_or(&entry.id);
            let status = match child {
                _ if mode == "external" => "idle",
                Some(c) if c.running => "running",
                Some(c) if c.completed == Some(true) => "completed",
                Some(c) if c.completed == Some(false) => "failed",
                _ => "idle",
            };
            out.push(SubagentNode {
                id: entry.id.clone(),
                parent_id: Some(parent.into()),
                mode: mode.into(),
                name: entry.name.clone(),
                created_at: entry.created_at,
                elapsed_ms: child.and_then(|c| c.elapsed_ms),
                role: label.into(),
                summary: title.filter(|t| *t != label).unwrap_or_default().into(),
                model: child.map(|c| c.model.clone()).unwrap_or_default(),
                status: status.into(),
                tokens: child.map_or(0, |c| c.tokens),
                updated_at: child
                    .map_or_else(|| entry.created_at.unwrap_or_default(), |c| c.updated_at),
            });
            self.walk(&entry.id, depth + 1, seen, out);
        }
    }
}

#[derive(Clone)]
enum Change {
    Added(Box<Child>, Option<Catalog>),
    Removed(String),
    Status(String, bool),
    Settled(String, bool, Option<u64>),
    Catalog(String, Catalog),
    Created(String, u64, Entry),
}

#[derive(Default)]
struct Inventory {
    lineage: Lineage,
    pending: Weak<Mutex<Vec<Change>>>,
}

// Follow clones are bound to the current Host generation. Clearing the
// service swaps its cell so a retiring follow cannot publish into a new Host.
#[derive(Default)]
pub(super) struct ChildIndex(Mutex<Arc<Mutex<Inventory>>>);

impl Clone for ChildIndex {
    fn clone(&self) -> Self {
        Self(Mutex::new(self.0.lock().unwrap().clone()))
    }
}

pub(super) struct Refresh {
    inventory: Arc<Mutex<Inventory>>,
    pending: Arc<Mutex<Vec<Change>>>,
}

impl Refresh {
    pub(super) fn commit(self, mut lineage: Lineage) -> bool {
        let mut index = self.inventory.lock().unwrap();
        if !index.pending.ptr_eq(&Arc::downgrade(&self.pending)) {
            return false;
        }
        index.pending = Weak::new();
        for change in self.pending.lock().unwrap().drain(..) {
            lineage.apply(change);
        }
        index.lineage = lineage;
        true
    }
}

impl ChildIndex {
    pub(super) fn clear(&self) {
        *self.0.lock().unwrap() = Default::default();
    }

    pub(super) fn begin_list(&self) -> Refresh {
        let inventory = self.0.lock().unwrap().clone();
        let pending = Arc::default();
        inventory.lock().unwrap().pending = Arc::downgrade(&pending);
        Refresh { inventory, pending }
    }

    fn update(&self, change: Change) -> bool {
        let cell = self.0.lock().unwrap();
        let mut index = cell.lock().unwrap();
        // session/list and workspace discovery are asynchronous. Preserve
        // Host events received while the newest request was outstanding.
        if let Some(read) = index.pending.upgrade() {
            read.lock().unwrap().push(change.clone());
        }
        index.lineage.apply(change)
    }

    pub(super) fn project(&self, state: &mut TranscriptState) {
        let cell = self.0.lock().unwrap();
        let index = cell.lock().unwrap();
        let mut seen = BTreeSet::from([state.session_id.clone()]);
        state.subagents.clear();
        index
            .lineage
            .walk(&state.session_id, 0, &mut seen, &mut state.subagents);
    }

    // api-session/status(false) carries no outcome. A matching projection is
    // authoritative; missing timing is not proof of either success or failure.
    pub(super) fn settle(&self, id: &str, projections: &Value) -> bool {
        let timing = &projections["values"]["subagentTiming"];
        timing["lastTurnCompleted"].as_bool().is_some_and(|completed| {
            self.update(Change::Settled(id.into(), completed, timing["lastTurnEndedAt"].as_u64()))
        })
    }

    pub(super) fn snapshot(&self, parent: &str, projections: &Value) {
        self.settle(parent, projections);
        if let Some(catalog) = Catalog::read(projections) {
            self.update(Change::Catalog(parent.into(), catalog));
        }
    }

    pub(super) fn catalog_event(&self, parent: &str, seq: u64, data: &Value) {
        if let Some(entry) = Entry::read(data, "childId", "childCreatedAt") {
            self.update(Change::Created(parent.into(), seq, entry));
        }
    }

    pub(super) fn host_event(&self, frame: &Value) -> bool {
        if frame["type"] != "emit" {
            return false;
        }
        let args = &frame["args"];
        match frame["event"].as_str() {
            Some("api-session/added") => Child::read(&args[0]).is_some_and(|child| {
                self.update(Change::Added(
                    Box::new(child),
                    Catalog::read(&args[0]["projections"]),
                ))
            }),
            Some("api-session/removed") => {
                text(&args[0]).is_some_and(|id| self.update(Change::Removed(id.into())))
            }
            Some("api-session/status") => text(&args[0])
                .zip(args[1].as_bool())
                .is_some_and(|(id, running)| self.update(Change::Status(id.into(), running))),
            _ => false,
        }
    }
}
