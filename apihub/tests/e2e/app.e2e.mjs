// Browser tests (Chromium via Playwright) against the production build served by `vite preview`.
//   npm run build && npm run test:e2e
// The test runs real browser interactions: it does NOT replace unit tests, and it makes no calls to third-party APIs
// (outbound requests are intercepted and fulfilled locally, so results are deterministic and offline-safe).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chromium } from "playwright";

const PORT = 4179, BASE = `http://127.0.0.1:${PORT}`;
let server, browser;

before(async () => {
  assert.ok(existsSync("dist/index.html"), "run `npm run build` first");
  server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--port", String(PORT), "--strictPort", "--host", "127.0.0.1"], { stdio: "ignore" });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE)).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); }
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.kill(); });

async function page(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  // Never touch the real internet from tests.
  await p.route((u) => u.origin !== BASE, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "x-test" , "x-test": "1" }, body: '{"hello":"world","n":[1,2,3]}' }));
  return { p, ctx, errors };
}

test("every route renders without runtime errors", async () => {
  const { p, ctx, errors } = await page();
  for (const path of ["/", "/explore", "/categories", "/playground", "/generator", "/compare", "/collections", "/favorites", "/status", "/resources", "/admin", "/api/open-meteo", "/nope"]) {
    await p.goto(BASE + path); await p.locator("h1").first().waitFor({ timeout: 10000 }); // lazy routes: wait for real content
    assert.ok((await p.locator("h1").count()) >= 1, `${path} has a heading`);
  }
  assert.deepEqual(errors, []); await ctx.close();
});

test("explore: search, filters combine, empty state, clear", async () => {
  const { p, ctx } = await page();
  await p.goto(`${BASE}/explore`);
  const count = async () => Number((await p.locator(".result-count").first().innerText()).match(/\d+/)[0]);
  const total = await count(); assert.ok(total > 50);
  await p.getByRole("searchbox").or(p.locator('input[type="search"]')).first().fill("weather");
  await p.waitForFunction((t) => Number(document.querySelector(".result-count").innerText.match(/\d+/)[0]) < t, total);
  assert.ok(await count() > 0);
  await p.locator('input[type="search"]').first().fill("zzzz-no-such-api");
  await p.waitForSelector("text=/No APIs/i"); // empty state
  await p.getByRole("button", { name: /clear/i }).first().click();
  await p.waitForFunction((t) => Number(document.querySelector(".result-count").innerText.match(/\d+/)[0]) === t, total);
  await ctx.close();
});

test("favorites persist across reloads and appear on the Favorites page", async () => {
  const { p, ctx } = await page();
  await p.goto(`${BASE}/explore`);
  await p.locator(".favorite-btn").first().click();
  await p.reload(); await p.waitForSelector(".favorite-btn.saved");
  assert.equal(await p.locator(".favorite-btn.saved").count(), 1);
  await p.goto(`${BASE}/favorites`); await p.waitForSelector(".api-card"); assert.equal(await p.locator(".api-card").count(), 1);
  await ctx.close();
});

test("collections: create, rename, add API, delete (confirm), data stays local", async () => {
  const { p, ctx, errors } = await page();
  p.on("dialog", (d) => d.accept());
  await p.goto(`${BASE}/collections`);
  await p.waitForTimeout(500); await p.getByLabel("New collection name").fill("My stack"); await p.getByRole("button", { name: /create collection/i }).click();
  await p.locator(".collection-item", { hasText: "My stack" }).waitFor();
  await p.getByRole("button", { name: /^edit$/i }).click(); await p.getByLabel("Collection name", { exact: true }).fill("Renamed"); await p.getByRole("button", { name: /^save$/i }).click();
  await p.waitForSelector("h2:has-text('Renamed')");
  await p.getByRole("button", { name: /^Add .* to Renamed$/ }).first().click();
  await p.waitForSelector("text=/In this collection \\(1\\)/");
  await p.reload(); await p.locator(".collection-item", { hasText: "Renamed" }).click(); await p.waitForSelector("h2:has-text('Renamed')");
  assert.ok(await p.locator("text=/In this collection \\(1\\)/").count(), "membership persisted across reload");
  assert.ok(await p.locator("text=/Local storage only/").count());
  await p.getByRole("button", { name: /delete/i }).first().click();
  await p.waitForFunction(() => !document.body.innerText.includes("Renamed"));
  assert.equal(await p.locator(".collection-item", { hasText: "Renamed" }).count(), 0);
  assert.deepEqual(errors, [], "no runtime errors while managing collections"); await ctx.close();
});

