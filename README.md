<p align="center"><img src="images/headers/apihub-readme.gif" alt="APIHub animated header" width="100%"></p>

<p align="center">
  A developer workspace for finding public APIs, testing requests safely, and turning what you learn into working code.
</p>

---

## 1. Introduction

APIHUB brings API discovery and the everyday tools around it into one React application: a searchable catalog, a request Playground, a code generator, side-by-side comparison, favorites and collections, and a status page that is honest about what it has and has not measured.

Typical workflow: find an API → read its details → send a request in the Playground → generate client code → save it to a collection.

**What APIHUB deliberately does not do:** it does not claim an API is operational unless a check actually ran, it does not invent uptime, latency or pricing figures, and it does not sync data to a cloud account (everything personal stays in your browser).

## 2. Main features

| Area | What it does |
|---|---|
| **Explore** | Search with diacritic folding and relevance ranking across name, description, category, provider, auth, pricing and formats. Filters for category, pricing, auth, HTTPS, CORS, catalog review and example endpoint, all kept in the URL. |
| **Playground** | GET/POST/PUT/PATCH/DELETE, headers, query-parameter table, JSON body validation, bearer / API-key / basic auth (kept in memory only), formatted and raw response views, status / time / size, response headers, copy, and a clear explanation when CORS blocks a request. Direct or proxy mode. |
| **Request history** | Save, restore, re-run, pin, remove and clear. Credentials are redacted **before** anything reaches `localStorage`, and the UI says plainly that history is per-browser. |
| **Code generator** | JavaScript (fetch), TypeScript, Axios, Python (Requests), PHP, cURL and React. Secrets are placeholders or environment variables, values are escaped, and generated cURL / JavaScript / Python is executed against a local server in the test suite. |
| **Compare** | Up to four APIs side by side from real catalog data. Missing information is shown as missing, differences are highlighted, and APIs can be replaced or removed. |
| **API Status** | Manual, single-request checks classified as Reachable / Degraded / Unavailable / Verification failed / Untested, with last-check time and a stale marker after 24 h. A CORS failure is never reported as "offline". |
| **Favorites & Collections** | Create, rename, delete with confirmation, search, detect entries that left the catalog, export and import a JSON backup. Stored locally. |
| **Admin & submissions** | Validated, duplicate-checked local drafts with a prefilled GitHub issue link, plus a live catalog-quality report. This is *not* an authenticated admin console (see [limitations](#13-known-limitations)). |
| **Experience** | Command palette (`Ctrl`/`Cmd`+`K`), dark and light themes, reduced-motion support, visible focus rings, skip link, route-level code splitting, error boundary. |

## 3. Screenshots

Captured from the production build with `apihub/scripts/screenshots.mjs`; nothing is mocked or edited. External requests were blocked while capturing, so web fonts fall back to the system font.

| | |
|---|---|
| ![Home](images/screenshots/home.png)<br>**Home** | ![Explore](images/screenshots/explore.png)<br>**Explore** |
| ![Categories](images/screenshots/categories.png)<br>**Categories** | ![Playground](images/screenshots/playground.png)<br>**Playground** |
| ![Code generator](images/screenshots/code-generator.png)<br>**Code generator** | ![Compare](images/screenshots/compare.png)<br>**Compare** |
| ![Favorites](images/screenshots/favorites.png)<br>**Favorites** | ![Collections](images/screenshots/collections.png)<br>**Collections** |
| ![API Status](images/screenshots/api-status.png)<br>**API Status** | ![Admin](images/screenshots/admin.png)<br>**Admin & submissions** |

## 4. Technology stack

| Technology | Purpose |
|---|---|
| React 18, React Router 6 | UI and routing (all pages except Home are lazy-loaded) |
| TypeScript | Application and library code |
| Vite | Dev server and production build |
| Tailwind CSS + hand-written CSS | Styling and themes |
| lucide-react, motion | Icons and subtle animation |
| Supabase (optional) | Postgres with Row Level Security and the `secure-proxy` Edge Function (Deno) |
| `node:test` | Unit and integration tests, no test framework dependency |
| Playwright | Browser end-to-end tests (dev dependency) |

## 5. Architecture

```mermaid
flowchart LR
  UI[React + Vite UI] -->|direct mode, CORS applies| API[(Public APIs)]
  UI -->|proxy mode| EF[Supabase Edge Function: secure-proxy]
  EF -->|validated, DNS-checked, size/time capped| API
  UI --> LS[(localStorage: favorites, collections, redacted history, status checks)]
  UI --> CAT[Static catalog: src/data/apis.ts]
  EF --- SSRF[_shared/ssrf.ts]
  UI --- SSRF
```

Pure logic lives in `apihub/src/lib` (no React imports) and is unit tested. The SSRF rules live in one file shared by browser and server so they cannot drift. Details: [apihub/docs/ARCHITECTURE.md](apihub/docs/ARCHITECTURE.md).

## 6. Project structure

```
.
├── README.md, CONTRIBUTING.md, SECURITY.md, CHANGELOG.md, RELEASING.md, LICENSE
├── images/
│   ├── headers/            # animated README / CONTRIBUTING banners
│   └── screenshots/        # real app screenshots
├── .github/                # CI, Dependabot, issue and PR templates
└── apihub/                 # the application (run all npm commands here)
    ├── src/
    │   ├── pages/          # route components
    │   ├── components/     # shared UI
    │   ├── lib/            # pure logic: catalog, codegen, history, verification, storage, requestBuilder, responseParser, compare, catalogQuality, proxyClient
    │   ├── data/apis.ts    # the catalog
    │   └── hooks/
    ├── supabase/
    │   ├── functions/secure-proxy/   # Edge Function
    │   ├── functions/_shared/ssrf.ts # shared URL / IP / header safety rules
    │   └── migrations/               # 0001 schema, 0002 RLS hardening, 0003 audit / limits / integrity
    ├── tests/              # *.test.ts (node:test), e2e/ (Playwright), sql/ (RLS tests)
    ├── scripts/            # sitemap, catalog validator, screenshots, header GIF generator
    └── docs/ARCHITECTURE.md
```

## 7. Installation and setup

Requires [Node.js](https://nodejs.org/) 22.6 or newer (see `apihub/.nvmrc`) and npm.

```bash
git clone https://github.com/rheillunio2-byte/APIHub.git
cd APIHub/apihub
npm install
cp .env.example .env.local   # optional; the app runs without it
```

On Windows PowerShell use `npm.cmd` if script execution is restricted.

## 8. Environment variables

Placeholders only live in `apihub/.env.example`. Never commit real values.

| Variable | Where | Purpose |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Browser (build time) | Enables "APIHub proxy" mode. The anon key is designed to be public. **The service-role key must never be placed in a `VITE_*` variable.** |
| `VITE_SITE_URL` | Build | Generates `sitemap.xml`; skipped when empty. |
| `ALLOWED_ORIGINS` | Edge Function secret | Origin allow-list for `secure-proxy`. |
| `PROXY_RATE_LIMIT`, `PROXY_RATE_WINDOW_SECONDS` | Edge Function secret | Per-client limit (default 20 requests per window; window default 60 s). |
| `PROXY_GLOBAL_RATE_LIMIT` | Edge Function secret | Per-isolate ceiling across all clients (default 600). |
| `PROXY_TRUSTED_IP_HEADER` | Edge Function secret | Header your platform sets with the real client IP (default `cf-connecting-ip`). The left-most `X-Forwarded-For` value is ignored because clients can spoof it. |

Without Supabase variables the Playground sends requests straight from the browser (CORS applies) and proxy mode is shown as not configured.

## 9. Running locally

```bash
cd apihub
npm run dev        # http://localhost:5173
npm run build      # sitemap + type check + production build
npm run preview    # serve the production build
```

## 10. Testing

```bash
cd apihub
npm test               # unit / integration tests (node:test)
npm run typecheck      # tsc -b
npm run build
npm run test:sql       # Row Level Security tests; needs a local PostgreSQL (see tests/sql/run.sh)
npm run test:e2e       # Playwright against `vite preview`; run `npm run build` first
npm run validate:catalog
npm run check          # validate:catalog + test + typecheck
```

Last run for this release (Node 22, Linux, headless Chromium, PostgreSQL 16): **120/120** unit tests, **16/16** browser tests, SQL assertions passing for migrations 0001+0002 and 0001+0002+0003, type check clean, build succeeds. The browser tests run against a local build with all external network requests intercepted; they do not exercise real third-party APIs or a deployed Supabase project.

The tests cover catalog search / filters, catalog data quality, request building and response parsing, code generation (including executing generated cURL, JavaScript and Python), history redaction, verification classification, backup / import parsing, the SSRF validator and the `secure-proxy` handler logic, RLS and audit-trail behavior in PostgreSQL, and key user journeys in a real browser (routes, search and URL state, Playground, favorites, collections, compare, command palette, themes, reduced motion, mobile overflow).

## 11. Security architecture

- **URL safety.** Every Playground and status URL is validated in the browser and again on the server: private, loopback, link-local and metadata ranges, embedded credentials, non-HTTP schemes and non-standard ports are refused. IPv6 fails closed: only global unicast (`2000::/3`) is allowed, minus reserved sub-ranges.
- **`secure-proxy`.** Resolves DNS itself and rejects private answers, re-validates every redirect hop, strips credential headers when a redirect leaves the origin, caps time and response size, treats binary bodies as bytes only, drops `Set-Cookie`, enforces an origin allow-list, rate-limits per client and globally, and sets `nosniff`.
- **Secrets.** Auth values stay in memory. History redacts credential headers, sensitive query parameters and JSON keys before storage. Generated code uses placeholders or environment variables.
- **Rendering.** Responses are rendered as text, never as HTML.
- **Database.** RLS on every table; role self-promotion is blocked; migration 0003 adds an append-only admin-readable audit log, immutable submission content, duplicate prevention, per-user row limits and a constraint rejecting secrets in saved requests.
- **Remaining risk.** DNS is resolved by the proxy and again by `fetch`; Deno cannot pin the resolved IP, so a rebinding window remains. Deploy behind an egress firewall for defence in depth. The rate limiter is in-memory per isolate. This is not a claim that the application is completely secure; see [SECURITY.md](SECURITY.md) to report issues.

## 12. Deployment

**Frontend (Vercel):** import the repository, set **Root Directory** to `apihub`, framework preset *Vite*. `vercel.json` provides SPA rewrites, security headers and asset caching. Set `VITE_SITE_URL` (and the Supabase variables if you use the proxy).

**Backend (optional):**

```bash
supabase link --project-ref YOUR-PROJECT-REF
supabase db push                                  # applies migrations 0001, 0002 and 0003
supabase secrets set ALLOWED_ORIGINS=https://your-site.vercel.app
supabase functions deploy secure-proxy
```

Keep JWT verification enabled for the function. The proxy has not been exercised against a live Supabase deployment in this repository's test suite; test it in your own project before relying on it. Release steps: [RELEASING.md](RELEASING.md).

| Symptom | Cause / fix |
|---|---|
| "browser could not complete the request" | Usually CORS, not an outage. Use proxy mode if configured. |
| "APIHub proxy (not configured)" | Missing `VITE_SUPABASE_*` or the dev server was not restarted. |
| Proxy returns 403 | The origin is not in `ALLOWED_ORIGINS`. |
| Proxy returns 429 | Rate limit reached; wait for `Retry-After`. |
| `unknown option --experimental-strip-types` | Use Node 22.6 or newer. |

## 13. Known limitations

- Favorites, collections, history and status checks are stored in this browser only. There is **no account system and no cloud sync**.
- The Admin page is a local draft tool, not an authenticated console. The database enforces admin-only review, but no sign-in UI is shipped.
- Status checks are manual, single-sample and per-browser. There is no server-side monitor, and documentation-page reachability is not checked.
- The catalog has 129 entries and **none is marked Verified**; each shows "Not recently verified". `npm run validate:catalog` reports 0 errors and a set of warnings (homepage used as docs URL, a few probable duplicates, two HTTP-only APIs) that maintainers still need to review.
- External API availability, CORS and rate limits are outside APIHUB's control.
- DNS-rebinding mitigation is resolve-then-fetch only (see above).
- Browser tests run only in Chromium.

## 14. Roadmap

- [ ] Scheduled server-side verification that records real results and dates.
- [ ] Supabase Auth with an authenticated admin review queue and optional cloud sync.
- [ ] Review of the flagged duplicate and homepage-as-docs catalog entries.
- [ ] Cross-browser end-to-end runs and a Deno-level test of the Edge Function.

## 15. Contributing and license

Contributions are welcome; read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Release history is in [CHANGELOG.md](CHANGELOG.md).

Licensed under the MIT License. See [LICENSE](LICENSE).

Website: [APIHUB](https://api-hub-puce.vercel.app/) · Developer: [@rheillunio2-byte](https://github.com/rheillunio2-byte)
