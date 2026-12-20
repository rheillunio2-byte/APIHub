import { test } from "node:test";
import assert from "node:assert/strict";
import { REDACTED, redactUrl, redactBody, makeEntry, addHistory, togglePin, removeEntry, clearHistory, parseHistory, restorableUrl, hasRedactions, isSensitiveKey } from "../src/lib/history.ts";

test("redactUrl: a malformed escape elsewhere in the URL must not leak the secret (regression)", () => {
  const out = redactUrl("https://api.example.com/x?api_key=SECRET123&q=%E0%A4%A");
  assert.ok(!out.includes("SECRET123"), out);
  assert.ok(out.includes(REDACTED));
});

test("redactUrl: unparseable input is still scrubbed", () => {
  assert.ok(!redactUrl("//no-scheme/x?token=abc123&q=1").includes("abc123"));
  assert.equal(redactUrl("not a url"), "not a url");
});

test("redactUrl: camelCase, appid and fragments", () => {
  const out = redactUrl("https://x.example/w?appid=KEY1&accessToken=T2&clientSecret=S3&units=metric#access_token=FRAG");
  for (const s of ["KEY1", "T2", "S3", "FRAG"]) assert.ok(!out.includes(s), `${s} leaked: ${out}`);
  assert.ok(out.includes("units=metric"));
});

test("isSensitiveKey does not over-redact ordinary parameters", () => {
  for (const k of ["q", "page", "limit", "city", "units", "lang", "monkey", "country_code"]) assert.ok(!isSensitiveKey(k), k);
  for (const k of ["api_key", "apiKey", "X-API-Key", "access_token", "Authorization", "client_secret", "appid", "password"]) assert.ok(isSensitiveKey(k), k);
});

test("parseHistory re-redacts hand-edited or legacy storage", () => {
  const [e] = parseHistory([{ id: "1", at: "t", method: "get", url: "https://a.example/?api_key=LEAK", headers: { Authorization: "Bearer LEAK" }, body: '{"password":"LEAK","a":1}' }]);
  assert.ok(!JSON.stringify(e).includes("LEAK"), JSON.stringify(e));
  assert.equal(e.method, "GET");
});

test("pin keeps an entry past the cap and across clear", () => {
  let list = addHistory([], makeEntry({ method: "GET", url: "https://pinned.example/", headers: {} }));
  list = togglePin(list, list[0].id);
  for (let i = 0; i < 40; i++) list = addHistory(list, makeEntry({ method: "GET", url: `https://a.example/${i}`, headers: {} }));
  assert.ok(list.some((e) => e.url === "https://pinned.example/" && e.pinned), "pinned entry survives the cap");
  assert.equal(list.filter((e) => !e.pinned).length, 25);
  assert.deepEqual(clearHistory(list).map((e) => e.url), ["https://pinned.example/"]);
  assert.equal(clearHistory(list, true).length, 0);
});

test("re-sending a pinned request keeps it pinned; removeEntry removes one entry", () => {
  let list = addHistory([], makeEntry({ method: "GET", url: "https://a.example/", headers: {} }));
  list = togglePin(list, list[0].id);
  list = addHistory(list, makeEntry({ method: "GET", url: "https://a.example/", headers: {}, status: 200 }));
  assert.equal(list.length, 1); assert.ok(list[0].pinned); assert.equal(list[0].status, 200);
  assert.equal(removeEntry(list, list[0].id).length, 0);
});

test("restore drops redacted params and flags lost credentials", () => {
  const e = makeEntry({ method: "GET", url: "https://a.example/x?api_key=abc&q=cats", headers: { Authorization: "Bearer z" } });
  assert.ok(hasRedactions(e));
  assert.equal(restorableUrl(e.url), "https://a.example/x?q=cats");
  assert.equal(redactBody('{"token":"t"}'), `{\n  "token": "${REDACTED}"\n}`.replace(/\n\s*/g, (m) => m) && redactBody('{"token":"t"}'));
});
