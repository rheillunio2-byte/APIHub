import { test } from "node:test";
import assert from "node:assert/strict";
import { buildComparison, addToSelection, replaceInSelection, MAX_COMPARE } from "../src/lib/compare.ts";
import { createCollection, editCollection, toggleCollectionApi, removeCollection, brokenIds, exportBackup, parseBackup, mergeBackup, parseDrafts } from "../src/lib/storage.ts";
import { classifyMeasured, makeCheckRecord, parseCheckRecords, freshness, timeAgo, catalogVerification, STALE_AFTER_MS } from "../src/lib/verification.ts";
import { validateCatalog, validateSubmission, findDuplicateCandidates, normalizeUrlKey, checkUrl, summarize } from "../src/lib/catalogQuality.ts";
import { applyFilters, DEFAULT_FILTERS, matchesQuery, parseFilters, filtersToParams } from "../src/lib/catalog.ts";
import { apis, categories } from "../src/data/apis.ts";
import { LEGACY_IDS } from "../src/data/legacyIds.ts";
import type { ApiRecord } from "../src/types/index.ts";

const rec = (o: Partial<ApiRecord> = {}): ApiRecord => ({ id: "a", name: "Alpha", description: "Alpha does something useful for tests.", category: "Weather", provider: "AlphaCo", website: "https://alpha.example/", docs: "https://alpha.example/docs", baseUrl: "https://api.alpha.example/v1", pricing: "Free", auth: "No key", methods: ["GET"], rateLimit: "Check provider documentation for limits.", https: true, cors: "Unknown", beginner: true, responseFormat: "JSON", verification: "Needs review", lastVerified: "Not recently verified", exampleEndpoint: "https://api.alpha.example/v1/x", ...o } as ApiRecord);

// ---- comparison
test("comparison: values come from records, missing data is null, differences are flagged", () => {
  const rows = buildComparison([rec(), rec({ id: "b", name: "Beta", auth: "API key", cors: "Yes", exampleEndpoint: undefined })]);
  const row = (k: string) => rows.find((r) => r.key === k)!;
  assert.deepEqual(row("auth").values, ["No key", "API key"]); assert.ok(row("auth").differs);
  assert.deepEqual(row("cors").values, [null, "Yes"]); assert.ok(row("cors").differs, "missing vs present counts as a difference");
  assert.deepEqual(row("example").values, ["https://api.alpha.example/v1/x", null]);
  assert.deepEqual(row("rate").values, [null, null], "generic rate-limit filler is not real data"); assert.ok(!row("rate").differs);
  assert.deepEqual(row("verified").values, [null, null]);
  assert.ok(!row("pricing").differs);
});
test("comparison selection: no duplicates, cap, replace", () => {
  assert.deepEqual(addToSelection(["a"], "a"), { ids: ["a"], added: false, reason: "duplicate" });
  const full = ["a", "b", "c", "d"]; assert.equal(addToSelection(full, "e").reason, "full"); assert.equal(MAX_COMPARE, 4);
  assert.deepEqual(replaceInSelection(["a", "b"], "a", "c"), ["c", "b"]);
  assert.deepEqual(replaceInSelection(["a", "b"], "a", "b"), ["a", "b"], "cannot replace with one already selected");
  assert.deepEqual(replaceInSelection(["a"], "zzz", "c"), ["a"]);
});

// ---- collections / favorites / backup
test("collections: create validates and rejects duplicate names; edit/rename; toggle; remove", () => {
  assert.ok(createCollection([], "  ").error);
  const a = createCollection([], "Weather apps", "desc", "id1"); assert.equal(a.list.length, 1);
  assert.ok(createCollection(a.list, "weather APPS").error, "case-insensitive duplicate");
  const b = createCollection(a.list, "Maps", "", "id2");
  assert.ok(editCollection(b.list, "id2", { name: "weather apps" }).error);
  assert.equal(editCollection(b.list, "id2", { name: "Maps v2", description: "x" }).list[1].name, "Maps v2");
  assert.ok(editCollection(b.list, "nope", { name: "x" }).error);
  const t = toggleCollectionApi(b.list, "id1", "api-1"); assert.deepEqual(t[0].apiIds, ["api-1"]); assert.deepEqual(toggleCollectionApi(t, "id1", "api-1")[0].apiIds, []);
  assert.equal(removeCollection(b.list, "id1").length, 1);
  assert.equal(createCollection([], "x".repeat(200)).created!.name.length, 80);
});
test("brokenIds finds ids missing from the catalog", () => { assert.deepEqual(brokenIds(["a", "gone"], new Set(["a"])), ["gone"]); });
test("backup round-trip, validation and merge (never destroys existing data)", () => {
  const cols = [{ id: "c1", name: "One", description: "", apiIds: ["x"] }];
  const parsed = parseBackup(exportBackup(["x", "y"], cols));
  assert.ok(parsed.ok); if (!parsed.ok) return;
  assert.deepEqual(parsed.favorites, ["x", "y"]);
  for (const bad of ["{", "[]", '{"app":"other"}', '{"app":"apihub","version":99}']) assert.equal(parseBackup(bad).ok, false, bad);
  assert.equal(parseBackup("x".repeat(2_000_000)).ok, false);
  const merged = mergeBackup({ favorites: ["z"], collections: [{ id: "c9", name: "one", description: "", apiIds: ["q"] }] }, parsed);
  assert.deepEqual(merged.favorites.sort(), ["x", "y", "z"]);
  assert.deepEqual(merged.collections.length, 1); assert.deepEqual(merged.collections[0].apiIds.sort(), ["q", "x"]);
});
test("backup content is sanitised like localStorage", () => {
  const p = parseBackup(JSON.stringify({ app: "apihub", version: 1, favorites: ["ok", 5, { a: 1 }], collections: [{ id: "c", name: "<b>n</b>", apiIds: ["a", 3] }, "junk"] }));
  assert.ok(p.ok); if (p.ok) { assert.deepEqual(p.favorites, ["ok"]); assert.equal(p.collections.length, 1); assert.deepEqual(p.collections[0].apiIds, ["a"]); }
});
test("parseDrafts accepts legacy shapes and drops junk", () => {
  assert.equal(parseDrafts([{ name: "A", website: "https://a.example", docs: "https://a.example/d", description: "x", status: "Pending" }, 3, { name: 1 }]).length, 1);
  assert.deepEqual(parseDrafts("nope"), []);
});

