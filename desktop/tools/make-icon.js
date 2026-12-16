// Generate web and Tauri icons from the supplied 1536 × 1024 emblem.
// Run from desktop with node tools/make-icon.js
import { readFileSync, writeFileSync, mkdtempSync, rmSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const png = readFileSync(join(root, "tools/icons/vyn-emblem.png")).toString("base64");
// Preserve the original pixels and frame the mark on a rounded white tile.
const tile = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1024" height="1024" viewBox="416 77 712 712">
  <defs><clipPath id="tile"><rect x="416" y="77" width="712" height="712" rx="164"/></clipPath></defs>
  <image clip-path="url(#tile)" width="1536" height="1024" xlink:href="data:image/png;base64,${png}"/>
</svg>`;
const tmp = mkdtempSync(join(tmpdir(), "vyn-icon-"));
try {
  const source = join(tmp, "app.svg");
  writeFileSync(source, tile);
  const generate = (...args) => execFileSync(process.execPath,
    ["node_modules/@tauri-apps/cli/tauri.js", "icon", source, ...args],
    { cwd: root, stdio: "inherit" });
  generate();
  generate("--output", tmp, "--png", "1024");
  copyFileSync(join(tmp, "1024x1024.png"), join(root, "app-icon.png"));
  const small = readFileSync(join(root, "src-tauri/icons/128x128.png")).toString("base64");
  writeFileSync(join(root, "public/agent.svg"),
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 128 128" width="128" height="128"><image width="128" height="128" xlink:href="data:image/png;base64,${small}"/></svg>\n`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
