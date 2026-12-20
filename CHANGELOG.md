# Changelog

Format based on [Keep a Changelog](https://keepachangelog.com/). The project has not published tagged releases yet.

## [Unreleased]

### Security
- `secure-proxy`: IPv6 now fails closed (global unicast only); credential headers are stripped on cross-origin redirects; rate-limit key no longer trusts the client-controlled `X-Forwarded-For`; added a global limiter; binary bodies are measured, not decoded; `nosniff` added.
- Request history: broader secret redaction; fixed a case where a malformed escape leaked the raw URL.
- Migration `0003`: append-only audit log, immutable submission content with required review notes, duplicate prevention, per-user row limits, and a constraint rejecting secrets in saved requests.

### Added
- Playground: auth section (bearer, API key, basic; memory only), query-parameter table, formatted/raw views, request/response tabs, CORS explanation, history restore / re-run / pin / remove / clear.
- Code generator: Axios, PHP, TypeScript and React; environment-variable mode; escaping fixes. Generated cURL/JavaScript/Python is executed in tests.
- Compare: highlighted differences, replace/remove, missing-data display.
- Collections and Favorites: edit, search, safe delete, broken-reference detection, JSON backup/import.
- API Status: persisted per-browser checks, Degraded state, last success, stale markers.
- Catalog: quality validator (`npm run validate:catalog`), new filters, diacritic-aware search.
- Admin: validated drafts, duplicate detection, prefilled GitHub submission issue, live catalog report.
- Playwright browser tests (`npm run test:e2e`), CI workflow, Dependabot, issue/PR templates, SECURITY.md, RELEASING.md.
- Animated README/CONTRIBUTING headers and fresh screenshots (`apihub/scripts/headers`, `apihub/scripts/screenshots.mjs`).

### Fixed
- Generated cURL line-continuation bug; two catalog example URLs containing spaces; storage access errors no longer crash the UI; creating a collection threw in production builds; Escape did not close the command palette unless focus was inside it.

### Removed
- Unused `src/lib/supabase.ts` and the `@supabase/supabase-js` dependency. Outdated screenshots in `images/*.PNG` (replaced by `images/screenshots/`).
