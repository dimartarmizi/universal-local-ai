use crate::config::{AppConfig, PermissionPolicy};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::sync::{oneshot, RwLock};
use tokio::time::{timeout, Duration};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingApproval {
    pub id: String,
    pub tool: String,
    pub arguments: Value,
    pub source: String,
    pub reason: Option<String>,
    pub seq: u64,
}

struct ApprovalEntry {
    record: PendingApproval,
    tx: oneshot::Sender<bool>,
}

pub struct PermissionManager {
    pending: RwLock<HashMap<String, ApprovalEntry>>,
    seq: AtomicU64,
    timeout_secs: u64,
}

impl PermissionManager {
    pub fn new(timeout_secs: u64) -> Self {
        Self {
            pending: RwLock::new(HashMap::new()),
            seq: AtomicU64::new(1),
            timeout_secs,
        }
    }

    pub async fn list_pending(&self) -> Vec<PendingApproval> {
        let mut items: Vec<_> = self
            .pending
            .read()
            .await
            .values()
            .map(|e| e.record.clone())
            .collect();
        items.sort_by_key(|a| a.seq);
        items
    }

    pub async fn approve_all_pending(&self) {
        let mut guard = self.pending.write().await;
        for (_, entry) in guard.drain() {
            let _ = entry.tx.send(true);
        }
    }

    pub async fn decide(&self, id: &str, approved: bool) -> bool {
        if let Some(entry) = self.pending.write().await.remove(id) {
            let _ = entry.tx.send(approved);
            return true;
        }
        false
    }

    pub async fn authorize(
        &self,
        config: &Arc<RwLock<AppConfig>>,
        tool: &str,
        arguments: &Value,
        source: &str,
        reason: Option<String>,
    ) -> Result<(), String> {
        let (policy, auto_approve) = {
            let cfg = config.read().await;
            (
                cfg.permissions
                    .get(tool)
                    .cloned()
                    .unwrap_or(PermissionPolicy::Ask),
                cfg.auto_approve_all,
            )
        };

        match policy {
            PermissionPolicy::Allow => return Ok(()),
            PermissionPolicy::Deny => return Err(format!("Tool \"{tool}\" diblokir.")),
            PermissionPolicy::Ask if auto_approve => return Ok(()),
            PermissionPolicy::Ask => {}
        }

        let seq = self.seq.fetch_add(1, Ordering::Relaxed);
        let id = format!("apr_{seq}");
        let (tx, rx) = oneshot::channel();
        let record = PendingApproval {
            id: id.clone(),
            tool: tool.to_string(),
            arguments: arguments.clone(),
            source: source.to_string(),
            reason,
            seq,
        };
        self.pending
            .write()
            .await
            .insert(id.clone(), ApprovalEntry { record, tx });

        match timeout(Duration::from_secs(self.timeout_secs), rx).await {
            Ok(Ok(true)) => Ok(()),
            Ok(Ok(false)) => Err(format!("Tool \"{tool}\" ditolak pengguna.")),
            Ok(Err(_)) => Err(format!("Tool \"{tool}\" dibatalkan.")),
            Err(_) => {
                self.pending.write().await.remove(&id);
                Err(format!("Permintaan izin \"{tool}\" timeout."))
            }
        }
    }
}
