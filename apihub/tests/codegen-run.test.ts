// Executes generated snippets against a local HTTP server, proving they correspond to the configured request.
// Tools that are not installed (python3, php, curl) are skipped, not faked.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { generateSnippet, LANGUAGES, SECRET_PLACEHOLDER, type Language, type RequestSpec } from "../src/lib/codegen.ts";

interface Seen { method?: string; url?: string; headers: http.IncomingHttpHeaders; body: string }
let server: http.Server; let port = 0; let seen: Seen[] = []; let dir = "";
const REAL = "sk-live-REAL-SECRET-123";

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "apihub-codegen-"));
  server = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c));
    req.on("end", () => { seen.push({ method: req.method, url: req.url, headers: req.headers, body }); res.setHeader("content-type", "application/json"); res.end('{"ok":true}'); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as { port: number }).port;
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

// The test server lives in this process, so snippets must run asynchronously (spawnSync would block the server).
const run = (cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv } = {}) => new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
  const c = spawn(cmd, args, { env: opts.env ?? process.env }); let stdout = "", stderr = "";
  const t = setTimeout(() => c.kill("SIGKILL"), 20_000);
  c.stdout.on("data", (d) => (stdout += d)); c.stderr.on("data", (d) => (stderr += d));
  c.on("close", (status) => { clearTimeout(t); resolve({ status, stdout, stderr }); });
});
const has = (cmd: string) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0;
const spec = (): RequestSpec => ({
  method: "POST", url: `http://127.0.0.1:${port}/v1/items`,
  headers: { Authorization: `Bearer ${REAL}`, "X-API-Key": REAL, Accept: "application/json" },
  params: { q: `it's "quoted" & 100%`, page: "2" }, body: '{"name":"it\'s \\"x\\" $HOME `id` é"}',
});
const env = { ...process.env, API_TOKEN: REAL, X_API_KEY: REAL };
const last = () => seen[seen.length - 1];

function assertRequest(s: Seen) {
  assert.equal(s.method, "POST");
  const u = new URL(s.url!, "http://x");
  assert.equal(u.pathname, "/v1/items"); assert.equal(u.searchParams.get("q"), `it's "quoted" & 100%`); assert.equal(u.searchParams.get("page"), "2");
  assert.equal(s.headers.authorization, `Bearer ${REAL}`, "secret came from the environment variable"); assert.equal(s.headers["x-api-key"], REAL);
  assert.equal(s.headers.accept, "application/json");
  assert.deepEqual(JSON.parse(s.body), { name: 'it\'s "x" $HOME `id` é' }, "body survived shell/language quoting byte-for-byte");
}

test("no language ever embeds the real secret (either mode)", () => {
  for (const l of LANGUAGES) for (const secrets of ["env", "placeholder"] as const) {
    const out = generateSnippet(spec(), l, { secrets });
    assert.ok(!out.includes(REAL), `${l}/${secrets} leaked the secret`);
  }
  assert.ok(generateSnippet(spec(), "cURL").includes(`Bearer ${SECRET_PLACEHOLDER}`));
});

test("env mode reads credentials from named environment variables", () => {
  const checks: Record<string, RegExp[]> = {
    JavaScript: [/process\.env\.API_TOKEN/, /process\.env\.X_API_KEY/], TypeScript: [/process\.env\.API_TOKEN/], Axios: [/process\.env\.API_TOKEN/],
    Python: [/os\.environ\["API_TOKEN"\]/, /^import os/m], PHP: [/getenv\('API_TOKEN'\)/], cURL: [/\$\{API_TOKEN\}/, /\$\{X_API_KEY\}/],
  };
  for (const [l, res] of Object.entries(checks)) for (const re of res) assert.match(generateSnippet(spec(), l as Language, { secrets: "env" }), re, l);
});

test("React snippets never read secrets from the environment", () => {
  const out = generateSnippet(spec(), "React", { secrets: "env" });
  assert.ok(!/process\.env|import\.meta\.env/.test(out)); assert.ok(out.includes(SECRET_PLACEHOLDER));
});

