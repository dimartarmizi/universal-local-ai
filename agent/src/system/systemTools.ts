import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { ToolDescriptor } from "@ulai/shared";

const execFileAsync = promisify(execFile);

async function runPowerShellJson(script: string): Promise<unknown> {
  if (process.platform !== "win32") return null;
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { timeout: 8000, windowsHide: true }
    );
    const trimmed = stdout.trim();
    return trimmed ? JSON.parse(trimmed) : null;
  } catch {
    return null;
  }
}

function toGb(bytes: number): number {
  return Math.round((bytes / 1024 ** 3) * 100) / 100;
}

function formatUptime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  return `${hrs}j ${mins}m`;
}

export class SystemTools {
  getDescriptors(): ToolDescriptor[] {
    return [
      {
        name: "system_info",
        description:
          "Mengambil informasi lengkap komputer lokal: OS, CPU/processor, RAM, kapasitas Disk/drive, GPU, dan alamat IP lokal (read-only).",
        defaultPolicy: "allow",
        inputSchema: {
          type: "object",
          properties: {},
        },
      },
      {
        name: "system_processes",
        description:
          "Menampilkan daftar proses yang paling banyak menggunakan RAM atau CPU di komputer lokal (read-only).",
        defaultPolicy: "allow",
        inputSchema: {
          type: "object",
          properties: {
            sortBy: {
              type: "string",
              enum: ["memory", "cpu"],
              default: "memory",
            },
            limit: {
              type: "number",
              default: 10,
            },
          },
        },
      },
    ];
  }

  async execute(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (name === "system_info") {
      const cpus = os.cpus();
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const usedMem = totalMem - freeMem;

      const netInterfaces = os.networkInterfaces();
      const networks: Array<{ interface: string; address: string }> = [];
      for (const [iface, addrs] of Object.entries(netInterfaces)) {
        for (const addr of addrs ?? []) {
          if (addr.family === "IPv4" && !addr.internal) {
            networks.push({ interface: iface, address: addr.address });
          }
        }
      }

      const [disksRaw, gpusRaw] = await Promise.all([
        runPowerShellJson(
          "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID, VolumeName, @{N='TotalGB';E={[math]::Round($_.Size/1GB,2)}}, @{N='FreeGB';E={[math]::Round($_.FreeSpace/1GB,2)}} | ConvertTo-Json -Compress"
        ),
        runPowerShellJson(
          "Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion | ConvertTo-Json -Compress"
        ),
      ]);

      const disks = Array.isArray(disksRaw)
        ? disksRaw
        : disksRaw
          ? [disksRaw]
          : [];
      const gpus = Array.isArray(gpusRaw)
        ? gpusRaw
        : gpusRaw
          ? [gpusRaw]
          : [];

      return {
        os: {
          platform: os.platform(),
          release: os.release(),
          version: typeof os.version === "function" ? os.version() : undefined,
          arch: os.arch(),
          hostname: os.hostname(),
          uptime: formatUptime(os.uptime()),
        },
        cpu: {
          model: cpus[0]?.model?.trim() ?? "Unknown",
          cores: cpus.length,
          speedMHz: cpus[0]?.speed ?? 0,
        },
        ram: {
          totalGB: toGb(totalMem),
          usedGB: toGb(usedMem),
          freeGB: toGb(freeMem),
          usedPercent: Math.round((usedMem / totalMem) * 1000) / 10,
        },
        disks,
        gpus,
        networks,
      };
    }

    if (name === "system_processes") {
      const parsed = z
        .object({
          sortBy: z.enum(["memory", "cpu"]).default("memory"),
          limit: z.number().int().min(1).max(30).default(10),
        })
        .parse(args);

      if (process.platform !== "win32") {
        return {
          note: "system_processes saat ini dioptimalkan untuk Windows.",
          processes: [],
        };
      }

      const sortProp = parsed.sortBy === "cpu" ? "CPU" : "WorkingSet64";
      const raw = await runPowerShellJson(
        `Get-Process | Sort-Object ${sortProp} -Descending | Select-Object -First ${parsed.limit} Id, ProcessName, @{N='MemoryMB';E={[math]::Round($_.WorkingSet64/1MB,1)}}, @{N='CpuSeconds';E={[math]::Round($_.CPU,1)}} | ConvertTo-Json -Compress`
      );
      const processes = Array.isArray(raw) ? raw : raw ? [raw] : [];
      return { sortBy: parsed.sortBy, count: processes.length, processes };
    }

    throw new Error(`Unknown system tool: ${name}`);
  }
}
