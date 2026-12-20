import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import PageHeader from "../components/common/PageHeader";
import { useCopy, useToast } from "../components/common/Toast";
import { apis, categories } from "../data/apis";
import { LEGACY_IDS } from "../data/legacyIds";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { summarize, validateCatalog, validateSubmission, type SubmissionForm } from "../lib/catalogQuality.ts";
import { getDraftsRaw, parseDrafts, saveDraftsRaw, type SubmissionDraft } from "../lib/storage.ts";

const REPO = "https://github.com/rheillunio2-byte/APIHub";
const EMPTY: SubmissionForm = { name: "", website: "", docs: "", description: "" };
const issueUrl = (d: SubmissionForm) => `${REPO}/issues/new?${new URLSearchParams({ template: "api-submission.yml", title: `Add API: ${d.name}`, name: d.name, website: d.website, docs: d.docs, description: d.description })}`;

export default function Admin() {
  useDocumentTitle("Submissions & catalog quality", "Suggest an API for the catalog and review catalog data-quality problems.");
  const toast = useToast(); const copy = useCopy();
  const [drafts, setDrafts] = useState<SubmissionDraft[]>(() => parseDrafts(getDraftsRaw()));
  const [form, setForm] = useState<SubmissionForm>(EMPTY);
  const [submitted, setSubmitted] = useState(false);
  const [severity, setSeverity] = useState<"error" | "warning" | "all">("all");

  const issues = useMemo(() => validateCatalog(apis, { categories, legacyIds: LEGACY_IDS }), []);
  const counts = summarize(issues);
  const shownIssues = issues.filter((i) => severity === "all" || i.severity === severity);
  const check = useMemo(() => validateSubmission(form, apis, drafts), [form, drafts]);
  const err = (f: keyof SubmissionForm) => (submitted ? check.errors[f] : undefined);

  const persist = (next: SubmissionDraft[]) => { setDrafts(next); saveDraftsRaw(next); };
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); setSubmitted(true);
    if (!check.ok) { toast(check.duplicates.length ? "This API already appears to be in the catalog." : "Fix the highlighted fields first.", "error"); return; }
    persist([...drafts, { ...form, name: form.name.trim(), website: form.website.trim(), docs: form.docs.trim(), description: form.description.trim(), id: crypto.randomUUID(), createdAt: new Date().toISOString() }]);
    setForm(EMPTY); setSubmitted(false); toast("Draft saved in this browser. Open the GitHub issue to send it to the maintainers.", "info");
  };

  return (
    <div className="page">
      <PageHeader eyebrow="CONTRIBUTE" title="Submissions & Catalog Quality" description="Suggest an API for the catalog, and see data-quality problems in the current records." />
      <div className="admin-metrics">
        <div><span>Catalog APIs</span><strong>{apis.length}</strong></div><div><span>Categories</span><strong>{categories.length}</strong></div>
        <div><span>Verified by APIHub</span><strong>{apis.filter((a) => a.verification === "Verified").length}</strong></div><div><span>Local drafts</span><strong>{drafts.length}</strong></div>
      </div>

      <div className="admin-layout">
        <section className="content-panel" aria-labelledby="sub-h">
          <div className="eyebrow">SUGGEST AN API</div><h2 id="sub-h">Prepare a submission</h2>
          <p className="muted-small">APIHub has no public write access to the catalog. Your suggestion is checked here, kept as a draft in this browser, and sent to the maintainers as a GitHub issue. Only reviewed pull requests change the catalog.</p>
          <form className="stack-form" onSubmit={submit} noValidate>
            <label>API name<input value={form.name} maxLength={80} aria-invalid={!!err("name")} onChange={(e) => setForm({ ...form, name: e.target.value })} />{err("name") && <span className="field-error" role="alert">{err("name")}</span>}</label>
            <label>Official website<input type="url" value={form.website} aria-invalid={!!err("website")} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="https://" />{err("website") && <span className="field-error" role="alert">{err("website")}</span>}</label>
            <label>Documentation URL<input type="url" value={form.docs} aria-invalid={!!err("docs")} onChange={(e) => setForm({ ...form, docs: e.target.value })} placeholder="https://" />{err("docs") && <span className="field-error" role="alert">{err("docs")}</span>}</label>
            <label>Description <span className="muted-small">{form.description.trim().length}/500</span><textarea rows={3} value={form.description} maxLength={500} aria-invalid={!!err("description")} onChange={(e) => setForm({ ...form, description: e.target.value })} />{err("description") && <span className="field-error" role="alert">{err("description")}</span>}</label>
            {check.duplicates.length > 0 && (form.name || form.website || form.docs) && (
              <div className="notice-inline" role="alert"><AlertTriangle size={15} aria-hidden="true" /> Possible duplicate in the catalog: {check.duplicates.map((d, i) => <span key={d.id}>{i ? ", " : ""}<Link to={`/api/${d.id}`}>{d.name}</Link></span>)}. Suggest an edit to the existing record instead.</div>)}
            {check.warnings.map((w) => <div className="notice-inline" key={w}>{w}</div>)}
            <button className="btn-primary" type="submit"><Plus size={15} aria-hidden="true" /> Save draft</button>
          </form>
        </section>

        <section className="content-panel" aria-labelledby="q-h">
          <div className="panel-heading"><div><div className="eyebrow">YOUR DRAFTS</div><h2 id="q-h">Local submissions</h2></div><ShieldCheck size={19} aria-hidden="true" /></div>
          {drafts.length ? drafts.map((s) => (
            <div className="submission-row" key={s.id}>
              <div><strong>{s.name}</strong><small>{s.website}</small></div><span className="pill">Draft (not sent)</span>
              <div className="response-actions">
                <a className="quiet-button" href={issueUrl(s)} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} aria-hidden="true" /> Open GitHub issue</a>
                <button className="quiet-button" onClick={() => copy(JSON.stringify({ name: s.name, website: s.website, docs: s.docs, description: s.description }, null, 2), "Submission copied")}>Copy</button>
                <button className="icon-button" aria-label={`Delete draft ${s.name}`} onClick={() => persist(drafts.filter((d) => d.id !== s.id))}><Trash2 size={14} aria-hidden="true" /></button>
              </div>
            </div>)) : <div className="empty-state compact"><h3>No drafts</h3><p>Prepared submissions appear here, stored only in this browser.</p></div>}
        </section>
      </div>

      <section className="content-panel quality" aria-labelledby="cq-h">
        <div className="panel-heading"><div><div className="eyebrow">CATALOG QUALITY</div><h2 id="cq-h">Data-quality report</h2></div>
          <div className="lang-row" role="group" aria-label="Filter issues">
            {(["all", "error", "warning"] as const).map((s) => <button key={s} className={severity === s ? "chip active" : "chip"} aria-pressed={severity === s} onClick={() => setSeverity(s)}>{s === "all" ? `All (${issues.length})` : s === "error" ? `Errors (${counts.errors})` : `Warnings (${counts.warnings})`}</button>)}
          </div></div>
        <p className="muted-small">Computed live from the catalog source by the same checks as <code>npm run validate:catalog</code>: duplicates, malformed or unsupported URLs, missing docs, inconsistent categories, invalid example requests and broken references. It reports problems; it never changes data.</p>
        {counts.errors === 0 && <div className="notice-inline"><CheckCircle2 size={15} aria-hidden="true" /> No blocking errors in the {apis.length} records. Warnings are suggestions for maintainers.</div>}
        <ul className="issue-list">
          {shownIssues.map((i, n) => (
            <li key={`${i.apiId}-${i.code}-${n}`} className={`issue issue-${i.severity}`}>
              <span className={i.severity === "error" ? "pill status-unavailable" : "pill pill-warn"}>{i.severity}</span>
              <div><strong>{apis.some((a) => a.id === i.apiId) ? <Link to={`/api/${i.apiId}`}>{i.apiId}</Link> : i.apiId}</strong> <code>{i.field}</code> <small>[{i.code}]</small><p>{i.message}</p></div>
            </li>))}
          {!shownIssues.length && <li className="muted-small">Nothing to show for this filter.</li>}
        </ul>
      </section>

      <div className="notice-panel wide-notice"><strong>Who can change the catalog?</strong>
        <p>This page is not an admin console and cannot approve or edit anything. When APIHub is connected to Supabase, catalog writes and submission reviews are restricted to users whose <code>profiles.role</code> is <code>admin</code> by Row Level Security (see <code>supabase/migrations</code>), and every admin change is written to an audit log. Browser code never holds a service-role key.</p></div>
    </div>
  );
}
