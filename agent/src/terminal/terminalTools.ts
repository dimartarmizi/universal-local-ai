import { spawn } from "node:child_process";
import { z } from "zod";
import type { ToolDescriptor } from "@ulai/shared";
import { resolveSandboxedPath } from "../filesystem/fsTools.js";

const MAX_OUTPUT_BYTES = 32_768;

const BLOCKED_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\bformat\s+[a-z]:/i,
    reason: "Perintah format drive diblokir demi keamanan.",
  },
  {
    pattern: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(\/|\*|[a-z]:\\)/i,
    reason: "Perintah penghapusan rekursif root/drive diblokir demi keamanan.",
  },
  {
    pattern: /\b(del|erase)\b[^\n]*\/[sqf][^\n]*[a-z]:\\/i,
    reason: "Perintah penghapusan massal drive diblokir demi keamanan.",
  },
  {
    pattern: /\b(rd|rmdir)\b[^\n]*\/[sq][^\n]*[a-z]:\\/i,
    reason: "Perintah penghapusan folder sistem diblokir demi keamanan.",
  },
  {
    pattern: /\bremove-item\b[^\n]*-recurse[^\n]*[a-z]:\\(\s|$|windows|program)/i,
    reason: "Remove-Item rekursif pada direktori sistem diblokir demi keamanan.",
  },
  {
    pattern: /\b(shutdown|restart-computer|stop-computer)\b/i,
    reason: "Perintah shutdown/restart komputer diblokir demi keamanan.",
  },
  {
    pattern: /\bdiskpart\b/i,
    reason: "Perintah diskpart diblokir demi keamanan.",
  },
  {
    pattern: /\breg\s+delete\s+hklm\b/i,
    reason: "Penghapusan registry HKLM diblokir demi keamanan.",
  },
];

export function assertSafeCommand(command: string): void {
  for (const rule of BLOCKED_PATTERNS) {
    if (rule.pattern.test(command)) {
      throw new Error(`Command diblokir oleh keamanan: ${rule.reason}`);
    }
  }
}

export class TerminalTools {
  constructor(private allowedRoots: string[]) {}

  getDescriptors(): ToolDescriptor[] {
    return [
      {
        name: "terminal_run",
        description:
          "Menjalankan perintah terminal universal (PowerShell di Windows / sh di Linux/macOS) di dalam direktori sandbox yang diizinkan (misal npm, composer, php artisan, git, python, docker, ssh). Gunakan -o BatchMode=yes untuk ssh.",
        defaultPolicy: "ask",
        inputSchema: {
          type: "object",
          required: ["command"],
          properties: {
            command: {
              type: "string",
              description: "Perintah shell yang ingin dijalankan.",
            },
            cwd: {
              type: "string",
              default: ".",
              description:
                "Direktori kerja relatif terhadap sandbox atau absolut di dalam allowedRoots.",
            },
            timeoutMs: {
              type: "number",
              default: 60000,
              description:
                "Batas waktu eksekusi dalam milidetik (default 60000, maks 300000).",
            },
          },
        },
      },
    ];
  }

  async execute(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (name !== "terminal_run") {
      throw new Error(`Unknown terminal tool: ${name}`);
    }

    const parsed = z
      .object({
        command: z.string().min(1),
        cwd: z.string().default("."),
        timeoutMs: z.number().int().min(1000).max(300_000).default(60_000),
      })
      .parse(args);

    assertSafeCommand(parsed.command);

    const cwd = await resolveSandboxedPath(
      parsed.cwd,
      this.allowedRoots,
      true
    );

    const isWindows = process.platform === "win32";
    const shellCmd = isWindows ? "powershell.exe" : "/bin/sh";
    const shellArgs = isWindows
      ? ["-NoProfile", "-NonInteractive", "-Command", parsed.command]
      : ["-c", parsed.command];

    const started = Date.now();

    return await new Promise((resolve, reject) => {
      const child = spawn(shellCmd, shellArgs, {
        cwd,
        windowsHide: true,
        env: process.env,
      });

      let stdout = "";
      let stderr = "";
      let truncated = false;
      let timedOut = false;

      const appendChunk = (
        current: string,
        chunk: Buffer
      ): { next: string; wasTruncated: boolean } => {
        const text = chunk.toString("utf8");
        if (Buffer.byteLength(current, "utf8") >= MAX_OUTPUT_BYTES) {
          return { next: current, wasTruncated: true };
        }
        const combined = current + text;
        if (Buffer.byteLength(combined, "utf8") > MAX_OUTPUT_BYTES) {
          return {
            next: combined.slice(0, MAX_OUTPUT_BYTES),
            wasTruncated: true,
          };
        }
        return { next: combined, wasTruncated: false };
      };

      child.stdout.on("data", (chunk: Buffer) => {
        const res = appendChunk(stdout, chunk);
        stdout = res.next;
        if (res.wasTruncated) truncated = true;
      });

      child.stderr.on("data", (chunk: Buffer) => {
        const res = appendChunk(stderr, chunk);
        stderr = res.next;
        if (res.wasTruncated) truncated = true;
      });

      const timer = setTimeout(() => {
        timedOut = true;
        if (isWindows && child.pid) {
          spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
            windowsHide: true,
          });
        } else {
          child.kill("SIGKILL");
        }
      }, parsed.timeoutMs);

      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });

      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({
          command: parsed.command,
          cwd,
          exitCode: code ?? -1,
          timedOut,
          durationMs: Date.now() - started,
          truncated,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
        });
      });
    });
  }
}
