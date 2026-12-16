import http from "node:http";
import {
  ToolCallRequestSchema,
  buildWebAiSystemPrompt,
} from "@ulai/shared";
import { saveAutoApproveSetting, type AgentConfig } from "../config.js";
import type { McpHub } from "../mcp/mcpHub.js";

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown
): void {
  const payload = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, X-ULAI-Token",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(payload);
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Universal Local AI Agent — Approval & Control</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #e2e8f0; margin: 0; padding: 24px; }
    .container { max-width: 960px; margin: 0 auto; }
    h1 { font-size: 1.5rem; margin-bottom: 4px; }
    .sub { color: #94a3b8; margin-bottom: 24px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 16px; margin-bottom: 16px; }
    .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    button { border: 0; border-radius: 6px; padding: 8px 14px; cursor: pointer; font-weight: 600; }
    .btn-approve { background: #16a34a; color: white; }
    .btn-deny { background: #dc2626; color: white; }
    .btn-copy { background: #2563eb; color: white; }
    pre { background: #020617; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; }
    .badge { font-size: 12px; padding: 2px 8px; border-radius: 999px; background: #334155; }
    input { background: #0f172a; color: #e2e8f0; border: 1px solid #475569; border-radius: 6px; padding: 8px 10px; width: 320px; }
  </style>
</head>
<body>
  <div class="container">
    <h1>Universal Local AI Agent</h1>
    <div class="sub">Localhost-only MCP Agent &amp; Permission Approval Dashboard</div>

    <div class="card">
      <div class="row">
        <label for="token">Auth Token:</label>
        <input id="token" type="password" placeholder="Tempel ULAI Auth Token dari terminal" />
        <button class="btn-copy" onclick="saveToken()">Simpan Token</button>
        <button class="btn-copy" onclick="copyPrompt()">Copy System Prompt (ChatGPT/Gemini/DeepSeek)</button>
      </div>
      <div class="row" style="margin-top:12px;">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input id="autoApprove" type="checkbox" style="width:auto;" onchange="toggleAutoApprove()" />
          <strong>Auto-Approve Semua Tool (Bypass Ask)</strong>
        </label>
        <span id="autoApproveBadge" class="badge">OFF (Aman)</span>
      </div>
    </div>

    <div class="card">
      <h2>Pending Approvals</h2>
      <div id="approvals">Memuat...</div>
    </div>

    <div class="card">
      <h2>Registered MCP Tools</h2>
      <div id="tools">Memuat...</div>
    </div>
  </div>
  <script>
    const tokenInput = document.getElementById('token');
    tokenInput.value = localStorage.getItem('ulai_token') || '';
    function saveToken() {
      localStorage.setItem('ulai_token', tokenInput.value.trim());
      refresh();
    }
    function headers() {
      return { 'Content-Type': 'application/json', 'X-ULAI-Token': localStorage.getItem('ulai_token') || '' };
    }
    async function decide(id, approved) {
      await fetch('/api/approvals/' + id + '/decide', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ approved })
      });
      refresh();
    }
    async function copyPrompt() {
      const res = await fetch('/api/system-prompt', { headers: headers() });
      const data = await res.json();
      if (data.prompt) {
        await navigator.clipboard.writeText(data.prompt);
        alert('System prompt disalin! Tempel ke ChatGPT / Gemini / DeepSeek Web.');
      } else {
        alert(data.error || 'Gagal mengambil system prompt (cek token).');
      }
    }
    async function toggleAutoApprove() {
      const checked = document.getElementById('autoApprove').checked;
      await fetch('/api/settings/auto-approve', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ autoApproveAll: checked })
      });
      refresh();
    }
    async function refresh() {
      try {
        const [aRes, tRes, sRes] = await Promise.all([
          fetch('/api/approvals', { headers: headers() }),
          fetch('/api/tools', { headers: headers() }),
          fetch('/api/settings', { headers: headers() })
        ]);
        const aData = await aRes.json();
        const tData = await tRes.json();
        if (sRes.ok) {
          const sData = await sRes.json();
          const cb = document.getElementById('autoApprove');
          const badge = document.getElementById('autoApproveBadge');
          cb.checked = Boolean(sData.autoApproveAll);
          badge.textContent = sData.autoApproveAll ? 'ON (Bypass Ask)' : 'OFF (Aman)';
          badge.style.background = sData.autoApproveAll ? '#b45309' : '#334155';
        }

        const aEl = document.getElementById('approvals');
        if (!aRes.ok) {
          aEl.innerHTML = '<p>Masukkan Auth Token terlebih dahulu.</p>';
        } else if (!aData.approvals.length) {
          aEl.innerHTML = '<p style="color:#94a3b8">Tidak ada permintaan izin yang menunggu.</p>';
        } else {
          aEl.innerHTML = aData.approvals.map(a => \`
            <div style="border-top:1px solid #334155;padding:12px 0">
              <div class="row">
                <strong>\${a.tool}</strong>
                <span class="badge">source: \${a.source}</span>
                <span>\${a.reason || ''}</span>
              </div>
              <pre>\${JSON.stringify(a.arguments, null, 2)}</pre>
              <div class="row">
                <button class="btn-approve" onclick="decide('\${a.id}', true)">Approve</button>
                <button class="btn-deny" onclick="decide('\${a.id}', false)">Deny</button>
              </div>
            </div>\`).join('');
        }

        const tEl = document.getElementById('tools');
        if (tRes.ok) {
          tEl.innerHTML = tData.tools.map(t =>
            \`<div style="padding:6px 0;border-bottom:1px solid #334155"><strong>\${t.name}</strong> <span class="badge">\${t.defaultPolicy}</span> — \${t.description}</div>\`
          ).join('');
        }
      } catch (e) {
        console.error(e);
      }
    }
    refresh();
    setInterval(refresh, 2000);
  </script>
</body>
</html>`;
}

export function createBridgeServer(
  config: AgentConfig,
  hub: McpHub
): http.Server {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${config.host}:${config.port}`);

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, X-ULAI-Token",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      });
      res.end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderDashboardHtml());
      return;
    }

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        service: "universal-local-ai-agent",
        allowedRoots: config.allowedRoots,
        pendingApprovals: hub.permissions.listPending().length,
      });
      return;
    }

    // All /api/* endpoints require local auth token
    const token = req.headers["x-ulai-token"];
    if (token !== config.authToken) {
      sendJson(res, 401, {
        ok: false,
        error: "Unauthorized: X-ULAI-Token header tidak valid.",
      });
      return;
    }

    try {
      if (req.method === "GET" && url.pathname === "/api/tools") {
        sendJson(res, 200, { ok: true, tools: hub.listTools() });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/system-prompt") {
        sendJson(res, 200, {
          ok: true,
          prompt: buildWebAiSystemPrompt(hub.listTools()),
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/approvals") {
        sendJson(res, 200, {
          ok: true,
          approvals: hub.permissions.listPending(),
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/settings") {
        sendJson(res, 200, {
          ok: true,
          autoApproveAll: hub.permissions.isAutoApproveAll(),
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/settings/auto-approve") {
        const body = (await readJsonBody(req)) as { autoApproveAll?: boolean };
        const enabled = Boolean(body.autoApproveAll);
        hub.permissions.setAutoApproveAll(enabled);
        try {
          saveAutoApproveSetting(config, enabled);
        } catch (err) {
          console.error("[Config] Gagal menyimpan autoApproveAll ke disk:", err);
        }
        console.log(`[Security] Auto-Approve All diubah menjadi: ${enabled ? "ON" : "OFF"}`);
        sendJson(res, 200, {
          ok: true,
          autoApproveAll: hub.permissions.isAutoApproveAll(),
        });
        return;
      }

      const decideMatch = url.pathname.match(
        /^\/api\/approvals\/([^/]+)\/decide$/
      );
      if (req.method === "POST" && decideMatch) {
        const body = (await readJsonBody(req)) as { approved?: boolean };
        const updated = hub.permissions.decide(
          decideMatch[1],
          Boolean(body.approved)
        );
        sendJson(res, updated ? 200 : 404, {
          ok: updated,
          error: updated ? undefined : "Approval ID tidak ditemukan.",
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/tools/execute") {
        const body = await readJsonBody(req);
        const parsed = ToolCallRequestSchema.safeParse(body);
        if (!parsed.success) {
          sendJson(res, 400, {
            ok: false,
            error: "Payload tool call tidak valid.",
            details: parsed.error.flatten(),
          });
          return;
        }
        const result = await hub.executeTool(parsed.data);
        sendJson(res, 200, result);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/shutdown") {
        sendJson(res, 200, { ok: true, message: "Local Agent shutting down." });
        setTimeout(() => {
          void hub.stop().finally(() => process.exit(0));
        }, 150);
        return;
      }

      sendJson(res, 404, { ok: false, error: "Endpoint tidak ditemukan." });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
