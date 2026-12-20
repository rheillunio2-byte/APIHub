import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRequest, authHeader, describeRequest, parseHeadersText } from "../src/lib/requestBuilder.ts";
import { parseResponse, formatBytes } from "../src/lib/responseParser.ts";
import { appendParams } from "../src/lib/query.ts";
import type { SendResult } from "../src/lib/proxyClient.ts";

const base = { method: "GET", url: "https://api.example.com/v1/items", params: [], headersText: "", body: "", auth: { type: "none" } as const };

test("appendParams encodes names and values and overrides existing keys", () => {
  assert.equal(appendParams("https://a.example/x?a=1", [{ key: "q", value: "a b&c=d" }, { key: "a", value: "2" }]), "https://a.example/x?a=2&q=a+b%26c%3Dd");
  assert.equal(appendParams("https://a.example/x", [{ key: " ", value: "ignored" }]), "https://a.example/x");
  assert.equal(appendParams("/relative", [{ key: "q", value: "é" }]), "/relative?q=%C3%A9");
});

test("buildRequest: query params, headers and JSON body for POST", () => {
  const r = buildRequest({ ...base, method: "post", params: [{ key: "page", value: "2" }], headersText: '{"Accept":"application/json"}', body: '{"a":1}' });
  assert.ok(r.ok); if (!r.ok) return;
  assert.equal(r.request.method, "POST"); assert.equal(r.request.url, "https://api.example.com/v1/items?page=2");
  assert.equal(r.request.body, '{"a":1}'); assert.equal(r.request.headers.Accept, "application/json");
});

test("buildRequest: GET never carries a body", () => {
  const r = buildRequest({ ...base, body: '{"a":1}' });
  assert.ok(r.ok && r.request.body === undefined);
});

test("buildRequest: invalid JSON body is an error unless Content-Type says otherwise", () => {
  assert.equal(buildRequest({ ...base, method: "POST", body: "{nope" }).ok, false);
  assert.equal(buildRequest({ ...base, method: "POST", body: "{nope", headersText: '{"Content-Type":"text/plain"}' }).ok, true);
  assert.equal(buildRequest({ ...base, method: "PATCH", body: "{ }" }).ok, true);
  assert.equal(buildRequest({ ...base, method: "DELETE", body: "" }).ok, true);
});

test("buildRequest: URL safety is enforced (private hosts, bad schemes, credentials)", () => {
  for (const url of ["http://localhost/x", "http://169.254.169.254/latest/meta-data", "file:///etc/passwd", "https://user:pw@a.example/", "http://10.0.0.1/", "", "http://[::1]/"]) {
    assert.equal(buildRequest({ ...base, url }).ok, false, url);
  }
});

test("buildRequest: bad headers JSON, non-string values, forbidden headers", () => {
  assert.equal(buildRequest({ ...base, headersText: "{oops" }).ok, false);
  assert.equal(buildRequest({ ...base, headersText: '["a"]' }).ok, false);
  assert.equal(buildRequest({ ...base, headersText: '{"X-N": 1}' }).ok, false);
  const r = buildRequest({ ...base, headersText: '{"Host":"evil.example","Accept":"*/*"}' });
  assert.ok(r.ok); if (r.ok) { assert.ok(!("Host" in r.request.headers)); assert.ok(r.warnings.length > 0); }
});

test("auth: bearer, api-key header and basic produce correct headers; invalid input is rejected", () => {
  assert.deepEqual(authHeader({ type: "bearer", token: " abc.def " }), { ok: true, header: ["Authorization", "Bearer abc.def"] });
  assert.deepEqual(authHeader({ type: "header", name: "X-API-Key", value: "k" }), { ok: true, header: ["X-API-Key", "k"] });
  assert.deepEqual(authHeader({ type: "basic", username: "user", password: "pässword" }), { ok: true, header: ["Authorization", `Basic ${Buffer.from("user:pässword").toString("base64")}`] });
  for (const a of [{ type: "bearer", token: "" }, { type: "bearer", token: "a b" }, { type: "bearer", token: "a\nb" }, { type: "header", name: "bad name", value: "x" }, { type: "header", name: "X", value: "a\r\nInjected: 1" }, { type: "basic", username: "a:b", password: "" }] as const) {
    assert.equal(authHeader(a).ok, false, JSON.stringify(a));
  }
});

