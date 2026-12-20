import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Copy, Download, Plus, RotateCcw, X } from "lucide-react";
import PageHeader from "../components/common/PageHeader";
import { apis } from "../data/apis";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useCopy } from "../components/common/Toast";
import { FILE_EXTENSION, generateSnippet, LANGUAGES, type Language } from "../lib/codegen.ts";
import type { QueryParam } from "../lib/query.ts";

type AuthKind = "none" | "bearer" | "header";

export default function CodeGenerator() {
  useDocumentTitle("Code Generator", "Generate JavaScript, TypeScript, Axios, Python, PHP, cURL and React request snippets for any API in the catalog.");
  const [search] = useSearchParams();
  const copy = useCopy();
  const initial = apis.find((a) => a.id === search.get("api")) ?? apis.find((a) => a.id === "jsonplaceholder") ?? apis[0];
  const [apiId, setApiId] = useState(initial.id);
  const api = apis.find((a) => a.id === apiId) ?? initial;
  const [language, setLanguage] = useState<Language>("JavaScript");
  const [method, setMethod] = useState("GET");
  const [endpoint, setEndpoint] = useState(initial.exampleEndpoint || initial.baseUrl);
  const [body, setBody] = useState('{\n  "name": "example"\n}');
  const [params, setParams] = useState<QueryParam[]>([]);
  const [auth, setAuth] = useState<AuthKind>(initial.auth === "No key" ? "none" : "header");
  const [headerName, setHeaderName] = useState("X-API-Key");
  const [env, setEnv] = useState(true);
  const needsKey = api.auth === "API key" || api.auth === "OAuth";
  const hasBody = method !== "GET";

  // Credentials are always generated as placeholders/env vars: the generator never asks for a real key.
  const headers = useMemo(() => {
    const h: Record<string, string> = { Accept: "application/json" };
    if (auth === "bearer") h.Authorization = "Bearer placeholder";
    if (auth === "header" && headerName.trim()) h[headerName.trim()] = "placeholder";
    return h;
  }, [auth, headerName]);
  const paramRecord = useMemo(() => Object.fromEntries(params.filter((p) => p.key.trim()).map((p) => [p.key.trim(), p.value])), [params]);
  const code = useMemo(() => generateSnippet({ method, url: endpoint, headers, params: paramRecord, body: hasBody ? body : undefined }, language, { secrets: env ? "env" : "placeholder" }),
    [method, endpoint, headers, paramRecord, body, hasBody, language, env]);

  const pick = (id: string) => {
    const a = apis.find((x) => x.id === id);
    setApiId(id); setEndpoint(a?.exampleEndpoint || a?.baseUrl || ""); setMethod("GET"); setParams([]);
    setAuth(a && a.auth !== "No key" ? "header" : "none");
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([code], { type: "text/plain" }));
    const a = document.createElement("a"); a.href = url; a.download = `apihub-example.${FILE_EXTENSION[language]}`; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <div className="page">
      <PageHeader eyebrow="DEVELOPER TOOLS" title="Code Generator" description="Generate adaptable request examples. Credentials are never embedded: they become environment variables or placeholders." />
      <div className="generator-layout">
        <section className="content-panel generator-config">
          <div className="eyebrow">CONFIGURATION</div><h2>Build your snippet</h2>
          <label>API<select value={apiId} onChange={(e) => pick(e.target.value)}>{apis.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label>Endpoint URL<input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} spellCheck={false} /></label>
          <label>HTTP method<select value={method} onChange={(e) => setMethod(e.target.value)}>{api.methods.map((m) => <option key={m}>{m}</option>)}</select></label>
          <div className="params">
            <div className="params-head"><span className="muted-small">QUERY PARAMETERS</span><button className="quiet-button" onClick={() => setParams([...params, { key: "", value: "" }])}><Plus size={13} aria-hidden="true" /> Add</button></div>
            {params.map((p, i) => (
              <div className="param-row" key={i}>
                <input aria-label={`Parameter ${i + 1} name`} placeholder="name" value={p.key} onChange={(e) => setParams(params.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
                <input aria-label={`Parameter ${i + 1} value`} placeholder="value" value={p.value} onChange={(e) => setParams(params.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                <button className="icon-button" aria-label={`Remove parameter ${i + 1}`} onClick={() => setParams(params.filter((_, j) => j !== i))}><X size={14} /></button>
              </div>))}
          </div>
          <label>Authentication
            <select value={auth} onChange={(e) => setAuth(e.target.value as AuthKind)}><option value="none">None</option><option value="bearer">Bearer token</option><option value="header">API key header</option></select></label>
          {auth === "header" && <label>Header name<input value={headerName} onChange={(e) => setHeaderName(e.target.value)} spellCheck={false} /></label>}
          {hasBody && <label>Request body<textarea className="mono" rows={5} value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} /></label>}
          <label>Language<select value={language} onChange={(e) => setLanguage(e.target.value as Language)}>{LANGUAGES.map((l) => <option key={l}>{l}</option>)}</select></label>
          <label className="check"><input type="checkbox" checked={env} onChange={(e) => setEnv(e.target.checked)} disabled={language === "React"} /> Read secrets from environment variables{language === "React" ? " (not available in browser code)" : ""}</label>
          <div className="notice-panel"><strong>Security reminder</strong>
            <p>{needsKey ? `This API lists ${api.auth} authentication. ` : "This API is listed as not needing a key; confirm current terms with the provider. "}Load real keys from environment variables on a server, never from front-end code or a public repository.</p></div>
        </section>
        <section className="content-panel code-preview">
          <div className="panel-heading"><div><div className="eyebrow">{language.toUpperCase()} · GENERATED EXAMPLE</div><h2>Integration snippet</h2></div>
            <div className="response-actions">
              <button className="icon-button" onClick={() => copy(code, "Code copied")} aria-label="Copy code"><Copy size={15} /></button>
              <button className="icon-button" onClick={download} aria-label="Download code"><Download size={15} /></button>
              <button className="icon-button" onClick={() => { setLanguage("JavaScript"); pick(api.id); }} aria-label="Reset"><RotateCcw size={15} /></button>
            </div></div>
          <pre className="code-block" tabIndex={0} aria-label="Generated code"><code>{code}</code></pre>
        </section>
      </div>
    </div>
  );
}
