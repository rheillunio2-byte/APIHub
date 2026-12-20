import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isBlockedIPv6, isBlockedIp, validateTargetUrl, isCredentialHeader, stripCredentialHeaders, pickClientKey, isTextContentType, RateLimiter,
} from "../src/lib/urlSafety.ts";

test("IPv6: only global unicast is reachable; reserved ranges fail closed", () => {
  for (const ip of ["::", "::1", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "100::1", "2001:db8::1", "2001::1", "2001:2::1", "2001:10::1", "3fff::1", "5f00::1", "1::1", "4000::1", "::ffff:127.0.0.1", "::ffff:10.1.2.3", "2002:7f00:1::1", "64:ff9b::7f00:1", "64:ff9b:1::1"]) {
    assert.ok(isBlockedIPv6(ip), `${ip} must be blocked`);
  }
  for (const ip of ["2606:4700:4700::1111", "2001:4860:4860::8888", "2a00:1450:4001::200e", "::ffff:8.8.8.8", "2620:fe::fe"]) {
    assert.ok(!isBlockedIPv6(ip), `${ip} is a public address`);
  }
  assert.ok(isBlockedIp("not-an-ip:zz"), "garbage fails closed");
});

test("validateTargetUrl rejects IPv6 literals in reserved ranges", () => {
  assert.equal(validateTargetUrl("http://[fd00::1]/").ok, false);
  assert.equal(validateTargetUrl("http://[2001:db8::1]/").ok, false);
  assert.equal(validateTargetUrl("https://[2606:4700:4700::1111]/").ok, true);
});

test("credential header detection covers common naming schemes", () => {
  for (const h of ["Authorization", "Proxy-Authorization", "X-API-Key", "x-api-key", "apikey", "X-Auth-Token", "X-Access-Token", "Cookie", "X-Session-Id", "X-Client-Secret", "api_key"]) assert.ok(isCredentialHeader(h), h);
  for (const h of ["Accept", "Content-Type", "User-Agent", "If-None-Match", "Accept-Language", "Keep-Alive-Hint"]) assert.ok(!isCredentialHeader(h), h);
  assert.deepEqual(stripCredentialHeaders({ Authorization: "x", Accept: "a", "X-Api-Key": "k" }), { Accept: "a" });
});

test("pickClientKey ignores the client-controlled left-most X-Forwarded-For entry", () => {
  const h = (m: Record<string, string>) => (n: string) => m[n] ?? null;
  assert.equal(pickClientKey(h({ "x-forwarded-for": "6.6.6.6, 198.51.100.9" })), "198.51.100.9");
  assert.equal(pickClientKey(h({ "cf-connecting-ip": "203.0.113.5", "x-forwarded-for": "6.6.6.6" })), "203.0.113.5");
  assert.equal(pickClientKey(h({ "cf-connecting-ip": "<script>", "x-forwarded-for": "198.51.100.9" })), "198.51.100.9", "garbage header values are ignored");
  assert.equal(pickClientKey(h({})), "unknown");
  assert.equal(pickClientKey(h({ "x-real": "1.1.1.1", "x-custom": "203.0.113.9" }), "x-custom"), "203.0.113.9");
});

test("content types: text-like are decoded, binary is not", () => {
  for (const t of ["application/json", "application/json; charset=utf-8", "text/html", "application/problem+json", "application/atom+xml", "application/x-ndjson", null]) assert.ok(isTextContentType(t), String(t));
  for (const t of ["image/png", "application/pdf", "application/octet-stream", "application/zip", "audio/mpeg", "video/mp4"]) assert.ok(!isTextContentType(t), t);
});

test("RateLimiter cannot be reset by inventing many keys (memory is bounded)", () => {
  const rl = new RateLimiter(2, 60_000, 50);
  for (let i = 0; i < 500; i++) rl.check(`k${i}`, 1000);
  assert.ok((rl as unknown as { hits: Map<string, unknown> }).hits.size <= 51);
});
