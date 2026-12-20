// Local persistence for favorites and collections. Everything read back from localStorage is
// treated as untrusted and sanitised, so corrupted or hand-edited data can never crash a page.
import { LEGACY_IDS } from "../data/legacyIds.ts";

export interface Collection { id: string; name: string; description: string; apiIds: string[]; }

const uniqueIds = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string").map((x) => LEGACY_IDS[x] ?? x))] : [];

export const defaultCollections = (): Collection[] => [{ id: "starter", name: "My Starter Stack", description: "APIs I want to explore.", apiIds: [] }];

export const parseFavorites = (raw: unknown): string[] => uniqueIds(raw);

export function parseCollections(raw: unknown): Collection[] {
  if (!Array.isArray(raw)) return defaultCollections();
  const out = raw.flatMap((c): Collection[] => {
    if (!c || typeof c !== "object") return [];
    const o = c as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.name !== "string" || !o.name.trim()) return [];
    return [{ id: o.id, name: o.name.trim().slice(0, 80), description: typeof o.description === "string" ? o.description.slice(0, 300) : "", apiIds: uniqueIds(o.apiIds) }];
  });
  return out.length ? out : defaultCollections();
}

const read = (key: string): unknown => {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch { return null; }
};
const write = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: keep working in memory */ }
};

export const getFavorites = () => parseFavorites(read("apihub:favorites"));
export const saveFavorites = (items: string[]) => write("apihub:favorites", items);
export const getCollections = () => parseCollections(read("apihub:collections"));
export const saveCollections = (items: Collection[]) => write("apihub:collections", items);

export const getHistoryRaw = () => read("apihub:history");
export const saveHistoryRaw = (items: unknown) => write("apihub:history", items);

// ---------------------------------------------------------------- collection operations (pure)

function newCollectionId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
const clampName = (v: string) => v.trim().slice(0, 80);
const clampDesc = (v: string) => v.trim().slice(0, 300);

export function createCollection(list: Collection[], name: string, description = "", id?: string): { list: Collection[]; created?: Collection; error?: string } {
  const n = clampName(name);
  const newId = id ?? newCollectionId();
  if (!n) return { list, error: "Enter a collection name." };
  if (list.some((c) => c.name.toLowerCase() === n.toLowerCase())) return { list, error: "A collection with that name already exists." };
  const created = { id: newId, name: n, description: clampDesc(description), apiIds: [] };
  return { list: [...list, created], created };
}

export function editCollection(list: Collection[], id: string, patch: { name?: string; description?: string }): { list: Collection[]; error?: string } {
  const target = list.find((c) => c.id === id);
  if (!target) return { list, error: "Collection not found." };
  const name = patch.name === undefined ? target.name : clampName(patch.name);
  if (!name) return { list, error: "A collection needs a name." };
  if (list.some((c) => c.id !== id && c.name.toLowerCase() === name.toLowerCase())) return { list, error: "A collection with that name already exists." };
  return { list: list.map((c) => (c.id === id ? { ...c, name, description: patch.description === undefined ? c.description : clampDesc(patch.description) } : c)) };
}

export const toggleCollectionApi = (list: Collection[], id: string, apiId: string): Collection[] =>
  list.map((c) => (c.id === id ? { ...c, apiIds: c.apiIds.includes(apiId) ? c.apiIds.filter((x) => x !== apiId) : [...c.apiIds, apiId] } : c));

export const removeCollection = (list: Collection[], id: string): Collection[] => list.filter((c) => c.id !== id);

/** Ids that no longer exist in the catalog (e.g. an API was removed). They are surfaced, never silently dropped. */
export const brokenIds = (ids: string[], catalogIds: Set<string>) => ids.filter((x) => !catalogIds.has(x));

// ---------------------------------------------------------------- backup / restore (recovery for local-only data)

export const BACKUP_VERSION = 1;
const MAX_BACKUP_CHARS = 1_000_000;

export function exportBackup(favorites: string[], collections: Collection[], now = new Date()): string {
  return JSON.stringify({ app: "apihub", version: BACKUP_VERSION, exportedAt: now.toISOString(), favorites, collections }, null, 2);
}

export function parseBackup(text: string): { ok: true; favorites: string[]; collections: Collection[] } | { ok: false; error: string } {
  if (text.length > MAX_BACKUP_CHARS) return { ok: false, error: "That file is too large to be an APIHub backup." };
  let v: unknown;
  try { v = JSON.parse(text); } catch { return { ok: false, error: "That file is not valid JSON." }; }
  if (!v || typeof v !== "object" || (v as Record<string, unknown>).app !== "apihub") return { ok: false, error: "That is not an APIHub backup file." };
  const o = v as Record<string, unknown>;
  if (o.version !== BACKUP_VERSION) return { ok: false, error: `Unsupported backup version: ${String(o.version)}.` };
  // Backups are untrusted input: run them through the same sanitising parsers as localStorage.
  return { ok: true, favorites: parseFavorites(o.favorites), collections: parseCollections(o.collections) };
}

/** Restore merges rather than overwrites, so importing can never destroy what is already saved. */
export function mergeBackup(current: { favorites: string[]; collections: Collection[] }, incoming: { favorites: string[]; collections: Collection[] }) {
  const favorites = [...new Set([...current.favorites, ...incoming.favorites])];
  const collections = [...current.collections];
  for (const c of incoming.collections) {
    const same = collections.find((x) => x.id === c.id || x.name.toLowerCase() === c.name.toLowerCase());
    if (same) same.apiIds = [...new Set([...same.apiIds, ...c.apiIds])];
    else collections.push({ ...c });
  }
  return { favorites, collections: collections.map((c) => ({ ...c })) };
}

// ---------------------------------------------------------------- API checks (per browser)

export const getChecksRaw = () => read("apihub:checks");
export const saveChecksRaw = (items: unknown) => write("apihub:checks", items);

// ---------------------------------------------------------------- submission drafts (per browser)

export interface SubmissionDraft { id: string; name: string; website: string; docs: string; description: string; createdAt: string }
export function parseDrafts(raw: unknown): SubmissionDraft[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((d): SubmissionDraft[] => {
    if (!d || typeof d !== "object") return [];
    const o = d as Record<string, unknown>;
    if (typeof o.name !== "string" || typeof o.website !== "string" || typeof o.docs !== "string" || typeof o.description !== "string") return [];
    return [{ id: typeof o.id === "string" ? o.id : `${o.name}-${o.website}`, name: o.name.slice(0, 80), website: o.website.slice(0, 2048), docs: o.docs.slice(0, 2048), description: o.description.slice(0, 500), createdAt: typeof o.createdAt === "string" ? o.createdAt : "" }];
  }).slice(0, 50);
}
export const getDraftsRaw = () => read("apihub:submissions");
export const saveDraftsRaw = (items: unknown) => write("apihub:submissions", items);
