use crate::config::AppConfig;
use crate::permissions::PermissionManager;
use crate::tools::list_tool_descriptors;
use axum::extract::{Path, State};
use axum::http::{header, StatusCode};
use axum::response::{Html, IntoResponse, Json};
use axum::routing::{get, post};
use axum::Router;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use tokio::sync::RwLock;

const LOGO_PNG: &[u8] = include_bytes!("../assets/logo.png");

#[derive(Clone)]
pub struct HubState {
    pub config: Arc<RwLock<AppConfig>>,
    pub permissions: Arc<PermissionManager>,
}

pub fn create_router(state: HubState) -> Router {
    Router::new()
        .route("/", get(index_page))
        .route("/logo.png", get(logo_png))
        .route("/api/state", get(get_state))
        .route("/api/settings", post(update_settings))
        .route("/api/workspace/pick", post(pick_workspace_folder))
        .route("/api/workspace/select", post(select_workspace))
        .route("/api/approvals", get(list_approvals))
        .route("/api/approvals/{id}/decide", post(decide_approval))
        .with_state(state)
}

async fn logo_png() -> impl IntoResponse {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "image/png")],
        LOGO_PNG,
    )
}

async fn get_state(State(st): State<HubState>) -> Json<Value> {
    let cfg = st.config.read().await;
    let tools = list_tool_descriptors(&cfg);
    let approvals = st.permissions.list_pending().await;
    Json(json!({
        "ok": true,
        "config": *cfg,
        "tools": tools,
        "approvals": approvals
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SettingsPatch {
    auto_approve_all: Option<bool>,
    auto_run: Option<bool>,
    hide_tool_json: Option<bool>,
}

async fn update_settings(
    State(st): State<HubState>,
    Json(patch): Json<SettingsPatch>,
) -> Json<Value> {
    let mut approve_pending = false;
    {
        let mut cfg = st.config.write().await;
        if let Some(v) = patch.auto_approve_all {
            cfg.auto_approve_all = v;
            if v {
                approve_pending = true;
            }
        }
        if let Some(v) = patch.auto_run {
            cfg.auto_run = v;
        }
        if let Some(v) = patch.hide_tool_json {
            cfg.hide_tool_json = v;
        }
        let _ = cfg.save();
    }
    if approve_pending {
        st.permissions.approve_all_pending().await;
    }
    let cfg = st.config.read().await;
    Json(json!({ "ok": true, "config": *cfg }))
}

async fn pick_workspace_folder(State(st): State<HubState>) -> Json<Value> {
    let current = st.config.read().await.active_root.clone();
    let picked = tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title("Pilih Folder Workspace / Proyek untuk Universal Local AI")
            .set_directory(current)
            .pick_folder()
    })
    .await
    .ok()
    .flatten();

    if let Some(path) = picked {
        let path_str = path.to_string_lossy().to_string();
        let mut cfg = st.config.write().await;
        if let Err(e) = cfg.set_active_root(path_str) {
            return Json(json!({ "ok": false, "error": e }));
        }
        return Json(json!({ "ok": true, "config": *cfg }));
    }

    Json(json!({ "ok": false, "cancelled": true }))
}

#[derive(Deserialize)]
struct SelectWorkspaceReq {
    path: String,
}

async fn select_workspace(
    State(st): State<HubState>,
    Json(req): Json<SelectWorkspaceReq>,
) -> Json<Value> {
    let mut cfg = st.config.write().await;
    match cfg.set_active_root(req.path) {
        Ok(_) => Json(json!({ "ok": true, "config": *cfg })),
        Err(e) => Json(json!({ "ok": false, "error": e })),
    }
}

async fn list_approvals(State(st): State<HubState>) -> Json<Value> {
    let approvals = st.permissions.list_pending().await;
    Json(json!({ "ok": true, "approvals": approvals }))
}

#[derive(Deserialize)]
struct DecideReq {
    approved: bool,
}

async fn decide_approval(
    State(st): State<HubState>,
    Path(id): Path<String>,
    Json(req): Json<DecideReq>,
) -> Json<Value> {
    let ok = st.permissions.decide(&id, req.approved).await;
    Json(json!({ "ok": ok }))
}

async fn index_page() -> Html<&'static str> {
    Html(LAUNCHER_HTML)
}

const LAUNCHER_HTML: &str = r#"<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Universal Local AI</title>
  <link rel="icon" href="/logo.png" />
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0; padding: 40px 20px 64px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif;
      background: #09090b; color: #e4e4e7;
      -webkit-font-smoothing: antialiased;
    }
    .wrap { max-width: 720px; margin: 0 auto; }

    .header {
      display: flex; align-items: center; gap: 12px;
      margin-bottom: 32px;
    }
    .header img { width: 32px; height: 32px; border-radius: 8px; }
    .header h1 { margin: 0; font-size: 16px; font-weight: 600; color: #fafafa; letter-spacing: -0.01em; }
    .header p { margin: 2px 0 0; font-size: 12.5px; color: #71717a; }

    section { margin-bottom: 24px; }
    .section-title {
      font-size: 11.5px; font-weight: 500; text-transform: uppercase;
      letter-spacing: 0.05em; color: #71717a; margin: 0 0 10px;
    }

    .panel {
      background: #111113; border: 1px solid #27272a;
      border-radius: 10px; padding: 14px;
    }

    .grid-ai {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px;
    }
    @media (max-width: 600px) { .grid-ai { grid-template-columns: repeat(2, 1fr); } }
    .ai-link {
      display: flex; flex-direction: column; gap: 2px;
      text-decoration: none; background: #111113;
      border: 1px solid #27272a; border-radius: 9px;
      padding: 12px 14px; color: #fafafa;
      transition: border-color 0.15s, background 0.15s;
    }
    .ai-link:hover { border-color: #52525b; background: #18181b; }
    .ai-link strong { font-size: 13.5px; font-weight: 500; }
    .ai-link span { font-size: 11.5px; color: #71717a; }

    .ws-row { display: flex; gap: 8px; align-items: center; }
    .ws-path {
      flex: 1; background: #09090b; border: 1px solid #27272a; border-radius: 7px;
      padding: 8px 11px; font-family: inherit;
      font-size: 12.5px; color: #d4d4d8; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .recent-row { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
    .recent-row:empty { display: none; }

    button {
      font-family: inherit; border-radius: 7px; padding: 8px 13px;
      font-size: 12.5px; font-weight: 500; cursor: pointer;
      transition: opacity 0.15s, background 0.15s, border-color 0.15s;
    }
    .btn-primary { background: #fafafa; color: #09090b; border: 0; font-weight: 600; }
    .btn-primary:hover:not(:disabled) { opacity: 0.88; }
    .btn-ghost { background: transparent; color: #a1a1aa; border: 1px solid #27272a; padding: 5px 9px; font-size: 11.5px; }
    .btn-ghost:hover { color: #fafafa; border-color: #3f3f46; background: #18181b; }
    .btn-danger { background: transparent; color: #f87171; border: 1px solid #3f3f46; }
    .btn-danger:hover { background: rgba(239,68,68,0.08); }

    .pref-list { display: flex; flex-direction: column; }
    .pref-item {
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      padding: 10px 0; border-bottom: 1px solid #1f1f23;
    }
    .pref-item:first-child { padding-top: 2px; }
    .pref-item:last-child { border-bottom: 0; padding-bottom: 2px; }
    .pref-label { font-size: 13px; color: #e4e4e7; }
    .pref-desc { font-size: 11.5px; color: #71717a; margin-top: 2px; }

    .switch { position: relative; display: inline-block; width: 34px; height: 20px; flex-shrink: 0; }
    .switch input { opacity: 0; width: 0; height: 0; }
    .slider {
      position: absolute; inset: 0; cursor: pointer;
      background: #27272a; border-radius: 999px; transition: background 0.15s;
    }
    .slider::before {
      content: ""; position: absolute; left: 2px; top: 2px;
      width: 16px; height: 16px; border-radius: 50%;
      background: #a1a1aa; transition: transform 0.15s, background 0.15s;
    }
    .switch input:checked + .slider { background: hsl(228, 97%, 48%); }
    .switch input:checked + .slider::before { transform: translateX(14px); background: #fff; }

    .approval-box { border-color: #3f3f46; }
    .approval-entry { padding: 10px 0; border-top: 1px solid #27272a; }
    .approval-entry:first-child { border-top: 0; padding-top: 0; }
    pre {
      background: #09090b; border: 1px solid #27272a; padding: 10px;
      border-radius: 7px; overflow-x: auto; font-family: inherit; font-size: 12px; color: #d4d4d8; margin: 8px 0;
    }

    details {
      background: #111113; border: 1px solid #27272a; border-radius: 10px;
      padding: 12px 14px;
    }
    summary {
      cursor: pointer; font-size: 12.5px; color: #a1a1aa; font-weight: 500;
      list-style: none; display: flex; justify-content: space-between; align-items: center;
    }
    summary::-webkit-details-marker { display: none; }
    .tools-grid {
      display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px;
      margin-top: 12px; padding-top: 12px; border-top: 1px solid #1f1f23;
    }
    @media (max-width: 600px) { .tools-grid { grid-template-columns: 1fr; } }
    .tool-row { font-size: 12px; color: #71717a; }
    .tool-row code {
      font-family: inherit; font-weight: 500;
      color: #e4e4e7; font-size: 12px;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="header">
      <img src="/logo.png" alt="Universal Local AI" />
      <div>
        <h1>Universal Local AI</h1>
        <p>Buka tab AI di bawah, lalu klik Hubungkan di pojok kanan bawah halaman chat.</p>
      </div>
    </header>

    <section>
      <div class="section-title">AI Web</div>
      <div class="grid-ai">
        <a class="ai-link" href="https://chatgpt.com" target="_blank"><strong>ChatGPT</strong><span>chatgpt.com</span></a>
        <a class="ai-link" href="https://gemini.google.com" target="_blank"><strong>Gemini</strong><span>gemini.google.com</span></a>
        <a class="ai-link" href="https://chat.deepseek.com" target="_blank"><strong>DeepSeek</strong><span>chat.deepseek.com</span></a>
        <a class="ai-link" href="https://www.meta.ai" target="_blank"><strong>Meta AI</strong><span>meta.ai</span></a>
        <a class="ai-link" href="https://claude.ai" target="_blank"><strong>Claude</strong><span>claude.ai</span></a>
        <a class="ai-link" href="https://grok.com" target="_blank"><strong>Grok</strong><span>grok.com</span></a>
        <a class="ai-link" href="https://chat.qwen.ai" target="_blank"><strong>Qwen</strong><span>chat.qwen.ai</span></a>
        <a class="ai-link" href="https://chat.z.ai" target="_blank"><strong>Z.ai</strong><span>chat.z.ai</span></a>
      </div>
    </section>

    <section>
      <div class="section-title">Workspace</div>
      <div class="panel">
        <div class="ws-row">
          <div id="wsPath" class="ws-path">Memuat...</div>
          <button id="pickBtn" class="btn-primary" onclick="pickFolder()">Pilih Folder</button>
        </div>
        <div id="recentWs" class="recent-row"></div>
      </div>
    </section>

    <section>
      <div class="section-title">Pengaturan</div>
      <div class="panel pref-list">
        <div class="pref-item">
          <div>
            <div class="pref-label">Auto-run &amp; kirim hasil</div>
            <div class="pref-desc">Jalankan perintah tool otomatis dan kirim balik ke chat AI</div>
          </div>
          <label class="switch"><input id="autoRun" type="checkbox" onchange="saveSettings()" /><span class="slider"></span></label>
        </div>
        <div class="pref-item">
          <div>
            <div class="pref-label">Auto-approve semua tool</div>
            <div class="pref-desc">Lewati konfirmasi manual untuk operasi tulis file dan terminal</div>
          </div>
          <label class="switch"><input id="autoApprove" type="checkbox" onchange="saveSettings()" /><span class="slider"></span></label>
        </div>
        <div class="pref-item">
          <div>
            <div class="pref-label">Sembunyikan JSON tool</div>
            <div class="pref-desc">Lipat blok JSON perintah dan hasil agar chat tetap ringkas</div>
          </div>
          <label class="switch"><input id="hideJson" type="checkbox" onchange="saveSettings()" /><span class="slider"></span></label>
        </div>
      </div>
    </section>

    <section id="approvalsCard" style="display:none;">
      <div class="section-title">Menunggu Persetujuan</div>
      <div id="approvalsList" class="panel approval-box"></div>
    </section>

    <section>
      <details>
        <summary>
          <span>Tools tersedia (<span id="toolCount">0</span>)</span>
          <span style="font-size:11px;color:#71717a;">Lihat daftar</span>
        </summary>
        <div id="toolsGrid" class="tools-grid"></div>
      </details>
    </section>
  </div>

  <script>
    async function refresh() {
      try {
        const res = await fetch('/api/state');
        const data = await res.json();
        const cfg = data.config;

        document.getElementById('wsPath').textContent = cfg.activeRoot;
        document.getElementById('autoRun').checked = Boolean(cfg.autoRun);
        document.getElementById('autoApprove').checked = Boolean(cfg.autoApproveAll);
        document.getElementById('hideJson').checked = Boolean(cfg.hideToolJson);

        const recentEl = document.getElementById('recentWs');
        recentEl.innerHTML = '';
        (cfg.recentRoots || []).forEach(r => {
          if (r === cfg.activeRoot) return;
          const b = document.createElement('button');
          b.className = 'btn-ghost';
          b.textContent = r;
          b.onclick = () => selectFolder(r);
          recentEl.appendChild(b);
        });

        const approvals = data.approvals || [];
        const card = document.getElementById('approvalsCard');
        const list = document.getElementById('approvalsList');
        if (approvals.length > 0) {
          card.style.display = 'block';
          list.innerHTML = approvals.map(a => `
            <div class="approval-entry">
              <div style="font-size:13px;font-weight:500;color:#fafafa;">${a.tool} <span style="color:#71717a;font-weight:400;">(${a.source})</span></div>
              ${a.reason ? `<div style="font-size:12px;color:#a1a1aa;margin-top:2px;">${a.reason}</div>` : ''}
              <pre>${JSON.stringify(a.arguments, null, 2)}</pre>
              <div style="display:flex;gap:8px;">
                <button class="btn-primary" onclick="decide('${a.id}', true)">Izinkan</button>
                <button class="btn-danger" onclick="decide('${a.id}', false)">Tolak</button>
              </div>
            </div>
          `).join('');
        } else {
          card.style.display = 'none';
        }

        const tools = data.tools || [];
        document.getElementById('toolCount').textContent = tools.length;
        const grid = document.getElementById('toolsGrid');
        if (grid.childElementCount !== tools.length) {
          grid.innerHTML = tools.map(t => `
            <div class="tool-row">
              <code>${t.name}</code> — ${t.description}
            </div>
          `).join('');
        }
      } catch (e) { console.error(e); }
    }

    async function saveSettings() {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autoRun: document.getElementById('autoRun').checked,
          autoApproveAll: document.getElementById('autoApprove').checked,
          hideToolJson: document.getElementById('hideJson').checked
        })
      });
      refresh();
    }

    async function pickFolder() {
      const btn = document.getElementById('pickBtn');
      btn.disabled = true;
      try {
        await fetch('/api/workspace/pick', { method: 'POST' });
        await refresh();
      } finally { btn.disabled = false; }
    }

    async function selectFolder(path) {
      await fetch('/api/workspace/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path })
      });
      refresh();
    }

    async function decide(id, approved) {
      await fetch('/api/approvals/' + encodeURIComponent(id) + '/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved })
      });
      refresh();
    }

    refresh();
    setInterval(refresh, 1500);
  </script>
</body>
</html>"#;
