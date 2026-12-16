import {
  formatToolResultForChat,
  type ToolCallRequest,
  type ToolCallResult,
} from "@ulai/shared";

function detectSource(): ToolCallRequest["source"] {
  const host = window.location.hostname;
  if (host.includes("chatgpt") || host.includes("openai")) return "chatgpt";
  if (host.includes("gemini.google")) return "gemini";
  if (host.includes("deepseek")) return "deepseek";
  if (host.includes("meta.ai")) return "meta";
  if (host.includes("claude.ai")) return "claude";
  if (host.includes("grok.com")) return "grok";
  if (host.includes("qwen.ai")) return "qwen";
  if (host.includes("z.ai")) return "zai";
  return "unknown";
}

function normalizeToolCandidate(
  parsed: unknown,
  index: number
): ToolCallRequest | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.tool !== "string" || !obj.tool.trim()) return null;
  return {
    id:
      typeof obj.id === "string" && obj.id.length > 0
        ? obj.id
        : `web_${Date.now()}_${index}`,
    tool: obj.tool,
    arguments:
      obj.arguments && typeof obj.arguments === "object"
        ? (obj.arguments as Record<string, unknown>)
        : {},
    source: detectSource(),
    reason: typeof obj.reason === "string" ? obj.reason : undefined,
  };
}

function tryParseToolBlocks(raw: string): ToolCallRequest[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // 1. Direct single object or array of objects
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .map((item, i) => normalizeToolCandidate(item, i + 1))
        .filter((x): x is ToolCallRequest => x !== null);
    }
    const single = normalizeToolCandidate(parsed, 1);
    return single ? [single] : [];
  } catch {
    // 2. Try extracting multiple sequential JSON objects if AI concatenated them
    const results: ToolCallRequest[] = [];
    let depth = 0;
    let inString = false;
    let escape = false;
    let start = -1;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inString) {
        if (escape) {
          escape = false;
        } else if (ch === "\\") {
          escape = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        if (depth === 0) start = i;
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0 && start !== -1) {
          try {
            const parsed = JSON.parse(trimmed.slice(start, i + 1)) as unknown;
            const norm = normalizeToolCandidate(parsed, results.length + 1);
            if (norm) results.push(norm);
          } catch {
            // ignore partial fragment
          }
          start = -1;
        }
      }
    }
    return results;
  }
}

let lastChatInputEl: HTMLElement | null = null;

function insertTextIntoChatInput(text: string): boolean {
  const selectors = [
    "#prompt-textarea", // ChatGPT
    'div[contenteditable="true"].ProseMirror', // ChatGPT / Claude
    'rich-textarea div[contenteditable="true"]', // Gemini
    "textarea#chat-input", // DeepSeek
    'textarea[placeholder*="DeepSeek"]', // DeepSeek
    'div[role="textbox"][contenteditable="true"]', // Meta AI (Lexical)
    "textarea",
    'div[contenteditable="true"]',
  ];

  for (const selector of selectors) {
    const el = document.querySelector(selector) as HTMLElement | null;
    if (!el) continue;

    if (el instanceof HTMLTextAreaElement) {
      lastChatInputEl = el;
      el.focus();
      const nativeSetter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )?.set;
      nativeSetter?.call(el, text);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }

    if (el.isContentEditable) {
      lastChatInputEl = el;
      el.focus();
      // Select existing content & insertText so Lexical/React (Meta AI, Claude) updates internal state
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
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

function clickSendButton(): boolean {
  const sendSelectors = [
    'button[data-testid="send-button"]', // ChatGPT
    "#send-message-button", // Z.ai / OpenWebUI
    'button[aria-label="Send prompt"]', // ChatGPT
    'button[aria-label="Send message"]', // Gemini / ChatGPT
    'button[aria-label="Send Message"]', // Claude
    'button[aria-label="Send"]', // Meta AI / Grok
    'div[role="button"][aria-label="Send"]', // Meta AI
    'button[aria-label="Kirim pesan"]', // Localized ID
    'div[role="button"][aria-label="Kirim"]', // Meta AI ID
    "button.send-button", // Gemini
    'div[role="button"][aria-label*="Send"]', // DeepSeek / generic
    'div[role="button"][aria-label*="Kirim"]',
    'button[type="submit"]',
  ];

  for (const selector of sendSelectors) {
    const btn = document.querySelector(selector) as HTMLElement | null;
    if (
      btn &&
      !(btn as HTMLButtonElement).disabled &&
      btn.getAttribute("aria-disabled") !== "true" &&
      btn.offsetParent !== null
    ) {
      btn.click();
      return true;
    }
  }

  // DeepSeek fallback: last enabled role="button" near the textarea
  if (detectSource() === "deepseek" && lastChatInputEl) {
    const container =
      lastChatInputEl.closest("form") ??
      lastChatInputEl.parentElement?.parentElement;
    if (container) {
      const roleBtns = Array.from(
        container.querySelectorAll<HTMLElement>('div[role="button"], button')
      ).filter(
        (b) =>
          b.offsetParent !== null &&
          b.getAttribute("aria-disabled") !== "true" &&
          !(b as HTMLButtonElement).disabled
      );
      const sendBtn = roleBtns[roleBtns.length - 1];
      if (sendBtn) {
        sendBtn.click();
        return true;
      }
    }
  }
  return false;
}

function submitChatMessage(): boolean {
  if (clickSendButton()) return true;

  // Fallback: press Enter on the chat input box
  const target = (lastChatInputEl ?? document.activeElement) as HTMLElement | null;
  if (target) {
    target.focus();
    const opts: KeyboardEventInit = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    };
    target.dispatchEvent(new KeyboardEvent("keydown", opts));
    target.dispatchEvent(new KeyboardEvent("keypress", opts));
    target.dispatchEvent(new KeyboardEvent("keyup", opts));
    return true;
  }
  return false;
}

let autoRunEnabled = false;
let hideToolJson = true;
let initialScanDone = false;

void chrome.storage.local.get(["autoRunTools", "hideToolJson"]).then((res) => {
  autoRunEnabled = Boolean(res.autoRunTools ?? false);
  hideToolJson = Boolean(res.hideToolJson ?? true);
  applyVisibilityToAll();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.autoRunTools) {
    autoRunEnabled = Boolean(changes.autoRunTools.newValue ?? false);
  }
  if (changes.hideToolJson) {
    hideToolJson = Boolean(changes.hideToolJson.newValue ?? true);
    applyVisibilityToAll();
  }
});

