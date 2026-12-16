use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PermissionPolicy {
    Allow,
    Ask,
    Deny,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub active_root: String,
    #[serde(default)]
    pub recent_roots: Vec<String>,
    #[serde(default)]
    pub auto_approve_all: bool,
    #[serde(default = "default_true")]
    pub auto_run: bool,
    #[serde(default = "default_true")]
    pub hide_tool_json: bool,
    #[serde(default = "default_permissions")]
    pub permissions: HashMap<String, PermissionPolicy>,
}

fn default_true() -> bool {
    true
}

pub fn default_permissions() -> HashMap<String, PermissionPolicy> {
    use PermissionPolicy::{Allow, Ask};
    [
        ("fs_list_dir", Allow),
        ("fs_read_file", Allow),
        ("fs_search_files", Allow),
        ("fs_write_file", Ask),
        ("fs_edit_file", Ask),
        ("fs_delete_file", Ask),
        ("terminal_run", Ask),
        ("system_info", Allow),
        ("system_processes", Allow),
        ("browser_list_tabs", Allow),
        ("browser_open_url", Ask),
        ("browser_get_text", Allow),
        ("browser_click", Ask),
        ("browser_type", Ask),
        ("browser_screenshot", Allow),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v))
    .collect()
}

pub fn app_data_dir() -> PathBuf {
    let dir = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("UniversalLocalAI");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn browser_profile_dir() -> PathBuf {
    let dir = app_data_dir().join("BrowserProfile");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn config_path() -> PathBuf {
    app_data_dir().join("config.json")
}

impl AppConfig {
    pub fn load() -> Self {
        let mut cfg = fs::read_to_string(config_path())
            .ok()
            .and_then(|s| serde_json::from_str::<AppConfig>(&s).ok())
            .unwrap_or_else(|| {
                let ws = dirs::home_dir()
                    .unwrap_or_else(|| PathBuf::from("."))
                    .join("UniversalLocalAI-Workspace");
                let _ = fs::create_dir_all(&ws);
                let ws_str = ws.to_string_lossy().to_string();
                Self {
                    active_root: ws_str.clone(),
                    recent_roots: vec![ws_str],
                    auto_approve_all: false,
                    auto_run: true,
                    hide_tool_json: true,
                    permissions: default_permissions(),
                }
            });

        for (k, v) in default_permissions() {
            cfg.permissions.entry(k).or_insert(v);
        }
        let _ = fs::create_dir_all(&cfg.active_root);
        if !cfg.recent_roots.contains(&cfg.active_root) {
            cfg.recent_roots.insert(0, cfg.active_root.clone());
        }
        let _ = cfg.save();
        cfg
    }

    pub fn save(&self) -> Result<(), String> {
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        fs::write(config_path(), json).map_err(|e| e.to_string())
    }

    pub fn set_active_root(&mut self, new_root: String) -> Result<(), String> {
        let p = PathBuf::from(&new_root);
        fs::create_dir_all(&p).map_err(|e| format!("Gagal membuat folder: {e}"))?;
        let normalized = clean_path(&fs::canonicalize(&p).unwrap_or(p));
        self.active_root = normalized.clone();
        self.recent_roots.retain(|r| r != &normalized);
        self.recent_roots.insert(0, normalized);
        self.recent_roots.truncate(8);
        self.save()
    }
}

pub fn clean_path(path: &std::path::Path) -> String {
    let s = path.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}
