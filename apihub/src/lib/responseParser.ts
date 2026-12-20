// Interprets a Playground response for display. Pure: no DOM, no network.
import { formatJson } from "./jsonHighlight.ts";
import { byteLength } from "./urlSafety.ts";
import type { SendResult } from "./proxyClient.ts";

export type ResponseKind = "json" | "text" | "html" | "xml" | "empty" | "binary";
export interface ParsedResponse {
  kind: ResponseKind; contentType?: string;
  /** Pretty-printed body (JSON is re-indented). */
  pretty: string;
  /** Body exactly as received. */
  raw: string;
  sizeBytes?: number; sizeLabel: string;
  notes: string[];
}

export function formatBytes(n: number | undefined): string {
  if (n == null) return "size unknown";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const headerValue = (headers: Record<string, string>, name: string): string | undefined =>
  Object.entries(headers).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

export function parseResponse(r: SendResult): ParsedResponse {
  const contentType = r.contentType ?? headerValue(r.headers, "content-type") ?? undefined;
  const ct = (contentType ?? "").toLowerCase();
  const declaredLength = Number.parseInt(headerValue(r.headers, "content-length") ?? "", 10);
  const sizeBytes = r.bytes ?? (Number.isFinite(declaredLength) ? declaredLength : r.body ? byteLength(r.body) : 0);
  const notes: string[] = [];
  const base = { contentType, raw: r.body, sizeBytes, sizeLabel: formatBytes(sizeBytes) };

  if (r.truncated) notes.push(`The body was truncated at ${formatBytes(r.bytes ?? byteLength(r.body))}; the rest was not loaded.`);
  if (r.finalUrl && r.status != null && r.finalUrl.replace(/\/$/, "") !== "" && r.headers["location"]) notes.push(`Redirected response (Location: ${r.headers["location"]}).`);

  if (r.binary) {
    return { ...base, kind: "binary", pretty: "", raw: "", notes: [...notes, `Binary response${contentType ? ` (${contentType})` : ""}, ${formatBytes(sizeBytes)}. The Playground displays text only, so the body was not loaded.`] };
  }
  if (!r.body.trim()) {
    notes.push(r.status === 204 ? "HTTP 204 No Content: an empty body is expected." : r.status === 304 ? "HTTP 304 Not Modified: the server sent no body." : "The server returned an empty body.");
    return { ...base, kind: "empty", pretty: "", notes };
  }
  const json = formatJson(r.body);
  const declaresJson = /json/.test(ct);
  if (json.isJson) {
    if (!declaresJson && ct) notes.push(`The body is valid JSON although the Content-Type is ${contentType}.`);
    return { ...base, kind: "json", pretty: json.formatted, notes };
  }
  if (declaresJson) notes.push("The Content-Type says JSON, but the body is not valid JSON" + (r.truncated ? " (it was truncated, so it may be incomplete)." : "."));
  if (/html/.test(ct) || /^\s*<(!doctype html|html)/i.test(r.body)) {
    notes.push("This is an HTML page, not API data. The URL may be a website, a login page or an error page.");
    return { ...base, kind: "html", pretty: r.body, notes };
  }
  if (/xml/.test(ct) || /^\s*<\?xml/i.test(r.body)) return { ...base, kind: "xml", pretty: r.body, notes };
  return { ...base, kind: "text", pretty: r.body, notes };
}
