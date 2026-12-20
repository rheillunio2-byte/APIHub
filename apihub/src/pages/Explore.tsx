import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { GitCompare, Search, SlidersHorizontal, X } from "lucide-react";
import PageHeader from "../components/common/PageHeader";
import ApiCard from "../components/common/ApiCard";
import { apis, categories } from "../data/apis";
import { applyFilters, ALL_CATEGORIES, DEFAULT_FILTERS, filtersToParams, paginate, parseFilters, SORT_OPTIONS, sortApis, type Filters } from "../lib/catalog.ts";
import { getFavorites, saveFavorites } from "../lib/storage";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useToast } from "../components/common/Toast";
import { MAX_COMPARE } from "../lib/compare.ts";

const PRICING = ["All pricing", "Free", "Freemium", "Paid", "Free trial"];
const AUTH = ["All auth", "No key", "API key", "OAuth", "Other"];

export default function Explore() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => parseFilters(params), [params]);
  const [favorites, setFavorites] = useState(getFavorites);
  const [compare, setCompare] = useState<string[]>([]);
  const toast = useToast();
  useDocumentTitle(
    filters.category !== ALL_CATEGORIES ? `${filters.category} APIs` : "Explore APIs",
    "Search and filter a catalog of public APIs by category, authentication, pricing, HTTPS and CORS support.",
  );

  // Filters live in the URL, so every search is shareable and the back button works.
  const update = (patch: Partial<Filters>) => setParams(filtersToParams({ ...filters, page: 1, ...patch }), { replace: true });
  const clear = () => { setQuery(""); setParams({}, { replace: true }); };

  // The text box is local state, pushed to the URL after a short pause, so typing stays instant on any catalog size.
  const [query, setQuery] = useState(filters.q);
  useEffect(() => { setQuery(filters.q); }, [filters.q]);
  useEffect(() => {
    if (query === filters.q) return;
    const t = window.setTimeout(() => update({ q: query }), 180);
    return () => window.clearTimeout(t);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => sortApis(applyFilters(apis, filters), filters.sort, apis, filters.q), [filters]);
  const view = paginate(filtered, filters.page);
  const hasFilters = filtersToParams({ ...filters, sort: DEFAULT_FILTERS.sort, page: 1 }).toString() !== "";

  const toggleFavorite = useCallback((id: string) => {
    setFavorites((cur) => {
      const had = cur.includes(id);
      const next = had ? cur.filter((x) => x !== id) : [...cur, id];
      saveFavorites(next); toast(had ? "Removed from favorites" : "Saved to favorites", "info");
      return next;
    });
  }, [toast]);
  const toggleCompare = (id: string) => setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length < MAX_COMPARE ? [...c, id] : c));

  return (
    <div className="page">
      <PageHeader eyebrow="API DIRECTORY" title="Explore APIs" description="Search, filter and evaluate APIs for your next build." />
      <div className="explore-toolbar">
        <div className="search-field">
          <Search size={17} aria-hidden="true" />
          <input type="search" aria-label="Search APIs" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, description, provider, category, auth or pricing…" />
        </div>
        <div className="result-count" role="status" aria-live="polite">{filtered.length} {filtered.length === 1 ? "API" : "APIs"} found{hasFilters ? " (filtered)" : ""}</div>
      </div>
      <div className="filter-panel">
        <div className="filter-title"><SlidersHorizontal size={15} aria-hidden="true" /> FILTERS {hasFilters && <button onClick={clear}>Clear all <X size={13} aria-hidden="true" /></button>}</div>
        <div className="filter-controls">
          <label>Category<select value={filters.category} onChange={(e) => update({ category: e.target.value })}><option>{ALL_CATEGORIES}</option>{categories.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label>Pricing<select value={filters.pricing} onChange={(e) => update({ pricing: e.target.value })}>{PRICING.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>Authentication<select value={filters.auth} onChange={(e) => update({ auth: e.target.value })}>{AUTH.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>HTTPS<select value={filters.https} onChange={(e) => update({ https: e.target.value })}><option>Any</option><option>Yes</option><option>No</option></select></label>
          <label>CORS<select value={filters.cors} onChange={(e) => update({ cors: e.target.value })}>{["Any", "Yes", "No", "Unknown"].map((x) => <option key={x}>{x}</option>)}</select></label>
          <label>Catalog review<select value={filters.verification} onChange={(e) => update({ verification: e.target.value })}><option>Any</option><option>Verified</option><option>Not verified</option></select></label>
          <label>Example endpoint<select value={filters.example} onChange={(e) => update({ example: e.target.value })}><option>Any</option><option>Yes</option></select></label>
          <label>Sort by<select value={filters.sort} onChange={(e) => update({ sort: e.target.value as Filters["sort"] })}>{SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
        </div>
      </div>

      {compare.length > 0 && (
        <div className="notice-inline" role="status">
          <GitCompare size={15} aria-hidden="true" /> {compare.length} selected for comparison.
          <Link className="text-link" to={`/compare?ids=${compare.join(",")}`}>Compare now</Link>
          <button className="quiet-button" onClick={() => setCompare([])}>Clear</button>
        </div>
      )}

      {view.items.length ? (
        <>
          <div className="api-grid">
            {view.items.map((a) => (
              <div key={a.id}>
                <ApiCard api={a} favorite={favorites.includes(a.id)} onFavorite={toggleFavorite} />
                <label className="check muted-small"><input type="checkbox" checked={compare.includes(a.id)} onChange={() => toggleCompare(a.id)} disabled={!compare.includes(a.id) && compare.length >= MAX_COMPARE} /> Add {a.name} to compare</label>
              </div>
            ))}
          </div>
          <div className="load-more">
            <span className="muted-small">Showing {view.items.length} of {view.total}</span>
            {view.hasMore && <button className="btn-secondary" onClick={() => update({ page: view.page + 1 })}>Load more</button>}
          </div>
        </>
      ) : (
        <div className="empty-state"><Search size={28} aria-hidden="true" /><h3>No APIs match those filters</h3><p>{filters.q ? <>Nothing matched “{filters.q}” with the current filters. </> : null}Try a different search or clear some filters.</p><button className="btn-secondary" onClick={clear}>Clear filters</button></div>
      )}
    </div>
  );
}
