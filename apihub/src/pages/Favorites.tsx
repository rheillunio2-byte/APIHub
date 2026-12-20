import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { Heart, Search } from "lucide-react";
import PageHeader from "../components/common/PageHeader";
import ApiCard from "../components/common/ApiCard";
import BackupPanel from "../components/common/BackupPanel";
import { apis } from "../data/apis";
import { matchesQuery } from "../lib/catalog.ts";
import { brokenIds, getCollections, getFavorites, saveCollections, saveFavorites } from "../lib/storage";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useToast } from "../components/common/Toast";

const catalogIds = new Set(apis.map((a) => a.id));

export default function Favorites() {
  useDocumentTitle("Favorites", "Your saved APIs, stored in this browser.");
  const [ids, setIds] = useState(getFavorites);
  const [collections, setCollections] = useState(getCollections);
  const [q, setQ] = useState("");
  const toast = useToast();
  const saved = apis.filter((a) => ids.includes(a.id));
  const items = saved.filter((a) => matchesQuery(a, q));
  const broken = brokenIds(ids, catalogIds);
  const remove = useCallback((id: string) => { setIds((cur) => { const next = cur.filter((x) => x !== id); saveFavorites(next); return next; }); toast("Removed from favorites", "info"); }, [toast]);

  return (
    <div className="page">
      <PageHeader eyebrow="YOUR WORKSPACE" title="Favorites" description="A quick-access list of the APIs you've saved. Stored in this browser only: not synced to an account." />
      {saved.length > 0 && (
        <div className="explore-toolbar">
          <div className="search-field"><Search size={17} aria-hidden="true" /><input type="search" aria-label="Search saved APIs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search saved APIs…" /></div>
          <div className="result-count" role="status">{items.length} of {saved.length} saved</div>
        </div>
      )}
      {broken.length > 0 && <div className="notice-inline" role="alert">{broken.length} saved item{broken.length === 1 ? " is" : "s are"} no longer in the catalog ({broken.join(", ")}). <button className="quiet-button" onClick={() => { const n = ids.filter((x) => catalogIds.has(x)); setIds(n); saveFavorites(n); }}>Remove</button></div>}
      {items.length ? (
        <div className="api-grid">{items.map((a) => <ApiCard key={a.id} api={a} favorite onFavorite={remove} />)}</div>
      ) : (
        <div className="empty-state">
          <Heart size={28} aria-hidden="true" />
          <h3>{saved.length ? "No saved APIs match your search" : "No favorites yet"}</h3>
          <p>{saved.length ? "Try a different search term." : "Tap the heart on any API to keep it here."}</p>
          {!saved.length && <Link className="btn-primary" to="/explore">Browse APIs</Link>}
        </div>
      )}
      <BackupPanel favorites={ids} collections={collections} onRestore={(f, c) => { setIds(f); saveFavorites(f); setCollections(c); saveCollections(c); }} />
    </div>
  );
}
