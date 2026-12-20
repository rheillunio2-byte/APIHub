# Architecture

## Layers

| Layer | Location | Notes |
|---|---|---|
| Pages and components | `src/pages`, `src/components` | React 18 + React Router. Only the landing page is in the initial bundle; every other route is lazy-loaded. |
| Pure logic | `src/lib` | `catalog` (search/filter/sort/URL state), `catalogQuality` (validator), `requestBuilder`, `responseParser`, `codegen`, `history` (redaction, pins), `verification` (status model, staleness), `compare`, `storage` (sanitising parsers, backups), `proxyClient`, `jsonHighlight`. No React imports, unit tested. |
| Shared safety rules | `supabase/functions/_shared/ssrf.ts` | URL/IP/header validation and the rate limiter, imported by both the browser (`src/lib/urlSafety.ts`) and the edge function. |
| Edge function | `supabase/functions/secure-proxy` | Validated, DNS-checked forwarding with redirect re-validation and caps. |
| Database | `supabase/migrations` | Schema, RLS, indexes (0001-0002) and audit log, submission guards, duplicate prevention and row limits (0003). Tested with `tests/sql/run.sh`. |

## Request flow (proxy mode)

1. The client validates method, URL and headers (`validateTargetUrl`, `sanitizeRequestHeaders`) and refuses unsafe targets without any network call.
2. It POSTs `{url, method, headers, body}` to `/functions/v1/secure-proxy` with the Supabase anon key.
3. The function checks origin and rate limit, re-validates the input, resolves DNS and rejects any private/reserved answer, then fetches with `redirect: "manual"` and a 15 s deadline.
4. Each redirect hop (max 5) goes through step 3 again. POST becomes GET on 301/302/303.
5. The body is read up to 1,000,000 bytes; response headers are filtered to an allow-list.
6. The client classifies the outcome with `classifyCheck` (Untested / Reachable / Degraded / Unavailable / Verification failed).

## State

Favorites, collections, request history, status checks and submission drafts live in `localStorage` (per browser, no cloud sync) and are parsed defensively (`parseFavorites`, `parseCollections`, `parseHistory`): corrupted data is discarded rather than crashing a page. Filters live in the URL query string. Theme is stored under `apihub:theme`.

## Extending

- **New category:** add it to `categories` in `src/data/apis.ts` and use it on at least one API.
- **New API:** add an entry with real, checkable URLs. Leave `verification` as "Needs review" until you have actually verified it and set a date.
- **Removing a duplicate:** add the old id to `src/data/legacyIds.ts` so saved favorites and links keep working.

## Known limitations

See the README. In particular: DNS rebinding between the proxy's resolution and `fetch` is mitigated, not eliminated (Deno cannot pin the resolved IP), and the in-memory rate limiters are per isolate.

## Tests

`tests/*.test.ts` (unit/integration, `node:test`), `tests/e2e` (Playwright against `vite preview`, external requests intercepted) and `tests/sql` (RLS and audit behavior in PostgreSQL).
