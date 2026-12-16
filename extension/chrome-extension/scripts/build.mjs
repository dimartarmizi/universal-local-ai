import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

fs.mkdirSync(distDir, { recursive: true });

await build({
  entryPoints: [
    path.join(rootDir, "src", "background.ts"),
    path.join(rootDir, "src", "content.ts"),
    path.join(rootDir, "src", "popup.ts"),
  ],
  outdir: distDir,
  bundle: true,
  format: "esm",
  target: "chrome120",
  sourcemap: true,
});

for (const [src, dest] of [
  [path.join(rootDir, "manifest.json"), path.join(distDir, "manifest.json")],
  [path.join(rootDir, "src", "popup.html"), path.join(distDir, "popup.html")],
  [path.join(rootDir, "src", "styles.css"), path.join(distDir, "styles.css")],
]) {
  fs.copyFileSync(src, dest);
}

const iconsSrcDir = path.join(rootDir, "icons");
const iconsDistDir = path.join(distDir, "icons");
if (fs.existsSync(iconsSrcDir)) {
  fs.mkdirSync(iconsDistDir, { recursive: true });
  for (const file of fs.readdirSync(iconsSrcDir)) {
    fs.copyFileSync(path.join(iconsSrcDir, file), path.join(iconsDistDir, file));
  }
}

console.log("[chrome-extension] Built unpacked extension to:", distDir);
