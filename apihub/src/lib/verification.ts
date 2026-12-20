// Endpoint verification model. Four distinct, deliberately conservative states.
//   Untested            – no check has been run.
//   Reachable           – the endpoint answered an HTTP request (says nothing about correctness or uptime).
//   Unavailable         – the check reached (or tried to reach) the host and it failed (5xx, 404/410, timeout, connection error).
//   Verification failed – the check itself could not be completed (blocked, proxy/CORS problem); NOT evidence the API is down.

export type EndpointStatus = "Untested" | "Reachable" | "Unavailable" | "Verification failed";

export type CheckFailure = "timeout" | "network" | "blocked" | "proxy" | "browser-blocked";

export interface CheckInput { statusCode?: number; failure?: CheckFailure }
export interface CheckResult { status: EndpointStatus; detail: string }

export function classifyCheck({ statusCode, failure }: CheckInput): CheckResult {
  if (failure === "timeout") return { status: "Unavailable", detail: "The request timed out." };
  if (failure === "network") return { status: "Unavailable", detail: "Could not connect to the host (DNS or connection error)." };
  if (failure === "blocked") return { status: "Verification failed", detail: "The target was rejected by APIHub's request-safety rules." };
  if (failure === "proxy") return { status: "Verification failed", detail: "The verification service could not be reached." };
  if (failure === "browser-blocked") return { status: "Verification failed", detail: "The browser blocked the response (likely CORS). This does not mean the API is down." };
  if (statusCode == null) return { status: "Untested", detail: "No check has been run." };
  if (statusCode >= 200 && statusCode < 400) return { status: "Reachable", detail: `Responded HTTP ${statusCode}.` };
  if (statusCode === 401 || statusCode === 403) return { status: "Reachable", detail: `Responded HTTP ${statusCode}; the endpoint requires credentials.` };
  if (statusCode === 429) return { status: "Reachable", detail: "Responded HTTP 429; the endpoint is rate limiting requests." };
  if (statusCode === 404 || statusCode === 410) return { status: "Unavailable", detail: `Responded HTTP ${statusCode}; the example endpoint may have moved.` };
  if (statusCode >= 500) return { status: "Unavailable", detail: `Responded HTTP ${statusCode}.` };
  if (statusCode >= 400) return { status: "Reachable", detail: `Responded HTTP ${statusCode}; the server answered but rejected the request.` };
  return { status: "Verification failed", detail: `Unexpected HTTP status ${statusCode}.` };
}

// ---------------------------------------------------------------- measured checks, latency, staleness
// "Degraded" is only ever derived from a real measurement: a slow answer or an explicit 429. It is never guessed.

export type MeasuredStatus = EndpointStatus | "Degraded";
export interface MeasuredResult { status: MeasuredStatus; detail: string }

/** A response slower than this is reported as Degraded (a single sample, not a trend). */
export const SLOW_THRESHOLD_MS = 2000;
/** Check results older than this are shown as stale. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
/** Catalog "last verified" dates older than this are flagged. */
export const CATALOG_STALE_DAYS = 90;

export function classifyMeasured(input: CheckInput & { elapsedMs?: number }): MeasuredResult {
  const base = classifyCheck(input);
  if (input.statusCode === 429) return { status: "Degraded", detail: "Responded HTTP 429; the endpoint is rate limiting requests." };
  if (base.status === "Reachable" && input.elapsedMs != null && input.elapsedMs > SLOW_THRESHOLD_MS) {
    return { status: "Degraded", detail: `${base.detail} Slow response: ${input.elapsedMs} ms (threshold ${SLOW_THRESHOLD_MS} ms).` };
  }
  return base;
}

/** One persisted check, stored per browser. Not shared, not an uptime figure. */
export interface CheckRecord {
  status: MeasuredStatus; detail: string;
  /** ISO timestamp of this check. */
  at: string;
  statusCode?: number; elapsedMs?: number; via: "proxy" | "direct";
  /** ISO timestamp of the most recent check that got an HTTP answer (Reachable or Degraded). */
  lastSuccessAt?: string;
}

export const isSuccess = (s: MeasuredStatus) => s === "Reachable" || s === "Degraded";

export function makeCheckRecord(result: MeasuredResult, meta: { statusCode?: number; elapsedMs?: number; via: "proxy" | "direct" }, previous: CheckRecord | undefined, now = new Date()): CheckRecord {
  const at = now.toISOString();
  return { ...result, at, ...meta, lastSuccessAt: isSuccess(result.status) ? at : previous?.lastSuccessAt };
}

const STATUSES: MeasuredStatus[] = ["Untested", "Reachable", "Degraded", "Unavailable", "Verification failed"];
const validIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));

export function parseCheckRecords(raw: unknown): Record<string, CheckRecord> {
  const out: Record<string, CheckRecord> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>).slice(0, 2000)) {
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    if (!STATUSES.includes(o.status as MeasuredStatus) || typeof o.detail !== "string" || !validIso(o.at)) continue;
    out[id] = {
      status: o.status as MeasuredStatus, detail: o.detail.slice(0, 300), at: o.at, via: o.via === "proxy" ? "proxy" : "direct",
      statusCode: typeof o.statusCode === "number" ? o.statusCode : undefined, elapsedMs: typeof o.elapsedMs === "number" ? o.elapsedMs : undefined,
      lastSuccessAt: validIso(o.lastSuccessAt) ? o.lastSuccessAt : undefined,
    };
  }
  return out;
}

export type Freshness = "fresh" | "stale" | "never";
export function freshness(at: string | undefined, now = new Date(), maxAgeMs = STALE_AFTER_MS): Freshness {
  if (!at || Number.isNaN(Date.parse(at))) return "never";
  return now.getTime() - Date.parse(at) > maxAgeMs ? "stale" : "fresh";
}

/** "3 minutes ago", "2 days ago". Pure so it can be tested. */
export function timeAgo(iso: string, now = new Date()): string {
  const s = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  const units: [number, string][] = [[86400, "day"], [3600, "hour"], [60, "minute"]];
  for (const [n, name] of units) if (s >= n) { const v = Math.floor(s / n); return `${v} ${name}${v === 1 ? "" : "s"} ago`; }
  return "just now";
}

/** State of the catalog's own "last verified" metadata (not a live check). */
export type CatalogVerification = { state: "never" | "fresh" | "stale" | "invalid"; label: string };
export function catalogVerification(lastVerified: string, now = new Date()): CatalogVerification {
  if (!lastVerified || /^not recently verified$/i.test(lastVerified)) return { state: "never", label: "Never verified by APIHub" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastVerified) || Number.isNaN(Date.parse(lastVerified))) return { state: "invalid", label: "Invalid verification date" };
  const days = Math.floor((now.getTime() - Date.parse(lastVerified)) / 86_400_000);
  if (days < 0) return { state: "invalid", label: "Verification date is in the future" };
  return days > CATALOG_STALE_DAYS
    ? { state: "stale", label: `Stale: last verified ${lastVerified} (${days} days ago)` }
    : { state: "fresh", label: `Last verified ${lastVerified}` };
}
