import type { PendingApproval } from "@ulai/shared";

const statusEl = document.getElementById("status") as HTMLDivElement;
const agentUrlInput = document.getElementById("agentUrl") as HTMLInputElement;
const authTokenInput = document.getElementById("authToken") as HTMLInputElement;
const useNativeInput = document.getElementById("useNative") as HTMLInputElement;
const autoApproveInput = document.getElementById(
  "autoApproveAll"
) as HTMLInputElement;
const autoRunInput = document.getElementById(
  "autoRunTools"
) as HTMLInputElement;
const hideJsonInput = document.getElementById(
  "hideToolJson"
) as HTMLInputElement;
const saveBtn = document.getElementById("saveBtn") as HTMLButtonElement;
const quickStartBtn = document.getElementById(
  "quickStartBtn"
) as HTMLButtonElement;
const stopAgentBtn = document.getElementById(
  "stopAgentBtn"
) as HTMLButtonElement;
const approvalsList = document.getElementById(
  "approvalsList"
) as HTMLDivElement;

async function loadSettings(): Promise<void> {
  const stored = await chrome.storage.local.get([
    "agentUrl",
    "authToken",
    "useNativeMessaging",
    "autoApproveAll",
    "autoRunTools",
    "hideToolJson",
  ]);
  agentUrlInput.value =
    (stored.agentUrl as string) || "http://127.0.0.1:4317";
  authTokenInput.value = (stored.authToken as string) || "";
  useNativeInput.checked = Boolean(stored.useNativeMessaging ?? false);
  autoApproveInput.checked = Boolean(stored.autoApproveAll ?? false);
  autoRunInput.checked = Boolean(stored.autoRunTools ?? false);
  hideJsonInput.checked = Boolean(stored.hideToolJson ?? true);
}

async function refreshStatus(): Promise<void> {
  const ping = await chrome.runtime.sendMessage({
    nativeRequest: { type: "ping", requestId: crypto.randomUUID() },
  });
  if (ping?.ok) {
    statusEl.textContent = "Terhubung ke Local AI Agent (Online)";
    statusEl.style.color = "#4ade80";
  } else {
    statusEl.textContent = `Offline: ${ping?.error ?? "Jalankan npm run start:agent"}`;
    statusEl.style.color = "#f87171";
  }

  const settingsRes = await chrome.runtime.sendMessage({
    nativeRequest: { type: "get_settings", requestId: crypto.randomUUID() },
  });
  if (settingsRes?.ok) {
    const sData = settingsRes.data as { autoApproveAll?: boolean } | undefined;
    if (typeof sData?.autoApproveAll === "boolean") {
      autoApproveInput.checked = sData.autoApproveAll;
      await chrome.storage.local.set({ autoApproveAll: sData.autoApproveAll });
    }
  }

  const appr = await chrome.runtime.sendMessage({
    nativeRequest: { type: "list_approvals", requestId: crypto.randomUUID() },
  });
  const list =
    (appr?.data as { approvals?: PendingApproval[] } | undefined)?.approvals ??
    [];

  if (!appr?.ok) {
    approvalsList.textContent = "Isi Auth Token untuk melihat approvals.";
    return;
  }

  if (list.length === 0) {
    approvalsList.textContent = "Tidak ada permintaan izin yang menunggu.";
    return;
  }

  approvalsList.innerHTML = "";
  for (const item of list) {
    const div = document.createElement("div");
    div.className = "approval-item";
    div.innerHTML = `<div><strong>${item.tool}</strong> (${item.source})</div><pre>${JSON.stringify(
      item.arguments,
      null,
      2
    )}</pre>`;

    const row = document.createElement("div");
    row.className = "row";

    const approveBtn = document.createElement("button");
    approveBtn.className = "approve";
    approveBtn.textContent = "Approve";
    approveBtn.onclick = async () => {
      await chrome.runtime.sendMessage({
        nativeRequest: {
          type: "decide_approval",
          requestId: crypto.randomUUID(),
          approvalId: item.id,
          approved: true,
        },
      });
      await refreshStatus();
    };

    const denyBtn = document.createElement("button");
    denyBtn.className = "deny";
    denyBtn.textContent = "Deny";
    denyBtn.onclick = async () => {
      await chrome.runtime.sendMessage({
        nativeRequest: {
          type: "decide_approval",
          requestId: crypto.randomUUID(),
          approvalId: item.id,
          approved: false,
        },
      });
      await refreshStatus();
    };

    row.append(approveBtn, denyBtn);
    div.append(row);
    approvalsList.append(div);
  }
}

