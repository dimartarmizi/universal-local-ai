use crate::config::{browser_profile_dir, AppConfig};
use crate::permissions::PermissionManager;
use crate::tools::browser_tools::fetch_page_targets;
use crate::tools::{build_system_prompt, execute_tool, ToolCallRequest};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Arc;
use tokio::sync::{mpsc, Mutex, RwLock};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

const INJECTED_BRIDGE_JS: &str = include_str!("injected_bridge.js");

const AI_DOMAINS: &[&str] = &[
    "chatgpt.com",
    "chat.openai.com",
    "gemini.google.com",
    "chat.deepseek.com",
    "meta.ai",
    "claude.ai",
    "grok.com",
    "chat.qwen.ai",
    "chat.z.ai",
];

pub fn is_supported_ai_url(url: &str) -> bool {
    let lower = url.to_lowercase();
    AI_DOMAINS.iter().any(|d| lower.contains(d))
}

pub fn find_browser_executable() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let local_app_data = std::env::var("LOCALAPPDATA").unwrap_or_default();
        let candidates = [
            r"C:\Program Files\Google\Chrome\Application\chrome.exe".to_string(),
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe".to_string(),
            format!(r"{local_app_data}\Google\Chrome\Application\chrome.exe"),
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe".to_string(),
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe".to_string(),
            r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe".to_string(),
            format!(r"{local_app_data}\BraveSoftware\Brave-Browser\Application\brave.exe"),
        ];
        for c in candidates {
            let p = PathBuf::from(&c);
            if p.exists() {
                return Some(p);
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let candidates = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        ];
        for c in candidates {
            let p = PathBuf::from(c);
            if p.exists() {
                return Some(p);
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let candidates = [
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
            "/usr/bin/microsoft-edge",
        ];
        for c in candidates {
            let p = PathBuf::from(c);
            if p.exists() {
                return Some(p);
            }
        }
    }

    None
}

pub fn launch_browser(cdp_port: u16, start_url: &str) -> Result<Child, String> {
    let exe = find_browser_executable().ok_or(
        "Tidak ditemukan Google Chrome, Microsoft Edge, atau Brave di komputer ini.",
    )?;
    let profile = browser_profile_dir();

    println!(
        "[Browser] Membuka {} (CDP port {})...",
        exe.display(),
        cdp_port
    );

    Command::new(exe)
        .arg(format!("--remote-debugging-port={cdp_port}"))
        .arg(format!("--user-data-dir={}", profile.to_string_lossy()))
        .arg("--no-first-run")
        .arg("--no-default-browser-check")
        .arg(start_url)
        .spawn()
        .map_err(|e| format!("Gagal meluncurkan browser: {e}"))
}

pub async fn run_cdp_watcher(
    cdp_port: u16,
    hub_url: String,
    config: Arc<RwLock<AppConfig>>,
    permissions: Arc<PermissionManager>,
) {
    let attached = Arc::new(Mutex::new(HashSet::<String>::new()));

    loop {
        if let Ok(targets) = fetch_page_targets(cdp_port).await {
            for target in targets {
                if !is_supported_ai_url(&target.url) {
                    continue;
                }
                let Some(ws_url) = target.web_socket_debugger_url else {
                    continue;
                };

                let mut guard = attached.lock().await;
                if guard.contains(&target.id) {
                    continue;
                }
                guard.insert(target.id.clone());
                drop(guard);

                let target_id = target.id.clone();
                let target_url = target.url.clone();
                let attached_clone = Arc::clone(&attached);
                let config_clone = Arc::clone(&config);
                let perms_clone = Arc::clone(&permissions);
                let hub_url_clone = hub_url.clone();

                tokio::spawn(async move {
                    println!("[CDP] Terhubung ke tab AI: {target_url}");
                    if let Err(e) = attach_to_tab(
                        &ws_url,
                        cdp_port,
                        &hub_url_clone,
                        config_clone,
                        perms_clone,
                    )
                    .await
                    {
                        eprintln!("[CDP] Koneksi tab ({target_url}) berakhir: {e}");
                    }
                    attached_clone.lock().await.remove(&target_id);
                });
            }
        }

        tokio::time::sleep(std::time::Duration::from_millis(1200)).await;
    }
}

async fn attach_to_tab(
    ws_url: &str,
    cdp_port: u16,
    hub_url: &str,
    config: Arc<RwLock<AppConfig>>,
    permissions: Arc<PermissionManager>,
) -> Result<(), String> {
    let (ws, _) = connect_async(ws_url)
        .await
        .map_err(|e| format!("WebSocket connect gagal: {e}"))?;

    let (mut sink, mut stream) = ws.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();

    let writer = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            if sink.send(Message::Text(msg.into())).await.is_err() {
                break;
            }
        }
    });

    let send_cdp = |id: u64, method: &str, params: Value| {
        let payload = json!({ "id": id, "method": method, "params": params }).to_string();
        let _ = tx.send(payload);
    };

    // Enable Page & Runtime domains, expose private `ulaiCall` binding, and inject bridge
    send_cdp(1, "Page.enable", json!({}));
    send_cdp(2, "Runtime.enable", json!({}));
    send_cdp(3, "Runtime.addBinding", json!({ "name": "ulaiCall" }));
    send_cdp(
        4,
        "Page.addScriptToEvaluateOnNewDocument",
        json!({ "source": INJECTED_BRIDGE_JS }),
    );
    send_cdp(
        5,
        "Runtime.evaluate",
        json!({ "expression": INJECTED_BRIDGE_JS }),
    );

    let next_id = Arc::new(std::sync::atomic::AtomicU64::new(100));

    while let Some(msg) = stream.next().await {
        let Ok(Message::Text(txt)) = msg else {
            continue;
        };
        let Ok(val) = serde_json::from_str::<Value>(&txt) else {
            continue;
        };

        let method = val.get("method").and_then(|v| v.as_str()).unwrap_or("");

        // Re-inject bridge if SPA or navigation clears window state
        if method == "Page.loadEventFired" || method == "Page.navigatedWithinDocument" {
            let id = next_id.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            send_cdp(id, "Runtime.addBinding", json!({ "name": "ulaiCall" }));
            let id2 = next_id.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            send_cdp(
                id2,
                "Runtime.evaluate",
                json!({ "expression": INJECTED_BRIDGE_JS }),
            );
            continue;
        }

        if method == "Runtime.bindingCalled"
            && val["params"]["name"].as_str() == Some("ulaiCall")
        {
            let Some(payload_str) = val["params"]["payload"].as_str() else {
                continue;
            };
            let Ok(req_val) = serde_json::from_str::<Value>(payload_str) else {
                continue;
            };
            let call_id = req_val["callId"].as_str().unwrap_or("").to_string();
            let action = req_val["action"].as_str().unwrap_or("").to_string();
            let payload = req_val.get("payload").cloned().unwrap_or(json!({}));

            let tx_clone = tx.clone();
            let next_id_clone = Arc::clone(&next_id);
            let config_clone = Arc::clone(&config);
            let perms_clone = Arc::clone(&permissions);
            let hub_url_owned = hub_url.to_string();

            tokio::spawn(async move {
                let result: Result<Value, String> = match action.as_str() {
                    "get_state" => {
                        let cfg = config_clone.read().await;
                        Ok(json!({
                            "activeRoot": cfg.active_root,
                            "autoApproveAll": cfg.auto_approve_all,
                            "autoRun": cfg.auto_run,
                            "hideToolJson": cfg.hide_tool_json,
                            "hubUrl": hub_url_owned
                        }))
                    }
                    "get_system_prompt" => {
                        let cfg = config_clone.read().await;
                        Ok(json!({ "prompt": build_system_prompt(&cfg) }))
                    }
                    "list_approvals" => {
                        let list = perms_clone.list_pending().await;
                        Ok(json!({ "approvals": list }))
                    }
                    "decide_approval" => {
                        let id = payload["id"].as_str().unwrap_or("");
                        let approved = payload["approved"].as_bool().unwrap_or(false);
                        let ok = perms_clone.decide(id, approved).await;
                        Ok(json!({ "ok": ok }))
                    }
                    "execute_tool" => {
                        match serde_json::from_value::<ToolCallRequest>(payload) {
                            Ok(tool_req) => {
                                let res = execute_tool(
                                    tool_req,
                                    &config_clone,
                                    &perms_clone,
                                    cdp_port,
                                )
                                .await;
                                Ok(serde_json::to_value(res).unwrap_or(json!({})))
                            }
                            Err(e) => Err(format!("Payload tool tidak valid: {e}")),
                        }
                    }
                    _ => Err(format!("Action tidak dikenal: {action}")),
                };

                let (ok, data_val, err_val) = match result {
                    Ok(v) => (true, v, Value::Null),
                    Err(e) => (false, Value::Null, Value::String(e)),
                };

                let call_id_json = serde_json::to_string(&call_id).unwrap();
                let data_json = serde_json::to_string(&data_val).unwrap();
                let err_json = serde_json::to_string(&err_val).unwrap();
                let expr = format!(
                    "window.__ulaiResolve && window.__ulaiResolve({call_id_json}, {ok}, {data_json}, {err_json});"
                );
                let id = next_id_clone.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let msg = json!({
                    "id": id,
                    "method": "Runtime.evaluate",
                    "params": { "expression": expr }
                })
                .to_string();
                let _ = tx_clone.send(msg);
            });
        }
    }

    writer.abort();
    Ok(())
}
