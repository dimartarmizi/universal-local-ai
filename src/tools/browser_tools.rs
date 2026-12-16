use crate::cdp_bridge::{http_client, is_supported_ai_url};
use crate::config::clean_path;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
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
    let targets: Vec<CdpTargetInfo> = http_client()
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("CDP error: {e}"))?
        .json()
        .await
        .map_err(|e| format!("CDP JSON error: {e}"))?;

    Ok(targets
        .into_iter()
        .filter(|t| t.target_type == "page" && t.web_socket_debugger_url.is_some())
        .collect())
}

async fn cdp_call(ws_url: &str, method: &str, params: Value) -> Result<Value, String> {
    let (mut ws, _) = connect_async(ws_url).await.map_err(|e| e.to_string())?;
    ws.send(Message::Text(
        json!({ "id": 1, "method": method, "params": params })
            .to_string()
            .into(),
    ))
    .await
    .map_err(|e| e.to_string())?;

    while let Some(Ok(Message::Text(txt))) = ws.next().await {
        if let Ok(val) = serde_json::from_str::<Value>(&txt) {
            if val["id"].as_u64() == Some(1) {
                let _ = ws.close(None).await;
                if let Some(err) = val.get("error") {
                    return Err(format!("CDP error: {err}"));
                }
                return Ok(val.get("result").cloned().unwrap_or(Value::Null));
            }
        }
    }
    Err("Koneksi CDP tertutup.".into())
}

async fn pick_target(cdp_port: u16, tab_id: Option<&str>) -> Result<CdpTargetInfo, String> {
    let targets = fetch_page_targets(cdp_port).await?;
    if let Some(id) = tab_id {
        return targets
            .into_iter()
            .find(|t| t.id == id)
            .ok_or_else(|| format!("Tab '{id}' tidak ditemukan."));
    }
    if let Some(idx) = targets
        .iter()
        .position(|t| !t.url.starts_with("http://127.0.0.1:") && !is_supported_ai_url(&t.url))
    {
        return Ok(targets.into_iter().nth(idx).unwrap());
    }
    targets
        .into_iter()
        .next()
        .ok_or_else(|| "Tidak ada tab browser terbuka.".into())
}

async fn eval_in_tab(cdp_port: u16, tab_id: Option<&str>, expr: String) -> Result<(CdpTargetInfo, Value), String> {
    let target = pick_target(cdp_port, tab_id).await?;
    let ws_url = target.web_socket_debugger_url.as_deref().unwrap();
    let res = cdp_call(
        ws_url,
        "Runtime.evaluate",
        json!({ "expression": expr, "returnByValue": true }),
    )
    .await?;
    let val = res["result"]["value"].clone();
    Ok((target, val))
}

pub async fn execute_browser_tool(
    name: &str,
    args: &Value,
    cdp_port: u16,
    allowed_root: &str,
) -> Result<Value, String> {
    let tab_id = args.get("tabId").and_then(|v| v.as_str());

    match name {
        "browser_list_tabs" => {
            let tabs: Vec<Value> = fetch_page_targets(cdp_port)
                .await?
                .into_iter()
                .map(|t| json!({ "tabId": t.id, "title": t.title, "url": t.url }))
                .collect();
            Ok(json!({ "tabs": tabs }))
        }

        "browser_open_url" => {
            let url = args
                .get("url")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'url' wajib diisi.")?;
            if !url.starts_with("http://") && !url.starts_with("https://") {
                return Err("Hanya protokol http:// dan https:// yang diizinkan.".into());
            }
            let created: CdpTargetInfo = http_client()
                .put(format!("http://127.0.0.1:{cdp_port}/json/new?{url}"))
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json()
                .await
                .map_err(|e| e.to_string())?;
            tokio::time::sleep(std::time::Duration::from_millis(700)).await;
            Ok(json!({ "tabId": created.id, "url": created.url, "title": created.title }))
        }

        "browser_get_text" => {
            let sel = serde_json::to_string(
                args.get("selector").and_then(|v| v.as_str()).unwrap_or("body"),
            )
            .unwrap();
            let max_chars = args
                .get("maxChars")
                .and_then(|v| v.as_u64())
                .unwrap_or(12_000)
                .min(100_000) as usize;
            let expr = format!(
                "(() => {{ const el = document.querySelector({sel}); return JSON.stringify({{ title: document.title, url: location.href, text: el ? (el.innerText || '') : '' }}); }})()"
            );
            let (target, val) = eval_in_tab(cdp_port, tab_id, expr).await?;
            let parsed: Value = serde_json::from_str(val.as_str().unwrap_or("{}")).unwrap_or_default();
            let full = parsed["text"].as_str().unwrap_or("");
            let truncated = full.chars().count() > max_chars;
            let text: String = full.chars().take(max_chars).collect();
            Ok(json!({
                "tabId": target.id,
                "url": parsed["url"].as_str().unwrap_or(&target.url),
                "title": parsed["title"].as_str().unwrap_or(&target.title),
                "truncated": truncated,
                "text": text
            }))
        }

        "browser_click" => {
            let selector = args
                .get("selector")
                .and_then(|v| v.as_str())
                .ok_or("Parameter 'selector' wajib diisi.")?;
            let sel = serde_json::to_string(selector).unwrap();
            let expr = format!(
                "(() => {{ const el = document.querySelector({sel}); if (!el) return false; el.click(); return true; }})()"
            );
            let (target, val) = eval_in_tab(cdp_port, tab_id, expr).await?;
            if val.as_bool() != Some(true) {
                return Err(format!("Selector '{selector}' tidak ditemukan."));
            }
            Ok(json!({ "tabId": target.id, "clicked": selector, "url": target.url }))
        }

        "browser_type" => {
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
            let sel = serde_json::to_string(selector).unwrap();
            let txt = serde_json::to_string(text).unwrap();
            let expr = format!(
                "(() => {{ const el = document.querySelector({sel}); if (!el) return false; el.focus(); if ('value' in el) el.value = {txt}; else el.textContent = {txt}; el.dispatchEvent(new Event('input', {{ bubbles: true }})); if ({press_enter}) el.dispatchEvent(new KeyboardEvent('keydown', {{ key: 'Enter', bubbles: true }})); return true; }})()"
            );
            let (target, val) = eval_in_tab(cdp_port, tab_id, expr).await?;
            if val.as_bool() != Some(true) {
                return Err(format!("Input '{selector}' tidak ditemukan."));
            }
            Ok(json!({ "tabId": target.id, "typed": selector, "length": text.len() }))
        }

        "browser_screenshot" => {
            let target = pick_target(cdp_port, tab_id).await?;
            let ws_url = target.web_socket_debugger_url.as_deref().unwrap();
            let res = cdp_call(ws_url, "Page.captureScreenshot", json!({ "format": "png" })).await?;
            let b64 = res["data"].as_str().ok_or("Gagal mengambil screenshot.")?;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|e| e.to_string())?;
            let shot_dir = PathBuf::from(allowed_root).join("screenshots");
            fs::create_dir_all(&shot_dir).map_err(|e| e.to_string())?;
            let ts = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let full_path = shot_dir.join(format!("shot_{ts}.png"));
            fs::write(&full_path, bytes).map_err(|e| e.to_string())?;
            Ok(json!({ "tabId": target.id, "url": target.url, "path": clean_path(&full_path) }))
        }

        _ => Err(format!("Unknown browser tool: {name}")),
    }
}