// ---- verification
test("classifyMeasured: slow = Degraded, 429 = Degraded, fast 200 = Reachable, failures stay failures", () => {
  assert.equal(classifyMeasured({ statusCode: 200, elapsedMs: 120 }).status, "Reachable");
  assert.equal(classifyMeasured({ statusCode: 200, elapsedMs: 2500 }).status, "Degraded");
  assert.equal(classifyMeasured({ statusCode: 429 }).status, "Degraded");
  assert.equal(classifyMeasured({ statusCode: 503 }).status, "Unavailable");
  assert.equal(classifyMeasured({ failure: "browser-blocked" }).status, "Verification failed", "CORS is never 'offline'");
  assert.equal(classifyMeasured({ failure: "timeout" }).status, "Unavailable");
});
test("check records: last success survives later failures; parse drops junk; staleness", () => {
  const t0 = new Date("2026-01-01T00:00:00Z");
  const good = makeCheckRecord({ status: "Reachable", detail: "ok" }, { statusCode: 200, elapsedMs: 80, via: "proxy" }, undefined, t0);
  const bad = makeCheckRecord({ status: "Unavailable", detail: "down" }, { via: "proxy" }, good, new Date("2026-01-02T00:00:00Z"));
  assert.equal(bad.lastSuccessAt, t0.toISOString()); assert.equal(good.lastSuccessAt, t0.toISOString());
  assert.deepEqual(Object.keys(parseCheckRecords({ a: good, b: { status: "Bogus" }, c: 5, d: { ...good, at: "garbage" } })), ["a"]);
  assert.equal(freshness(t0.toISOString(), new Date(t0.getTime() + STALE_AFTER_MS - 1000)), "fresh");
  assert.equal(freshness(t0.toISOString(), new Date(t0.getTime() + STALE_AFTER_MS + 1000)), "stale");
  assert.equal(freshness(undefined), "never");
  assert.equal(timeAgo(t0.toISOString(), new Date(t0.getTime() + 3 * 3600_000)), "3 hours ago"); assert.equal(timeAgo(t0.toISOString(), t0), "just now");
});
test("catalogVerification: never / fresh / stale / invalid", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  assert.equal(catalogVerification("Not recently verified", now).state, "never");
  assert.equal(catalogVerification("2026-05-01", now).state, "fresh");
  assert.equal(catalogVerification("2025-01-01", now).state, "stale");
  assert.equal(catalogVerification("yesterday", now).state, "invalid");
  assert.equal(catalogVerification("2027-01-01", now).state, "invalid");
});

