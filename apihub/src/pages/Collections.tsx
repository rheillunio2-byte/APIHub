import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, FolderHeart, Pencil, Plus, Trash2 } from "lucide-react";
import PageHeader from "../components/common/PageHeader";
import BackupPanel from "../components/common/BackupPanel";
import { apis } from "../data/apis";
import { matchesQuery } from "../lib/catalog.ts";
import { brokenIds, createCollection, editCollection, getCollections, getFavorites, removeCollection, saveCollections, saveFavorites, toggleCollectionApi, type Collection } from "../lib/storage.ts";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useToast } from "../components/common/Toast";

const catalogIds = new Set(apis.map((a) => a.id));

export default function Collections() {
  useDocumentTitle("Collections", "Group APIs by project or idea. Collections are stored in this browser.");
  const toast = useToast();
  const [items, setItems] = useState<Collection[]>(getCollections);
  const [active, setActive] = useState(items[0]?.id ?? "");
  const [name, setName] = useState(""); const [description, setDescription] = useState("");
  const [search, setSearch] = useState(""); const [scope, setScope] = useState<"all" | "members">("all");
  const [editing, setEditing] = useState(false); const [editName, setEditName] = useState(""); const [editDesc, setEditDesc] = useState("");
  const [favorites, setFavorites] = useState(getFavorites);
  const current = items.find((x) => x.id === active) ?? items[0];

  const commit = (next: Collection[]) => { setItems(next); saveCollections(next); };
  const create = () => {
    const r = createCollection(items, name, description);
    if (r.error || !r.created) { toast(r.error ?? "Could not create the collection.", "error"); return; }
    commit(r.list); setActive(r.created.id); setName(""); setDescription(""); toast("Collection created", "info");
  };
  const startEdit = () => { if (!current) return; setEditName(current.name); setEditDesc(current.description); setEditing(true); };
  const saveEdit = () => {
    if (!current) return;
    const r = editCollection(items, current.id, { name: editName, description: editDesc });
    if (r.error) { toast(r.error, "error"); return; }
    commit(r.list); setEditing(false); toast("Collection updated", "info");
  };
  const del = () => {
    if (!current || !window.confirm(`Delete the collection "${current.name}" (${current.apiIds.length} APIs)? The APIs themselves are not deleted. This cannot be undone, but you can restore from a backup file.`)) return;
    const n = removeCollection(items, current.id); commit(n); setActive(n[0]?.id ?? ""); setEditing(false);
  };

  const visible = useMemo(() => apis.filter((a) => matchesQuery(a, search) && (scope === "all" || current?.apiIds.includes(a.id))), [search, scope, current]);
  const broken = current ? brokenIds(current.apiIds, catalogIds) : [];

  return (
    <div className="page">
      <PageHeader eyebrow="ORGANIZE YOUR STACK" title="My Collections" description="Group useful APIs by project, idea or workflow." />
      <div className="collection-layout">
        <section className="content-panel" aria-label="Your collections">
          <div className="panel-heading"><h2>Collections</h2><span className="pill">{items.length}</span></div>
          <div className="collection-list">{items.map((c) => <button key={c.id} className={current?.id === c.id ? "collection-item active" : "collection-item"} aria-current={current?.id === c.id} onClick={() => { setActive(c.id); setEditing(false); }}><FolderHeart size={17} aria-hidden="true" /><span>{c.name}<small>{c.apiIds.length} API{c.apiIds.length === 1 ? "" : "s"}</small></span></button>)}</div>
          <form className="create-collection" onSubmit={(e) => { e.preventDefault(); create(); }}>
            <input aria-label="New collection name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="New collection name" />
            <input aria-label="New collection description" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} placeholder="Short description (optional)" />
            <button className="btn-primary" type="submit"><Plus size={15} aria-hidden="true" /> Create collection</button>
          </form>
        </section>
        <section className="content-panel" aria-live="polite">{current ? <>
          <div className="panel-heading">
            {editing ? (
              <form className="edit-form" onSubmit={(e) => { e.preventDefault(); saveEdit(); }}>
                <input aria-label="Collection name" value={editName} maxLength={80} onChange={(e) => setEditName(e.target.value)} autoFocus />
                <input aria-label="Collection description" value={editDesc} maxLength={300} onChange={(e) => setEditDesc(e.target.value)} placeholder="Description" />
                <div className="response-actions"><button className="btn-primary" type="submit">Save</button><button type="button" className="quiet-button" onClick={() => setEditing(false)}>Cancel</button></div>
              </form>
            ) : <div><div className="eyebrow">COLLECTION</div><h2>{current.name}</h2><p>{current.description || "No description yet."}</p></div>}
            {!editing && <div className="response-actions"><button className="quiet-button" onClick={startEdit}><Pencil size={14} aria-hidden="true" /> Edit</button><button className="quiet-button danger" onClick={del}><Trash2 size={14} aria-hidden="true" /> Delete</button></div>}
          </div>
          {broken.length > 0 && <div className="notice-inline" role="alert"><AlertTriangle size={15} aria-hidden="true" /> {broken.length} saved API{broken.length === 1 ? " is" : "s are"} no longer in the catalog ({broken.join(", ")}).
            <button className="quiet-button" onClick={() => commit(items.map((c) => (c.id === current.id ? { ...c, apiIds: c.apiIds.filter((x) => catalogIds.has(x)) } : c)))}>Remove them</button></div>}
          <div className="collection-tools">
            <div className="search-field"><input type="search" aria-label="Search APIs" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search APIs to add or remove…" /></div>
            <div className="lang-row" role="group" aria-label="Show"><button className={scope === "all" ? "chip active" : "chip"} aria-pressed={scope === "all"} onClick={() => setScope("all")}>All APIs</button><button className={scope === "members" ? "chip active" : "chip"} aria-pressed={scope === "members"} onClick={() => setScope("members")}>In this collection ({current.apiIds.length})</button></div>
          </div>
          <div className="collection-api-list">
            {visible.map((a) => { const inside = current.apiIds.includes(a.id); return (
              <div className="collection-api" key={a.id}><div><Link to={`/api/${a.id}`}><strong>{a.name}</strong></Link><small>{a.category} · {a.pricing}</small></div>
                <button className="quiet-button" aria-pressed={inside} aria-label={`${inside ? "Remove" : "Add"} ${a.name} ${inside ? "from" : "to"} ${current.name}`} onClick={() => commit(toggleCollectionApi(items, current.id, a.id))}>{inside ? "Remove" : "Add API"}</button></div>); })}
            {!visible.length && <div className="empty-state compact"><h3>{scope === "members" && !search.trim() ? "This collection is empty" : "No APIs match"}</h3><p>{scope === "members" && !search.trim() ? "Switch to “All APIs” to add some." : "Try a different search."}</p></div>}
          </div></> : <div className="empty-state"><h3>Create a collection</h3><p>Group APIs together for your next project.</p></div>}
        </section>
      </div>
      <BackupPanel favorites={favorites} collections={items} onRestore={(f, c) => { setFavorites(f); saveFavorites(f); commit(c); setActive((a) => (c.some((x) => x.id === a) ? a : c[0]?.id ?? "")); }} />
    </div>
  );
}