async function syncAutoApprove(enabled: boolean): Promise<void> {
  await chrome.storage.local.set({
    agentUrl: agentUrlInput.value.trim(),
    authToken: authTokenInput.value.trim(),
    useNativeMessaging: useNativeInput.checked,
    autoApproveAll: enabled,
    autoRunTools: autoRunInput.checked,
    hideToolJson: hideJsonInput.checked,
  });

  const res = await chrome.runtime.sendMessage({
    nativeRequest: {
      type: "set_auto_approve",
      requestId: crypto.randomUUID(),
      autoApproveAll: enabled,
    },
  });

  if (res?.ok) {
    statusEl.textContent = enabled
      ? "Auto-Approve: ON (tersimpan)"
      : "Auto-Approve: OFF (tersimpan)";
    statusEl.style.color = enabled ? "#fbbf24" : "#4ade80";
  } else {
    statusEl.textContent = `Gagal simpan Auto-Approve: ${
      res?.error ?? (res?.data as { error?: string } | undefined)?.error ?? "Pastikan Local Agent terbaru sudah di-restart & Auth Token benar"
    }`;
    statusEl.style.color = "#f87171";
  }
}

saveBtn.addEventListener("click", async () => {
  await syncAutoApprove(autoApproveInput.checked);
  await refreshStatus();
});

autoApproveInput.addEventListener("change", async () => {
  await syncAutoApprove(autoApproveInput.checked);
});

autoRunInput.addEventListener("change", async () => {
  await chrome.storage.local.set({
    autoRunTools: autoRunInput.checked,
  });
});

hideJsonInput.addEventListener("change", async () => {
  await chrome.storage.local.set({
    hideToolJson: hideJsonInput.checked,
  });
});

quickStartBtn.addEventListener("click", async () => {
  quickStartBtn.disabled = true;
  statusEl.textContent = "Menyalakan Local Agent & mengirim System Prompt...";
  statusEl.style.color = "#38bdf8";
  try {
    const res = await chrome.runtime.sendMessage({
      action: "start_and_copy_prompt",
    });
    if (res?.ok && res.prompt) {
      await navigator.clipboard.writeText(res.prompt).catch(() => {});
      await loadSettings();
      await refreshStatus();

      let autoSent = false;
      try {
        const [tab] = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        if (tab?.id) {
          const injectRes = await chrome.tabs.sendMessage(tab.id, {
            action: "inject_and_send_prompt",
            prompt: res.prompt,
          });
          autoSent = Boolean(injectRes?.ok && injectRes?.sent);
        }
      } catch {
        // Active tab is not a supported AI site or needs refresh
      }

      statusEl.textContent = autoSent
        ? "✅ Agent Online & Prompt langsung terkirim ke AI!"
        : "✅ Agent Online & Prompt disalin (buka tab AI lalu paste).";
      statusEl.style.color = "#4ade80";
    } else {
      statusEl.textContent = res?.error ?? "Gagal menyalakan Local Agent.";
      statusEl.style.color = "#f87171";
    }
  } finally {
    quickStartBtn.disabled = false;
  }
});

stopAgentBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({
    nativeRequest: { type: "stop_agent", requestId: crypto.randomUUID() },
  });
  setTimeout(() => {
    void refreshStatus();
  }, 400);
});

void loadSettings().then(refreshStatus);
