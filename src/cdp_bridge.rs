use crate::config::{browser_profile_dir, AppConfig};
use crate::permissions::PermissionManager;
use crate::tools::browser_tools::fetch_page_targets;
use crate::tools::{build_system_prompt, execute_tool, list_tool_descriptors, ToolCallRequest};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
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

pub fn http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(2))
            .build()
            .unwrap()
    })
}

pub fn is_supported_ai_url(url: &str) -> bool {
    let lower = url.to_lowercase();
    AI_DOMAINS.iter().any(|d| lower.contains(d))
}

fn find_browser_executable() -> Option<PathBuf> {
    let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
    let candidates = [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe".to_string(),
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe".to_string(),
        format!(r"{local}\Google\Chrome\Application\chrome.exe"),
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe".to_string(),
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe".to_string(),
        r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe".to_string(),
    ];
    candidates.into_iter().map(PathBuf::from).find(|p| p.exists())
}

pub async fn is_cdp_alive(cdp_port: u16) -> bool {
    let url = format!("http://127.0.0.1:{cdp_port}/json/version");
    matches!(http_client().get(&url).send().await, Ok(r) if r.status().is_success())
}

pub async fn open_tab_via_cdp(cdp_port: u16, url: &str) -> Result<(), String> {
    http_client()
        .put(format!("http://127.0.0.1:{cdp_port}/json/new?{url}"))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn launch_browser(cdp_port: u16, start_url: &str) -> Result<Child, String> {
    let exe = find_browser_executable()
        .ok_or("Tidak ditemukan Chrome, Edge, atau Brave di komputer ini.")?;
    Command::new(exe)
        .args([
            &format!("--remote-debugging-port={cdp_port}"),
            &format!("--user-data-dir={}", browser_profile_dir().to_string_lossy()),
            "--no-first-run",
            "--no-default-browser-check",
            start_url,
        ])
        .spawn()
        .map_err(|e| format!("Gagal membuka browser: {e}"))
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
            for t in targets {
                if !is_supported_ai_url(&t.url) {
                    continue;
                }
                let Some(ws_url) = t.web_socket_debugger_url else {
                    continue;
                };
                if !attached.lock().await.insert(t.id.clone()) {
                    continue;
                }

                let (id, attached_c, cfg_c, perms_c, hub_c) = (
                    t.id,
                    Arc::clone(&attached),
                    Arc::clone(&config),
                    Arc::clone(&permissions),
                    hub_url.clone(),
                );
                tokio::spawn(async move {
                    let _ = attach_to_tab(&ws_url, cdp_port, &hub_c, cfg_c, perms_c).await;
                    attached_c.lock().await.remove(&id);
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
    let (ws, _) = connect_async(ws_url).await.map_err(|e| e.to_string())?;
    let (mut sink, mut stream) = ws.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();

    let writer = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            if sink.send(Message::Text(msg.into())).await.is_err() {
                break;
            }
        }
    });

    let next_id = Arc::new(AtomicU64::new(1));
    let send = |method: &str, params: Value| {
        let id = next_id.fetch_add(1, Ordering::Relaxed);
        let _ = tx.send(json!({ "id": id, "method": method, "params": params }).to_string());
    };

    send("Page.enable", json!({}));
    send("Runtime.enable", json!({}));
    send("Runtime.addBinding", json!({ "name": "ulaiCall" }));
    send("Page.addScriptToEvaluateOnNewDocument", json!({ "source": INJECTED_BRIDGE_JS }));
    send("Runtime.evaluate", json!({ "expression": INJECTED_BRIDGE_JS }));

    while let Some(Ok(Message::Text(txt))) = stream.next().await {
        let Ok(val) = serde_json::from_str::<Value>(&txt) else {
            continue;
        };
        let method = val["method"].as_str().unwrap_or("");

        if method == "Page.loadEventFired" || method == "Page.navigatedWithinDocument" {
            send("Runtime.addBinding", json!({ "name": "ulaiCall" }));
            send("Runtime.evaluate", json!({ "expression": INJECTED_BRIDGE_JS }));
            continue;
        }

        if method == "Runtime.bindingCalled" && val["params"]["name"].as_str() == Some("ulaiCall") {
            let Some(raw) = val["params"]["payload"].as_str() else {
                continue;
            };
            let Ok(req) = serde_json::from_str::<Value>(raw) else {
                continue;
            };
            let call_id = req["callId"].as_str().unwrap_or("").to_string();
            let action = req["action"].as_str().unwrap_or("").to_string();
            let payload = req.get("payload").cloned().unwrap_or(json!({}));

            let (tx_c, next_c, cfg_c, perms_c, hub_c) = (
                tx.clone(),
                Arc::clone(&next_id),
                Arc::clone(&config),
                Arc::clone(&permissions),
                hub_url.to_string(),
            );

            tokio::spawn(async move {
                let result: Result<Value, String> = match action.as_str() {
                    "get_state" => {
                        let cfg = cfg_c.read().await;
                        let known: Vec<String> =
                            list_tool_descriptors(&cfg).into_iter().map(|t| t.name).collect();
                        Ok(json!({
                            "activeRoot": cfg.active_root,
                            "autoApproveAll": cfg.auto_approve_all,
                            "autoRun": cfg.auto_run,
                            "hideToolJson": cfg.hide_tool_json,
                            "hubUrl": hub_c,
                            "knownTools": known
                        }))
                    }
                    "get_system_prompt" => {
                        Ok(json!({ "prompt": build_system_prompt(&*cfg_c.read().await) }))
                    }
                    "list_approvals" => {
                        Ok(json!({ "approvals": perms_c.list_pending().await }))
                    }
                    "decide_approval" => {
                        let ok = perms_c
                            .decide(
                                payload["id"].as_str().unwrap_or(""),
                                payload["approved"].as_bool().unwrap_or(false),
                            )
                            .await;
                        Ok(json!({ "ok": ok }))
                    }
                    "execute_tool" => match serde_json::from_value::<ToolCallRequest>(payload) {
                        Ok(treq) => {
                            let res = execute_tool(treq, &cfg_c, &perms_c, cdp_port).await;
                            Ok(serde_json::to_value(res).unwrap_or_default())
                        }
                        Err(e) => Err(format!("Payload tidak valid: {e}")),
                    },
                    _ => Err(format!("Action tidak dikenal: {action}")),
                };

                let (ok, data, err) = match result {
                    Ok(v) => (true, v, Value::Null),
                    Err(e) => (false, Value::Null, Value::String(e)),
                };
                let expr = format!(
                    "window.__ulaiResolve?.({}, {}, {}, {});",
                    serde_json::to_string(&call_id).unwrap(),
                    ok,
                    serde_json::to_string(&data).unwrap(),
                    serde_json::to_string(&err).unwrap(),
                );
                let id = next_c.fetch_add(1, Ordering::Relaxed);
                let _ = tx_c.send(
                    json!({ "id": id, "method": "Runtime.evaluate", "params": { "expression": expr } })
                        .to_string(),
                );
            });
        }
    }

    writer.abort();
    Ok(())
}
