pub mod browser_tools;
pub mod fs_tools;
pub mod system_tools;
pub mod terminal_tools;

use crate::config::{AppConfig, PermissionPolicy};
use crate::permissions::PermissionManager;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolDescriptor {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
    pub default_policy: PermissionPolicy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallRequest {
    pub id: String,
    pub tool: String,
    #[serde(default)]
    pub arguments: Value,
    #[serde(default = "default_source")]
    pub source: String,
    pub reason: Option<String>,
}

fn default_source() -> String {
    "web".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallResult {
    pub id: String,
    pub tool: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub duration_ms: u64,
}

pub fn list_tool_descriptors(config: &AppConfig) -> Vec<ToolDescriptor> {
    let policy = |name: &str, fallback: PermissionPolicy| -> PermissionPolicy {
        config.permissions.get(name).cloned().unwrap_or(fallback)
    };

    vec![
        ToolDescriptor {
            name: "fs_list_dir".into(),
            description: "Melihat daftar file dan folder di dalam workspace aktif.".into(),
            default_policy: policy("fs_list_dir", PermissionPolicy::Allow),
            input_schema: json!({
                "type": "object",
                "properties": { "path": { "type": "string", "default": "." } }
            }),
        },
        ToolDescriptor {
            name: "fs_read_file".into(),
            description: "Membaca isi file teks di dalam workspace aktif.".into(),
            default_policy: policy("fs_read_file", PermissionPolicy::Allow),
            input_schema: json!({
                "type": "object",
                "required": ["path"],
                "properties": { "path": { "type": "string" }, "maxBytes": { "type": "number", "default": 100000 } }
            }),
        },
        ToolDescriptor {
            name: "fs_write_file".into(),
            description: "Membuat atau menimpa file teks di dalam workspace aktif.".into(),
            default_policy: policy("fs_write_file", PermissionPolicy::Ask),
            input_schema: json!({
                "type": "object",
                "required": ["path", "content"],
                "properties": { "path": { "type": "string" }, "content": { "type": "string" } }
            }),
        },
        ToolDescriptor {
            name: "fs_edit_file".into(),
            description: "Mengganti teks tertentu di dalam file di workspace aktif.".into(),
            default_policy: policy("fs_edit_file", PermissionPolicy::Ask),
            input_schema: json!({
                "type": "object",
                "required": ["path", "target", "replacement"],
                "properties": { "path": { "type": "string" }, "target": { "type": "string" }, "replacement": { "type": "string" } }
            }),
        },
        ToolDescriptor {
            name: "fs_delete_file".into(),
            description: "Menghapus file di dalam workspace aktif.".into(),
            default_policy: policy("fs_delete_file", PermissionPolicy::Ask),
            input_schema: json!({
                "type": "object",
                "required": ["path"],
                "properties": { "path": { "type": "string" } }
            }),
        },
        ToolDescriptor {
            name: "fs_search_files".into(),
            description: "Mencari file berdasarkan kata kunci nama file di workspace aktif.".into(),
            default_policy: policy("fs_search_files", PermissionPolicy::Allow),
            input_schema: json!({
                "type": "object",
                "required": ["query"],
                "properties": { "path": { "type": "string", "default": "." }, "query": { "type": "string" } }
            }),
        },
        ToolDescriptor {
            name: "terminal_run".into(),
            description: "Menjalankan perintah terminal universal (PowerShell/sh) di dalam workspace aktif (npm, composer, php artisan, git, python, docker, ssh).".into(),
            default_policy: policy("terminal_run", PermissionPolicy::Ask),
            input_schema: json!({
                "type": "object",
                "required": ["command"],
                "properties": { "command": { "type": "string" }, "cwd": { "type": "string", "default": "." }, "timeoutMs": { "type": "number", "default": 60000 } }
            }),
        },
        ToolDescriptor {
            name: "system_info".into(),
            description: "Mengambil info lengkap PC lokal: OS, CPU, RAM, Disk, dan IP lokal (read-only).".into(),
            default_policy: policy("system_info", PermissionPolicy::Allow),
            input_schema: json!({ "type": "object", "properties": {} }),
        },
        ToolDescriptor {
            name: "system_processes".into(),
            description: "Menampilkan daftar proses teratas berdasarkan penggunaan RAM atau CPU.".into(),
            default_policy: policy("system_processes", PermissionPolicy::Allow),
            input_schema: json!({
                "type": "object",
                "properties": { "sortBy": { "type": "string", "enum": ["memory", "cpu"], "default": "memory" }, "limit": { "type": "number", "default": 10 } }
            }),
        },
        ToolDescriptor {
            name: "browser_list_tabs".into(),
            description: "Melihat daftar tab browser yang sedang terbuka di jendela ini.".into(),
            default_policy: policy("browser_list_tabs", PermissionPolicy::Allow),
            input_schema: json!({ "type": "object", "properties": {} }),
        },
        ToolDescriptor {
            name: "browser_open_url".into(),
            description: "Membuka URL http/https di tab browser baru.".into(),
            default_policy: policy("browser_open_url", PermissionPolicy::Ask),
            input_schema: json!({
                "type": "object",
                "required": ["url"],
                "properties": { "url": { "type": "string" } }
            }),
        },
        ToolDescriptor {
            name: "browser_get_text".into(),
            description: "Membaca judul, URL, dan isi teks dari tab browser (opsional tabId & selector).".into(),
            default_policy: policy("browser_get_text", PermissionPolicy::Allow),
            input_schema: json!({
                "type": "object",
                "properties": { "tabId": { "type": "string" }, "selector": { "type": "string", "default": "body" }, "maxChars": { "type": "number", "default": 12000 } }
            }),
        },
        ToolDescriptor {
            name: "browser_click".into(),
            description: "Mengklik elemen CSS selector pada tab browser.".into(),
            default_policy: policy("browser_click", PermissionPolicy::Ask),
            input_schema: json!({
                "type": "object",
                "required": ["selector"],
                "properties": { "tabId": { "type": "string" }, "selector": { "type": "string" } }
            }),
        },
        ToolDescriptor {
            name: "browser_type".into(),
            description: "Mengisi input/form pada tab browser berdasarkan CSS selector.".into(),
            default_policy: policy("browser_type", PermissionPolicy::Ask),
            input_schema: json!({
                "type": "object",
                "required": ["selector", "text"],
                "properties": { "tabId": { "type": "string" }, "selector": { "type": "string" }, "text": { "type": "string" }, "pressEnter": { "type": "boolean", "default": false } }
            }),
        },
        ToolDescriptor {
            name: "browser_screenshot".into(),
            description: "Mengambil screenshot PNG tab browser dan menyimpannya di folder screenshots workspace.".into(),
            default_policy: policy("browser_screenshot", PermissionPolicy::Allow),
            input_schema: json!({
                "type": "object",
                "properties": { "tabId": { "type": "string" } }
            }),
        },
    ]
}

pub fn build_system_prompt(config: &AppConfig) -> String {
    let tools = list_tool_descriptors(config);
    let mut lines = vec![
        format!(
            "Kamu terhubung dengan Universal Local AI Agent (Rust Native) di komputer pengguna. Workspace aktif: {}",
            config.active_root
        ),
        "ATURAN PENTING (WAJIB DIIKUTI):".into(),
        "1. JANGAN PERNAH memanggil native function-calling / tool API bawaan model (akan error INVALID_ARGUMENT).".into(),
        "2. Untuk menjalankan perintah lokal, cukup TULIS blok kode markdown biasa dengan bahasa `ulai-tool` berisi JSON valid:".into(),
        String::new(),
        "```ulai-tool".into(),
        "{".into(),
        "  \"tool\": \"nama_tool\",".into(),
        "  \"arguments\": { \"param\": \"nilai\" },".into(),
        "  \"reason\": \"Penjelasan singkat\"".into(),
        "}".into(),
        "```".into(),
        String::new(),
        "3. Aplikasi Universal Local AI akan otomatis membaca blok `ulai-tool` di jawaban utama (bukan di dalam Thought Process / pemikiran internal), mengeksekusinya di PC lokal, lalu mengirim hasilnya balik sebagai `ulai-tool-result`.".into(),
        "4. JANGAN mengarang hasil. Namun jika hasil `ulai-tool-result` yang diterima SUDAH cukup untuk menjawab permintaan pengguna, JANGAN panggil tool lagi — langsung berikan jawaban akhir yang jelas.".into(),
        "5. Jangan mengulang panggilan tool yang sama jika hasilnya sudah berhasil diterima.".into(),
        String::new(),
        "Daftar tool yang tersedia:".into(),
    ];

    for t in tools {
        lines.push(format!(
            "- {}: {} | Schema: {}",
            t.name, t.description, t.input_schema
        ));
    }

    lines.push(String::new());
    lines.push(
        "Jika pesan ini adalah inisialisasi awal tanpa tugas spesifik, cukup balas singkat: 'Siap, terhubung ke Universal Local AI Agent.' lalu tunggu perintah pengguna.".into(),
    );

    lines.join("\n")
}

pub async fn execute_tool(
    req: ToolCallRequest,
    config: &Arc<RwLock<AppConfig>>,
    permissions: &Arc<PermissionManager>,
    cdp_port: u16,
) -> ToolCallResult {
    let started = Instant::now();

    if let Err(err) = permissions
        .authorize(
            config,
            &req.tool,
            &req.arguments,
            &req.source,
            req.reason.clone(),
        )
        .await
    {
        return ToolCallResult {
            id: req.id,
            tool: req.tool,
            ok: false,
            data: None,
            error: Some(err),
            duration_ms: started.elapsed().as_millis() as u64,
        };
    }

    let active_root = config.read().await.active_root.clone();
    let args = if req.arguments.is_null() {
        json!({})
    } else {
        req.arguments.clone()
    };

    let outcome = if req.tool.starts_with("fs_") {
        let name = req.tool.clone();
        tokio::task::spawn_blocking(move || fs_tools::execute_fs_tool(&name, &args, &active_root))
            .await
            .unwrap_or_else(|e| Err(format!("Task panic: {e}")))
    } else if req.tool == "terminal_run" {
        terminal_tools::execute_terminal_tool(&args, &active_root).await
    } else if req.tool.starts_with("system_") {
        let name = req.tool.clone();
        tokio::task::spawn_blocking(move || system_tools::execute_system_tool(&name, &args))
            .await
            .unwrap_or_else(|e| Err(format!("Task panic: {e}")))
    } else if req.tool.starts_with("browser_") {
        browser_tools::execute_browser_tool(&req.tool, &args, cdp_port, &active_root).await
    } else {
        Err(format!("Tool \"{}\" tidak dikenal.", req.tool))
    };

    match outcome {
        Ok(data) => ToolCallResult {
            id: req.id,
            tool: req.tool,
            ok: true,
            data: Some(data),
            error: None,
            duration_ms: started.elapsed().as_millis() as u64,
        },
        Err(err) => ToolCallResult {
            id: req.id,
            tool: req.tool,
            ok: false,
            data: None,
            error: Some(err),
            duration_ms: started.elapsed().as_millis() as u64,
        },
    }
}
