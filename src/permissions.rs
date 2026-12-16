use crate::config::{AppConfig, PermissionPolicy};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{oneshot, RwLock};
use tokio::time::{timeout, Duration};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingApproval {
    pub id: String,
    pub tool: String,
    pub arguments: Value,
    pub source: String,
    pub reason: Option<String>,
    pub created_at: String,
}

struct ApprovalEntry {
    record: PendingApproval,
    tx: oneshot::Sender<bool>,
}

pub struct PermissionManager {
    pending: RwLock<HashMap<String, ApprovalEntry>>,
    timeout_secs: u64,
}

impl PermissionManager {
    pub fn new(timeout_secs: u64) -> Self {
        Self {
            pending: RwLock::new(HashMap::new()),
            timeout_secs,
        }
    }

    pub async fn list_pending(&self) -> Vec<PendingApproval> {
        let guard = self.pending.read().await;
        let mut items: Vec<PendingApproval> =
            guard.values().map(|e| e.record.clone()).collect();
        items.sort_by(|a, b| a.created_at.cmp(&b.created_at));
        items
    }

    pub async fn approve_all_pending(&self) {
        let mut guard = self.pending.write().await;
        let keys: Vec<String> = guard.keys().cloned().collect();
        for k in keys {
            if let Some(entry) = guard.remove(&k) {
                let _ = entry.tx.send(true);
            }
        }
    }

    pub async fn decide(&self, id: &str, approved: bool) -> bool {
        let mut guard = self.pending.write().await;
        if let Some(entry) = guard.remove(id) {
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
            let p = cfg
                .permissions
                .get(tool)
                .cloned()
                .unwrap_or(PermissionPolicy::Ask);
            (p, cfg.auto_approve_all)
        };

        match policy {
            PermissionPolicy::Allow => return Ok(()),
            PermissionPolicy::Deny => {
                return Err(format!(
                    "Tool \"{tool}\" diblokir oleh kebijakan keamanan (policy: deny)."
                ));
            }
            PermissionPolicy::Ask => {
                if auto_approve {
                    return Ok(());
                }
            }
        }

        let id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        let record = PendingApproval {
            id: id.clone(),
            tool: tool.to_string(),
            arguments: arguments.clone(),
            source: source.to_string(),
            reason,
            created_at: Utc::now().to_rfc3339(),
        };

        {
            let mut guard = self.pending.write().await;
            guard.insert(id.clone(), ApprovalEntry { record, tx });
        }

        match timeout(Duration::from_secs(self.timeout_secs), rx).await {
            Ok(Ok(true)) => Ok(()),
            Ok(Ok(false)) => Err(format!("Eksekusi tool \"{tool}\" ditolak oleh pengguna.")),
            Ok(Err(_)) => Err(format!("Permintaan izin tool \"{tool}\" dibatalkan.")),
            Err(_) => {
                let mut guard = self.pending.write().await;
                guard.remove(&id);
                Err(format!(
                    "Permintaan izin tool \"{tool}\" kedaluwarsa (timeout {} detik).",
                    self.timeout_secs
                ))
            }
        }
    }
}
