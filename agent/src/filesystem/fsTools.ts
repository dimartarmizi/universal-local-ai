import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { ToolDescriptor } from "@ulai/shared";

export class SandboxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxError";
  }
}

function normalizeForComparison(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export async function resolveSandboxedPath(
  inputPath: string,
  allowedRoots: string[],
  mustExist = false
): Promise<string> {
  if (!inputPath || inputPath.trim().length === 0) {
    throw new SandboxError("Path tidak boleh kosong.");
  }

  const baseRoot = allowedRoots[0];
  const candidate = path.isAbsolute(inputPath)
    ? path.resolve(inputPath)
    : path.resolve(baseRoot, inputPath);

  let effectivePath = candidate;
  try {
    effectivePath = await fs.realpath(candidate);
  } catch (err) {
    if (mustExist) {
      throw new SandboxError(`File atau direktori tidak ditemukan: ${inputPath}`);
    }
    // Verify nearest existing parent directory to prevent symlink escape on write
    let parent = path.dirname(candidate);
    while (parent !== path.dirname(parent)) {
      try {
        const realParent = await fs.realpath(parent);
        const rel = path.relative(parent, candidate);
        effectivePath = path.resolve(realParent, rel);
        break;
      } catch {
        parent = path.dirname(parent);
      }
    }
  }

  const normTarget = normalizeForComparison(effectivePath);
  const isInsideAllowed = await Promise.all(
    allowedRoots.map(async (root) => {
      let realRoot = path.resolve(root);
      try {
        realRoot = await fs.realpath(root);
      } catch {
        // Use resolved path if root doesn't exist yet
      }
      const normRoot = normalizeForComparison(realRoot);
      const withSep = normRoot.endsWith(path.sep)
        ? normRoot
        : normRoot + path.sep;
      return normTarget === normRoot || normTarget.startsWith(withSep);
    })
  );

  if (!isInsideAllowed.some(Boolean)) {
    throw new SandboxError(
      `Akses ditolak: "${inputPath}" berada di luar direktori yang diizinkan.`
    );
  }

  return effectivePath;
}

export class FilesystemTools {
  constructor(private allowedRoots: string[]) {}

  getDescriptors(): ToolDescriptor[] {
    return [
      {
        name: "fs_list_dir",
        description: "Melihat daftar file dan folder di dalam direktori yang diizinkan.",
        defaultPolicy: "allow",
        inputSchema: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Path relatif terhadap sandbox atau path absolut dalam allowedRoots (default: '.').",
            },
          },
        },
      },
      {
        name: "fs_read_file",
        description: "Membaca isi file teks di dalam direktori yang diizinkan.",
        defaultPolicy: "allow",
        inputSchema: {
          type: "object",
          required: ["path"],
          properties: {
            path: { type: "string" },
            maxBytes: { type: "number", default: 100000 },
          },
        },
      },
      {
        name: "fs_write_file",
        description: "Membuat atau menimpa file teks (membutuhkan persetujuan pengguna).",
        defaultPolicy: "ask",
        inputSchema: {
          type: "object",
          required: ["path", "content"],
          properties: {
            path: { type: "string" },
            content: { type: "string" },
          },
        },
      },
      {
        name: "fs_edit_file",
        description: "Mengganti teks tertentu di dalam file (membutuhkan persetujuan pengguna).",
        defaultPolicy: "ask",
        inputSchema: {
          type: "object",
          required: ["path", "target", "replacement"],
          properties: {
            path: { type: "string" },
            target: { type: "string" },
            replacement: { type: "string" },
          },
        },
      },
      {
        name: "fs_delete_file",
        description: "Menghapus file di dalam direktori yang diizinkan (membutuhkan persetujuan pengguna).",
        defaultPolicy: "ask",
        inputSchema: {
          type: "object",
          required: ["path"],
          properties: {
            path: { type: "string" },
          },
        },
      },
      {
        name: "fs_search_files",
        description: "Mencari file berdasarkan kata kunci nama file di dalam direktori yang diizinkan.",
        defaultPolicy: "allow",
        inputSchema: {
          type: "object",
          required: ["query"],
          properties: {
            path: { type: "string", default: "." },
            query: { type: "string" },
            maxResults: { type: "number", default: 50 },
          },
        },
      },
    ];
  }

  async execute(name: string, args: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case "fs_list_dir": {
        const parsed = z
          .object({ path: z.string().default(".") })
          .parse(args);
        const dirPath = await resolveSandboxedPath(
          parsed.path,
          this.allowedRoots,
          true
        );
        const entries = await fs.readdir(dirPath, { withFileTypes: true });
        return {
          path: dirPath,
          entries: entries.map((e) => ({
            name: e.name,
            type: e.isDirectory() ? "directory" : "file",
          })),
        };
      }

      case "fs_read_file": {
        const parsed = z
          .object({
            path: z.string(),
            maxBytes: z.number().int().positive().max(2_000_000).default(100_000),
          })
          .parse(args);
        const filePath = await resolveSandboxedPath(
          parsed.path,
          this.allowedRoots,
          true
        );
        const buf = await fs.readFile(filePath);
        const truncated = buf.byteLength > parsed.maxBytes;
        const content = buf.subarray(0, parsed.maxBytes).toString("utf8");
        return { path: filePath, bytes: buf.byteLength, truncated, content };
      }

      case "fs_write_file": {
        const parsed = z
          .object({ path: z.string(), content: z.string() })
          .parse(args);
        const filePath = await resolveSandboxedPath(
          parsed.path,
          this.allowedRoots,
          false
        );
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.writeFile(filePath, parsed.content, "utf8");
        return { path: filePath, writtenBytes: Buffer.byteLength(parsed.content, "utf8") };
      }

      case "fs_edit_file": {
        const parsed = z
          .object({
            path: z.string(),
            target: z.string().min(1),
            replacement: z.string(),
          })
          .parse(args);
        const filePath = await resolveSandboxedPath(
          parsed.path,
          this.allowedRoots,
          true
        );
        const original = await fs.readFile(filePath, "utf8");
        if (!original.includes(parsed.target)) {
          throw new Error("Teks target tidak ditemukan di dalam file.");
        }
        const updated = original.replace(parsed.target, parsed.replacement);
        await fs.writeFile(filePath, updated, "utf8");
        return { path: filePath, replaced: true };
      }

      case "fs_delete_file": {
        const parsed = z.object({ path: z.string() }).parse(args);
        const filePath = await resolveSandboxedPath(
          parsed.path,
          this.allowedRoots,
          true
        );
        const stat = await fs.stat(filePath);
        if (stat.isDirectory()) {
          throw new Error("Penghapusan direktori tidak diizinkan demi keamanan.");
        }
        await fs.unlink(filePath);
        return { path: filePath, deleted: true };
      }

      case "fs_search_files": {
        const parsed = z
          .object({
            path: z.string().default("."),
            query: z.string().min(1),
            maxResults: z.number().int().positive().max(200).default(50),
          })
          .parse(args);
        const startDir = await resolveSandboxedPath(
          parsed.path,
          this.allowedRoots,
          true
        );
        const matches: string[] = [];
        const needle = parsed.query.toLowerCase();

        const walk = async (dir: string): Promise<void> => {
          if (matches.length >= parsed.maxResults) return;
          const entries = await fs.readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (matches.length >= parsed.maxResults) break;
            if (entry.name === "node_modules" || entry.name === ".git") continue;
            const full = path.join(dir, entry.name);
            if (entry.name.toLowerCase().includes(needle)) {
              matches.push(full);
            }
            if (entry.isDirectory()) {
              await walk(full);
            }
          }
        };

        await walk(startDir);
        return { root: startDir, query: parsed.query, matches };
      }

      default:
        throw new Error(`Unknown filesystem tool: ${name}`);
    }
  }
}
