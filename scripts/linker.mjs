import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const rustupHome = process.env.RUSTUP_HOME || path.join(os.homedir(), ".rustup");
const toolchainRoot = path.join(
  rustupHome,
  "toolchains",
  "stable-x86_64-pc-windows-gnu",
  "lib",
  "rustlib"
);
const gnuRoot = `${toolchainRoot}\\x86_64-pc-windows-gnu`;
const gnullvmLib = `${toolchainRoot}\\x86_64-pc-windows-gnullvm\\lib\\self-contained`;
const lld = `${gnuRoot}\\bin\\gcc-ld\\ld.lld.exe`;
const gnuSelfContainedLib = `${gnuRoot}\\lib\\self-contained`;
const staticUnwind = `${gnullvmLib}/libunwind.a`.replace(/\\/g, "/");

function translateToken(raw) {
  const tok = raw.trim().replace(/^"|"$/g, "");
  if (
    !tok ||
    tok === "-nolibc" ||
    tok === "--unwindlib=none" ||
    tok === "-m64" ||
    tok === "-nostartfiles" ||
    tok === "-nodefaultlibs" ||
    tok === "-nostdlib"
  ) {
    return [];
  }
  if (tok === "-lunwind") {
    return [staticUnwind];
  }
  if (tok.startsWith("-Wl,")) {
    return tok.slice(4).split(",").filter(Boolean);
  }
  return [tok];
}

const lldArgs = ["-m", "i386pep", "--dynamicbase", "--high-entropy-va"];

for (const arg of process.argv.slice(2)) {
  if (arg.startsWith("@")) {
    const file = arg.slice(1);
    if (fs.existsSync(file)) {
      const content = fs.readFileSync(file, "utf8");
      const outLines = [];
      for (const line of content.split(/\r?\n/)) {
        for (const mapped of translateToken(line)) {
          outLines.push(`"${mapped.replace(/\\/g, "/")}"`);
        }
      }
      fs.writeFileSync(file, outLines.join("\n"), "utf8");
    }
    lldArgs.push(arg);
  } else {
    for (const mapped of translateToken(arg)) {
      lldArgs.push(mapped);
    }
  }
}

// Fallback Win32 import libs (advapi32, credui, secur32) AFTER gnullvm's own UCRT libs
lldArgs.push(`-L${gnuSelfContainedLib}`);

const res = spawnSync(lld, lldArgs, { stdio: "inherit" });
process.exit(res.status ?? 1);
