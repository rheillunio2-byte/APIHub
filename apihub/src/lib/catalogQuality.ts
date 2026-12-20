// Catalog quality control. Pure functions: they inspect catalog records and report problems; they never
// "fix" data by guessing. Used by tests, `npm run validate:catalog` and the Admin page.
import type { ApiRecord } from "../types/index.ts";
import { validateTargetUrl } from "./urlSafety.ts";
import { catalogVerification, CATALOG_STALE_DAYS } from "./verification.ts";

export type Severity = "error" | "warning";
export interface Issue { apiId: string; field: string; severity: Severity; code: string; message: string }

export const PRICING = ["Free", "Freemium", "Paid", "Free trial"] as const;
export const AUTH = ["No key", "API key", "OAuth", "Other"] as const;
export const CORS = ["Yes", "No", "Unknown"] as const;
export const VERIFICATION = ["Verified", "Needs review", "Unverified"] as const;
export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

const PLACEHOLDER = /YOUR_|ACXXXXX|<[^>]*>|\{[^}]*\}/;
/** A key-like query parameter with a long literal value is probably a real credential. */
const EMBEDDED_SECRET = /(api[_-]?key|token|access_key|client_id|secret|password)=(?!YOUR_KEY|DEMO_KEY|demo\b)[^&]{8,}/i;

/** Canonical form for duplicate detection: no scheme, no www, no trailing slash, lower-case, no fragment. */
export function normalizeUrlKey(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch { return raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, ""); }
}
export const normalizeName = (n: string) => n.toLowerCase().replace(/\b(api|apis)\b/g, "").replace(/[^a-z0-9]+/g, "");

const hostOf = (u: string) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ""; } };
const lastLabels = (host: string, n = 2) => host.split(".").slice(-n).join(".");

