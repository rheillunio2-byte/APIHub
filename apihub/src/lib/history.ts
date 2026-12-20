// Playground request history. Credentials are redacted BEFORE anything is persisted.

export const REDACTED = "[redacted]";
const SENSITIVE_HEADER = /^(authorization|proxy-authorization|x-api-key|api-key|apikey|x-auth-token|x-access-token|cookie|x-token)$/i;
const SENSITIVE_KEY = /(^|[_-])(api[_-]?key|apikey|key|token|access[_-]?token|secret|password|passwd|pwd|auth|authorization|signature|sig|client[_-]?secret|app[_-]?id|appid|bearer|jwt|session|session[_-]?id|credentials?)$/i;
/** camelCase keys ("accessToken", "clientSecret") are split first so they are caught like snake_case ones. */
export const isSensitiveKey = (k: string) => SENSITIVE_KEY.test(k.replace(/([a-z0-9])([A-Z])/g, "$1_$2"));

export interface HistoryEntry {
  id: string; at: string; method: string; url: string;
  headers: Record<string, string>; body?: string; status?: number; elapsedMs?: number;
  /** Pinned ("saved") entries are never evicted by the history cap. */
  pinned?: boolean;
}

const HISTORY_CAP = 25;

export function redactHeaders(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k, SENSITIVE_HEADER.test(k) ? REDACTED : v]));
}

export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    for (const k of [...u.searchParams.keys()]) if (isSensitiveKey(k)) u.searchParams.set(k, REDACTED);
    u.username = ""; u.password = "";
    u.hash = ""; // fragments commonly carry tokens (OAuth implicit flow); they are never sent to servers anyway
    // URLSearchParams percent-encodes the marker; show it readably. Nothing else is decoded, so malformed
    // escape sequences elsewhere in the URL can never cause an exception that would leak the original.
    return u.toString().replace(/%5Bredacted%5D/gi, REDACTED);
  } catch {
    // Not a parseable URL: still mask anything that looks like key=value for a sensitive key.
    return raw.replace(/([?&;#]|^)([^=&#\s?;]+)=([^&#\s]*)/g, (m, sep: string, k: string) => (isSensitiveKey(decodeSafe(k)) ? `${sep}${k}=${REDACTED}` : m));
  }
}

const decodeSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

function redactJson(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(redactJson);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, val]) => [k, isSensitiveKey(k) ? REDACTED : redactJson(val)]));
  }
  return v;
}

/** Bodies are kept only when they are small JSON with sensitive keys masked; anything else is dropped. */
export function redactBody(body: string | undefined): string | undefined {
  if (!body || body.length > 4000) return undefined;
  try { return JSON.stringify(redactJson(JSON.parse(body)), null, 2); } catch { return undefined; }
}

export function makeEntry(input: { method: string; url: string; headers: Record<string, string>; body?: string; status?: number; elapsedMs?: number }, now = new Date(), id = Math.random().toString(36).slice(2, 10)): HistoryEntry {
  return { id, at: now.toISOString(), method: input.method, url: redactUrl(input.url), headers: redactHeaders(input.headers), body: redactBody(input.body), status: input.status, elapsedMs: input.elapsedMs };
}

/** Newest first, de-duplicated on method+url. Pinned entries survive the cap (the cap applies to the rest). */
export function addHistory(list: HistoryEntry[], entry: HistoryEntry, max = HISTORY_CAP): HistoryEntry[] {
  const previous = list.find((e) => e.method === entry.method && e.url === entry.url);
  const merged = { ...entry, pinned: previous?.pinned || entry.pinned || undefined };
  const rest = list.filter((e) => e !== previous);
  const pinned = [merged, ...rest].filter((e) => e.pinned);
  const unpinned = [merged, ...rest].filter((e) => !e.pinned).slice(0, max);
  // keep newest-first order across both groups
  const keep = new Set([...pinned, ...unpinned]);
  return [merged, ...rest].filter((e) => keep.has(e));
}

export const removeEntry = (list: HistoryEntry[], id: string) => list.filter((e) => e.id !== id);
export const togglePin = (list: HistoryEntry[], id: string) => list.map((e) => (e.id === id ? { ...e, pinned: e.pinned ? undefined : true } : e));
/** Clearing history keeps pinned entries unless `includePinned` is set. */
export const clearHistory = (list: HistoryEntry[], includePinned = false) => (includePinned ? [] : list.filter((e) => e.pinned));

/** Headers that are safe to re-send when restoring an entry (redacted ones must be re-entered). */
export function restorableHeaders(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).filter(([, v]) => v !== REDACTED));
}

/** URL to put back in the form: query parameters whose value was redacted are removed (they must be re-entered, never re-sent as "[redacted]"). */
export function restorableUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (u.searchParams.get(k) === REDACTED) u.searchParams.delete(k);
    return u.toString();
  } catch { return url; }
}

/** True when restoring this entry loses a credential (so re-running it unchanged would not reproduce the request). */
export function hasRedactions(e: HistoryEntry): boolean {
  return e.url.includes(REDACTED) || Object.values(e.headers).includes(REDACTED) || (e.body?.includes(REDACTED) ?? false);
}

export function restorableBody(body: string | undefined): string | undefined {
  return body && !body.includes(REDACTED) ? body : undefined;
}

export function parseHistory(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((e): HistoryEntry[] => {
    if (!e || typeof e !== "object") return [];
    const o = e as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.url !== "string" || typeof o.method !== "string" || typeof o.at !== "string") return [];
    const headers = o.headers && typeof o.headers === "object" && !Array.isArray(o.headers)
      ? Object.fromEntries(Object.entries(o.headers as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string> : {};
    // Everything read back from storage is re-redacted: the stored JSON may have been edited by hand or written by an older version.
    return [{ id: o.id.slice(0, 40), at: o.at, method: o.method.toUpperCase().slice(0, 10), url: redactUrl(o.url), headers: redactHeaders(headers),
      body: typeof o.body === "string" ? redactBody(o.body) : undefined,
      status: typeof o.status === "number" ? o.status : undefined, elapsedMs: typeof o.elapsedMs === "number" ? o.elapsedMs : undefined,
      pinned: o.pinned === true ? true : undefined }];
  }).slice(0, HISTORY_CAP * 2);
}
