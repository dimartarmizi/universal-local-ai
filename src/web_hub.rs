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
  <title>Universal Local AI — Hub</title>
  <link rel="icon" href="/logo.png" />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 28px 18px 60px;
      font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
      background: radial-gradient(circle at top right, #1e293b 0%, #0b1120 55%);
      color: #e2e8f0; min-height: 100vh;
    }
    .wrap { max-width: 960px; margin: 0 auto; }
    .header { display: flex; align-items: center; gap: 16px; margin-bottom: 24px; }
    .header img { width: 56px; height: 56px; border-radius: 14px; box-shadow: 0 8px 24px rgba(56,189,248,0.25); }
    .header h1 { margin: 0; font-size: 24px; }
    .header p { margin: 4px 0 0; color: #94a3b8; font-size: 14px; }
    .badge-live {
      margin-left: auto; background: rgba(34,197,94,0.15); color: #4ade80;
      border: 1px solid rgba(34,197,94,0.4); padding: 6px 12px;
      border-radius: 999px; font-size: 12px; font-weight: 600;
    }
    .card {
      background: rgba(30, 41, 59, 0.78); border: 1px solid #334155;
      border-radius: 14px; padding: 18px; margin-bottom: 18px;
      backdrop-filter: blur(8px);
    }
    .card h2 { margin: 0 0 12px; font-size: 15px; color: #f8fafc; }
    .grid-ai {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(185px, 1fr)); gap: 12px;
    }
    .ai-btn {
      display: flex; flex-direction: column; gap: 4px; text-decoration: none;
      background: #0f172a; border: 1px solid #334155; border-radius: 12px;
      padding: 14px; color: #f8fafc; transition: all 0.15s ease;
    }
    .ai-btn:hover { border-color: #38bdf8; transform: translateY(-2px); background: #162238; }
    .ai-btn strong { font-size: 15px; }
    .ai-btn span { font-size: 12px; color: #94a3b8; }
    .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .ws-path {
      flex: 1; background: #020617; border: 1px solid #334155; border-radius: 8px;
      padding: 10px 12px; font-family: ui-monospace, Consolas, monospace; font-size: 13px; color: #38bdf8;
    }
    button {
      border: 0; border-radius: 8px; padding: 10px 14px; font-weight: 600;
      cursor: pointer; font-size: 13px; color: #fff; background: #2563eb;
    }
    button:hover { opacity: 0.92; }
    button.green { background: #16a34a; }
    button.red { background: #dc2626; }
    button.chip { background: #0f172a; border: 1px solid #334155; color: #cbd5e1; padding: 5px 10px; font-size: 12px; font-weight: 500; }
    .toggles { display: flex; gap: 18px; flex-wrap: wrap; }
    .toggle { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; }
    .toggle input { width: 16px; height: 16px; accent-color: #38bdf8; }
    .tool-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 8px; }
    .tool-item { background: #0f172a; border: 1px solid #1e293b; border-radius: 8px; padding: 9px 11px; font-size: 12px; }
    .tool-item code { color: #38bdf8; font-weight: 600; }
    .pill-policy { float: right; font-size: 10px; padding: 2px 7px; border-radius: 999px; background: #334155; }
    pre { background: #020617; padding: 10px; border-radius: 8px; overflow-x: auto; font-size: 12px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <img src="/logo.png" alt="Logo" />
      <div>
        <h1>Universal Local AI</h1>
        <p>1 File .exe (Rust Native) — Tanpa Extension, Tanpa Token, Tanpa Node.js</p>
      </div>
      <div class="badge-live">● Rust Agent Aktif</div>
    </div>

    <div class="card">
      <h2>1. Pilih AI Favorit Kamu (Klik untuk Buka Tab Baru)</h2>
      <div class="grid-ai">
        <a class="ai-btn" href="https://chatgpt.com" target="_blank"><strong>ChatGPT</strong><span>chatgpt.com</span></a>
        <a class="ai-btn" href="https://gemini.google.com" target="_blank"><strong>Gemini</strong><span>gemini.google.com</span></a>
        <a class="ai-btn" href="https://chat.deepseek.com" target="_blank"><strong>DeepSeek</strong><span>chat.deepseek.com</span></a>
        <a class="ai-btn" href="https://www.meta.ai" target="_blank"><strong>Meta AI</strong><span>meta.ai</span></a>
        <a class="ai-btn" href="https://claude.ai" target="_blank"><strong>Claude</strong><span>claude.ai</span></a>
        <a class="ai-btn" href="https://grok.com" target="_blank"><strong>Grok</strong><span>grok.com</span></a>
        <a class="ai-btn" href="https://chat.qwen.ai" target="_blank"><strong>Qwen Chat</strong><span>chat.qwen.ai</span></a>
        <a class="ai-btn" href="https://chat.z.ai" target="_blank"><strong>Z.ai</strong><span>chat.z.ai</span></a>
      </div>
      <p style="margin:12px 0 0;font-size:12px;color:#94a3b8;">
        Tips: Setelah tab AI terbuka, klik tombol hijau <strong>⚡ Hubungkan</strong> di pojok kanan bawah layar chat AI — langsung jalan!
      </p>
    </div>

    <div class="card">
      <h2>2. Folder Proyek / Workspace Aktif</h2>
      <div class="row">
        <div id="wsPath" class="ws-path">Memuat...</div>
        <button id="pickBtn" onclick="pickFolder()">📂 Pilih Folder</button>
      </div>
      <div id="recentWs" class="row" style="margin-top:10px;"></div>
    </div>

    <div class="card">
      <h2>3. Mode Otomatis &amp; Tampilan</h2>
      <div class="toggles">
        <label class="toggle">
          <input id="autoRun" type="checkbox" onchange="saveSettings()" />
          <span>Full-Auto (Auto-Run &amp; Auto-Kirim Hasil)</span>
        </label>
        <label class="toggle">
          <input id="autoApprove" type="checkbox" onchange="saveSettings()" />
          <span style="color:#fbbf24;">Auto-Approve Semua Tool (Bypass Ask)</span>
        </label>
        <label class="toggle">
          <input id="hideJson" type="checkbox" onchange="saveSettings()" />
          <span style="color:#a78bfa;">Clean UI (Sembunyikan JSON Tool)</span>
        </label>
      </div>
    </div>

    <div id="approvalsCard" class="card" style="display:none;border-color:#f59e0b;">
      <h2>⚠️ Menunggu Persetujuan Kamu</h2>
      <div id="approvalsList"></div>
    </div>

    <div class="card">
      <h2>Tools Aktif (<span id="toolCount">0</span> Native Rust Tools)</h2>
      <div id="toolsGrid" class="tool-list"></div>
    </div>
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
          b.className = 'chip';
          b.textContent = '📁 ' + r;
          b.onclick = () => selectFolder(r);
          recentEl.appendChild(b);
        });

        const approvals = data.approvals || [];
        const card = document.getElementById('approvalsCard');
        const list = document.getElementById('approvalsList');
        if (approvals.length > 0) {
          card.style.display = 'block';
          list.innerHTML = approvals.map(a => `
            <div style="border-top:1px solid #334155;padding:10px 0;">
              <strong>${a.tool}</strong> <span style="color:#94a3b8;">(${a.source}) ${a.reason || ''}</span>
              <pre>${JSON.stringify(a.arguments, null, 2)}</pre>
              <div class="row">
                <button class="green" onclick="decide('${a.id}', true)">Izinkan</button>
                <button class="red" onclick="decide('${a.id}', false)">Tolak</button>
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
            <div class="tool-item">
              <span class="pill-policy">${t.defaultPolicy}</span>
              <code>${t.name}</code>
              <div style="color:#94a3b8;margin-top:4px;">${t.description}</div>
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