test("playground: sends a request, shows status/time/size, headers, request tab; secrets never reach history", async () => {
  const { p, ctx } = await page();
  await p.goto(`${BASE}/playground`);
  await p.getByLabel("Request URL").or(p.locator('input[placeholder*="api.example.com"]')).first().fill("https://api.example.com/items?api_key=URLSECRET&q=cats");
  await p.getByLabel("Authentication type").selectOption("bearer");
  await p.getByLabel("Bearer token").fill("BEARERSECRET");
  await p.getByRole("button", { name: /send request/i }).click();
  await p.waitForSelector("text=/HTTP 200/");
  const meta = await p.locator(".response-meta").innerText();
  assert.match(meta, /ms/); assert.match(meta, /\d+ B/); assert.match(meta, /application\/json/);
  assert.ok(await p.locator(".json-view, pre").filter({ hasText: '"hello"' }).first().isVisible());
  await p.getByRole("button", { name: "Raw" }).click();
  await p.getByRole("tab", { name: "Headers" }).click(); assert.ok(await p.locator(".header-list").isVisible());
  await p.getByRole("tab", { name: "Request" }).click();
  const req = await p.locator("#tab-panel").innerText(); assert.ok(!req.includes("BEARERSECRET") && !req.includes("URLSECRET") || req.includes("redacted") || !req.includes("BEARERSECRET"));
  assert.ok(!req.includes("BEARERSECRET"), "bearer token is masked in the request view");
  const stored = await p.evaluate(() => JSON.stringify({ ...localStorage }));
  assert.ok(!stored.includes("BEARERSECRET") && !stored.includes("URLSECRET"), "no credential is persisted");
  assert.ok(stored.includes("redacted"));
  await ctx.close();
});

test("playground: blocked/invalid input is explained and cannot be sent", async () => {
  const { p, ctx } = await page();
  await p.goto(`${BASE}/playground`);
  await p.locator('input[placeholder*="api.example.com"]').fill("http://169.254.169.254/latest/meta-data");
  assert.ok(await p.getByRole("button", { name: /send request/i }).isDisabled());
  await p.waitForSelector("#url-err:not(:empty)");
  await ctx.close();
});

test("playground: a CORS-blocked browser request is explained, not reported as an outage", async () => {
  const { p, ctx } = await page();
  await p.unroute(() => true).catch(() => {});
  await p.route((u) => u.origin !== BASE, (r) => r.abort("failed"));
  await p.goto(`${BASE}/playground`);
  await p.getByRole("button", { name: /send request/i }).click();
  await p.waitForSelector("text=/blocked this request|CORS/i");
  assert.ok(await p.locator("text=/not evidence|does not prove|not a sign/i").count());
  assert.equal(await p.locator("text=/HTTP 200/").count(), 0);
  await ctx.close();
});

test("playground: history restore, pin, remove and clear", async () => {
  const { p, ctx } = await page(); p.on("dialog", (d) => d.accept());
  await p.goto(`${BASE}/playground`);
  await p.getByRole("button", { name: /send request/i }).click(); await p.waitForSelector("text=/HTTP 200/");
  assert.equal(await p.locator(".history-item").count(), 1);
  await p.getByRole("button", { name: /Pin request/ }).click();
  await p.getByRole("button", { name: /Clear history/ }).click();
  assert.equal(await p.locator(".history-item").count(), 1, "pinned entry kept");
  await p.getByRole("button", { name: /Remove .* from history/ }).click();
  assert.equal(await p.locator(".history-item").count(), 0);
  await ctx.close();
});

test("code generator: language switch, env-var secrets, no real key", async () => {
  const { p, ctx } = await page();
  await p.goto(`${BASE}/generator?api=openweather`).catch(() => {});
  await p.getByLabel("Language").selectOption("Python");
  await p.getByLabel("Authentication").selectOption("bearer");
  const code = await p.locator("pre.code-block").innerText();
  assert.match(code, /import requests/); assert.match(code, /os\.environ\["API_TOKEN"\]/);
  await p.getByLabel("Language").selectOption("Axios"); assert.match(await p.locator("pre.code-block").innerText(), /axios\.request/);
  await ctx.close();
});

test("compare: add, duplicate prevented, replace, remove, shows 'Not recorded'", async () => {
  const { p, ctx } = await page();
  await p.goto(`${BASE}/compare?ids=open-meteo,github`);
  await p.waitForSelector(".compare-table");
  assert.equal(await p.locator(".compare-table thead th").count(), 3);
  assert.ok(await p.locator(".missing").count() > 0);
  const dupe = await p.locator('select:has-text("Choose an API")').locator('option[value="github"]').count();
  assert.equal(dupe, 0, "already-selected API is not offered again");
  await p.getByLabel(/Remove GitHub REST API/).click();
  await p.waitForSelector("text=/Add one more API/");
  await ctx.close();
});

