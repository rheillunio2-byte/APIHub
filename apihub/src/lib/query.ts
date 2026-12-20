// Query-string helpers shared by the Playground and the Code Generator so both build identical URLs.

export interface QueryParam { key: string; value: string }

/** Append (or replace) query parameters. Names/values are percent-encoded by URLSearchParams. */
export function appendParams(url: string, params: QueryParam[] | Record<string, string> | undefined): string {
  const list = Array.isArray(params) ? params : Object.entries(params ?? {}).map(([key, value]) => ({ key, value }));
  const active = list.filter((p) => p.key.trim());
  if (!active.length) return url;
  try {
    const u = new URL(url);
    for (const p of active) u.searchParams.set(p.key.trim(), p.value);
    return u.toString();
  } catch {
    // Not an absolute URL yet (the user is still typing): append safely without normalising.
    const [base, hash = ""] = url.split(/#(.*)/s, 2);
    const q = active.map((p) => `${encodeURIComponent(p.key.trim())}=${encodeURIComponent(p.value)}`).join("&");
    return `${base}${base.includes("?") ? "&" : "?"}${q}${hash ? `#${hash}` : ""}`;
  }
}
