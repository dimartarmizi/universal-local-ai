import path from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type {
  ToolCallRequest,
  ToolCallResult,
  ToolDescriptor,
} from "@ulai/shared";
import type { AgentConfig } from "../config.js";
import { FilesystemTools } from "../filesystem/fsTools.js";
import { BrowserTools } from "../browser/browserTools.js";
import { TerminalTools } from "../terminal/terminalTools.js";
import { SystemTools } from "../system/systemTools.js";
import { PermissionManager } from "../permission/permissionManager.js";

interface ConnectedMcpClient {
  serverName: string;
  client: Client;
  tools: ToolDescriptor[];
}

export class McpHub {
  private fsTools: FilesystemTools;
  private browserTools: BrowserTools;
  private terminalTools: TerminalTools;
  private systemTools: SystemTools;
  private clients: ConnectedMcpClient[] = [];
  private builtinServer: Server | null = null;

  constructor(
    private config: AgentConfig,
    public readonly permissions: PermissionManager
  ) {
    this.fsTools = new FilesystemTools(config.allowedRoots);
    this.browserTools = new BrowserTools(
      path.join(config.allowedRoots[0], "screenshots")
    );
    this.terminalTools = new TerminalTools(config.allowedRoots);
    this.systemTools = new SystemTools();
  }

  async start(): Promise<void> {
    const builtinDescriptors = [
      ...this.fsTools.getDescriptors(),
      ...this.browserTools.getDescriptors(),
      ...this.terminalTools.getDescriptors(),
      ...this.systemTools.getDescriptors(),
    ];

    // 1. Built-in Local MCP Server (Filesystem + Playwright Browser)
    const server = new Server(
      { name: "ulai-local-builtin", version: "0.1.0" },
      { capabilities: { tools: {} } }
    );

    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: builtinDescriptors.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      })),
    }));

    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const { name, arguments: rawArgs } = req.params;
      const args = (rawArgs ?? {}) as Record<string, unknown>;
      const result = name.startsWith("fs_")
        ? await this.fsTools.execute(name, args)
        : name.startsWith("terminal_")
          ? await this.terminalTools.execute(name, args)
          : name.startsWith("system_")
            ? await this.systemTools.execute(name, args)
            : await this.browserTools.execute(name, args);

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    });

    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    this.builtinServer = server;

    const builtinClient = new Client(
      { name: "ulai-agent-client", version: "0.1.0" },
      { capabilities: {} }
    );
    await builtinClient.connect(clientTransport);

    this.clients.push({
      serverName: "builtin",
      client: builtinClient,
      tools: builtinDescriptors.map((t) => ({ ...t, serverName: "builtin" })),
    });

    // 2. Connect any user-configured external MCP servers via stdio
    for (const ext of this.config.externalMcpServers) {
      try {
        const transport = new StdioClientTransport({
          command: ext.command,
          args: ext.args,
          env: ext.env,
        });
        const client = new Client(
          { name: `ulai-ext-${ext.name}`, version: "0.1.0" },
          { capabilities: {} }
        );
        await client.connect(transport);
        const listed = await client.listTools();
        const descriptors: ToolDescriptor[] = listed.tools.map((t) => ({
          name: `${ext.name}__${t.name}`,
          description: t.description ?? `External MCP tool (${ext.name})`,
          inputSchema: (t.inputSchema as Record<string, unknown>) ?? {
            type: "object",
          },
          defaultPolicy: this.permissions.getPolicy(`${ext.name}__${t.name}`),
          serverName: ext.name,
        }));
        this.clients.push({
          serverName: ext.name,
          client,
          tools: descriptors,
        });
      } catch (err) {
        console.error(
          `[McpHub] Failed to connect external MCP server "${ext.name}":`,
          err
        );
      }
    }
  }

  listTools(): ToolDescriptor[] {
    return this.clients.flatMap((c) =>
      c.tools.map((t) => ({
        ...t,
        defaultPolicy: this.permissions.getPolicy(t.name),
      }))
    );
  }

  async executeTool(request: ToolCallRequest): Promise<ToolCallResult> {
    const started = Date.now();

    const target = this.clients.find((c) =>
      c.tools.some((t) => t.name === request.tool)
    );
    if (!target) {
      return {
        id: request.id,
        tool: request.tool,
        ok: false,
        error: `Tool "${request.tool}" tidak terdaftar di MCP Hub.`,
        durationMs: Date.now() - started,
      };
    }

    // Security gate: check permission / wait for user approval
    const auth = await this.permissions.authorize(request);
    if (!auth.allowed) {
      return {
        id: request.id,
        tool: request.tool,
        ok: false,
        error: auth.reason ?? "Izin eksekusi ditolak.",
        durationMs: Date.now() - started,
      };
    }

    try {
      const remoteToolName =
        target.serverName === "builtin"
          ? request.tool
          : request.tool.replace(`${target.serverName}__`, "");

      const mcpRes = await target.client.callTool({
        name: remoteToolName,
        arguments: request.arguments,
      });

      const content = Array.isArray(mcpRes.content) ? mcpRes.content : [];
      const firstText = content.find(
        (item): item is { type: "text"; text: string } =>
          typeof item === "object" &&
          item !== null &&
          "type" in item &&
          item.type === "text" &&
          "text" in item
      );

      let data: unknown = content;
      if (firstText) {
        try {
          data = JSON.parse(firstText.text);
        } catch {
          data = firstText.text;
        }
      }

      if (mcpRes.isError) {
        return {
          id: request.id,
          tool: request.tool,
          ok: false,
          error: typeof data === "string" ? data : JSON.stringify(data),
          durationMs: Date.now() - started,
        };
      }

      return {
        id: request.id,
        tool: request.tool,
        ok: true,
        data,
        durationMs: Date.now() - started,
      };
    } catch (err) {
      return {
        id: request.id,
        tool: request.tool,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - started,
      };
    }
  }

  async stop(): Promise<void> {
    await this.browserTools.close();
    for (const c of this.clients) {
      await c.client.close().catch(() => {});
    }
    if (this.builtinServer) {
      await this.builtinServer.close().catch(() => {});
    }
  }
}
