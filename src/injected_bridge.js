(() => {
  if (window.__ULAI_RUST_BRIDGE_INSTALLED__) return;
  window.__ULAI_RUST_BRIDGE_INSTALLED__ = true;

  // --- 1. Private CDP RPC bridge (Zero CORS, Zero CSP, Zero Token Exposure) ---
  const pendingCalls = new Map();
  let callSeq = 0;

  window.__ulaiResolve = (callId, ok, data, error) => {
    const entry = pendingCalls.get(callId);
    if (!entry) return;
    pendingCalls.delete(callId);
    if (ok) entry.resolve(data);
    else entry.reject(new Error(error || "Unknown Rust bridge error"));
  };

  function rpc(action, payload = {}) {
    return new Promise((resolve, reject) => {
      if (typeof window.ulaiCall !== "function") {
        reject(new Error("CDP binding ulaiCall belum siap."));
        return;
      }
      const callId = "c_" + Date.now() + "_" + ++callSeq;
      pendingCalls.set(callId, { resolve, reject });
      window.ulaiCall(JSON.stringify({ callId, action, payload }));
    });
  }

  // --- 2. Styles ---
  const style = document.createElement("style");
  style.textContent = `
    .ulai-tool-bar {
      display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      background: #0f172a; color: #e2e8f0; border: 1px solid #334155;
      border-radius: 8px; padding: 6px 10px; margin: 6px 0;
      font-family: system-ui, -apple-system, sans-serif; font-size: 12px;
    }
    .ulai-tool-label { font-weight: 600; color: #38bdf8; }
    .ulai-run-btn {
      background: #2563eb; color: #fff; border: 0; border-radius: 6px;
      padding: 4px 10px; font-size: 12px; font-weight: 600; cursor: pointer;
    }
    .ulai-run-btn:disabled { opacity: 0.6; cursor: wait; }
    .ulai-tool-status { color: #cbd5e1; }
    .ulai-toggle-btn {
      background: transparent; color: #94a3b8; border: 1px solid #334155;
      border-radius: 6px; padding: 2px 8px; font-size: 11px; cursor: pointer; margin-left: auto;
    }
    .ulai-toggle-btn:hover { color: #e2e8f0; border-color: #64748b; }
    .ulai-hidden { display: none !important; }
    .ulai-result-pill {
      display: inline-flex; align-items: center; gap: 8px;
      background: #0f172a; color: #94a3b8; border: 1px solid #334155;
      border-radius: 999px; padding: 4px 12px; font-family: system-ui, sans-serif;
      font-size: 12px; margin: 4px 0;
    }
    #ulai-floating-dock {
      position: fixed; right: 16px; bottom: 18px; z-index: 2147483640;
      font-family: system-ui, -apple-system, sans-serif;
      display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
    }
    .ulai-dock-pill {
      display: flex; align-items: center; gap: 8px;
      background: rgba(15, 23, 42, 0.95); color: #e2e8f0;
      border: 1px solid #334155; border-radius: 999px;
      padding: 7px 12px; box-shadow: 0 10px 30px rgba(0,0,0,0.45);
      font-size: 12px; backdrop-filter: blur(8px);
    }
    .ulai-dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 8px #22c55e; }
    .ulai-dock-btn {
      background: #2563eb; color: #fff; border: 0; border-radius: 999px;
      padding: 4px 10px; font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .ulai-dock-btn.green { background: #16a34a; }
    .ulai-dock-btn.red { background: #dc2626; }
    .ulai-dock-btn.ghost { background: #1e293b; color: #cbd5e1; border: 1px solid #334155; }
    .ulai-approval-card {
      width: 310px; background: #0f172a; color: #e2e8f0;
      border: 1px solid #f59e0b; border-radius: 10px; padding: 10px 12px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.55); font-size: 12px;
    }
    .ulai-approval-card pre {
      background: #020617; padding: 6px; border-radius: 6px;
      max-height: 110px; overflow: auto; font-size: 11px; margin: 6px 0;
      white-space: pre-wrap; word-break: break-all;
    }
  `;
  (document.head || document.documentElement).appendChild(style);

  // --- 3. State ---
  let state = {
    activeRoot: "",
    autoApproveAll: false,
    autoRun: true,
    hideToolJson: true,
    hubUrl: "",
  };
  let initialScanDone = false;
  let lastChatInputEl = null;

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

  // --- 4. Floating Dock UI (1-Click Connect + Inline Approvals) ---
  function mountDock() {
    if (document.getElementById("ulai-floating-dock")) return;
    const dock = document.createElement("div");
    dock.id = "ulai-floating-dock";
    dock.innerHTML = `
      <div id="ulai-inline-approvals"></div>
      <div class="ulai-dock-pill">
        <span class="ulai-dot"></span>
        <strong style="color:#38bdf8;">Local AI</strong>
        <span id="ulai-ws-label" style="color:#94a3b8;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>
        <button id="ulai-connect-btn" class="ulai-dock-btn green" type="button">⚡ Hubungkan</button>
        <button id="ulai-hub-btn" class="ulai-dock-btn ghost" type="button" title="Buka Pengaturan & Workspace">⚙️</button>
      </div>
    `;
    (document.body || document.documentElement).appendChild(dock);

    document.getElementById("ulai-connect-btn").addEventListener("click", async () => {
      const btn = document.getElementById("ulai-connect-btn");
      btn.disabled = true;
      btn.textContent = "⏳ Mengirim...";
      try {
        const res = await rpc("get_system_prompt");
        const inserted = insertTextIntoChatInput(res.prompt);
        if (inserted) {
          setTimeout(() => {
            submitChatMessage();
            btn.textContent = "✅ Terhubung";
            setTimeout(() => {
              btn.textContent = "⚡ Hubungkan";
              btn.disabled = false;
            }, 2500);
          }, 350);
        } else {
          await navigator.clipboard.writeText(res.prompt).catch(() => {});
          btn.textContent = "📋 Disalin!";
          setTimeout(() => {
            btn.textContent = "⚡ Hubungkan";
            btn.disabled = false;
          }, 2000);
        }
      } catch (e) {
        btn.textContent = "❌ Gagal";
        setTimeout(() => {
          btn.textContent = "⚡ Hubungkan";
          btn.disabled = false;
        }, 2000);
      }
    });

    document.getElementById("ulai-hub-btn").addEventListener("click", () => {
      if (state.hubUrl) window.open(state.hubUrl, "_blank");
    });
  }

  async function syncStateAndApprovals() {
    try {
      const s = await rpc("get_state");
      state = { ...state, ...s };
      const wsLabel = document.getElementById("ulai-ws-label");
      if (wsLabel && state.activeRoot) {
        const parts = state.activeRoot.split(/[\\/]/).filter(Boolean);
        wsLabel.textContent = parts[parts.length - 1] || state.activeRoot;
        wsLabel.title = state.activeRoot;
      }
      applyVisibilityToAll();

      const appr = await rpc("list_approvals");
      const container = document.getElementById("ulai-inline-approvals");
      if (!container) return;
      const items = appr.approvals || [];
      if (items.length === 0) {
        if (container.childElementCount > 0) container.innerHTML = "";
        return;
      }
      const idsKey = items.map((i) => i.id).join(",");
      if (container.dataset.lastIds === idsKey) return;
      container.dataset.lastIds = idsKey;
      container.innerHTML = "";
      for (const item of items) {
        const card = document.createElement("div");
        card.className = "ulai-approval-card";
        card.innerHTML = `
          <div><strong>⚠️ Izin Tool: ${item.tool}</strong></div>
          <div style="color:#94a3b8;font-size:11px;">${item.reason || ""}</div>
          <pre>${JSON.stringify(item.arguments, null, 2)}</pre>
          <div style="display:flex;gap:6px;">
            <button class="ulai-dock-btn green" data-act="yes" style="flex:1;padding:6px;">Izinkan</button>
            <button class="ulai-dock-btn red" data-act="no" style="flex:1;padding:6px;">Tolak</button>
          </div>
        `;
        card.querySelector('[data-act="yes"]').onclick = async () => {
          await rpc("decide_approval", { id: item.id, approved: true });
          container.dataset.lastIds = "";
          void syncStateAndApprovals();
        };
        card.querySelector('[data-act="no"]').onclick = async () => {
          await rpc("decide_approval", { id: item.id, approved: false });
          container.dataset.lastIds = "";
          void syncStateAndApprovals();
        };
        container.appendChild(card);
      }
    } catch {
      // Ignore transient poll errors
    }
  }

  // --- 5. Chat Input & Submit Helpers ---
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
      if (el instanceof HTMLTextAreaElement) {
        lastChatInputEl = el;
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        setter?.call(el, text);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      if (el.isContentEditable) {
        lastChatInputEl = el;
        el.focus();
        try {
          const range = document.createRange();
          range.selectNodeContents(el);
          const s = window.getSelection();
          s?.removeAllRanges();
          s?.addRange(range);
          if (!document.execCommand("insertText", false, text)) {
            el.textContent = text;
          }
        } catch {
          el.textContent = text;
        }
        el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
        return true;
      }
    }
    return false;
  }

  function submitChatMessage() {
    const sendSelectors = [
      'button[data-testid="send-button"]',
      "#send-message-button",
      'button[aria-label="Send prompt"]',
      'button[aria-label="Send message"]',
      'button[aria-label="Send Message"]',
      'button[aria-label="Send"]',
      'div[role="button"][aria-label="Send"]',
      'button[aria-label="Kirim pesan"]',
      'div[role="button"][aria-label="Kirim"]',
      "button.send-button",
      'div[role="button"][aria-label*="Send"]',
      'div[role="button"][aria-label*="Kirim"]',
      'button[type="submit"]',
    ];
    for (const sel of sendSelectors) {
      const btn = document.querySelector(sel);
      if (
        btn &&
        !btn.closest("#ulai-floating-dock") &&
        !btn.disabled &&
        btn.getAttribute("aria-disabled") !== "true" &&
        btn.offsetParent !== null
      ) {
        btn.click();
        return true;
      }
    }

    if (detectSource() === "deepseek" && lastChatInputEl) {
      const box = lastChatInputEl.closest("form") || lastChatInputEl.parentElement?.parentElement;
      if (box) {
        const btns = Array.from(box.querySelectorAll('div[role="button"], button')).filter(
          (b) => b.offsetParent !== null && b.getAttribute("aria-disabled") !== "true" && !b.disabled
        );
        if (btns.length) {
          btns[btns.length - 1].click();
          return true;
        }
      }
    }

    const target = lastChatInputEl || document.activeElement;
    if (target) {
      target.focus();
      const opts = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true };
      target.dispatchEvent(new KeyboardEvent("keydown", opts));
      target.dispatchEvent(new KeyboardEvent("keypress", opts));
      target.dispatchEvent(new KeyboardEvent("keyup", opts));
      return true;
    }
    return false;
  }

  // --- 6. Tool Parsing & Clean UI ---
  function normalizeToolCandidate(obj, idx) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    if (typeof obj.tool !== "string" || !obj.tool.trim()) return null;
    return {
      id: typeof obj.id === "string" && obj.id ? obj.id : "web_" + Date.now() + "_" + idx,
      tool: obj.tool,
      arguments: obj.arguments && typeof obj.arguments === "object" ? obj.arguments : {},
      source: detectSource(),
      reason: typeof obj.reason === "string" ? obj.reason : undefined,
    };
  }

  function tryParseToolBlocks(raw) {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((x, i) => normalizeToolCandidate(x, i + 1)).filter(Boolean);
      }
      const single = normalizeToolCandidate(parsed, 1);
      return single ? [single] : [];
    } catch {
      const results = [];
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
              const norm = normalizeToolCandidate(JSON.parse(trimmed.slice(start, i + 1)), results.length + 1);
              if (norm) results.push(norm);
            } catch {}
            start = -1;
          }
        }
      }
      return results;
    }
  }

  function formatToolResult(res) {
    return [
      "Hasil eksekusi Local AI Agent:",
      "```ulai-tool-result",
      JSON.stringify(res, null, 2),
      "```",
      "Lanjutkan tugas pengguna. Jika masih ada file yang perlu dibuat/diedit atau perintah terminal yang perlu dijalankan, LANGSUNG tulis blok markdown `ulai-tool` berikutnya (JANGAN hanya memberi blueprint manual).",
    ].join("\n");
  }

  function applyVisibilityToAll() {
    document.querySelectorAll("[data-ulai-collapsible='1']").forEach((el) => {
      const forceShow = el.dataset.ulaiForceShow === "1";
      const hide = state.hideToolJson && !forceShow;
      if (el.classList.contains("ulai-hidden") !== hide) {
        el.classList.toggle("ulai-hidden", hide);
      }
    });
  }

  function isStreamingUlaiBlock(pre, codeEl) {
    const cls = `${pre.className} ${codeEl.className}`.toLowerCase();
    if (cls.includes("ulai-tool") && !cls.includes("ulai-tool-result")) return true;
    const sample = (codeEl.textContent || "").slice(0, 140).trimStart();
    return sample.startsWith("{") && sample.includes('"tool"');
  }

  function tryExpandCollapsedBlock(pre) {
    if (pre.dataset.ulaiExpanded === "1") return;
    const container = pre.parentElement?.parentElement?.parentElement || pre.parentElement?.parentElement || pre.parentElement || pre;
    for (const el of container.querySelectorAll('button, [role="button"], div, span')) {
      if (el.closest(".ulai-tool-bar") || el.contains(pre) || el.children.length > 2) continue;
      const lbl = (el.textContent || "").toLowerCase().trim();
      if (!lbl || lbl.length > 45) continue;
      if (
        lbl.includes("baris disembunyikan") ||
        lbl.includes("lines hidden") ||
        lbl.includes("line hidden") ||
        lbl.includes("show more") ||
        lbl.includes("tampilkan lebih")
      ) {
        pre.dataset.ulaiExpanded = "1";
        el.click();
        return;
      }
    }
  }

  function collapseSystemAndResultMessages() {
    const candidates = document.querySelectorAll(
      '[data-message-author-role="user"], user-query, .user-query, .ds-message'
    );
    candidates.forEach((msgEl) => {
      if (msgEl.dataset.ulaiMsgChecked === "1") return;
      const head = (msgEl.textContent || "").slice(0, 220);
      const isResult = head.includes("Hasil eksekusi Local AI Agent:") || head.includes("ulai-tool-result");
      const isInit = head.includes("Kamu terhubung dengan Universal Local AI Agent");
      if (!isResult && !isInit) {
        if (head.trim().length > 25) msgEl.dataset.ulaiMsgChecked = "1";
        return;
      }

      msgEl.dataset.ulaiMsgChecked = "1";
      msgEl.dataset.ulaiCollapsible = "1";

      const pill = document.createElement("div");
      pill.className = "ulai-result-pill";
      pill.innerHTML = isInit
        ? `<span>⚡ Terhubung ke Universal Local AI Agent</span>`
        : `<span>↩️ Hasil Local Agent terkirim ke AI</span>`;

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "ulai-toggle-btn";
      toggleBtn.textContent = "Detail";
      toggleBtn.onclick = () => {
        const shown = msgEl.dataset.ulaiForceShow === "1";
        msgEl.dataset.ulaiForceShow = shown ? "0" : "1";
        toggleBtn.textContent = shown ? "Detail" : "Sembunyikan";
        applyVisibilityToAll();
      };
      pill.append(toggleBtn);
      msgEl.parentElement?.insertBefore(pill, msgEl);
      applyVisibilityToAll();
    });
  }

  function enhanceCodeBlocks() {
    mountDock();
    collapseSystemAndResultMessages();

    document.querySelectorAll("pre").forEach((pre) => {
      if (pre.dataset.ulaiBound === "1" || pre.closest("#ulai-floating-dock")) return;
      const codeEl = pre.querySelector("code") || pre;
      const text = codeEl.textContent || "";
      const trimmed = text.trim();

      if (isStreamingUlaiBlock(pre, codeEl)) {
        tryExpandCollapsedBlock(pre);
        if (state.hideToolJson) {
          pre.dataset.ulaiCollapsible = "1";
          if (!pre.dataset.ulaiStreamPill) {
            pre.dataset.ulaiStreamPill = "1";
            pre.dataset.ulaiStreamLen = String(text.length);
            pre.dataset.ulaiStreamSince = String(Date.now());
            const sbar = document.createElement("div");
            sbar.className = "ulai-tool-bar ulai-streaming-bar";
            const stxt = document.createElement("span");
            stxt.className = "ulai-tool-status";
            stxt.textContent = "⏳ Menyiapkan perintah Local AI Agent...";
            const tbtn = document.createElement("button");
            tbtn.className = "ulai-toggle-btn";
            tbtn.type = "button";
            tbtn.textContent = "Detail";
            tbtn.onclick = () => {
              const shown = pre.dataset.ulaiForceShow === "1";
              pre.dataset.ulaiForceShow = shown ? "0" : "1";
              tbtn.textContent = shown ? "Detail" : "Sembunyikan";
              applyVisibilityToAll();
            };
            sbar.append(stxt, tbtn);
            pre.parentElement?.insertBefore(sbar, pre);
          } else {
            const curLen = String(text.length);
            if (curLen !== pre.dataset.ulaiStreamLen) {
              pre.dataset.ulaiStreamLen = curLen;
              pre.dataset.ulaiStreamSince = String(Date.now());
            } else if (Date.now() - Number(pre.dataset.ulaiStreamSince || Date.now()) > 5500) {
              const st = pre.previousElementSibling?.querySelector(".ulai-tool-status");
              if (st) st.textContent = "⚠️ JSON perintah tidak valid / terpotong — klik Detail.";
            }
          }
          applyVisibilityToAll();
        }
      }

      if (!trimmed.includes("}") || !trimmed.includes('"tool"')) return;
      if (pre.dataset.ulaiLastLen === String(trimmed.length)) return;
      pre.dataset.ulaiLastLen = String(trimmed.length);

      const parsedList = tryParseToolBlocks(trimmed);
      if (parsedList.length === 0) return;

      pre.dataset.ulaiBound = "1";
      pre.dataset.ulaiCollapsible = "1";
      if (pre.previousElementSibling?.classList.contains("ulai-streaming-bar")) {
        pre.previousElementSibling.remove();
      }

      const bar = document.createElement("div");
      bar.className = "ulai-tool-bar";

      const label = document.createElement("span");
      label.className = "ulai-tool-label";
      label.textContent =
        parsedList.length === 1
          ? `⚡ ${parsedList[0].tool}`
          : `⚡ ${parsedList.length} tools (${parsedList.map((p) => p.tool).join(", ")})`;

      const btn = document.createElement("button");
      btn.className = "ulai-run-btn";
      btn.type = "button";
      btn.textContent = "Run";

      const status = document.createElement("span");
      status.className = "ulai-tool-status";

      const toggleBtn = document.createElement("button");
      toggleBtn.className = "ulai-toggle-btn";
      toggleBtn.type = "button";
      toggleBtn.textContent = "Detail";
      toggleBtn.onclick = () => {
        const shown = pre.dataset.ulaiForceShow === "1";
        pre.dataset.ulaiForceShow = shown ? "0" : "1";
        toggleBtn.textContent = shown ? "Detail" : "Sembunyikan";
        applyVisibilityToAll();
      };

      const runTool = async () => {
        btn.disabled = true;
        try {
          const latest = tryParseToolBlocks(codeEl.textContent || "");
          const calls = latest.length > 0 ? latest : parsedList;
          const parts = [];
          let allOk = true;
          for (let i = 0; i < calls.length; i++) {
            const c = calls[i];
            status.textContent =
              calls.length > 1 ? `Menjalankan (${i + 1}/${calls.length}): ${c.tool}...` : `Menjalankan ${c.tool}...`;
            void syncStateAndApprovals();
            const res = await rpc("execute_tool", c);
            if (!res.ok) allOk = false;
            parts.push(formatToolResult(res));
          }
          const combined = parts.join("\n\n");
          const inserted = insertTextIntoChatInput(combined);
          if (inserted && state.autoRun) {
            status.textContent = "Mengirim hasil ke AI...";
            setTimeout(() => {
              const sent = submitChatMessage();
              status.textContent = sent
                ? allOk ? "✅ Selesai (dikirim ke AI)" : "⚠️ Selesai dengan error (dikirim ke AI)"
                : "✅ Selesai (tekan Enter untuk kirim)";
            }, 400);
          } else {
            status.textContent = allOk ? "✅ Selesai" : "⚠️ Ada error";
          }
        } catch (err) {
          status.textContent = `❌ ${err.message || err}`;
        } finally {
          btn.disabled = false;
          void syncStateAndApprovals();
        }
      };

      btn.onclick = () => void runTool();
      bar.append(label, btn, status, toggleBtn);
      pre.parentElement?.insertBefore(bar, pre);
      applyVisibilityToAll();

      if (initialScanDone && state.autoRun && pre.dataset.ulaiAutoRan !== "1") {
        pre.dataset.ulaiAutoRan = "1";
        status.textContent = "Menunggu AI selesai...";
        let lastLen = (codeEl.textContent || "").length;
        const waitStable = () => {
          setTimeout(() => {
            const curLen = (codeEl.textContent || "").length;
            if (curLen !== lastLen) {
              lastLen = curLen;
              waitStable();
              return;
            }
            void runTool();
          }, 850);
        };
        waitStable();
      }
    });
  }

  // --- 7. Throttled Safe Observer ---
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
  const observer = new MutationObserver(() => {
    if (scanTimer !== null) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      runSafely();
    }, 250);
  });

  function start() {
    mountDock();
    void syncStateAndApprovals();
    runSafely();
    setInterval(() => void syncStateAndApprovals(), 1800);
    setInterval(() => {
      if (document.querySelector(".ulai-streaming-bar")) runSafely();
    }, 1200);
    setTimeout(() => {
      initialScanDone = true;
    }, 1500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