function applyVisibilityToAll(): void {
  document
    .querySelectorAll<HTMLElement>("[data-ulai-collapsible='1']")
    .forEach((el) => {
      const forceShown = el.dataset.ulaiForceShow === "1";
      const shouldHide = hideToolJson && !forceShown;
      if (el.classList.contains("ulai-hidden") !== shouldHide) {
        el.classList.toggle("ulai-hidden", shouldHide);
      }
    });
}

function isStreamingUlaiToolBlock(pre: HTMLElement, codeEl: HTMLElement): boolean {
  const cls = `${pre.className} ${codeEl.className}`.toLowerCase();
  if (cls.includes("ulai-tool") && !cls.includes("ulai-tool-result")) {
    return true;
  }
  const sample = (codeEl.textContent ?? "").slice(0, 120).trimStart();
  return sample.startsWith("{") && sample.includes('"tool"');
}

function collapseResultMessages(): void {
  const candidates = document.querySelectorAll<HTMLElement>(
    '[data-message-author-role="user"], user-query, .user-query, .ds-message'
  );
  candidates.forEach((msgEl) => {
    if (msgEl.dataset.ulaiResultChecked === "1") return;
    const head = (msgEl.textContent ?? "").slice(0, 160);
    if (
      !head.includes("Hasil eksekusi Local AI Agent:") &&
      !head.includes("ulai-tool-result")
    ) {
      // Only mark non-empty settled messages as checked so we don't re-scan them
      if (head.trim().length > 20) {
        msgEl.dataset.ulaiResultChecked = "1";
      }
      return;
    }

    msgEl.dataset.ulaiResultChecked = "1";
    msgEl.dataset.ulaiResultBound = "1";
    msgEl.dataset.ulaiCollapsible = "1";

    const pill = document.createElement("div");
    pill.className = "ulai-result-pill";
    pill.innerHTML = `<span>↩️ Hasil Local Agent terkirim ke AI</span>`;

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "ulai-toggle-btn";
    toggleBtn.textContent = "Detail";
    toggleBtn.addEventListener("click", () => {
      const shown = msgEl.dataset.ulaiForceShow === "1";
      msgEl.dataset.ulaiForceShow = shown ? "0" : "1";
      toggleBtn.textContent = shown ? "Detail" : "Sembunyikan";
      applyVisibilityToAll();
    });

    pill.append(toggleBtn);
    msgEl.parentElement?.insertBefore(pill, msgEl);
    applyVisibilityToAll();
  });
}

