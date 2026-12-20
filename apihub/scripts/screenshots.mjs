// Captures real screenshots of the built app (run `npm run build` first).
// Usage: node scripts/screenshots.mjs [outDir]   (default ../images/screenshots)
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.argv[2] ?? path.join(root, "..", "images", "screenshots"));
mkdirSync(out, { recursive: true });
const PORT = 4183, BASE = `http://127.0.0.1:${PORT}`;
const srv = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], { cwd: root, stdio: "ignore" });
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
const p = await ctx.newPage();
await p.route((u) => u.origin !== BASE, (r) => r.abort()); // no external requests: fonts fall back to system sans

const shot = async (name, url, prep) => {
  await p.goto(BASE + url); await p.locator("h1").first().waitFor(); await p.waitForTimeout(700);
  if (prep) await prep();
  await p.mouse.move(1435, 2); await p.waitForTimeout(1500); // park the pointer so the decorative cursor effect and toasts are not captured
  await p.screenshot({ path: path.join(out, name + ".png") }); console.log("saved", name);
};

await shot("home", "/");
await shot("explore", "/explore");
await shot("categories", "/categories");
await shot("playground", "/playground");
await shot("code-generator", "/generator");
// Favorite three real catalog entries through the UI so Favorites/Collections show real state.
await p.goto(BASE + "/explore"); await p.locator("h1").first().waitFor();
for (const btn of (await p.getByRole("button", { name: /favorite/i }).all()).slice(0, 3)) await btn.click();
await shot("favorites", "/favorites");
await shot("collections", "/collections", async () => {
  await p.getByLabel("New collection name").fill("Weather and maps"); await p.getByRole("button", { name: /create collection/i }).click();
  await p.getByRole("button", { name: /^Add .* to Weather and maps$/ }).first().click(); await p.waitForTimeout(400);
});
await shot("api-status", "/status");
await shot("admin", "/admin");
await shot("compare", "/compare?ids=open-meteo,github,nasa");
await browser.close(); srv.kill();
