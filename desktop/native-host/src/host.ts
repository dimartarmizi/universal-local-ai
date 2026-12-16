import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  NativeMessageRequestSchema,
  type NativeMessageRequest,
  type NativeMessageResponse,
} from "@ulai/shared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const AGENT_ENTRY = path.join(REPO_ROOT, "agent", "dist", "index.js");

function ensureConfigFile(): { baseUrl: string; authToken: string } {
  const configPath = path.join(REPO_ROOT, "agent.config.json");
  if (!fs.existsSync(configPath)) {
    const examplePath = path.join(REPO_ROOT, "agent.config.example.json");
    let base: Record<string, unknown> = {
      host: "127.0.0.1",
      port: 4317,
      autoApproveAll: false,
      allowedRoots: [path.join(REPO_ROOT, "sandbox")],
    };
    if (fs.existsSync(examplePath)) {
      base = JSON.parse(fs.readFileSync(examplePath, "utf8")) as Record<
        string,
        unknown
      >;
    }
    if (
      !base.authToken ||
      base.authToken === "change-me-to-a-strong-local-secret"
    ) {
      base.authToken = crypto.randomBytes(24).toString("hex");
    }
    fs.writeFileSync(configPath, JSON.stringify(base, null, 2), "utf8");
  }

  const raw = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
    host?: string;
    port?: number;
    authToken?: string;
  };
  const host = raw.host ?? "127.0.0.1";
  const port = raw.port ?? 4317;
  return {
    baseUrl: `http://${host}:${port}`,
    authToken: raw.authToken ?? process.env.ULAI_AUTH_TOKEN ?? "",
  };
}

async function isAgentAlive(baseUrl: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    const res = await fetch(`${baseUrl}/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureAgentRunning(baseUrl: string): Promise<boolean> {
  if (await isAgentAlive(baseUrl)) {
    return true;
  }

  if (!fs.existsSync(AGENT_ENTRY)) {
    throw new Error(`Agent build tidak ditemukan: ${AGENT_ENTRY}`);
  }

  const child = spawn(process.execPath, [AGENT_ENTRY], {
    cwd: REPO_ROOT,
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();

  // Wait up to 6 seconds for Local Agent to become healthy
  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (await isAgentAlive(baseUrl)) {
      return true;
    }
  }
  return false;
}

function writeNativeMessage(message: NativeMessageResponse): void {
  const json = Buffer.from(JSON.stringify(message), "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  process.stdout.write(Buffer.concat([header, json]));
}

async function handleRequest(
  req: NativeMessageRequest
): Promise<NativeMessageResponse> {
  const { baseUrl, authToken } = ensureConfigFile();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-ULAI-Token": authToken,
  };

  try {
    switch (req.type) {
      case "start_agent": {
        const started = await ensureAgentRunning(baseUrl);
        return {
          requestId: req.requestId,
          ok: started,
          data: { started, baseUrl, authToken },
          error: started ? undefined : "Local Agent gagal menyala dalam 6 detik.",
        };
      }

      case "stop_agent": {
        if (!(await isAgentAlive(baseUrl))) {
          return {
            requestId: req.requestId,
            ok: true,
            data: { stopped: true },
          };
        }
        const res = await fetch(`${baseUrl}/api/shutdown`, {
          method: "POST",
          headers,
        });
        const data = await res.json();
        return { requestId: req.requestId, ok: res.ok, data };
      }

      case "ping": {
        const res = await fetch(`${baseUrl}/health`);
        const data = await res.json();
        return { requestId: req.requestId, ok: res.ok, data };
      }

      case "list_tools": {
        await ensureAgentRunning(baseUrl);
        const res = await fetch(`${baseUrl}/api/tools`, { headers });
        const data = await res.json();
        return { requestId: req.requestId, ok: res.ok, data };
      }

      case "execute_tool": {
        await ensureAgentRunning(baseUrl);
        const res = await fetch(`${baseUrl}/api/tools/execute`, {
          method: "POST",
          headers,
          body: JSON.stringify(req.payload),
        });
        const data = await res.json();
        return { requestId: req.requestId, ok: res.ok, data };
      }

      case "list_approvals": {
        const res = await fetch(`${baseUrl}/api/approvals`, { headers });
        const data = await res.json();
        return { requestId: req.requestId, ok: res.ok, data };
      }

      case "decide_approval": {
        const res = await fetch(
          `${baseUrl}/api/approvals/${encodeURIComponent(req.approvalId)}/decide`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({ approved: req.approved }),
          }
        );
        const data = await res.json();
        return { requestId: req.requestId, ok: res.ok, data };
      }

      case "get_settings": {
        await ensureAgentRunning(baseUrl);
        const res = await fetch(`${baseUrl}/api/settings`, { headers });
        const data = await res.json();
        return { requestId: req.requestId, ok: res.ok, data };
      }

      case "set_auto_approve": {
        await ensureAgentRunning(baseUrl);
        const res = await fetch(`${baseUrl}/api/settings/auto-approve`, {
          method: "POST",
          headers,
          body: JSON.stringify({ autoApproveAll: req.autoApproveAll }),
        });
        const data = await res.json();
        return { requestId: req.requestId, ok: res.ok, data };
      }
    }
  } catch (err) {
    return {
      requestId: req.requestId,
      ok: false,
      error:
        err instanceof Error
          ? `Gagal menghubungi Local Agent (${baseUrl}): ${err.message}`
          : String(err),
    };
  }
}

let buffer = Buffer.alloc(0);

process.stdin.on("data", (chunk: Buffer) => {
  buffer = Buffer.concat([buffer, chunk]);

  while (buffer.length >= 4) {
    const messageLength = buffer.readUInt32LE(0);
    if (buffer.length < 4 + messageLength) {
      break;
    }

    const body = buffer.subarray(4, 4 + messageLength).toString("utf8");
    buffer = buffer.subarray(4 + messageLength);

    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(body);
    } catch {
      writeNativeMessage({
        requestId: "unknown",
        ok: false,
        error: "Invalid JSON payload from extension.",
      });
      continue;
    }

    const validated = NativeMessageRequestSchema.safeParse(parsedRaw);
    if (!validated.success) {
      writeNativeMessage({
        requestId:
          typeof parsedRaw === "object" &&
          parsedRaw !== null &&
          "requestId" in parsedRaw &&
          typeof (parsedRaw as { requestId: unknown }).requestId === "string"
            ? (parsedRaw as { requestId: string }).requestId
            : "unknown",
        ok: false,
        error: "Invalid NativeMessageRequest schema.",
      });
      continue;
    }

    void handleRequest(validated.data).then((response) => {
      writeNativeMessage(response);
    });
  }
});

process.stdin.resume();
