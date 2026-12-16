use crate::config::strip_windows_verbatim;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CdpTargetInfo {
    pub id: String,
    #[serde(rename = "type")]
    pub target_type: String,
    pub title: String,
    pub url: String,
    pub web_socket_debugger_url: Option<String>,
}

pub async fn fetch_page_targets(cdp_port: u16) -> Result<Vec<CdpTargetInfo>, String> {
    let url = format!("http://127.0.0.1:{cdp_port}/json/list");
    let client = reqwest::Client::new();
    let targets: Vec<CdpTargetInfo> = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Gagal terhubung ke CDP ({url}): {e}"))?
        .json()
        .await
        .map_err(|e| format!("Gagal membaca daftar tab CDP: {e}"))?;

    Ok(targets
        .into_iter()
        .filter(|t| t.target_type == "page" && t.web_socket_debugger_url.is_some())
        .collect())
}

async fn cdp_oneshot(ws_url: &str, method: &str, params: Value) -> Result<Value, String> {
    let (mut ws, _) = connect_async(ws_url)
        .await
        .map_err(|e| format!("Gagal konek WebSocket CDP: {e}"))?;

    let req = json!({
        "id": 1,
        "method": method,
        "params": params
    });
    ws.send(Message::Text(req.to_string().into()))
        .await
        .map_err(|e| format!("Gagal mengirim perintah CDP: {e}"))?;

    while let Some(msg) = ws.next().await {
        let msg = msg.map_err(|e| format!("Error menerima balasan CDP: {e}"))?;
        if let Message::Text(txt) = msg {
            if let Ok(val) = serde_json::from_str::<Value>(&txt) {
                if val.get("id").and_then(|v| v.as_u64()) == Some(1) {
                    let _ = ws.close(None).await;
                    if let Some(err) = val.get("error") {
                        return Err(format!("CDP error: {err}"));
                    }
                    return Ok(val.get("result").cloned().unwrap_or(Value::Null));
                }
            }
        }
    }

    Err("Koneksi CDP tertutup sebelum ada balasan.".into())
}

async fn resolve_target_ws(cdp_port: u16, tab_id: Option<&str>) -> Result<CdpTargetInfo, String> {
    let targets = fetch_page_targets(cdp_port).await?;
    if let Some(id) = tab_id {
        if let Some(found) = targets.into_iter().find(|t| t.id == id) {
            return Ok(found);
        }
        return Err(format!("Tab ID '{id}' tidak ditemukan."));
    }
    // Prefer a non-launcher, non-AI tab if one exists; otherwise first tab
    let non_hub = targets.iter().position(|t| {
        !t.url.starts_with("http://127.0.0.1:")
            && !t.url.contains("chatgpt.com")
            && !t.url.contains("gemini.google.com")
            && !t.url.contains("deepseek.com")
            && !t.url.contains("meta.ai")
            && !t.url.contains("claude.ai")
            && !t.url.contains("z.ai")
    });
    if let Some(idx) = non_hub {
        return Ok(targets.into_iter().nth(idx).unwrap());
    }
    targets
        .into_iter()
        .next()
        .ok_or_else(|| "Tidak ada tab browser yang terbuka.".into())
}

