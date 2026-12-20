// Turns the Playground form state into one validated request. Pure and unit tested; the UI only renders the result.
import { appendParams, type QueryParam } from "./query.ts";
import { sanitizeRequestHeaders, validateTargetUrl, isAllowedMethod, methodAllowsBody } from "./urlSafety.ts";
import { maskSensitiveHeaders } from "./codegen.ts";

export type AuthConfig =
  | { type: "none" }
  | { type: "bearer"; token: string }
  | { type: "header"; name: string; value: string }
  | { type: "basic"; username: string; password: string };

export interface BuildInput { method: string; url: string; params: QueryParam[]; headersText: string; body: string; auth: AuthConfig }
export interface BuiltRequest { method: string; url: string; headers: Record<string, string>; body?: string }
export type BuildResult = { ok: true; request: BuiltRequest; warnings: string[] } | { ok: false; errors: string[] };

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const BAD_VALUE = /[\r\n\u0000]/;

export function parseHeadersText(text: string): { ok: true; headers: Record<string, string> } | { ok: false; error: string } {
  if (!text.trim()) return { ok: true, headers: {} };
  let v: unknown;
  try { v = JSON.parse(text); } catch { return { ok: false, error: "Headers are not valid JSON." }; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ok: false, error: 'Headers must be a JSON object, e.g. {"Accept": "application/json"}.' };
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) { if (typeof val !== "string") return { ok: false, error: `Header "${k}" must be a string.` }; out[k] = val; }
  return { ok: true, headers: out };
}

const b64 = (s: string) => { const bytes = new TextEncoder().encode(s); let bin = ""; for (const b of bytes) bin += String.fromCharCode(b); return btoa(bin); };

/** Header produced by the auth form, or an error. */
export function authHeader(auth: AuthConfig): { ok: true; header?: [string, string] } | { ok: false; error: string } {
  switch (auth.type) {
    case "none": return { ok: true };
    case "bearer":
      if (!auth.token.trim()) return { ok: false, error: "Enter a bearer token or choose “No authentication”." };
      if (/\s/.test(auth.token.trim()) || BAD_VALUE.test(auth.token)) return { ok: false, error: "A bearer token cannot contain spaces or line breaks." };
      return { ok: true, header: ["Authorization", `Bearer ${auth.token.trim()}`] };
    case "header":
      if (!HEADER_NAME.test(auth.name.trim())) return { ok: false, error: "Enter a valid header name for the API key (e.g. X-API-Key)." };
      if (!auth.value) return { ok: false, error: "Enter the API key value or choose “No authentication”." };
      if (BAD_VALUE.test(auth.value)) return { ok: false, error: "The API key contains illegal characters." };
      return { ok: true, header: [auth.name.trim(), auth.value] };
    case "basic":
      if (!auth.username) return { ok: false, error: "Enter a username for Basic authentication." };
      if (auth.username.includes(":")) return { ok: false, error: "A Basic-auth username cannot contain a colon." };
      return { ok: true, header: ["Authorization", `Basic ${b64(`${auth.username}:${auth.password}`)}`] };
  }
}

const contentTypeOf = (h: Record<string, string>) => Object.entries(h).find(([k]) => k.toLowerCase() === "content-type")?.[1];

export function buildRequest(input: BuildInput): BuildResult {
  const errors: string[] = []; const warnings: string[] = [];
  const method = input.method.toUpperCase();
  if (!isAllowedMethod(method)) errors.push("Unsupported HTTP method.");

  const url = appendParams(input.url.trim(), input.params);
  if (!input.url.trim()) errors.push("Enter a request URL.");
  else { const t = validateTargetUrl(url); if (!t.ok) errors.push(t.reason); }

  const parsed = parseHeadersText(input.headersText);
  let headers: Record<string, string> = {};
  if (!parsed.ok) errors.push(parsed.error); else headers = { ...parsed.headers };

  const auth = authHeader(input.auth);
  if (!auth.ok) errors.push(auth.error);
  else if (auth.header) {
    const [name, value] = auth.header;
    const clash = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
    if (clash) { delete headers[clash]; warnings.push(`The ${name} header from the Authentication section replaces the one in the headers JSON.`); }
    headers[name] = value;
  }

  const safe = sanitizeRequestHeaders(headers);
  if (!safe.ok) errors.push(safe.reason);
  else if (safe.dropped.length) warnings.push(`These headers are controlled by the browser or proxy and will not be sent: ${safe.dropped.join(", ")}.`);

  let body: string | undefined;
  if (isAllowedMethod(method) && methodAllowsBody(method) && input.body.trim()) {
    body = input.body;
    const ct = safe.ok ? contentTypeOf(safe.headers) : undefined;
    const expectsJson = !ct || /json/i.test(ct);
    if (expectsJson) { try { JSON.parse(body); } catch (e) { errors.push(`The request body is not valid JSON (${e instanceof Error ? e.message : "parse error"}). Fix it, or set a non-JSON Content-Type header to send it as-is.`); } }
  }
  if (errors.length || !safe.ok) return { ok: false, errors };
  return { ok: true, request: { method, url, headers: safe.headers, body }, warnings };
}

/** The request exactly as it will be sent, with credential values masked, for display and copying. */
export function describeRequest(r: BuiltRequest): string {
  const lines = [`${r.method} ${r.url}`];
  for (const [k, v] of Object.entries(maskSensitiveHeaders(r.headers))) lines.push(`${k}: ${v}`);
  if (r.body) lines.push("", r.body);
  return lines.join("\n");
}