function tryExpandCollapsedCodeBlock(pre: HTMLElement): void {
  if (pre.dataset.ulaiExpanded === "1") return;
  const container =
    pre.parentElement?.parentElement?.parentElement ??
    pre.parentElement?.parentElement ??
    pre.parentElement ??
    pre;
  const elements = container.querySelectorAll<HTMLElement>(
    'button, [role="button"], div, span'
  );
  for (const el of elements) {
    if (el.closest(".ulai-tool-bar") || el.contains(pre)) continue;
    if (el.children.length > 2) continue;
    const label = (el.textContent ?? "").toLowerCase().trim();
    if (label.length === 0 || label.length > 45) continue;
    if (
      label.includes("baris disembunyikan") ||
      label.includes("lines hidden") ||
      label.includes("line hidden") ||
      label.includes("show more") ||
      label.includes("tampilkan lebih")
    ) {
      pre.dataset.ulaiExpanded = "1";
      el.click();
      return;
    }
  }
}

function enhanceCodeBlocks(): void {
  collapseResultMessages();

  // Support both <pre><code>...</code></pre> (ChatGPT/Gemini) and direct <pre>...</pre> (DeepSeek)
  const preBlocks = document.querySelectorAll<HTMLElement>("pre");
  preBlocks.forEach((pre) => {
    if (pre.dataset.ulaiBound === "1") return;

    const codeEl = (pre.querySelector("code") ?? pre) as HTMLElement;
    const text = codeEl.textContent ?? "";
    const trimmed = text.trim();

    // Hide raw JSON even while AI is still streaming a ulai-tool block
    if (isStreamingUlaiToolBlock(pre, codeEl)) {
      // Auto-expand collapsed code blocks (e.g., Meta AI's "4 baris disembunyikan")
      tryExpandCollapsedCodeBlock(pre);
    }

    if (hideToolJson && isStreamingUlaiToolBlock(pre, codeEl)) {
      pre.dataset.ulaiCollapsible = "1";
      if (!pre.dataset.ulaiStreamingPill) {
        pre.dataset.ulaiStreamingPill = "1";
        pre.dataset.ulaiStreamLastLen = String(text.length);
        pre.dataset.ulaiStreamStableSince = String(Date.now());

        const streamBar = document.createElement("div");
        streamBar.className = "ulai-tool-bar ulai-streaming-bar";
        const streamText = document.createElement("span");
        streamText.className = "ulai-tool-status";
        streamText.textContent = "⏳ Menyiapkan perintah Local AI Agent...";

        const toggleStreamBtn = document.createElement("button");
        toggleStreamBtn.className = "ulai-toggle-btn";
        toggleStreamBtn.type = "button";
        toggleStreamBtn.textContent = "Detail";
        toggleStreamBtn.addEventListener("click", () => {
          const shown = pre.dataset.ulaiForceShow === "1";
          pre.dataset.ulaiForceShow = shown ? "0" : "1";
          toggleStreamBtn.textContent = shown ? "Detail" : "Sembunyikan";
          applyVisibilityToAll();
        });

        streamBar.append(streamText, toggleStreamBtn);
        pre.parentElement?.insertBefore(streamBar, pre);
      } else {
        const curLen = String(text.length);
        if (curLen !== pre.dataset.ulaiStreamLastLen) {
          pre.dataset.ulaiStreamLastLen = curLen;
          pre.dataset.ulaiStreamStableSince = String(Date.now());
        } else {
          const stableMs =
            Date.now() - Number(pre.dataset.ulaiStreamStableSince ?? Date.now());
          if (stableMs > 5000) {
            const prevBar = pre.previousElementSibling;
            const statusSpan = prevBar?.querySelector(".ulai-tool-status");
            if (statusSpan) {
              statusSpan.textContent =
                "⚠️ JSON perintah dari AI tidak valid / terpotong — klik Detail untuk melihat.";
            }
          }
        }
      }
      applyVisibilityToAll();
    }

    // Fast bail-out: only run JSON parser when block has a closing brace and changed
    if (!trimmed.includes("}") || !trimmed.includes('"tool"')) {
      return;
    }
    if (pre.dataset.ulaiLastParsedLen === String(trimmed.length)) {
      return;
    }
    pre.dataset.ulaiLastParsedLen = String(trimmed.length);

    const parsedList = tryParseToolBlocks(trimmed);
    if (parsedList.length === 0) return;

    pre.dataset.ulaiBound = "1";
    pre.dataset.ulaiCollapsible = "1";

    // Remove temporary streaming pill if present
    const prevSibling = pre.previousElementSibling;
    if (prevSibling?.classList.contains("ulai-streaming-bar")) {
      prevSibling.remove();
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
    toggleBtn.addEventListener("click", () => {
      const shown = pre.dataset.ulaiForceShow === "1";
      pre.dataset.ulaiForceShow = shown ? "0" : "1";
      toggleBtn.textContent = shown ? "Detail" : "Sembunyikan";
      applyVisibilityToAll();
    });

    const runTool = async () => {
      btn.disabled = true;
      try {
        const latestList = tryParseToolBlocks(codeEl.textContent ?? "");
        const calls = latestList.length > 0 ? latestList : parsedList;
        const formattedParts: string[] = [];
        let allOk = true;

        for (let i = 0; i < calls.length; i++) {
          const call = calls[i];
          status.textContent =
            calls.length > 1
              ? `Menjalankan (${i + 1}/${calls.length}): ${call.tool}...`
              : `Menjalankan ${call.tool}...`;

          const res = await chrome.runtime.sendMessage({
            nativeRequest: {
              type: "execute_tool",
              requestId: crypto.randomUUID(),
              payload: call,
            },
          });

          const toolResult: ToolCallResult =
            res?.data && typeof res.data.ok === "boolean"
              ? (res.data as ToolCallResult)
              : {
                  id: call.id,
                  tool: call.tool,
                  ok: false,
                  error: res?.error ?? "Gagal mengeksekusi tool.",
                };

          if (!toolResult.ok) allOk = false;
          formattedParts.push(formatToolResultForChat(toolResult));
        }

        const formatted = formattedParts.join("\n\n");
        const inserted = insertTextIntoChatInput(formatted);
        await navigator.clipboard.writeText(formatted).catch(() => {});

        if (inserted && autoRunEnabled) {
          status.textContent = "Mengirim hasil ke AI...";
          setTimeout(() => {
            const sent = submitChatMessage();
            status.textContent = sent
              ? allOk
                ? "✅ Selesai (hasil dikirim ke AI)"
                : "⚠️ Selesai dengan error (dikirim ke AI)"
              : "✅ Selesai (tekan Enter untuk kirim)";
          }, 450);
        } else {
          status.textContent = allOk
            ? inserted
              ? "✅ Selesai (hasil di kolom chat)"
              : "✅ Selesai (disalin ke clipboard)"
            : "⚠️ Ada tool yang gagal (cek kolom chat)";
        }
      } catch (err) {
        status.textContent = `❌ Error: ${
          err instanceof Error ? err.message : String(err)
        }`;
      } finally {
        btn.disabled = false;
      }
    };

    btn.addEventListener("click", () => {
      void runTool();
    });

    bar.append(label, btn, status, toggleBtn);
    pre.parentElement?.insertBefore(bar, pre);
    applyVisibilityToAll();

    // Only auto-run newly generated blocks (never re-run chat history on page load)
    if (initialScanDone && autoRunEnabled && pre.dataset.ulaiAutoRan !== "1") {
      pre.dataset.ulaiAutoRan = "1";
      status.textContent = "Menunggu AI selesai...";
      let lastText = codeEl.textContent ?? "";
      const waitStable = () => {
        setTimeout(() => {
          const currentText = codeEl.textContent ?? "";
          if (currentText !== lastText) {
            lastText = currentText;
            waitStable();
            return;
          }
          void runTool();
        }, 900);
      };
      waitStable();
    }
  });
}

let scanTimer: ReturnType<typeof setTimeout> | null = null;
const OBSERVER_OPTS: MutationObserverInit = {
  childList: true,
  subtree: true,
  characterData: true,
};

function runEnhancerSafely(): void {
  observer.disconnect();
  try {
    enhanceCodeBlocks();
  } finally {
    observer.observe(document.body, OBSERVER_OPTS);
  }
}

function scheduleEnhance(): void {
  if (scanTimer !== null) return;
  scanTimer = setTimeout(() => {
    scanTimer = null;
    runEnhancerSafely();
  }, 250);
}

const observer = new MutationObserver(() => {
  scheduleEnhance();
});

runEnhancerSafely();
setInterval(() => {
  if (document.querySelector(".ulai-streaming-bar")) {
    runEnhancerSafely();
  }
}, 1200);
setTimeout(() => {
  initialScanDone = true;
}, 1500);

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.action === "inject_and_send_prompt" && typeof msg.prompt === "string") {
    const inserted = insertTextIntoChatInput(msg.prompt);
    if (!inserted) {
      sendResponse({ ok: false, error: "Kolom input chat tidak ditemukan di halaman ini." });
      return;
    }
    setTimeout(() => {
      const sent = submitChatMessage();
      sendResponse({ ok: true, sent });
    }, 350);
    return true;
  }
});