test("auth replaces a clashing header from the JSON editor (case-insensitive)", () => {
  const r = buildRequest({ ...base, headersText: '{"authorization":"Bearer old"}', auth: { type: "bearer", token: "new" } });
  assert.ok(r.ok); if (!r.ok) return;
  assert.deepEqual(Object.entries(r.request.headers).filter(([k]) => k.toLowerCase() === "authorization"), [["Authorization", "Bearer new"]]);
  assert.ok(r.warnings.some((w) => /replaces/.test(w)));
});

test("describeRequest masks credentials", () => {
  const r = buildRequest({ ...base, auth: { type: "bearer", token: "SUPERSECRET" } });
  assert.ok(r.ok); if (!r.ok) return;
  const text = describeRequest(r.request);
  assert.ok(!text.includes("SUPERSECRET")); assert.ok(text.startsWith("GET https://api.example.com/v1/items"));
});

test("parseHeadersText accepts empty input", () => { assert.deepEqual(parseHeadersText("  "), { ok: true, headers: {} }); });

// ---- response parsing
const ok = (o: Partial<SendResult>): SendResult => ({ ok: true, status: 200, statusText: "OK", headers: {}, body: "", elapsedMs: 5, truncated: false, ...o } as SendResult);

test("parseResponse: JSON is pretty-printed, raw is preserved, size is measured", () => {
  const p = parseResponse(ok({ body: '{"a":[1,2]}', headers: { "content-type": "application/json" } }));
  assert.equal(p.kind, "json"); assert.equal(p.raw, '{"a":[1,2]}'); assert.ok(p.pretty.includes("\n")); assert.equal(p.sizeBytes, 11); assert.equal(p.sizeLabel, "11 B");
});

test("parseResponse: declared JSON that is invalid is shown as text with a warning", () => {
  const p = parseResponse(ok({ body: "{broken", headers: { "content-type": "application/json" } }));
  assert.equal(p.kind, "text"); assert.ok(p.notes.some((n) => /not valid JSON/.test(n)));
});

test("parseResponse: valid JSON with a wrong content type is noted", () => {
  const p = parseResponse(ok({ body: '{"a":1}', headers: { "content-type": "text/plain" } }));
  assert.equal(p.kind, "json"); assert.ok(p.notes.some((n) => /text\/plain/.test(n)));
});

test("parseResponse: empty bodies (204/200), HTML, XML, binary and truncation", () => {
  assert.ok(parseResponse(ok({ status: 204, body: "" })).notes[0].includes("204"));
  assert.equal(parseResponse(ok({ body: "  " })).kind, "empty");
  assert.equal(parseResponse(ok({ body: "<!DOCTYPE html><html></html>", headers: { "content-type": "text/html; charset=utf-8" } })).kind, "html");
  assert.equal(parseResponse(ok({ body: "<?xml version='1.0'?><a/>" })).kind, "xml");
  const bin = parseResponse(ok({ binary: true, bytes: 2048, contentType: "image/png" }));
  assert.equal(bin.kind, "binary"); assert.equal(bin.sizeLabel, "2.0 KB"); assert.equal(bin.raw, "");
  assert.ok(parseResponse(ok({ body: '{"a":', truncated: true, headers: { "content-type": "application/json" } })).notes.some((n) => /truncated/i.test(n)));
});

test("formatBytes", () => { assert.equal(formatBytes(0), "0 B"); assert.equal(formatBytes(1536), "1.5 KB"); assert.equal(formatBytes(5 * 1024 * 1024), "5.0 MB"); assert.equal(formatBytes(undefined), "size unknown"); });
