(() => {
  if (window.__ULAI_RUST_BRIDGE_INSTALLED__) return;
  window.__ULAI_RUST_BRIDGE_INSTALLED__ = true;

  const pendingCalls = new Map();
  let callSeq = 0;

  window.__ulaiResolve = (callId, ok, data, error) => {
    const entry = pendingCalls.get(callId);
    if (!entry) return;
    pendingCalls.delete(callId);
    if (ok) entry.resolve(data);
    else entry.reject(new Error(error || "Bridge error"));
  };

  function rpc(action, payload = {}) {
    return new Promise((resolve, reject) => {
      const callId = "c_" + ++callSeq;
      pendingCalls.set(callId, { resolve, reject });
      window.ulaiCall(JSON.stringify({ callId, action, payload }));
    });
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  let spinnerSeq = 0;

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  function createSpinnerEl() {
    const gradId = `RadialGradient8932_${++spinnerSeq}`;
    const svg = svgEl("svg", { class: "ulai-spinner", width: 15, height: 15, viewBox: "0 0 20 20" });
    const defs = svgEl("defs");
    const grad = svgEl("linearGradient", { id: gradId });
    grad.append(
      svgEl("stop", { offset: "0%", "stop-color": "currentColor", "stop-opacity": "1" }),
      svgEl("stop", { offset: "100%", "stop-color": "currentColor", "stop-opacity": "0.25" })
    );
    defs.append(grad);
    svg.append(
      defs,
      svgEl("circle", {
        class: "ulai-spinner-circle",
        cx: 10,
        cy: 10,
        r: 8,
        stroke: `url(#${gradId})`,
        "stroke-width": 2,
        fill: "none",
      })
    );
    return svg;
  }

  function createIconEl(cls, paths) {
    const svg = svgEl("svg", {
      class: cls,
      width: 14,
      height: 14,
      viewBox: "0 0 20 20",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.9,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    });
    for (const p of paths) svg.append(svgEl(p[0], p[1]));
    return svg;
  }

  const createCheckIconEl = () =>
    createIconEl("ulai-icon ulai-icon-ok", [["path", { d: "M4.5 10.5l3.5 3.5 7.5-8" }]]);
  const createErrIconEl = () =>
    createIconEl("ulai-icon ulai-icon-err", [["path", { d: "M6 6l8 8M14 6l-8 8" }]]);
  const createSettingsIconEl = () =>
    createIconEl("", [
      ["circle", { cx: 10, cy: 10, r: 2.75 }],
      [
        "path",
        {
          d: "M16.2 12.2a1.3 1.3 0 0 0 .26 1.43l.05.05a1.58 1.58 0 1 1-2.23 2.23l-.05-.05a1.3 1.3 0 0 0-1.43-.26 1.3 1.3 0 0 0-.79 1.19v.14a1.58 1.58 0 1 1-3.16 0v-.07a1.3 1.3 0 0 0-.85-1.19 1.3 1.3 0 0 0-1.43.26l-.05.05a1.58 1.58 0 1 1-2.23-2.23l.05-.05a1.3 1.3 0 0 0 .26-1.43 1.3 1.3 0 0 0-1.19-.79H3.2a1.58 1.58 0 1 1 0-3.16h.07a1.3 1.3 0 0 0 1.19-.85 1.3 1.3 0 0 0-.26-1.43l-.05-.05a1.58 1.58 0 1 1 2.23-2.23l.05.05a1.3 1.3 0 0 0 1.43.26h.06a1.3 1.3 0 0 0 .79-1.19V3.2a1.58 1.58 0 1 1 3.16 0v.07a1.3 1.3 0 0 0 .79 1.19 1.3 1.3 0 0 0 1.43-.26l.05-.05a1.58 1.58 0 1 1 2.23 2.23l-.05.05a1.3 1.3 0 0 0-.26 1.43v.06a1.3 1.3 0 0 0 1.19.79h.14a1.58 1.58 0 1 1 0 3.16h-.07a1.3 1.3 0 0 0-1.19.79z",
        },
      ],
    ]);

  const style = document.createElement("style");
  style.textContent = `
    @keyframes spin8932 { to { transform: rotate(360deg); } }
    .ulai-spinner { flex-shrink: 0; color: hsl(228, 97%, 58%); display: inline-block; }
    .ulai-spinner-circle { transform-origin: 50% 50%; animation: spin8932 0.5s infinite linear; }
    .ulai-icon { flex-shrink: 0; display: inline-block; }
    .ulai-icon-ok { color: #22c55e; }
    .ulai-icon-err { color: #ef4444; }
    [data-ulai-hidden="1"] { display: none !important; }
    [data-ulai-bubble-collapsed="1"] {
      max-height: 0 !important; overflow: hidden !important;
      margin: 0 !important; padding-top: 0 !important; padding-bottom: 0 !important; opacity: 0 !important;
    }

    .ulai-tool-bar {
      display: flex; align-items: center; gap: 10px;
      background: #111113; color: #e4e4e7; border: 1px solid #27272a;
      border-radius: 8px; padding: 8px 12px; margin: 8px 0;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif;
      font-size: 12.5px; line-height: 1.4;
    }
    .ulai-tool-indicator { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; }
    .ulai-tool-label { font-weight: 500; color: #f4f4f5; }
    .ulai-tool-status { color: #a1a1aa; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ulai-tool-actions { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; }
    .ulai-btn-subtle {
      background: transparent; color: #a1a1aa; border: 1px solid #27272a;
      border-radius: 6px; padding: 3px 9px; font-size: 11.5px; font-weight: 500; cursor: pointer;
    }
    .ulai-btn-subtle:hover:not(:disabled) { color: #f4f4f5; border-color: #3f3f46; background: #18181b; }
    .ulai-btn-subtle:disabled { opacity: 0.45; cursor: default; }

    .ulai-collapse-header {
      display: inline-flex; align-items: center; gap: 8px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif;
      font-size: 12px; color: inherit; opacity: 0.85; padding: 2px 0; user-select: none;
    }
    .ulai-collapse-btn {
      background: rgba(128,128,128,0.16); color: inherit;
      border: 1px solid rgba(128,128,128,0.3); border-radius: 5px;
      padding: 2px 8px; font-size: 11px; font-weight: 500; cursor: pointer;
    }
    .ulai-collapse-btn:hover { background: rgba(128,128,128,0.28); }
    .ulai-result-drawer {
      background: #111113; color: #d4d4d8; border: 1px solid #27272a;
      border-radius: 8px; padding: 8px 10px; margin: 4px 0 8px;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif;
      font-size: 12px; max-height: 220px; overflow: auto;
      white-space: pre-wrap; word-break: break-word;
    }

    #ulai-floating-dock {
      position: fixed; right: 16px; bottom: 16px; z-index: 2147483640;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif;
      display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
    }
    .ulai-dock-pill {
      display: flex; align-items: center; gap: 8px;
      background: #111113; color: #e4e4e7; border: 1px solid #27272a; border-radius: 9px;
      padding: 6px 8px 6px 12px; box-shadow: 0 8px 24px rgba(0,0,0,0.35); font-size: 12px;
    }
    .ulai-dock-ws { color: #a1a1aa; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ulai-dock-sep { width: 1px; height: 14px; background: #27272a; }
    .ulai-dock-primary {
      background: #f4f4f5; color: #09090b; border: 0; border-radius: 6px;
      padding: 5px 10px; font-size: 11.5px; font-weight: 600; cursor: pointer;
    }
    .ulai-dock-primary:disabled { opacity: 0.5; cursor: default; }
    .ulai-dock-stop {
      background: transparent; color: #f87171; border: 1px solid #3f3f46;
      border-radius: 6px; padding: 4px 8px; font-size: 11px; font-weight: 500; cursor: pointer;
    }
    .ulai-dock-icon {
      display: inline-flex; align-items: center; justify-content: center;
      width: 26px; height: 26px; background: transparent; color: #a1a1aa;
      border: 1px solid transparent; border-radius: 6px; cursor: pointer;
    }
    .ulai-dock-icon:hover { color: #f4f4f5; background: #18181b; border-color: #27272a; }

    .ulai-approval-card {
      width: 300px; background: #111113; color: #e4e4e7; border: 1px solid #3f3f46;
      border-radius: 10px; padding: 12px; box-shadow: 0 12px 28px rgba(0,0,0,0.45); font-size: 12px;
    }
    .ulai-approval-title { font-weight: 600; color: #f4f4f5; font-size: 12.5px; }
    .ulai-approval-reason { color: #a1a1aa; font-size: 11.5px; margin-top: 2px; }
    .ulai-approval-card pre {
      background: #09090b; border: 1px solid #27272a; padding: 8px; border-radius: 6px;
      max-height: 110px; overflow: auto; font-size: 11.5px; margin: 8px 0;
      font-family: inherit; color: #d4d4d8; white-space: pre-wrap; word-break: break-all;
    }
    .ulai-approval-actions { display: flex; gap: 6px; }
    .ulai-btn-allow {
      flex: 1; background: #f4f4f5; color: #09090b; border: 0; border-radius: 6px;
      padding: 6px 10px; font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .ulai-btn-deny {
      flex: 1; background: transparent; color: #e4e4e7; border: 1px solid #3f3f46;
      border-radius: 6px; padding: 6px 10px; font-size: 12px; font-weight: 500; cursor: pointer;
    }
  `;
  (document.head || document.documentElement).appendChild(style);

  const MAX_AUTO_TURNS = 8;
  const PREFIX_INIT = "Kamu terhubung dengan Universal Local AI Agent";
  const PREFIX_RESULT = "Hasil eksekusi Local AI Agent:";

  let state = { activeRoot: "", autoApproveAll: false, autoRun: true, hideToolJson: true, hubUrl: "" };
  let knownToolSet = new Set();
  let lastChatInputEl = null;

  let armed = false;
  let armedAt = 0;
  let consecutiveAutoTurns = 0;
  let isTurnExecuting = false;
  let lastMutationAt = 0;
  let lastObservedHref = location.href;
  let baselinePreCount = 0;

  const executedBlockKeys = new Set();
  const blockUiState = new Map();
  const blockHandles = new Map();

  function makeBlockKey(preIndex, rawText) {
    return `${preIndex}::${rawText.replace(/\s+/g, " ").trim().slice(0, 600)}`;
  }

  function snapshotExistingBlocks() {
    const pres = Array.from(document.querySelectorAll("pre"));
    baselinePreCount = pres.length;
    pres.forEach((pre, idx) => {
      const codeEl = pre.querySelector("code") || pre;
      executedBlockKeys.add(makeBlockKey(idx, codeEl.textContent || ""));
    });
  }

  function armForNextReply(resetCount) {
    snapshotExistingBlocks();
    armed = true;
    armedAt = Date.now();
    lastMutationAt = Date.now();
    if (resetCount) consecutiveAutoTurns = 0;
    updateDockStatus();
  }

  function disarm() {
    armed = false;
    updateDockStatus();
  }

  function detectSource() {
    const h = location.hostname;
    if (h.includes("chatgpt") || h.includes("openai")) return "chatgpt";
    if (h.includes("gemini.google")) return "gemini";
    if (h.includes("deepseek")) return "deepseek";
    if (h.includes("meta.ai")) return "meta";
    if (h.includes("claude.ai")) return "claude";
    if (h.includes("grok.com")) return "grok";
    if (h.includes("qwen.ai")) return "qwen";
    if (h.includes("z.ai")) return "zai";
    return "web";
  }

  function isIgnoredPre(pre) {
    if (pre.closest("#ulai-floating-dock, .ulai-result-drawer, [data-message-author-role='user'], user-query, .user-query, .qwen-chat-message-user, [data-ulai-bubble-body='1'], details")) {
      return true;
    }
    let cur = pre.parentElement;
    for (let d = 0; cur && cur !== document.body && d < 10; d++, cur = cur.parentElement) {
      const cls = typeof cur.className === "string" ? cur.className.toLowerCase() : "";
      if (cls.includes("thought") || cls.includes("thinking") || cls.includes("reasoning")) return true;
    }
    return false;
  }

  function isAiGenerating() {
    const stopSel =
      'button[data-testid="stop-button"], button[aria-label="Stop generating"], button[aria-label="Stop streaming"], button[aria-label="Stop response"], button[aria-label="Stop"], button[aria-label="Hentikan"], [data-streaming="true"], .result-streaming';
    const stopEl = document.querySelector(stopSel);
    if (stopEl && stopEl.offsetParent !== null) return true;

    const composer = lastChatInputEl?.closest("form") || lastChatInputEl?.parentElement?.parentElement;
    if (composer) {
      for (const b of composer.querySelectorAll("button, div[role='button']")) {
        if (b.offsetParent !== null && b.querySelector("svg rect") && !b.querySelector("svg path[d*='M']")) {
          return true;
        }
      }
    }
    return false;
  }

  function updateDockStatus() {
    const stopBtn = document.getElementById("ulai-stop-auto-btn");
    if (stopBtn) stopBtn.dataset.ulaiHidden = armed || isTurnExecuting ? "0" : "1";
  }

  function mountDock() {
    if (document.getElementById("ulai-floating-dock")) return;
    const dock = document.createElement("div");
    dock.id = "ulai-floating-dock";

    const approvalsWrap = document.createElement("div");
    approvalsWrap.id = "ulai-inline-approvals";

    const pill = document.createElement("div");
    pill.className = "ulai-dock-pill";

    const wsLabel = document.createElement("span");
    wsLabel.id = "ulai-ws-label";
    wsLabel.className = "ulai-dock-ws";
    wsLabel.textContent = "Local AI";

    const sep = document.createElement("span");
    sep.className = "ulai-dock-sep";

    const stopBtn = document.createElement("button");
    stopBtn.id = "ulai-stop-auto-btn";
    stopBtn.className = "ulai-dock-stop";
    stopBtn.dataset.ulaiHidden = "1";
    stopBtn.type = "button";
    stopBtn.textContent = "Stop";
    stopBtn.onclick = disarm;

    const connectBtn = document.createElement("button");
    connectBtn.id = "ulai-connect-btn";
    connectBtn.className = "ulai-dock-primary";
    connectBtn.type = "button";
    connectBtn.textContent = "Hubungkan";
    connectBtn.onclick = async () => {
      connectBtn.disabled = true;
      connectBtn.textContent = "Menghubungkan...";
      try {
        const res = await rpc("get_system_prompt");
        disarm();
        if (insertTextIntoChatInput(res.prompt)) {
          setTimeout(() => {
            submitChatMessage();
            connectBtn.textContent = "Terhubung";
            setTimeout(() => {
              connectBtn.textContent = "Hubungkan";
              connectBtn.disabled = false;
            }, 1800);
          }, 150);
        } else {
          await navigator.clipboard.writeText(res.prompt).catch(() => {});
          connectBtn.textContent = "Disalin";
          setTimeout(() => {
            connectBtn.textContent = "Hubungkan";
            connectBtn.disabled = false;
          }, 1800);
        }
      } catch {
        connectBtn.textContent = "Gagal";
        setTimeout(() => {
          connectBtn.textContent = "Hubungkan";
          connectBtn.disabled = false;
        }, 1800);
      }
    };

    const hubBtn = document.createElement("button");
    hubBtn.className = "ulai-dock-icon";
    hubBtn.type = "button";
    hubBtn.title = "Pengaturan & Workspace";
    hubBtn.append(createSettingsIconEl());
    hubBtn.onclick = () => state.hubUrl && window.open(state.hubUrl, "_blank");

    pill.append(wsLabel, sep, stopBtn, connectBtn, hubBtn);
    dock.append(approvalsWrap, pill);
    (document.body || document.documentElement).append(dock);
  }

  async function syncStateAndApprovals() {
    try {
      const prevHide = state.hideToolJson;
      const s = await rpc("get_state");
      state = { ...state, ...s };
      if (Array.isArray(s.knownTools)) knownToolSet = new Set(s.knownTools);

      const wsLabel = document.getElementById("ulai-ws-label");
      if (wsLabel && state.activeRoot) {
        const parts = state.activeRoot.split(/[\\/]/).filter(Boolean);
        wsLabel.textContent = parts[parts.length - 1] || state.activeRoot;
        wsLabel.title = state.activeRoot;
      }
      if (state.hideToolJson !== prevHide) applyVisibilityToAll();

      const appr = await rpc("list_approvals");
      const container = document.getElementById("ulai-inline-approvals");
      if (!container) return;
      const items = appr.approvals || [];
      const idsKey = items.map((i) => i.id).join(",");
      if (container.dataset.lastIds === idsKey) return;
      container.dataset.lastIds = idsKey;
      container.replaceChildren();

      for (const item of items) {
        const card = document.createElement("div");
        card.className = "ulai-approval-card";

        const title = document.createElement("div");
        title.className = "ulai-approval-title";
        title.textContent = `Konfirmasi: ${item.tool}`;
        card.append(title);

        if (item.reason) {
          const r = document.createElement("div");
          r.className = "ulai-approval-reason";
          r.textContent = item.reason;
          card.append(r);
        }

        const preArgs = document.createElement("pre");
        preArgs.textContent = JSON.stringify(item.arguments, null, 2);
        card.append(preArgs);

        const acts = document.createElement("div");
        acts.className = "ulai-approval-actions";

        const yes = document.createElement("button");
        yes.className = "ulai-btn-allow";
        yes.type = "button";
        yes.textContent = "Izinkan";
        yes.onclick = async () => {
          await rpc("decide_approval", { id: item.id, approved: true });
          container.dataset.lastIds = "";
          void syncStateAndApprovals();
        };

        const no = document.createElement("button");
        no.className = "ulai-btn-deny";
        no.type = "button";
        no.textContent = "Tolak";
        no.onclick = async () => {
          await rpc("decide_approval", { id: item.id, approved: false });
          container.dataset.lastIds = "";
          void syncStateAndApprovals();
        };

        acts.append(yes, no);
        card.append(acts);
        container.append(card);
      }
    } catch {}
  }

  function insertTextIntoChatInput(text) {
    const selectors = [
      "#prompt-textarea",
      'div[contenteditable="true"].ProseMirror',
      'rich-textarea div[contenteditable="true"]',
      "textarea#chat-input",
      'textarea[placeholder*="DeepSeek"]',
      'div[role="textbox"][contenteditable="true"]',
      "textarea",
      'div[contenteditable="true"]',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el || el.closest("#ulai-floating-dock")) continue;
      lastChatInputEl = el;
      el.focus({ preventScroll: true });
      if (el instanceof HTMLTextAreaElement) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(el, text);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      if (el.isContentEditable) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const s = window.getSelection();
        s?.removeAllRanges();
        s?.addRange(range);
        if (!document.execCommand("insertText", false, text)) el.textContent = text;
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
        return true;
      }
    }
    return false;
  }

  function submitChatMessage() {
    const sendSel =
      'button[data-testid="send-button"], #send-message-button, button[aria-label="Send prompt"], button[aria-label="Send message"], button[aria-label="Send Message"], button[aria-label="Send"], div[role="button"][aria-label="Send"], button[aria-label="Kirim pesan"], div[role="button"][aria-label="Kirim"], button.send-button, div[role="button"][aria-label*="Send"], div[role="button"][aria-label*="Kirim"], button[type="submit"]';
    for (const btn of document.querySelectorAll(sendSel)) {
      if (
        !btn.closest("#ulai-floating-dock") &&
        !btn.disabled &&
        btn.getAttribute("aria-disabled") !== "true" &&
        btn.offsetParent !== null
      ) {
        btn.click();
        return true;
      }
    }

    const target = lastChatInputEl || document.activeElement;
    if (target) {
      target.focus({ preventScroll: true });
      const opts = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
      target.dispatchEvent(new KeyboardEvent("keydown", opts));
      target.dispatchEvent(new KeyboardEvent("keyup", opts));
      return true;
    }
    return false;
  }

  function installUserSendListeners() {
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
        const t = e.target;
        if (t instanceof HTMLElement && !t.closest("#ulai-floating-dock") && (t.tagName === "TEXTAREA" || t.isContentEditable)) {
          const val = (t instanceof HTMLTextAreaElement ? t.value : t.textContent || "").trim();
          if (val && !val.startsWith(PREFIX_INIT)) armForNextReply(true);
        }
      },
      true
    );
    document.addEventListener(
      "click",
      (e) => {
        const btn = e.target instanceof HTMLElement ? e.target.closest('button, div[role="button"]') : null;
        if (!btn || btn.closest("#ulai-floating-dock")) return;
        const meta = `${btn.id} ${btn.getAttribute("data-testid") || ""} ${btn.getAttribute("aria-label") || ""}`.toLowerCase();
        if (meta.includes("send") || meta.includes("kirim") || btn.getAttribute("type") === "submit") {
          armForNextReply(true);
        }
      },
      true
    );
  }

  function normalizeTool(obj, idx) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    if (typeof obj.tool !== "string" || !knownToolSet.has(obj.tool.trim())) return null;
    return {
      id: typeof obj.id === "string" && obj.id ? obj.id : `web_${Date.now()}_${idx}`,
      tool: obj.tool.trim(),
      arguments: obj.arguments && typeof obj.arguments === "object" ? obj.arguments : {},
      source: detectSource(),
      reason: typeof obj.reason === "string" ? obj.reason : undefined,
    };
  }

  function parseToolBlocks(raw) {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map((x, i) => normalizeTool(x, i + 1)).filter(Boolean);
      const single = normalizeTool(parsed, 1);
      return single ? [single] : [];
    } catch {
      const out = [];
      let depth = 0, inStr = false, esc = false, start = -1;
      for (let i = 0; i < trimmed.length; i++) {
        const ch = trimmed[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === "\\") esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') inStr = true;
        else if (ch === "{") {
          if (depth === 0) start = i;
          depth++;
        } else if (ch === "}") {
          depth--;
          if (depth === 0 && start !== -1) {
            try {
              const n = normalizeTool(JSON.parse(trimmed.slice(start, i + 1)), out.length + 1);
              if (n) out.push(n);
            } catch {}
            start = -1;
          }
        }
      }
      return out;
    }
  }

  function applyVisibilityToAll() {
    document.querySelectorAll("[data-ulai-collapsible='1']").forEach((el) => {
      el.dataset.ulaiHidden = state.hideToolJson && el.dataset.ulaiForceShow !== "1" ? "1" : "0";
    });
    document.querySelectorAll("[data-ulai-bubble-body='1']").forEach((el) => {
      el.dataset.ulaiBubbleCollapsed = state.hideToolJson && el.dataset.ulaiBubbleExpanded !== "1" ? "1" : "0";
    });
  }

  function collapseUlaiBubblesInSubtree(root) {
    if (!root || root.nodeType !== Node.ELEMENT_NODE) return;
    if (root.id === "ulai-floating-dock" || root.dataset?.ulaiBubbleBound === "1") return;
    const rt = root.textContent;
    if (!rt || (!rt.includes(PREFIX_RESULT) && !rt.includes(PREFIX_INIT))) return;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === Node.ELEMENT_NODE) {
          const el = n;
          if (
            el.id === "ulai-floating-dock" ||
            el.dataset?.ulaiBubbleBound === "1" ||
            el.classList?.contains("ulai-tool-bar") ||
            el.classList?.contains("ulai-result-drawer") ||
            el.classList?.contains("ulai-collapse-header") ||
            el.tagName === "TEXTAREA" || el.tagName === "SCRIPT" || el.tagName === "STYLE"
          ) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_SKIP;
        }
        const t = (n.nodeValue || "").trimStart();
        return t.startsWith(PREFIX_INIT) || t.startsWith(PREFIX_RESULT)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      },
    });

    const matches = [];
    let node;
    while ((node = walker.nextNode())) {
      const el = node.parentElement;
      if (!el || el.closest("[contenteditable='true']")) continue;
      const isInit = (node.nodeValue || "").trimStart().startsWith(PREFIX_INIT);
      matches.push({ el, isInit, prefix: isInit ? PREFIX_INIT : PREFIX_RESULT });
    }

    for (const { el, isInit, prefix } of matches) {
      let box = el;
      const parent = box.parentElement;
      if (
        parent && parent !== document.body &&
        (box.tagName === "P" || box.tagName === "SPAN") &&
        (parent.textContent || "").trimStart().startsWith(prefix) &&
        !parent.querySelector("article, textarea, [contenteditable='true'], .ulai-tool-bar, [data-message-author-role], user-query") &&
        parent.children.length <= 12
      ) {
        box = parent;
      }
      if (
        box.dataset.ulaiBubbleBound === "1" ||
        box.closest("[data-ulai-bubble-bound='1']") ||
        box.previousElementSibling?.classList.contains("ulai-collapse-header") ||
        box.tagName === "BODY" || box.tagName === "MAIN" || box.tagName === "ARTICLE"
      ) continue;

      box.dataset.ulaiBubbleBound = "1";
      box.dataset.ulaiBubbleBody = "1";
      box.dataset.ulaiBubbleExpanded = "0";
      box.dataset.ulaiBubbleCollapsed = state.hideToolJson ? "1" : "0";

      const header = document.createElement("div");
      header.className = "ulai-collapse-header";
      const lbl = document.createElement("span");
      lbl.textContent = isInit ? "System Prompt (Local AI)" : "Hasil Tool (Local AI)";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ulai-collapse-btn";
      btn.textContent = "Lihat";
      btn.onclick = () => {
        const next = box.dataset.ulaiBubbleExpanded !== "1";
        box.dataset.ulaiBubbleExpanded = next ? "1" : "0";
        btn.textContent = next ? "Tutup" : "Lihat";
        applyVisibilityToAll();
      };
      header.append(lbl, btn);
      box.parentElement?.insertBefore(header, box);
    }
  }

  function enhanceCodeBlocks() {
    mountDock();
    collapseUlaiBubblesInSubtree(document.querySelector("main") || document.body);

    const isMeta = detectSource() === "meta";
    const allPres = Array.from(document.querySelectorAll("pre"));

    allPres.forEach((pre, preIndex) => {
      if (isIgnoredPre(pre)) return;
      const codeEl = pre.querySelector("code") || pre;
      const trimmed = (codeEl.textContent || "").trim();

      if (isMeta && pre.dataset.ulaiExpanded !== "1" && trimmed.includes('"tool"')) {
        const box = pre.parentElement?.parentElement || pre.parentElement;
        for (const el of box?.querySelectorAll("button, [role='button'], div, span") || []) {
          if (el.children.length > 1 || el.contains(pre)) continue;
          const t = (el.textContent || "").toLowerCase();
          if (t.includes("baris disembunyikan") || t.includes("lines hidden")) {
            pre.dataset.ulaiExpanded = "1";
            el.click();
            break;
          }
        }
      }

      if (pre.dataset.ulaiBound === "1" || !trimmed.includes("}") || !trimmed.includes('"tool"')) return;
      if (pre.dataset.ulaiLastLen === String(trimmed.length)) return;
      pre.dataset.ulaiLastLen = String(trimmed.length);

      const parsedList = parseToolBlocks(trimmed);
      if (parsedList.length === 0) return;

      pre.dataset.ulaiBound = "1";
      pre.dataset.ulaiCollapsible = "1";
      while (pre.previousElementSibling?.classList.contains("ulai-tool-bar")) {
        pre.previousElementSibling.remove();
      }
      while (pre.nextElementSibling?.classList.contains("ulai-result-drawer")) {
        pre.nextElementSibling.remove();
      }

      const blockKey = makeBlockKey(preIndex, trimmed);
      const prevUi = blockUiState.get(blockKey);

      const bar = document.createElement("div");
      bar.className = "ulai-tool-bar";

      const indicator = document.createElement("span");
      indicator.className = "ulai-tool-indicator";
      if (prevUi) indicator.append(prevUi.ok ? createCheckIconEl() : createErrIconEl());

      const label = document.createElement("span");
      label.className = "ulai-tool-label";
      label.textContent = parsedList.length === 1 ? parsedList[0].tool : `${parsedList.length} tools`;

      const status = document.createElement("span");
      status.className = "ulai-tool-status";
      status.textContent = prevUi ? prevUi.statusText : "Siap";

      const actions = document.createElement("span");
      actions.className = "ulai-tool-actions";

      const btn = document.createElement("button");
      btn.className = "ulai-btn-subtle";
      btn.type = "button";
      btn.textContent = "Jalankan";
      if (prevUi) btn.dataset.ulaiHidden = "1";

      const resultDrawer = document.createElement("pre");
      resultDrawer.className = "ulai-result-drawer";
      resultDrawer.dataset.ulaiHidden = "1";
      if (prevUi?.drawerText) resultDrawer.textContent = prevUi.drawerText;

      const toggleBtn = document.createElement("button");
      toggleBtn.className = "ulai-btn-subtle";
      toggleBtn.type = "button";
      toggleBtn.textContent = "Detail";
      toggleBtn.onclick = () => {
        const next = pre.dataset.ulaiForceShow !== "1";
        pre.dataset.ulaiForceShow = next ? "1" : "0";
        toggleBtn.textContent = next ? "Tutup" : "Detail";
        if (resultDrawer.textContent) resultDrawer.dataset.ulaiHidden = next ? "0" : "1";
        applyVisibilityToAll();
      };

      const handle = { blockKey, pre, codeEl, calls: parsedList, indicator, status, btn, resultDrawer };
      blockHandles.set(blockKey, handle);
      btn.onclick = () => void executeBatchAndReply([handle], false);

      actions.append(btn, toggleBtn);
      bar.append(indicator, label, status, actions);
      pre.parentElement?.insertBefore(bar, pre);
      pre.parentElement?.insertBefore(resultDrawer, pre.nextSibling);
      applyVisibilityToAll();
    });
  }

  async function executeBatchAndReply(handles, isAuto) {
    if (isTurnExecuting || handles.length === 0) return;
    isTurnExecuting = true;
    updateDockStatus();

    const allResults = [];
    try {
      for (const h of handles) {
        executedBlockKeys.add(h.blockKey);
        h.btn.disabled = true;
        h.indicator.replaceChildren(createSpinnerEl());

        const calls = parseToolBlocks(h.codeEl.textContent || "");
        const list = calls.length > 0 ? calls : h.calls;
        const blockResults = [];
        let blockOk = true;

        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          h.status.textContent = list.length > 1 ? `Menjalankan ${i + 1}/${list.length} (${c.tool})` : `Menjalankan ${c.tool}...`;
          void syncStateAndApprovals();
          const res = await rpc("execute_tool", c);
          if (!res.ok) blockOk = false;
          blockResults.push(res);
          allResults.push(res);
        }

        const drawerText = "Hasil:\n" + JSON.stringify(blockResults.length === 1 ? blockResults[0] : blockResults, null, 2);
        h.resultDrawer.textContent = drawerText;
        if (h.pre.dataset.ulaiForceShow === "1") h.resultDrawer.dataset.ulaiHidden = "0";

        const finalStatus = blockOk ? "Selesai" : "Gagal";
        h.indicator.replaceChildren(blockOk ? createCheckIconEl() : createErrIconEl());
        h.status.textContent = finalStatus;
        h.btn.dataset.ulaiHidden = "1";
        blockUiState.set(h.blockKey, { ok: blockOk, statusText: finalStatus, drawerText });
      }

      for (let i = 0; isAiGenerating() && i < 15; i++) {
        await new Promise((r) => setTimeout(r, 150));
      }

      const payload = allResults.length === 1 ? allResults[0] : allResults;
      const formatted = [
        PREFIX_RESULT,
        "```ulai-tool-result",
        JSON.stringify(payload, null, 2),
        "```",
        "Jika hasil di atas sudah cukup untuk menjawab permintaan pengguna, JANGAN panggil tool lagi — langsung berikan jawaban akhir yang jelas. Hanya tulis blok `ulai-tool` baru jika masih ada langkah yang belum selesai.",
      ].join("\n");

      if (insertTextIntoChatInput(formatted) && state.autoRun) {
        consecutiveAutoTurns = isAuto ? consecutiveAutoTurns + 1 : 1;
        if (consecutiveAutoTurns <= MAX_AUTO_TURNS) armForNextReply(false);
        else disarm();
        await new Promise((r) => setTimeout(r, 120));
        submitChatMessage();
      } else {
        disarm();
      }
    } catch (err) {
      for (const h of handles) {
        h.indicator.replaceChildren(createErrIconEl());
        h.status.textContent = err.message || String(err);
        h.btn.disabled = false;
      }
      disarm();
    } finally {
      isTurnExecuting = false;
      updateDockStatus();
      void syncStateAndApprovals();
    }
  }

  function checkArmedTurnCompletion() {
    if (location.href !== lastObservedHref) {
      lastObservedHref = location.href;
      if (!armed || Date.now() - armedAt > 10_000) {
        disarm();
        snapshotExistingBlocks();
        return;
      }
    }
    if (!armed || !state.autoRun || isTurnExecuting) return;

    const now = Date.now();
    if (now - armedAt > 180_000) return disarm();
    if (isAiGenerating()) {
      lastMutationAt = now;
      return;
    }
    if (now - lastMutationAt < 650 || now - armedAt < 900) return;

    const allPres = Array.from(document.querySelectorAll("pre"));
    const pending = [];
    for (let idx = baselinePreCount; idx < allPres.length; idx++) {
      const pre = allPres[idx];
      if (isIgnoredPre(pre)) continue;
      const codeEl = pre.querySelector("code") || pre;
      const key = makeBlockKey(idx, codeEl.textContent || "");
      if (executedBlockKeys.has(key)) continue;
      const handle = blockHandles.get(key);
      if (handle) pending.push(handle);
    }

    if (pending.length > 0) void executeBatchAndReply(pending, true);
    else if (now - lastMutationAt >= 1800) disarm();
  }

  let scanTimer = null;
  const OBS_OPTS = { childList: true, subtree: true, characterData: true };

  function runSafely() {
    observer.disconnect();
    try {
      enhanceCodeBlocks();
    } finally {
      if (document.body) observer.observe(document.body, OBS_OPTS);
    }
  }

  const observer = new MutationObserver((mutations) => {
    lastMutationAt = Date.now();
    if (state.hideToolJson) {
      let disconnected = false;
      for (const m of mutations) {
        for (const added of m.addedNodes) {
          if (added.nodeType === Node.ELEMENT_NODE) {
            if (!disconnected) {
              observer.disconnect();
              disconnected = true;
            }
            collapseUlaiBubblesInSubtree(added);
          }
        }
      }
      if (disconnected && document.body) observer.observe(document.body, OBS_OPTS);
    }
    if (scanTimer === null) {
      scanTimer = setTimeout(() => {
        scanTimer = null;
        runSafely();
      }, 150);
    }
  });

  function start() {
    mountDock();
    installUserSendListeners();
    snapshotExistingBlocks();
    void syncStateAndApprovals().then(() => runSafely());
    setInterval(() => void syncStateAndApprovals(), 2000);
    setInterval(checkArmedTurnCompletion, 250);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
