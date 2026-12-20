import { useMemo, useRef, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import PageHeader from "../components/common/PageHeader";
import { useToast } from "../components/common/Toast";
import { apis } from "../data/apis";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { isProxyConfigured, sendRequest } from "../lib/proxyClient.ts";
import { catalogVerification, classifyMeasured, freshness, makeCheckRecord, parseCheckRecords, timeAgo, type CheckRecord, type MeasuredStatus } from "../lib/verification.ts";
import { matchesQuery } from "../lib/catalog.ts";
import { getChecksRaw, saveChecksRaw } from "../lib/storage.ts";
import { validateTargetUrl } from "../lib/urlSafety.ts";

const config = { supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined, anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined };
const slug = (s: string) => s.toLowerCase().replace(/\s+/g, "-");
// Endpoints that need a credential or a placeholder can't be checked honestly without one.
const needsPlaceholder = (u: string) => /YOUR_|ACXXXXX|<|>/.test(u);
const FILTERS: Array<MeasuredStatus | "All"> = ["All", "Untested", "Reachable", "Degraded", "Unavailable", "Verification failed"];

export default function ApiStatus() {
  useDocumentTitle("API Status", "Run manual, honest reachability checks against catalog example endpoints. Reachable, degraded, unavailable, verification failed and untested are kept distinct.");
  const toast = useToast();
  const [records, setRecords] = useState<Record<string, CheckRecord>>(() => parseCheckRecords(getChecksRaw()));
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [q, setQ] = useState(""); const [filter, setFilter] = useState<MeasuredStatus | "All">("All");
  const [batch, setBatch] = useState(false);
  const stop = useRef(false);
  const mode = isProxyConfigured(config) ? "proxy" : "direct";
  const now = new Date();

  const checkable = (url?: string) => !!url && !needsPlaceholder(url) && validateTargetUrl(url).ok;

  const check = async (id: string, url: string): Promise<boolean> => {
    setPending((p) => new Set(p).add(id));
    const res = await sendRequest({ method: "GET", url, headers: { Accept: "application/json" }, mode }, config);
    const result = classifyMeasured({ statusCode: res.status, failure: res.failure, elapsedMs: res.ok ? res.elapsedMs : undefined });
    setRecords((cur) => { const next = { ...cur, [id]: makeCheckRecord(result, { statusCode: res.status, elapsedMs: res.ok ? res.elapsedMs : undefined, via: mode }, cur[id]) }; saveChecksRaw(next); return next; });
    setPending((p) => { const n = new Set(p); n.delete(id); return n; });
    return !(res.failure === "proxy" && /Rate limit/i.test(res.error ?? ""));
  };

  const rows = useMemo(() => apis.filter((a) => matchesQuery(a, q) && (filter === "All" || (records[a.id]?.status ?? "Untested") === filter)), [q, filter, records]);

  const runBatch = async () => {
    stop.current = false; setBatch(true);
    const todo = rows.filter((a) => checkable(a.exampleEndpoint) && freshness(records[a.id]?.at, new Date()) !== "fresh").slice(0, 10);
    for (const a of todo) {
      if (stop.current) break;
      if (!(await check(a.id, a.exampleEndpoint!))) { toast("The proxy rate limit was reached. Wait a minute and run the remaining checks.", "error"); break; }
    }
    setBatch(false);
  };

  return (
    <div className="page">
      <PageHeader eyebrow="RELIABILITY" title="API Status" description="Manual, single-request checks of catalog example endpoints. One check is not proof of provider uptime." />
      <div className="notice-panel wide-notice">
        <strong>What these states mean</strong>
        <p><b>Reachable</b>: the endpoint answered an HTTP request (it says nothing about correctness or about other endpoints). <b>Degraded</b>: it answered, but slowly (over 2 s) or with HTTP 429. <b>Unavailable</b>: the host failed, timed out or returned 5xx/404. <b>Verification failed</b>: the check itself was blocked (for example by browser CORS), which is not evidence the API is down. <b>Untested</b>: no check has run. Checks run {mode === "proxy" ? "through the APIHub proxy" : "directly from your browser, so CORS will block many providers"}. Results older than 24 hours are marked stale. A loaded documentation page is never counted as an operational API.</p>
      </div>
      <div className="explore-toolbar">
        <div className="search-field"><Search size={17} aria-hidden="true" /><input type="search" aria-label="Search APIs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search APIs…" /></div>
        <div className="result-count" role="status">{rows.length} of {apis.length} APIs</div>
        <button className="btn-secondary" disabled={batch && stop.current} onClick={() => (batch ? (stop.current = true) : void runBatch())}>{batch ? "Stop" : "Check next 10 unchecked or stale"}</button>
      </div>
      <div className="lang-row" role="group" aria-label="Filter by status">{FILTERS.map((f) => <button key={f} className={filter === f ? "chip active" : "chip"} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}</div>
      <div className="content-panel status-table">
        <div className="table-head"><span>API / PROVIDER</span><span>CATALOG REVIEW</span><span>ENDPOINT CHECK</span><span>ACTION</span></div>
        {rows.map((a) => {
          const rec = records[a.id]; const busy = pending.has(a.id); const target = a.exampleEndpoint; const ok = checkable(target);
          const fresh = freshness(rec?.at, now); const cv = catalogVerification(a.lastVerified, now);
          return (
            <div className="table-row" key={a.id}>
              <div><strong>{a.name}</strong><small>{a.provider}</small></div>
              <span><span className="pill">{a.verification}</span><small className="block">{cv.label}</small></span>
              <span className="status-result" aria-live="polite">
                {busy ? "Checking…" : rec ? <>
                  <span className={`pill status-${slug(rec.status)}`}>{rec.status}</span> {fresh === "stale" && <span className="pill pill-warn">Stale</span>} {rec.detail}
                  <small className="block">Checked {timeAgo(rec.at, now)}{rec.statusCode ? ` · HTTP ${rec.statusCode}` : ""}{rec.elapsedMs != null ? ` · ${rec.elapsedMs} ms` : ""} · {rec.via === "proxy" ? "via proxy" : "from your browser"}</small>
                  <small className="block">{rec.lastSuccessAt ? `Last successful response: ${timeAgo(rec.lastSuccessAt, now)}` : "No successful response recorded in this browser."}</small></>
                  : <span className="pill status-untested">Untested</span>}
                {!ok && !rec && <small className="block"> {target ? "Needs credentials" : "No example endpoint"}</small>}
              </span>
              <button className="quiet-button" disabled={!ok || busy} onClick={() => void check(a.id, target!)} aria-label={`Check ${a.name}`}><RefreshCw size={13} aria-hidden="true" /> Check</button>
            </div>);
        })}
        {!rows.length && <div className="empty-state compact"><h3>No APIs match</h3><p>Change the search or status filter.</p></div>}
      </div>
      <p className="muted-small">Check results are saved in this browser only, with their timestamp. They are single samples, not uptime percentages, and are never shared or aggregated.</p>
    </div>
  );
}