test("cURL snippet really sends the configured request", { skip: !has("curl") }, async () => {
  seen = [];
  const r = await run("bash", ["-c", generateSnippet(spec(), "cURL", { secrets: "env" })], { env });
  assert.equal(r.status, 0, r.stderr); assertRequest(last());
});

test("cURL env mode fails fast and clearly when the variable is missing", { skip: !has("curl") }, async () => {
  const e = { ...process.env }; delete e.API_TOKEN;
  const r = await run("bash", ["-c", generateSnippet(spec(), "cURL", { secrets: "env" })], { env: e });
  assert.notEqual(r.status, 0); assert.match(r.stderr, /API_TOKEN/);
});

test("JavaScript fetch snippet really sends the configured request", async () => {
  seen = []; const f = join(dir, "snippet.mjs"); writeFileSync(f, generateSnippet(spec(), "JavaScript", { secrets: "env" }));
  const r = await run(process.execPath, [f], { env });
  assert.equal(r.status, 0, r.stderr); assertRequest(last()); assert.match(r.stdout, /ok: true/);
});

test("JavaScript snippet reports failures with a non-zero exit instead of printing them as data", async () => {
  const f = join(dir, "bad.mjs"); writeFileSync(f, generateSnippet({ method: "GET", url: `http://127.0.0.1:1/nothing` }, "JavaScript"));
  assert.notEqual((await run(process.execPath, [f])).status, 0);
});

test("Python requests snippet really sends the configured request", { skip: !has("python3") || spawnSync("python3", ["-c", "import requests"]).status !== 0 }, async () => {
  seen = []; const f = join(dir, "snippet.py"); writeFileSync(f, generateSnippet(spec(), "Python", { secrets: "env" }));
  const r = await run("python3", ["-I", f], { env });
  assert.equal(r.status, 0, r.stderr); assertRequest(last());
});

test("TypeScript and Axios snippets are syntactically valid modules", () => {
  for (const l of ["TypeScript", "Axios"] as const) {
    const code = generateSnippet(spec(), l, { secrets: "env" });
    const f = join(dir, `${l}.mjs`); writeFileSync(f, l === "TypeScript" ? stripTypeScriptTypes(code) : code); // type annotations removed, syntax kept
    const r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
    assert.equal(r.status, 0, `${l}: ${r.stderr}`);
  }
});

test("PHP snippet is syntactically valid", { skip: !has("php") }, () => {
  const f = join(dir, "s.php"); writeFileSync(f, generateSnippet(spec(), "PHP", { secrets: "env" }));
  const r = spawnSync("php", ["-l", f], { encoding: "utf8" }); assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("hostile values cannot break out of string literals in any language", () => {
  const evil = `"; process.exit(7); //'\\\`${"$"}{x}\n$(touch /tmp/pwn)`;
  const s: RequestSpec = { method: "POST", url: `https://a.example/${encodeURIComponent(evil)}`, params: { [evil]: evil }, headers: { "X-Note": evil }, body: JSON.stringify({ evil }) };
  const js = join(dir, "evil.mjs"); writeFileSync(js, generateSnippet(s, "JavaScript"));
  assert.equal(spawnSync(process.execPath, ["--check", js]).status, 0);
  if (has("python3")) { const py = join(dir, "evil.py"); writeFileSync(py, generateSnippet(s, "Python")); assert.equal(spawnSync("python3", ["-I", "-c", `import ast,sys;ast.parse(open(sys.argv[1]).read())`, py]).status, 0); }
  if (has("php")) { const p = join(dir, "evil.php"); writeFileSync(p, generateSnippet(s, "PHP")); assert.equal(spawnSync("php", ["-l", p]).status, 0); }
  const sh = generateSnippet(s, "cURL"); assert.equal(spawnSync("bash", ["-n", "-c", sh]).status, 0);
});

test("GET with no headers stays minimal; body ignored for GET", () => {
  const out = generateSnippet({ method: "GET", url: "https://a.example/x", body: '{"a":1}' }, "JavaScript");
  assert.ok(out.includes("await fetch(url);") && !out.includes("body"));
  assert.ok(!generateSnippet({ method: "GET", url: "https://a.example/x", body: '{"a":1}' }, "Python").includes("payload"));
});