pub async fn execute_browser_tool(
    name: &str,
    args: &Value,
    cdp_port: u16,
    allowed_root: &str,
) -> Result<Value, String> {
    match name {
        "browser_list_tabs" => {
            let targets = fetch_page_targets(cdp_port).await?;
            let list: Vec<Value> = targets
                .into_iter()
                .map(|t| {
                    json!({
                        "tabId": t.id,
                        "title": t.title,
                        "url": t.url
                    })
                })
                .collect();
            Ok(json!({ "tabs": list }))
        }

        "browser_open_url" => {
            let url = args
                .get("url")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'url' wajib diisi.")?;
            if !url.starts_with("http://") && !url.starts_with("https://") {
                return Err("Hanya protokol http:// dan https:// yang diizinkan.".into());
            }
            let client = reqwest::Client::new();
            let create_url = format!("http://127.0.0.1:{cdp_port}/json/new?{url}");
            // Chrome 111+ prefers PUT for /json/new
            let res = client
                .put(&create_url)
                .send()
                .await
                .map_err(|e| format!("Gagal membuka tab baru via CDP: {e}"))?;
            let created: CdpTargetInfo = res
                .json()
                .await
                .map_err(|e| format!("Gagal membaca respon tab baru: {e}"))?;
            // Give page a brief moment to start loading
            tokio::time::sleep(std::time::Duration::from_millis(800)).await;
            Ok(json!({
                "tabId": created.id,
                "url": created.url,
                "title": created.title
            }))
        }

        "browser_get_text" => {
            let tab_id = args.get("tabId").and_then(|v| v.as_str());
            let selector = args.get("selector").and_then(|v| v.as_str()).unwrap_or("body");
            let max_chars = args
                .get("maxChars")
                .and_then(|v| v.as_u64())
                .unwrap_or(12_000)
                .min(100_000) as usize;
            let target = resolve_target_ws(cdp_port, tab_id).await?;
            let ws_url = target.web_socket_debugger_url.unwrap();

            let sel_json = serde_json::to_string(selector).unwrap();
            let expr = format!(
                "(() => {{ const el = document.querySelector({sel_json}); return JSON.stringify({{ title: document.title, url: location.href, text: (el ? (el.innerText || el.textContent || '') : '') }}); }})()"
            );
            let res = cdp_oneshot(
                &ws_url,
                "Runtime.evaluate",
                json!({ "expression": expr, "returnByValue": true }),
            )
            .await?;

            let raw_str = res["result"]["value"].as_str().unwrap_or("{}");
            let parsed: Value = serde_json::from_str(raw_str).unwrap_or_else(|_| json!({}));
            let full_text = parsed["text"].as_str().unwrap_or("");
            let truncated = full_text.chars().count() > max_chars;
            let text: String = full_text.chars().take(max_chars).collect();

            Ok(json!({
                "tabId": target.id,
                "url": parsed["url"].as_str().unwrap_or(&target.url),
                "title": parsed["title"].as_str().unwrap_or(&target.title),
                "truncated": truncated,
                "text": text
            }))
        }

        "browser_click" => {
            let tab_id = args.get("tabId").and_then(|v| v.as_str());
            let selector = args
                .get("selector")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'selector' wajib diisi.")?;
            let target = resolve_target_ws(cdp_port, tab_id).await?;
            let ws_url = target.web_socket_debugger_url.unwrap();

            let sel_json = serde_json::to_string(selector).unwrap();
            let expr = format!(
                "(() => {{ const el = document.querySelector({sel_json}); if (!el) return 'NOT_FOUND'; el.click(); return 'OK'; }})()"
            );
            let res = cdp_oneshot(
                &ws_url,
                "Runtime.evaluate",
                json!({ "expression": expr, "returnByValue": true }),
            )
            .await?;
            let status = res["result"]["value"].as_str().unwrap_or("ERR");
            if status != "OK" {
                return Err(format!("Elemen dengan selector '{selector}' tidak ditemukan."));
            }
            Ok(json!({ "tabId": target.id, "clicked": selector, "url": target.url }))
        }

        "browser_type" => {
            let tab_id = args.get("tabId").and_then(|v| v.as_str());
            let selector = args
                .get("selector")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'selector' wajib diisi.")?;
            let text = args
                .get("text")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'text' wajib diisi.")?;
            let press_enter = args
                .get("pressEnter")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let target = resolve_target_ws(cdp_port, tab_id).await?;
            let ws_url = target.web_socket_debugger_url.unwrap();

            let sel_json = serde_json::to_string(selector).unwrap();
            let txt_json = serde_json::to_string(text).unwrap();
            let expr = format!(
                "(() => {{ const el = document.querySelector({sel_json}); if (!el) return 'NOT_FOUND'; el.focus(); if ('value' in el) {{ el.value = {txt_json}; }} else {{ el.textContent = {txt_json}; }} el.dispatchEvent(new Event('input', {{ bubbles: true }})); if ({press_enter}) {{ el.dispatchEvent(new KeyboardEvent('keydown', {{ key: 'Enter', bubbles: true }})); }} return 'OK'; }})()"
            );
            let res = cdp_oneshot(
                &ws_url,
                "Runtime.evaluate",
                json!({ "expression": expr, "returnByValue": true }),
            )
            .await?;
            let status = res["result"]["value"].as_str().unwrap_or("ERR");
            if status != "OK" {
                return Err(format!("Input dengan selector '{selector}' tidak ditemukan."));
            }
            Ok(json!({ "tabId": target.id, "typed": selector, "length": text.len() }))
        }

        "browser_screenshot" => {
            let tab_id = args.get("tabId").and_then(|v| v.as_str());
            let target = resolve_target_ws(cdp_port, tab_id).await?;
            let ws_url = target.web_socket_debugger_url.unwrap();

            let res = cdp_oneshot(
                &ws_url,
                "Page.captureScreenshot",
                json!({ "format": "png" }),
            )
            .await?;
            let b64 = res["data"]
                .as_str()
                .ok_or("Gagal mengambil data screenshot dari CDP.")?;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|e| format!("Gagal decode PNG: {e}"))?;

            let shot_dir = PathBuf::from(allowed_root).join("screenshots");
            fs::create_dir_all(&shot_dir).map_err(|e| e.to_string())?;
            let filename = format!("shot_{}.png", chrono::Utc::now().timestamp_millis());
            let full_path = shot_dir.join(filename);
            fs::write(&full_path, bytes).map_err(|e| e.to_string())?;

            Ok(json!({
                "tabId": target.id,
                "url": target.url,
                "path": strip_windows_verbatim(full_path.to_string_lossy().to_string())
            }))
        }

        _ => Err(format!("Unknown browser tool: {name}")),
    }
}
