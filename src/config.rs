use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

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
    let mut m = HashMap::new();
    m.insert("fs_list_dir".into(), PermissionPolicy::Allow);
    m.insert("fs_read_file".into(), PermissionPolicy::Allow);
    m.insert("fs_search_files".into(), PermissionPolicy::Allow);
    m.insert("fs_write_file".into(), PermissionPolicy::Ask);
    m.insert("fs_edit_file".into(), PermissionPolicy::Ask);
    m.insert("fs_delete_file".into(), PermissionPolicy::Ask);
    m.insert("terminal_run".into(), PermissionPolicy::Ask);
    m.insert("system_info".into(), PermissionPolicy::Allow);
    m.insert("system_processes".into(), PermissionPolicy::Allow);
    m.insert("browser_list_tabs".into(), PermissionPolicy::Allow);
    m.insert("browser_open_url".into(), PermissionPolicy::Ask);
    m.insert("browser_get_text".into(), PermissionPolicy::Allow);
    m.insert("browser_click".into(), PermissionPolicy::Ask);
    m.insert("browser_type".into(), PermissionPolicy::Ask);
    m.insert("browser_screenshot".into(), PermissionPolicy::Allow);
    m
}

pub fn app_data_dir() -> PathBuf {
    let base = dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("UniversalLocalAI");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn browser_profile_dir() -> PathBuf {
    let dir = app_data_dir().join("BrowserProfile");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn config_file_path() -> PathBuf {
    app_data_dir().join("config.json")
}

fn default_workspace_dir() -> PathBuf {
    let dir = dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("UniversalLocalAI-Workspace");
    let _ = fs::create_dir_all(&dir);
    dir
}

impl AppConfig {
    pub fn load() -> Self {
        let path = config_file_path();
        let mut cfg = if path.exists() {
            fs::read_to_string(&path)
                .ok()
                .and_then(|s| serde_json::from_str::<AppConfig>(&s).ok())
                .unwrap_or_else(Self::default_new)
        } else {
            Self::default_new()
        };

        // Ensure default permission entries exist for any newly added tools
        for (k, v) in default_permissions() {
            cfg.permissions.entry(k).or_insert(v);
        }

        // Ensure active_root exists
        if !Path::new(&cfg.active_root).exists() {
            let _ = fs::create_dir_all(&cfg.active_root);
        }
        if !cfg.recent_roots.contains(&cfg.active_root) {
            cfg.recent_roots.insert(0, cfg.active_root.clone());
        }

        let _ = cfg.save();
        cfg
    }

    fn default_new() -> Self {
        let ws = default_workspace_dir().to_string_lossy().to_string();
        Self {
            active_root: ws.clone(),
            recent_roots: vec![ws],
            auto_approve_all: false,
            auto_run: true,
            hide_tool_json: true,
            permissions: default_permissions(),
        }
    }

    pub fn save(&self) -> Result<(), String> {
        let path = config_file_path();
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        fs::write(path, json).map_err(|e| e.to_string())
    }

    pub fn set_active_root(&mut self, new_root: String) -> Result<(), String> {
        let p = PathBuf::from(&new_root);
        if !p.exists() {
            fs::create_dir_all(&p).map_err(|e| format!("Gagal membuat folder: {e}"))?;
        }
        let canonical = fs::canonicalize(&p).unwrap_or(p);
        let normalized = strip_windows_verbatim(canonical.to_string_lossy().to_string());
        self.active_root = normalized.clone();
        self.recent_roots.retain(|r| r != &normalized);
        self.recent_roots.insert(0, normalized);
        self.recent_roots.truncate(8);
        self.save()
    }
}

pub fn strip_windows_verbatim(path: String) -> String {
    #[cfg(windows)]
    {
        if let Some(stripped) = path.strip_prefix(r"\\?\") {
            return stripped.to_string();
        }
    }
    path
}
