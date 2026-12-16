import http from "node:http";
import { OpenAiCompatibleAdapter } from "./model-adapter/openaiCompatible.js";
import { ToolRouter } from "./tool-router/toolRouter.js";
import { SessionManager } from "./session-manager/sessionManager.js";

const PORT = Number(process.env.ULAI_GATEWAY_PORT ?? 4318);
const AGENT_URL = process.env.ULAI_AGENT_URL ?? "http://127.0.0.1:4317";
const AGENT_TOKEN = process.env.ULAI_AUTH_TOKEN ?? "";
const MODEL_BASE_URL =
  process.env.ULAI_MODEL_BASE_URL ?? "https://api.openai.com/v1";
const MODEL_API_KEY = process.env.ULAI_MODEL_API_KEY ?? "";
const MODEL_NAME = process.env.ULAI_MODEL_NAME ?? "gpt-4o-mini";

const adapter = new OpenAiCompatibleAdapter({
  baseUrl: MODEL_BASE_URL,
  apiKey: MODEL_API_KEY,
  model: MODEL_NAME,
});
const router = new ToolRouter(AGENT_URL, AGENT_TOKEN);
const sessions = new SessionManager();

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) {
    chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);

  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "ulai-gateway", model: MODEL_NAME }));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/chat") {
    try {
      const body = (await readBody(req)) as {
        sessionId?: string;
        message?: string;
      };
      if (!body.message) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Field 'message' wajib diisi." }));
        return;
      }

      const session = sessions.getOrCreate(body.sessionId);
      session.messages.push({ role: "user", content: body.message });

      const tools = await router.listTools();
      let finalReply = "";

      // Up to 5 tool-calling turns per request
      for (let step = 0; step < 5; step++) {
        const assistantMsg = await adapter.chat(session.messages, tools);
        session.messages.push(assistantMsg);

        if (!assistantMsg.tool_calls || assistantMsg.tool_calls.length === 0) {
          finalReply = assistantMsg.content ?? "";
          break;
        }

        for (const call of assistantMsg.tool_calls) {
          let parsedArgs: Record<string, unknown> = {};
          try {
            parsedArgs = JSON.parse(call.function.arguments || "{}");
          } catch {
            parsedArgs = {};
          }
          const result = await router.executeTool(
            call.id,
            call.function.name,
            parsedArgs
          );
          session.messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(result),
          });
        }
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, sessionId: session.id, reply: finalReply }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: "Not found" }));
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[ULAI Gateway] Listening on http://127.0.0.1:${PORT} (model: ${MODEL_NAME})`);
});
