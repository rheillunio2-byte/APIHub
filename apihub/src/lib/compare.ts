// Side-by-side comparison model. Every value is read from the catalog record; nothing is estimated.
import type { ApiRecord } from "../types/index.ts";
import { catalogVerification } from "./verification.ts";

export const MAX_COMPARE = 4;
export type RowKind = "text" | "url" | "code";
export interface CompareRow {
  key: string; label: string; kind: RowKind;
  /** null = the catalog has no (real) value for this API. */
  values: (string | null)[];
  /** True when at least two APIs differ on this row, or some have a value and others don't. Only meaningful for "text" rows. */
  differs: boolean;
}

const GENERIC_RATE_LIMIT = /^check provider documentation/i;
const nonEmpty = (v: string | undefined | null) => (v && v.trim() ? v.trim() : null);

const FIELDS: Array<[string, string, RowKind, (a: ApiRecord, now: Date) => string | null]> = [
  ["category", "Category", "text", (a) => nonEmpty(a.category)],
  ["provider", "Provider", "text", (a) => nonEmpty(a.provider)],
  ["auth", "Authentication", "text", (a) => nonEmpty(a.auth)],
  ["pricing", "Pricing model", "text", (a) => nonEmpty(a.pricing)],
  ["https", "HTTPS", "text", (a) => (a.https ? "Yes" : "Not confirmed")],
  ["cors", "CORS", "text", (a) => (a.cors === "Unknown" ? null : a.cors)],
  ["methods", "HTTP methods", "text", (a) => (a.methods?.length ? a.methods.join(", ") : null)],
  ["format", "Response format", "text", (a) => nonEmpty(a.responseFormat)],
  ["rate", "Rate limits", "text", (a) => (a.rateLimit && !GENERIC_RATE_LIMIT.test(a.rateLimit) ? a.rateLimit : null)],
  ["baseUrl", "Base URL", "code", (a) => nonEmpty(a.baseUrl)],
  ["example", "Example endpoint", "code", (a) => nonEmpty(a.exampleEndpoint)],
  ["docs", "Documentation", "url", (a) => nonEmpty(a.docs)],
  ["website", "Website", "url", (a) => nonEmpty(a.website)],
  ["review", "Catalog review", "text", (a) => nonEmpty(a.verification)],
  ["verified", "Last verified", "text", (a, now) => { const v = catalogVerification(a.lastVerified, now); return v.state === "never" || v.state === "invalid" ? null : v.label; }],
];

export function buildComparison(apis: ApiRecord[], now = new Date()): CompareRow[] {
  return FIELDS.map(([key, label, kind, get]) => {
    const values = apis.map((a) => get(a, now));
    const distinct = new Set(values.map((v) => v ?? "\u0000missing"));
    return { key, label, kind, values, differs: apis.length > 1 && distinct.size > 1 };
  });
}

/** Add an API to the selection without duplicates or exceeding the limit. */
export function addToSelection(ids: string[], id: string, max = MAX_COMPARE): { ids: string[]; added: boolean; reason?: "duplicate" | "full" } {
  if (ids.includes(id)) return { ids, added: false, reason: "duplicate" };
  if (ids.length >= max) return { ids, added: false, reason: "full" };
  return { ids: [...ids, id], added: true };
}

/** Swap one compared API for another, keeping its position. A replacement already selected is rejected. */
export function replaceInSelection(ids: string[], oldId: string, newId: string): string[] {
  if (!ids.includes(oldId) || (newId !== oldId && ids.includes(newId))) return ids;
  return ids.map((x) => (x === oldId ? newId : x));
}
