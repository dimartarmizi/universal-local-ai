import {
  buildWebAiSystemPrompt,
  type NativeMessageRequest,
  type NativeMessageResponse,
  type ToolDescriptor,
} from "@ulai/shared";

const NATIVE_HOST_NAME = "com.ulai.native_host";

interface ExtensionSettings {
  agentUrl: string;
  authToken: string;
  useNativeMessaging: boolean;
  autoApproveAll: boolean;
}

async function getSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get([
    "agentUrl",
    "authToken",
    "useNativeMessaging",
    "autoApproveAll",
  ]);
  return {
    agentUrl:
      typeof stored.agentUrl === "string" && stored.agentUrl.trim()
        ? stored.agentUrl.trim().replace(/\/$/, "")
        : "http://127.0.0.1:4317",
    authToken: typeof stored.authToken === "string" ? stored.authToken : "",
    useNativeMessaging: Boolean(stored.useNativeMessaging ?? false),
    autoApproveAll: Boolean(stored.autoApproveAll ?? false),
  };
}

function sendViaNativeHost(
  message: NativeMessageRequest
): Promise<NativeMessageResponse> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendNativeMessage(
      NATIVE_HOST_NAME,
      message,
      (response: NativeMessageResponse | undefined) => {
        if (chrome.runtime.lastError || !response) {
          reject(
            new Error(
              chrome.runtime.lastError?.message ??
                "Native Messaging Host tidak merespons."
            )
          );
          return;
        }
        resolve(response);
      }
    );
  });
}

async function sendViaLocalHttp(
  message: NativeMessageRequest,
  settings: ExtensionSettings
): Promise<NativeMessageResponse> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-ULAI-Token": settings.authToken,
  };

  try {
    switch (message.type) {
      case "ping": {
        const res = await fetch(`${settings.agentUrl}/health`);
        return { requestId: message.requestId, ok: res.ok, data: await res.json() };
      }
      case "list_tools": {
        const res = await fetch(`${settings.agentUrl}/api/tools`, { headers });
        return { requestId: message.requestId, ok: res.ok, data: await res.json() };
      }
      case "execute_tool": {
        // Ensure agent's autoApproveAll stays synced with extension toggle
        if (settings.autoApproveAll) {
          await fetch(`${settings.agentUrl}/api/settings/auto-approve`, {
            method: "POST",
            headers,
            body: JSON.stringify({ autoApproveAll: true }),
          }).catch(() => {});
        }
        const res = await fetch(`${settings.agentUrl}/api/tools/execute`, {
          method: "POST",
          headers,
          body: JSON.stringify(message.payload),
        });
        return { requestId: message.requestId, ok: res.ok, data: await res.json() };
      }
      case "list_approvals": {
        const res = await fetch(`${settings.agentUrl}/api/approvals`, { headers });
        return { requestId: message.requestId, ok: res.ok, data: await res.json() };
      }
      case "decide_approval": {
        const res = await fetch(
          `${settings.agentUrl}/api/approvals/${encodeURIComponent(
            message.approvalId
          )}/decide`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({ approved: message.approved }),
          }
        );
        return { requestId: message.requestId, ok: res.ok, data: await res.json() };
      }
      case "get_settings": {
        const res = await fetch(`${settings.agentUrl}/api/settings`, { headers });
        return { requestId: message.requestId, ok: res.ok, data: await res.json() };
      }
      case "set_auto_approve": {
        const res = await fetch(`${settings.agentUrl}/api/settings/auto-approve`, {
          method: "POST",
          headers,
          body: JSON.stringify({ autoApproveAll: message.autoApproveAll }),
        });
        return { requestId: message.requestId, ok: res.ok, data: await res.json() };
      }
      case "start_agent": {
        // HTTP cannot spawn a local process; require Native Messaging Host
        const ping = await fetch(`${settings.agentUrl}/health`).catch(() => null);
        if (ping?.ok) {
          return { requestId: message.requestId, ok: true, data: { started: true } };
        }
        return {
          requestId: message.requestId,
          ok: false,
          error:
            "Local Agent offline. Daftarkan Native Host sekali via install-windows.ps1 agar bisa 1-klik Start.",
        };
      }
      case "stop_agent": {
        const res = await fetch(`${settings.agentUrl}/api/shutdown`, {
          method: "POST",
          headers,
        });
        return { requestId: message.requestId, ok: res.ok, data: await res.json() };
      }
    }
  } catch (err) {
    return {
      requestId: message.requestId,
      ok: false,
      error:
        err instanceof Error
          ? `Tidak bisa terhubung ke Local Agent (${settings.agentUrl}): ${err.message}`
          : String(err),
    };
  }
}

async function dispatchToAgent(
  message: NativeMessageRequest
): Promise<NativeMessageResponse> {
  const settings = await getSettings();
  if (settings.useNativeMessaging || message.type === "start_agent") {
    try {
      const nativeRes = await sendViaNativeHost(message);
      if (
        message.type === "start_agent" &&
        nativeRes.ok &&
        nativeRes.data &&
        typeof nativeRes.data === "object"
      ) {
        const d = nativeRes.data as { baseUrl?: string; authToken?: string };
        if (d.authToken) {
          await chrome.storage.local.set({
            agentUrl: d.baseUrl || settings.agentUrl,
            authToken: d.authToken,
          });
        }
      }
      return nativeRes;
    } catch {
      // Fall back to direct localhost HTTP bridge if native host is not registered
    }
  }
  return sendViaLocalHttp(message, settings);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  void (async () => {
    if (msg?.action === "start_and_copy_prompt") {
      const startRes = await dispatchToAgent({
        type: "start_agent",
        requestId: crypto.randomUUID(),
      });
      if (!startRes.ok) {
        sendResponse({
          ok: false,
          error: startRes.error ?? "Gagal menyalakan Local Agent.",
        });
        return;
      }

      const toolsRes = await dispatchToAgent({
        type: "list_tools",
        requestId: crypto.randomUUID(),
      });
      const tools =
        (toolsRes.data as { tools?: ToolDescriptor[] } | undefined)?.tools ?? [];
      if (!toolsRes.ok) {
        sendResponse({
          ok: false,
          error: toolsRes.error ?? "Agent menyala, tetapi gagal memuat tools.",
        });
        return;
      }
      sendResponse({ ok: true, prompt: buildWebAiSystemPrompt(tools) });
      return;
    }

    if (msg?.action === "get_system_prompt") {
      const res = await dispatchToAgent({
        type: "list_tools",
        requestId: crypto.randomUUID(),
      });
      const tools =
        (res.data as { tools?: ToolDescriptor[] } | undefined)?.tools ?? [];
      if (!res.ok) {
        sendResponse({ ok: false, error: res.error ?? "Gagal memuat tools." });
        return;
      }
      sendResponse({ ok: true, prompt: buildWebAiSystemPrompt(tools) });
      return;
    }

    if (msg?.nativeRequest) {
      const result = await dispatchToAgent(
        msg.nativeRequest as NativeMessageRequest
      );
      sendResponse(result);
      return;
    }

    sendResponse({ ok: false, error: "Unknown extension message." });
  })();

  return true;
});