// ---- catalog quality
test("the shipped catalog has no error-level quality issues", () => {
  const errs = validateCatalog(apis, { categories, legacyIds: LEGACY_IDS }).filter((i) => i.severity === "error");
  assert.deepEqual(errs, []);
});
test("validateCatalog catches every documented class of problem", () => {
  const bad = [
    rec(), rec({ id: "a", name: "Alpha" }),                                     // duplicate id + name
    rec({ id: "b", name: "Beta", docs: "" }),                                   // missing docs
    rec({ id: "c", name: "Gamma", website: "ftp://x.example", docs: "javascript:alert(1)", baseUrl: "not a url" }), // protocols / malformed
    rec({ id: "d", name: "Delta", category: "Nope" }),                          // category
    rec({ id: "e", name: "Eps", baseUrl: "http://api.eps.example", https: true }), // https mismatch
    rec({ id: "f", name: "Zeta", exampleEndpoint: "https://api.zeta.example/a b", methods: ["POST"] }), // example malformed + method
    rec({ id: "g", name: "Eta", exampleEndpoint: "https://api.alpha.example/x?api_key=abcdef1234567890" }), // embedded secret
    rec({ id: "h", name: "Theta", baseUrl: "http://localhost:3000", https: false }), // blocked host
    rec({ id: "i", name: "Iota", verification: "Verified", lastVerified: "Not recently verified" }),
    rec({ id: "j", name: "Kappa", beginner: true, auth: "API key" }),
    rec({ id: "BAD ID", name: "Lambda" }),
  ];
  const codes = new Set(validateCatalog(bad, { categories: ["Weather"], legacyIds: { old: "missing" } }).map((i) => i.code));
  for (const c of ["duplicate-id", "duplicate-name", "missing-docs", "unsupported-protocol", "malformed-url", "unknown-category", "https-mismatch", "example-malformed-url", "example-method", "example-secret", "blocked-base-url", "verified-without-date", "beginner-needs-key", "bad-id", "broken-reference"]) assert.ok(codes.has(c), `expected ${c}; got ${[...codes]}`);
  assert.ok(summarize(validateCatalog(bad, { categories: ["Weather"] })).errors > 10);
});
test("checkUrl and normalizeUrlKey", () => {
  assert.equal(checkUrl("https://a.example", "x"), null); assert.equal(checkUrl("https://u:p@a.example", "x")?.code, "credentials-in-url"); assert.equal(checkUrl("   ", "x")?.code, "missing-url");
  assert.equal(normalizeUrlKey("HTTPS://www.Example.com/Path/?q=1#h"), "example.com/path");
});
test("submissions: validation, duplicates against catalog and against own drafts", () => {
  const ok = { name: "Brand New", website: "https://brandnew.example", docs: "https://brandnew.example/docs", description: "Does something quite useful for people." };
  assert.equal(validateSubmission(ok, apis).ok, true);
  assert.ok(validateSubmission({ ...ok, website: "http://127.0.0.1/" }, apis).errors.website);
  assert.ok(validateSubmission({ ...ok, docs: "ftp://x.example/" }, apis).errors.docs);
  assert.ok(validateSubmission({ ...ok, name: "", description: "short" }, apis).errors.name);
  const first = apis[0];
  const dup = validateSubmission({ ...ok, name: first.name, website: first.website }, apis);
  assert.equal(dup.ok, false); assert.ok(dup.duplicates.some((d) => d.id === first.id));
  assert.equal(findDuplicateCandidates(apis, { name: `${first.name.toUpperCase()} API`, website: "", docs: "" }).length > 0, true);
  assert.ok(validateSubmission(ok, apis, [ok]).errors.name, "second draft for the same API is rejected");
  assert.ok(validateSubmission({ ...ok, website: "http://brandnew.example" }, apis).warnings.length > 0);
});

// ---- search & filters
test("search: auth/pricing/format words match; accents fold; filters combine", () => {
  const list = [rec({ id: "a", name: "Alpha", auth: "No key", pricing: "Free" }), rec({ id: "b", name: "Beta Café", auth: "API key", pricing: "Paid", cors: "Yes", verification: "Verified" })];
  assert.ok(matchesQuery(list[1], "cafe")); assert.ok(matchesQuery(list[1], "paid api key")); assert.ok(!matchesQuery(list[0], "paid"));
  assert.ok(matchesQuery(list[0], "api.alpha.example"), "base URL host is searchable");
  assert.deepEqual(applyFilters(list, { ...DEFAULT_FILTERS, verification: "Verified" }).map((a) => a.id), ["b"]);
  assert.deepEqual(applyFilters(list, { ...DEFAULT_FILTERS, verification: "Not verified", pricing: "Free" }).map((a) => a.id), ["a"]);
  assert.deepEqual(applyFilters(list, { ...DEFAULT_FILTERS, auth: "API key", cors: "Yes" }).map((a) => a.id), ["b"]);
  assert.deepEqual(applyFilters(list, { ...DEFAULT_FILTERS, q: "zzz" }), [], "empty result is an empty array");
  assert.equal(applyFilters([rec({ exampleEndpoint: undefined })], { ...DEFAULT_FILTERS, example: "Yes" }).length, 0);
});
test("filters round-trip through the URL including new keys", () => {
  const f = { ...DEFAULT_FILTERS, q: "map", verification: "Verified", example: "Yes" };
  assert.deepEqual(parseFilters(filtersToParams(f)), f);
});
test("search is fast on a large catalog (10k records, 50 queries)", () => {
  const big = Array.from({ length: 10_000 }, (_, i) => rec({ id: `id-${i}`, name: `API ${i}`, description: `Service number ${i} for testing search speed` }));
  const t = performance.now(); for (let i = 0; i < 50; i++) applyFilters(big, { ...DEFAULT_FILTERS, q: `service ${i}` });
  assert.ok(performance.now() - t < 2000, `took ${Math.round(performance.now() - t)}ms`);
});
