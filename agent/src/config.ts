import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { z } from "zod";
import { PermissionPolicySchema, type PermissionPolicy } from "@ulai/shared";

const ExternalMcpServerSchema = z.object({
  name: z.string().min(1),
  command: z.string().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string()).optional(),
});

const AgentConfigSchema = z.object({
  host: z
    .string()
    .default("127.0.0.1")
    .refine(
      (h) => h === "127.0.0.1" || h === "localhost" || h === "::1",
      "Security: Local Agent must bind to localhost/loopback only."
    ),
  port: z.number().int().min(1024).max(65535).default(4317),
  authToken: z.string().min(8).optional(),
  autoApproveAll: z.boolean().default(false),
  allowedRoots: z.array(z.string().min(1)).min(1),
  permissions: z.record(PermissionPolicySchema).default({}),
  externalMcpServers: z.array(ExternalMcpServerSchema).default([]),
});

export type AgentConfig = z.infer<typeof AgentConfigSchema> & {
  authToken: string;
  configPath: string;
};

export const DEFAULT_PERMISSIONS: Record<string, PermissionPolicy> = {
  fs_list_dir: "allow",
  fs_read_file: "allow",
  fs_search_files: "allow",
  fs_write_file: "ask",
  fs_edit_file: "ask",
  fs_delete_file: "ask",
  browser_open_url: "ask",
  browser_click: "ask",
  browser_type: "ask",
  browser_get_text: "allow",
  browser_screenshot: "allow",
  browser_close: "allow",
  terminal_run: "ask",
  system_info: "allow",
  system_processes: "allow",
};

export function loadAgentConfig(workspaceRoot = process.cwd()): AgentConfig {
  const candidates = [
    path.resolve(workspaceRoot, "agent.config.json"),
    path.resolve(workspaceRoot, "..", "agent.config.json"),
  ];

  const existingConfigPath = candidates.find((p) => fs.existsSync(p));
  const defaultSandbox = path.resolve(
    existingConfigPath ? path.dirname(existingConfigPath) : workspaceRoot,
    "sandbox"
  );

  let raw: Record<string, unknown> = {};
  if (existingConfigPath) {
    raw = JSON.parse(fs.readFileSync(existingConfigPath, "utf8")) as Record<
      string,
      unknown
    >;
  } else {
    fs.mkdirSync(defaultSandbox, { recursive: true });
  }

  const parsed = AgentConfigSchema.parse({
    host: raw.host ?? "127.0.0.1",
    port: raw.port ?? Number(process.env.ULAI_PORT ?? 4317),
    authToken:
      (typeof raw.authToken === "string" ? raw.authToken : undefined) ??
      process.env.ULAI_AUTH_TOKEN,
    autoApproveAll:
      typeof raw.autoApproveAll === "boolean"
        ? raw.autoApproveAll
        : process.env.ULAI_AUTO_APPROVE === "true",
    allowedRoots: Array.isArray(raw.allowedRoots)
      ? raw.allowedRoots
      : [defaultSandbox],
    permissions: {
      ...DEFAULT_PERMISSIONS,
      ...(typeof raw.permissions === "object" && raw.permissions !== null
        ? (raw.permissions as Record<string, PermissionPolicy>)
        : {}),
    },
    externalMcpServers: Array.isArray(raw.externalMcpServers)
      ? raw.externalMcpServers
      : [],
  });

  for (const root of parsed.allowedRoots) {
    fs.mkdirSync(path.resolve(root), { recursive: true });
  }

  const authToken =
    parsed.authToken ?? crypto.randomBytes(24).toString("hex");

  const configPath =
    existingConfigPath ??
    path.resolve(
      path.basename(workspaceRoot) === "agent"
        ? path.resolve(workspaceRoot, "..")
        : workspaceRoot,
      "agent.config.json"
    );

  return {
    ...parsed,
    allowedRoots: parsed.allowedRoots.map((r) => path.resolve(r)),
    authToken,
    configPath,
  };
}

export function saveAutoApproveSetting(
  config: AgentConfig,
  autoApproveAll: boolean
): void {
  let current: Record<string, unknown> = {};
  if (fs.existsSync(config.configPath)) {
    try {
      current = JSON.parse(fs.readFileSync(config.configPath, "utf8")) as Record<
        string,
        unknown
      >;
    } catch {
      current = {};
    }
  } else {
    current = {
      host: config.host,
      port: config.port,
      authToken: config.authToken,
      allowedRoots: config.allowedRoots,
      permissions: config.permissions,
      externalMcpServers: config.externalMcpServers,
    };
  }
  current.autoApproveAll = autoApproveAll;
  fs.writeFileSync(config.configPath, JSON.stringify(current, null, 2), "utf8");
}