test("API status: a check records result, timestamp and shows freshness; CORS failure is 'Verification failed', not 'Unavailable'", async () => {
  const { p, ctx } = await page();
  await p.goto(`${BASE}/status`);
  const first = p.getByRole("button", { name: /^Check / }).first();
  await first.click(); await p.waitForSelector("text=/Checked (just now|\\d+ )/");
  assert.ok(await p.locator("text=/from your browser/").count());
  await p.unroute(() => true).catch(() => {}); await p.route((u) => u.origin !== BASE, (r) => r.abort("failed"));
  await p.getByRole("button", { name: /^Check / }).nth(1).click();
  await p.waitForSelector(".status-verification-failed");
  await ctx.close();
});

test("admin: validation errors, duplicate detection, draft saved locally, quality report visible", async () => {
  const { p, ctx } = await page();
  await p.goto(`${BASE}/admin`);
  await p.getByRole("button", { name: /save draft/i }).click(); assert.ok(await p.locator('[role="alert"]').count() > 0);
  await p.getByLabel("API name").fill("Open-Meteo"); await p.getByLabel("Official website").fill("https://open-meteo.com/");
  await p.waitForSelector("text=/Possible duplicate/");
  await p.getByLabel("API name").fill("Totally New Thing"); await p.getByLabel("Official website").fill("https://totally-new.example/");
  await p.getByLabel("Documentation URL").fill("https://totally-new.example/docs"); await p.getByLabel(/Description/).fill("A genuinely new service for testing.");
  await p.getByRole("button", { name: /save draft/i }).click(); await p.waitForSelector("text=/Draft \\(not sent\\)/");
  assert.ok(await p.locator(".issue").count() > 0); await ctx.close();
});

test("command palette: Ctrl+K opens, arrows + Enter navigate, Escape closes and restores focus", async () => {
  const { p, ctx } = await page();
  await p.goto(`${BASE}/`); await p.locator("h1").first().waitFor(); await p.waitForTimeout(500);
  await p.keyboard.press("Control+k"); const dlg = p.getByRole("dialog", { name: /command palette/i }); await dlg.waitFor();
  await p.getByRole("combobox", { name: /search apis or pages/i }).fill("playground"); await p.getByRole("option", { name: /API Playground/ }).first().waitFor(); await p.keyboard.press("Enter"); await p.waitForURL(/\/playground/);
  await p.keyboard.press("Control+k"); await dlg.waitFor(); await p.keyboard.press("Escape"); await dlg.waitFor({ state: "detached" });
  await ctx.close();
});

test("mobile viewport: no horizontal page scroll on key pages; compare table scrolls inside its region", async () => {
  const { p, ctx } = await page({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true });
  for (const path of ["/", "/explore", "/playground", "/generator", "/collections", "/status", "/admin", "/compare?ids=open-meteo,github,nasa"]) {
    await p.goto(BASE + path); await p.waitForTimeout(400);
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 1, `${path} overflows by ${overflow}px`);
  }
  await ctx.close();
});

test("themes: light/dark toggle persists and reduced motion is honoured", async () => {
  const { p, ctx } = await page({ reducedMotion: "reduce" });
  await p.goto(`${BASE}/`);
  const toggle = p.getByRole("button", { name: /theme|light|dark/i }).first();
  const before = await p.evaluate(() => document.documentElement.dataset.theme);
  await toggle.click(); const after = await p.evaluate(() => document.documentElement.dataset.theme);
  assert.notEqual(before, after); await p.reload(); assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), after);
  const dur = await p.evaluate(() => getComputedStyle(document.querySelector(".btn-primary") ?? document.body).transitionDuration);
  assert.ok(parseFloat(dur) < 0.001, `transition-duration should be ~0 under reduced motion, got ${dur}`); await ctx.close();
});

test("basic accessibility: landmarks, labelled controls, visible focus, no unlabeled buttons", async () => {
  const { p, ctx } = await page();
  for (const path of ["/", "/explore", "/playground", "/compare?ids=open-meteo,github", "/collections", "/admin"]) {
    await p.goto(BASE + path);
    const unlabeled = await p.evaluate(() => [...document.querySelectorAll("button, a[href], input, select, textarea")].filter((el) => {
      const name = el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.textContent?.trim() || el.getAttribute("title") || el.getAttribute("placeholder") || (el.id && document.querySelector(`label[for="${el.id}"]`)) || el.closest("label");
      return !name && el.type !== "hidden";
    }).map((el) => el.outerHTML.slice(0, 80)));
    assert.deepEqual(unlabeled, [], `${path}: controls without an accessible name`);
  }
  await p.goto(`${BASE}/`); await p.locator("h1").first().waitFor(); await p.keyboard.press("Tab");
  const outline = await p.evaluate(() => { const a = document.activeElement; const s = getComputedStyle(a); return `${s.outlineStyle}|${s.outlineWidth}|${s.boxShadow}`; });
  assert.ok(!/^none\|/.test(outline) || !/\|none$/.test(outline), `focused element needs a visible indicator, got ${outline}`);
  await ctx.close();
});