type UrlProblem = { code: string; message: string } | null;
/** Structural URL check for catalog records (http/https only, no embedded credentials). */
export function checkUrl(raw: string, label: string): UrlProblem {
  if (!raw || !raw.trim()) return { code: "missing-url", message: `${label} is missing.` };
  let u: URL;
  try { u = new URL(raw); } catch { return { code: "malformed-url", message: `${label} is not a valid absolute URL: ${raw}` }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { code: "unsupported-protocol", message: `${label} uses an unsupported protocol (${u.protocol}).` };
  if (u.username || u.password) return { code: "credentials-in-url", message: `${label} embeds credentials.` };
  if (/\s/.test(raw)) return { code: "malformed-url", message: `${label} contains whitespace.` };
  return null;
}

export interface CatalogContext { categories: string[]; legacyIds?: Record<string, string>; now?: Date }

export function validateCatalog(apis: ApiRecord[], ctx: CatalogContext): Issue[] {
  const issues: Issue[] = [];
  const add = (a: ApiRecord, field: string, severity: Severity, code: string, message: string) => issues.push({ apiId: a.id, field, severity, code, message });
  const now = ctx.now ?? new Date();

  // --- duplicates
  const group = (key: (a: ApiRecord) => string) => {
    const m = new Map<string, ApiRecord[]>();
    for (const a of apis) { const k = key(a); if (k) m.set(k, [...(m.get(k) ?? []), a]); }
    return [...m.values()].filter((v) => v.length > 1);
  };
  for (const g of group((a) => a.id)) for (const a of g) add(a, "id", "error", "duplicate-id", `Duplicate id "${a.id}".`);
  for (const g of group((a) => normalizeName(a.name))) for (const a of g) add(a, "name", "error", "duplicate-name", `Name matches ${g.filter((x) => x !== a).map((x) => x.id).join(", ")}.`);
  for (const g of group((a) => normalizeUrlKey(a.baseUrl))) for (const a of g) add(a, "baseUrl", "warning", "duplicate-base-url", `Base URL is shared with ${g.filter((x) => x !== a).map((x) => x.id).join(", ")}.`);
  for (const g of group((a) => normalizeUrlKey(a.docs))) for (const a of g) add(a, "docs", "warning", "duplicate-docs", `Documentation URL is shared with ${g.filter((x) => x !== a).map((x) => x.id).join(", ")}.`);

  const used = new Set<string>();
  for (const a of apis) {
    used.add(a.category);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(a.id)) add(a, "id", "error", "bad-id", "id must be lower-case letters, digits and hyphens.");
    if (!a.name?.trim()) add(a, "name", "error", "missing-name", "Name is missing.");
    if (!a.description?.trim()) add(a, "description", "error", "missing-description", "Description is missing.");
    else if (a.description.trim().length < 20) add(a, "description", "warning", "short-description", "Description is very short.");
    if (!a.provider?.trim()) add(a, "provider", "error", "missing-provider", "Provider is missing.");

    // --- URLs
    for (const [field, label, value] of [["website", "Website URL", a.website], ["docs", "Documentation URL", a.docs], ["baseUrl", "Base URL", a.baseUrl]] as const) {
      const p = checkUrl(value, label);
      if (p) add(a, field, "error", p.code === "missing-url" && field === "docs" ? "missing-docs" : p.code, p.message);
    }
    if (a.docs && !checkUrl(a.docs, "") && normalizeUrlKey(a.docs) === normalizeUrlKey(a.website)) add(a, "docs", "warning", "docs-is-homepage", "Documentation link is the provider homepage; link the real docs page if one exists.");
    if (a.baseUrl && !checkUrl(a.baseUrl, "") ) {
      if (!validateTargetUrl(a.baseUrl).ok) add(a, "baseUrl", "error", "blocked-base-url", "Base URL is rejected by the request-safety rules (private/internal host or port).");
      if (a.baseUrl.startsWith("http://")) add(a, "baseUrl", "warning", "http-only", "Base URL uses plain http.");
      if (a.https !== a.baseUrl.startsWith("https://")) add(a, "https", "error", "https-mismatch", `https flag (${a.https}) disagrees with base URL scheme.`);
    }

    // --- vocabulary & consistency
    if (!ctx.categories.includes(a.category)) add(a, "category", "error", "unknown-category", `Category "${a.category}" is not in the declared category list.`);
    if (!(PRICING as readonly string[]).includes(a.pricing)) add(a, "pricing", "error", "bad-pricing", `Unknown pricing "${a.pricing}".`);
    if (!(AUTH as readonly string[]).includes(a.auth)) add(a, "auth", "error", "bad-auth", `Unknown auth "${a.auth}".`);
    if (!(CORS as readonly string[]).includes(a.cors)) add(a, "cors", "error", "bad-cors", `Unknown CORS value "${a.cors}".`);
    if (!(VERIFICATION as readonly string[]).includes(a.verification)) add(a, "verification", "error", "bad-verification", `Unknown verification "${a.verification}".`);
    if (!a.methods?.length) add(a, "methods", "error", "missing-methods", "At least one HTTP method is required.");
    else {
      if (a.methods.some((m) => !(METHODS as readonly string[]).includes(m))) add(a, "methods", "error", "bad-method", "Methods must be GET, POST, PUT, PATCH or DELETE.");
      if (new Set(a.methods).size !== a.methods.length) add(a, "methods", "warning", "duplicate-method", "Duplicate entries in methods.");
    }
    if (a.beginner && a.auth !== "No key") add(a, "beginner", "error", "beginner-needs-key", "APIs that need credentials are not beginner-friendly.");

    // --- verification metadata
    const cv = catalogVerification(a.lastVerified, now);
    if (cv.state === "invalid") add(a, "lastVerified", "error", "bad-verified-date", `${cv.label}: "${a.lastVerified}". Use YYYY-MM-DD or "Not recently verified".`);
    if (a.verification === "Verified" && (cv.state === "never" || cv.state === "invalid")) add(a, "verification", "error", "verified-without-date", "Marked Verified without a valid verification date.");
    if (a.verification === "Verified" && cv.state === "stale") add(a, "lastVerified", "warning", "stale-verification", `${cv.label}. Re-verify (limit ${CATALOG_STALE_DAYS} days).`);

    // --- example request
    if (a.exampleEndpoint) {
      const p = checkUrl(a.exampleEndpoint.replace(/<[^>]*>/g, "x"), "Example endpoint");
      if (p) add(a, "exampleEndpoint", "error", `example-${p.code}`, p.message);
      else {
        const templ = PLACEHOLDER.test(a.exampleEndpoint);
        if (!templ && !validateTargetUrl(a.exampleEndpoint).ok) add(a, "exampleEndpoint", "error", "example-blocked", "Example endpoint is rejected by the request-safety rules.");
        if (EMBEDDED_SECRET.test(a.exampleEndpoint)) add(a, "exampleEndpoint", "error", "example-secret", "Example endpoint appears to embed a real credential.");
        const eh = lastLabels(hostOf(a.exampleEndpoint)); const known = [hostOf(a.baseUrl), hostOf(a.website)].map((h) => lastLabels(h));
        if (eh && !known.includes(eh)) add(a, "exampleEndpoint", "warning", "example-host-mismatch", `Example host (${hostOf(a.exampleEndpoint)}) differs from the base URL and website hosts.`);
      }
      if (!a.methods?.includes("GET")) add(a, "exampleEndpoint", "error", "example-method", "An example endpoint is given but GET is not listed in methods.");
    }
  }

  // --- broken references
  const ids = new Set(apis.map((a) => a.id));
  for (const [oldId, target] of Object.entries(ctx.legacyIds ?? {})) {
    if (!ids.has(target)) issues.push({ apiId: oldId, field: "legacyIds", severity: "error", code: "broken-reference", message: `Legacy id "${oldId}" points to "${target}", which is not in the catalog.` });
    if (ids.has(oldId)) issues.push({ apiId: oldId, field: "legacyIds", severity: "error", code: "legacy-id-in-use", message: `"${oldId}" is both a live id and a legacy alias.` });
  }
  for (const c of ctx.categories) if (!used.has(c)) issues.push({ apiId: "(category)", field: "category", severity: "warning", code: "unused-category", message: `Category "${c}" has no APIs.` });
  return issues;
}

