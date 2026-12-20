import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ExternalLink, Plus, X } from "lucide-react";
import PageHeader from "../components/common/PageHeader";
import { apis, resolveApiId } from "../data/apis";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { addToSelection, buildComparison, MAX_COMPARE, replaceInSelection, type CompareRow } from "../lib/compare.ts";
import type { ApiRecord } from "../types";

const byName = [...apis].sort((a, b) => a.name.localeCompare(b.name));

function Cell({ row, value }: { row: CompareRow; value: string | null }) {
  if (value == null) return <span className="missing">Not recorded</span>;
  if (row.kind === "url") return <a className="resource-link inline" href={value} target="_blank" rel="noreferrer noopener">Open <ExternalLink size={12} aria-hidden="true" /><span className="sr-only"> {row.label}</span></a>;
  if (row.kind === "code") return <code>{value}</code>;
  return <>{value}</>;
}

export default function Compare() {
  useDocumentTitle("Compare APIs", "Compare public APIs side by side: authentication, pricing model, HTTPS, CORS, documentation and verification status.");
  const [params, setParams] = useSearchParams();
  const [onlyDiffs, setOnlyDiffs] = useState(false);
  const selected = useMemo(() => {
    const ids = (params.get("ids") ?? "").split(",").map((s) => resolveApiId(s.trim())).filter(Boolean) as string[];
    return [...new Set(ids)].slice(0, MAX_COMPARE).map((id) => apis.find((a) => a.id === id)).filter((a): a is ApiRecord => !!a);
  }, [params]);
  const ids = selected.map((s) => s.id);
  const setIds = (next: string[]) => setParams(next.length ? { ids: next.join(",") } : {}, { replace: true });
  const rows = useMemo(() => buildComparison(selected), [selected]);
  const shown = onlyDiffs ? rows.filter((r) => r.differs && r.kind === "text") : rows;
  const options = byName.filter((a) => !ids.includes(a.id));

  return (
    <div className="page">
      <PageHeader eyebrow="DECIDE FASTER" title="Compare APIs" description={`Put up to ${MAX_COMPARE} APIs side by side. Values come straight from the catalog – no benchmarks, uptime or pricing figures are invented.`} />
      <div className="compare-picker content-panel">
        <label>Add an API
          <select value="" disabled={ids.length >= MAX_COMPARE} onChange={(e) => { if (e.target.value) setIds(addToSelection(ids, e.target.value).ids); }}>
            <option value="">{ids.length >= MAX_COMPARE ? `Maximum of ${MAX_COMPARE} reached: remove or replace one` : "Choose an API…"}</option>
            {options.map((a) => <option key={a.id} value={a.id}>{a.name} — {a.category}</option>)}
          </select></label>
        <label className="check"><input type="checkbox" checked={onlyDiffs} onChange={(e) => setOnlyDiffs(e.target.checked)} /> Show only differences</label>
        <span className="muted-small">{ids.length} of {MAX_COMPARE} selected</span>
        {ids.length > 0 && <button className="quiet-button" onClick={() => setIds([])}>Clear all</button>}
      </div>
      {selected.length < 2 ? (
        <div className="empty-state"><Plus size={28} aria-hidden="true" /><h3>{selected.length ? "Add one more API to compare" : "Pick APIs to compare"}</h3><p>Choose at least two APIs above, or open <Link to="/explore">Explore</Link> and compare from an API's page.</p></div>
      ) : (
        <div className="table-scroll content-panel" tabIndex={0} role="region" aria-label="Comparison table, scrolls horizontally on small screens">
          <table className="compare-table">
            <caption className="sr-only">Comparison of {selected.map((a) => a.name).join(", ")}</caption>
            <thead><tr><th scope="col"><span className="sr-only">Attribute</span></th>{selected.map((a) => (
              <th scope="col" key={a.id}>
                <div className="compare-head"><Link to={`/api/${a.id}`}>{a.name}</Link>
                  <button className="icon-button" aria-label={`Remove ${a.name} from comparison`} onClick={() => setIds(ids.filter((x) => x !== a.id))}><X size={14} aria-hidden="true" /></button></div>
                <select aria-label={`Replace ${a.name} with another API`} value="" onChange={(e) => { if (e.target.value) setIds(replaceInSelection(ids, a.id, e.target.value)); }}>
                  <option value="">Replace…</option>{options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
              </th>))}</tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className={r.differs && r.kind === "text" ? "differs" : undefined}>
                  <th scope="row">{r.label}{r.differs && r.kind === "text" && <span className="diff-flag"> differs</span>}</th>
                  {r.values.map((v, i) => <td key={selected[i].id}><Cell row={r} value={v} /></td>)}
                </tr>))}
              {!shown.length && <tr><td colSpan={selected.length + 1} className="muted-small">These APIs have identical catalog values for every comparable field.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted-small">“Not recorded” means the catalog has no real value yet (it is never filled in with a guess). “Catalog review” and “Last verified” describe APIHub's own records, not live provider status. Confirm pricing, limits and terms with each provider.</p>
    </div>
  );
}
