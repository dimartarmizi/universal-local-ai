import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveSandboxedPath, SandboxError } from "./filesystem/fsTools.js";
import { PermissionManager } from "./permission/permissionManager.js";
import { TerminalTools, assertSafeCommand } from "./terminal/terminalTools.js";
import { SystemTools } from "./system/systemTools.js";

test("resolveSandboxedPath allows files inside allowedRoots and blocks traversal", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ulai-sandbox-"));
  try {
    const allowed = await resolveSandboxedPath("notes/hello.txt", [tmpDir]);
    assert.ok(allowed.startsWith(tmpDir));

    await assert.rejects(
      () => resolveSandboxedPath("../../Windows/System32/cmd.exe", [tmpDir]),
      SandboxError
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("PermissionManager enforces allow, deny, and interactive ask", async () => {
  const pm = new PermissionManager(
    {
      fs_read_file: "allow",
      fs_delete_file: "ask",
      dangerous_tool: "deny",
    },
    5000
  );

  const allowRes = await pm.authorize({
    id: "1",
    tool: "fs_read_file",
    arguments: {},
    source: "chatgpt",
  });
  assert.equal(allowRes.allowed, true);

  const denyRes = await pm.authorize({
    id: "2",
    tool: "dangerous_tool",
    arguments: {},
    source: "chatgpt",
  });
  assert.equal(denyRes.allowed, false);

  pm.once("approval_requested", (record) => {
    pm.decide(record.id, true);
  });
  const askRes = await pm.authorize({
    id: "3",
    tool: "fs_delete_file",
    arguments: { path: "demo.txt" },
    source: "gemini",
  });
  assert.equal(askRes.allowed, true);

  // Auto-approve mode bypasses "ask" but still respects "deny"
  pm.setAutoApproveAll(true);
  const autoRes = await pm.authorize({
    id: "4",
    tool: "fs_delete_file",
    arguments: { path: "demo2.txt" },
    source: "deepseek",
  });
  assert.equal(autoRes.allowed, true);

  const stillDenied = await pm.authorize({
    id: "5",
    tool: "dangerous_tool",
    arguments: {},
    source: "deepseek",
  });
  assert.equal(stillDenied.allowed, false);
});

test("TerminalTools executes safe commands in sandbox and blocks dangerous ones", async () => {
  assert.throws(() => assertSafeCommand("format C:"), /diblokir/i);
  assert.throws(() => assertSafeCommand("shutdown /s /t 0"), /diblokir/i);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ulai-term-"));
  try {
    const term = new TerminalTools([tmpDir]);
    const res = (await term.execute("terminal_run", {
      command: "echo ULAI_TERM_OK",
      cwd: ".",
    })) as { exitCode: number; stdout: string };

    assert.equal(res.exitCode, 0);
    assert.match(res.stdout, /ULAI_TERM_OK/);

    await assert.rejects(
      () =>
        term.execute("terminal_run", {
          command: "echo nope",
          cwd: "../../",
        }),
      SandboxError
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("SystemTools returns structured CPU, RAM, and process info", async () => {
  const sys = new SystemTools();
  const info = (await sys.execute("system_info", {})) as {
    cpu: { cores: number };
    ram: { totalGB: number };
  };
  assert.ok(info.cpu.cores > 0);
  assert.ok(info.ram.totalGB > 0);
});