export const summarize = (issues: Issue[]) => ({ errors: issues.filter((i) => i.severity === "error").length, warnings: issues.filter((i) => i.severity === "warning").length });

// ---------------------------------------------------------------- contributor submissions

export interface SubmissionForm { name: string; website: string; docs: string; description: string }
export interface SubmissionCheck { ok: boolean; errors: Partial<Record<keyof SubmissionForm, string>>; duplicates: ApiRecord[]; warnings: string[] }

export function findDuplicateCandidates(apis: ApiRecord[], c: Pick<SubmissionForm, "name" | "website" | "docs">): ApiRecord[] {
  const n = normalizeName(c.name); const w = c.website ? normalizeUrlKey(c.website) : ""; const d = c.docs ? normalizeUrlKey(c.docs) : "";
  return apis.filter((a) => (n && normalizeName(a.name) === n) || (w && (normalizeUrlKey(a.website) === w || normalizeUrlKey(a.baseUrl) === w))
    || (d && normalizeUrlKey(a.docs) === d));
}

export function validateSubmission(form: SubmissionForm, apis: ApiRecord[], existing: SubmissionForm[] = []): SubmissionCheck {
  const errors: SubmissionCheck["errors"] = {}; const warnings: string[] = [];
  const name = form.name.trim();
  if (name.length < 2) errors.name = "Enter the API's name."; else if (name.length > 80) errors.name = "Keep the name under 80 characters.";
  for (const [field, label] of [["website", "Website"], ["docs", "Documentation"]] as const) {
    const p = checkUrl(form[field].trim(), `${label} URL`);
    if (p) errors[field] = p.message;
    else if (!validateTargetUrl(form[field].trim()).ok) errors[field] = `${label} URL must point at a public host.`;
    else if (form[field].trim().startsWith("http://")) warnings.push(`${label} URL uses plain http; prefer https.`);
  }
  const d = form.description.trim();
  if (d.length < 20) errors.description = "Describe what the API does in at least 20 characters."; else if (d.length > 500) errors.description = "Keep the description under 500 characters.";
  const duplicates = findDuplicateCandidates(apis, form);
  const n = normalizeName(name);
  if (n && existing.some((e) => normalizeName(e.name) === n || (e.website && normalizeUrlKey(e.website) === normalizeUrlKey(form.website)))) errors.name = errors.name ?? "You already have a draft for this API.";
  return { ok: Object.keys(errors).length === 0 && duplicates.length === 0, errors, duplicates, warnings };
}
