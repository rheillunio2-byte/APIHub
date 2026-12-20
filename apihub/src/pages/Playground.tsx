import { useCallback, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, Copy, History, Info, Loader2, Pin, PinOff, Play, Plus, RotateCw, Shield, Trash2, X } from "lucide-react";
import PageHeader from "../components/common/PageHeader";
import JsonView from "../components/common/JsonView";
import CodeSample from "../components/common/CodeSample";
import { useCopy, useToast } from "../components/common/Toast";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { apis } from "../data/apis";
import { isProxyConfigured, sendRequest, type Mode, type SendResult } from "../lib/proxyClient.ts";
import { generateSnippet, LANGUAGES, type Language } from "../lib/codegen.ts";
import { addHistory, clearHistory, hasRedactions, makeEntry, parseHistory, removeEntry, restorableBody, restorableHeaders, restorableUrl, togglePin, type HistoryEntry } from "../lib/history.ts";
import { getHistoryRaw, saveHistoryRaw } from "../lib/storage.ts";
import { validateTargetUrl, isCredentialHeader } from "../lib/urlSafety.ts";
import { buildRequest, describeRequest, parseHeadersText, type AuthConfig, type BuiltRequest } from "../lib/requestBuilder.ts";
import { parseResponse } from "../lib/responseParser.ts";
import { appendParams, type QueryParam } from "../lib/query.ts";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const config = { supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined, anonKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined };
const proxyAvailable = isProxyConfigured(config);
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

type AuthType = AuthConfig["type"];
type Tab = "response" | "headers" | "request" | "code";

export default function Playground() {
  useDocumentTitle("API Playground", "Send GET, POST, PUT, PATCH and DELETE requests to public APIs, inspect responses, and copy ready-to-use code.");
  const [search] = useSearchParams();
  const toast = useToast();
  const copy = useCopy();

  const [method, setMethod] = useState("GET");
  const [url, setUrl] = useState(() => { const u = search.get("url"); return u && validateTargetUrl(u).ok ? u : "https://jsonplaceholder.typicode.com/posts/1"; });
  const [params, setParams] = useState<QueryParam[]>([]);
  const [headersText, setHeadersText] = useState('{\n  "Accept": "application/json"\n}');
  const [body, setBody] = useState('{\n  "title": "hello",\n  "body": "world",\n  "userId": 1\n}');
  // Credentials live only in component state: never persisted, never put in the URL, never written to history.
  const [authType, setAuthType] = useState<AuthType>("none");
  const [token, setToken] = useState("");
  const [keyName, setKeyName] = useState("X-API-Key");
  const [keyValue, setKeyValue] = useState("");
  const [basicUser, setBasicUser] = useState("");
  const [basicPass, setBasicPass] = useState("");
  const [mode, setMode] = useState<Mode>("direct");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);
  const [sent, setSent] = useState<BuiltRequest | null>(null);
  const [tab, setTab] = useState<Tab>("response");
  const [view, setView] = useState<"pretty" | "raw">("pretty");
  const [lang, setLang] = useState<Language>("JavaScript");
  const [envSecrets, setEnvSecrets] = useState(true);
  const [history, setHistory] = useState<HistoryEntry[]>(() => parseHistory(getHistoryRaw()));
  const runId = useRef(0);

  const auth: AuthConfig = useMemo(() => {
    switch (authType) {
      case "bearer": return { type: "bearer", token };
      case "header": return { type: "header", name: keyName, value: keyValue };
      case "basic": return { type: "basic", username: basicUser, password: basicPass };
      default: return { type: "none" };
    }
  }, [authType, token, keyName, keyValue, basicUser, basicPass]);

  const hasBody = method !== "GET";
  const built = useMemo(() => buildRequest({ method, url, params, headersText, body: hasBody ? body : "", auth }), [method, url, params, headersText, body, hasBody, auth]);
  const urlCheck = useMemo(() => (url.trim() ? validateTargetUrl(appendParams(url.trim(), params)) : null), [url, params]);
  const headerParse = useMemo(() => parseHeadersText(headersText), [headersText]);
  const looksSensitive = authType !== "none" || (headerParse.ok && Object.keys(headerParse.headers).some(isCredentialHeader));
  const catalogApi = useMemo(() => { const h = hostOf(url); return h ? apis.find((a) => hostOf(a.baseUrl) === h) : undefined; }, [url]);

  const persist = (next: HistoryEntry[]) => { setHistory(next); saveHistoryRaw(next); };

  const execute = useCallback(async (request: BuiltRequest, via: Mode) => {
    const id = ++runId.current;
    setLoading(true); setResult(null); setTab("response"); setSent(request);
    const res = await sendRequest({ method: request.method, url: request.url, headers: request.headers, body: request.body, mode: via }, config);
    if (id !== runId.current) return; // a newer request superseded this one
    setResult(res); setLoading(false);
    // Only record requests that produced a real response or a real, classified failure. Credentials are redacted before persisting.
    setHistory((h) => { const next = addHistory(h, makeEntry({ method: request.method, url: request.url, headers: request.headers, body: request.body, status: res.status, elapsedMs: res.elapsedMs })); saveHistoryRaw(next); return next; });
  }, []);

  const send = () => { if (built.ok && !loading) void execute(built.request, mode); };

  const restore = (e: HistoryEntry) => {
    setMethod(e.method); setUrl(restorableUrl(e.url)); setParams([]);
    setHeadersText(JSON.stringify(restorableHeaders(e.headers), null, 2));
    const b = restorableBody(e.body); if (b) setBody(b);
    toast(hasRedactions(e) ? "Request restored. Credentials are never saved: re-enter them to send it." : "Request restored", "info");
  };
  const rerun = (e: HistoryEntry) => {
    const r = buildRequest({ method: e.method, url: restorableUrl(e.url), params: [], headersText: JSON.stringify(restorableHeaders(e.headers)), body: restorableBody(e.body) ?? "", auth: { type: "none" } });
    restore(e);
    if (r.ok) void execute(r.request, mode); else toast(r.errors[0], "error");
  };
  const wipe = () => {
    const pinned = history.filter((h) => h.pinned).length;
    if (!window.confirm(pinned ? `Clear recent requests? ${pinned} pinned request${pinned === 1 ? "" : "s"} will be kept.` : "Clear all saved request history?")) return;
    persist(clearHistory(history)); toast("History cleared", "info");
  };

  const parsed = useMemo(() => (result?.ok ? parseResponse(result) : null), [result]);
  const bodyText = !parsed ? "" : view === "raw" ? parsed.raw : parsed.pretty;
  const snippetSpec = built.ok ? built.request : { method, url: appendParams(url.trim(), params), headers: headerParse.ok ? headerParse.headers : {}, body: hasBody ? body : undefined };
  const snippet = useMemo(() => generateSnippet(snippetSpec, lang, { secrets: envSecrets ? "env" : "placeholder" }), [snippetSpec.method, snippetSpec.url, JSON.stringify(snippetSpec.headers), snippetSpec.body, lang, envSecrets]); // eslint-disable-line react-hooks/exhaustive-deps
  const statusClass = result?.ok && result.status ? (result.status < 400 ? "status-reachable" : result.status < 500 ? "status-degraded" : "status-unavailable") : "";
  const clearAll = () => { setUrl(""); setResult(null); setSent(null); setParams([]); setAuthType("none"); setToken(""); setKeyValue(""); setBasicPass(""); };

  const failureTitle: Record<string, string> = { blocked: "Request blocked by safety rules", "browser-blocked": "The browser blocked this request", timeout: "Request timed out", network: "Could not connect", proxy: "The proxy could not complete the request" };

  return (
    <div className="page">
      <PageHeader eyebrow="DEVELOPER TOOLS" title="API Playground" description="Send real HTTP requests to public APIs, inspect the response and copy code for your project." />
      <div className="playground-grid">
        <section className="content-panel request-panel" aria-labelledby="req-h">
          <div className="panel-heading"><div><div className="eyebrow">REQUEST BUILDER</div><h2 id="req-h">Configure request</h2></div>
            <button className="quiet-button" onClick={clearAll}><Trash2 size={14} aria-hidden="true" /> Clear</button></div>

          <fieldset className="mode-switch">
            <legend>SEND VIA</legend>
            <label><input type="radio" name="mode" checked={mode === "direct"} onChange={() => setMode("direct")} /> Browser (CORS applies)</label>
            <label className={proxyAvailable ? "" : "disabled"} title={proxyAvailable ? "" : "Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY and deploy the secure-proxy function"}>
              <input type="radio" name="mode" checked={mode === "proxy"} disabled={!proxyAvailable} onChange={() => setMode("proxy")} /> APIHub proxy{proxyAvailable ? "" : " (not configured)"}
            </label>
          </fieldset>
          {mode === "direct" && <p className="muted-small mode-help">Browser mode sends the request from your device. Many APIs refuse cross-origin browser requests (CORS); that is a browser rule, not a sign the API is down. {proxyAvailable ? "Switch to the APIHub proxy for those." : "This deployment has no proxy configured."}</p>}
          {mode === "proxy" && <p className="muted-small mode-help">The request is forwarded by APIHub's server-side proxy, which blocks private networks, caps size and time, and rate-limits callers. Your headers (including credentials) pass through that proxy to the API.</p>}

          <label>Request URL
            <div className="url-row">
              <select aria-label="HTTP method" value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
              <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://api.example.com/endpoint" spellCheck={false} aria-invalid={urlCheck ? !urlCheck.ok : undefined} aria-describedby="url-err"
                onKeyDown={(e) => { if (e.key === "Enter") send(); }} />
            </div>
          </label>
          <div id="url-err" className="field-error" role="alert">{urlCheck && !urlCheck.ok ? urlCheck.reason : ""}</div>
          {catalogApi && (
            <div className="notice-inline"><Info size={15} aria-hidden="true" />
              <span>Catalog entry: <Link to={`/api/${catalogApi.id}`}>{catalogApi.name}</Link> — auth: {catalogApi.auth}; CORS: {catalogApi.cors}.
                {mode === "direct" && catalogApi.cors === "No" ? " The catalog records that it does not allow browser requests, so use the proxy." : ""}</span></div>
          )}

          <div className="params">
            <div className="params-head"><span className="muted-small">QUERY PARAMETERS</span><button className="quiet-button" onClick={() => setParams([...params, { key: "", value: "" }])}><Plus size={13} aria-hidden="true" /> Add</button></div>
            {params.map((p, i) => (
              <div className="param-row" key={i}>
                <input aria-label={`Parameter ${i + 1} name`} placeholder="name" value={p.key} onChange={(e) => setParams(params.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
                <input aria-label={`Parameter ${i + 1} value`} placeholder="value" value={p.value} onChange={(e) => setParams(params.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                <button className="icon-button" aria-label={`Remove parameter ${i + 1}`} onClick={() => setParams(params.filter((_, j) => j !== i))}><X size={14} /></button>
              </div>
            ))}
          </div>

          <fieldset className="auth-box">
            <legend>AUTHENTICATION</legend>
            <label className="sr-only" htmlFor="auth-type">Authentication type</label>
            <select id="auth-type" value={authType} onChange={(e) => setAuthType(e.target.value as AuthType)}>
              <option value="none">No authentication</option><option value="bearer">Bearer token</option><option value="header">API key in a header</option><option value="basic">Basic (username / password)</option>
            </select>
            {authType === "bearer" && <input type="password" autoComplete="off" aria-label="Bearer token" placeholder="Token" value={token} onChange={(e) => setToken(e.target.value)} />}
            {authType === "header" && <div className="param-row"><input aria-label="API key header name" placeholder="X-API-Key" value={keyName} onChange={(e) => setKeyName(e.target.value)} /><input type="password" autoComplete="off" aria-label="API key value" placeholder="Key" value={keyValue} onChange={(e) => setKeyValue(e.target.value)} /></div>}
            {authType === "basic" && <div className="param-row"><input autoComplete="off" aria-label="Username" placeholder="Username" value={basicUser} onChange={(e) => setBasicUser(e.target.value)} /><input type="password" autoComplete="off" aria-label="Password" placeholder="Password" value={basicPass} onChange={(e) => setBasicPass(e.target.value)} /></div>}
            {authType !== "none" && <p className="muted-small"><Shield size={12} aria-hidden="true" /> Kept in memory only. It is sent with the request but never saved to history, never placed in the URL, and masked in generated code.</p>}
          </fieldset>

          <label>Headers <span className="muted-small">JSON object</span>
            <textarea className="mono editor-input" rows={4} value={headersText} onChange={(e) => setHeadersText(e.target.value)} spellCheck={false} />
          </label>
          {!headerParse.ok && <div className="field-error" role="alert">{headerParse.error}</div>}
          {looksSensitive && <div className="notice-inline"><AlertTriangle size={15} aria-hidden="true" /> This request includes a credential. It is sent, but never saved to history, and replaced in generated code.</div>}

          {hasBody && (
            <label>Request body
              <textarea className="mono editor-input" rows={6} value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} />
              <button type="button" className="quiet-button" onClick={() => { try { setBody(JSON.stringify(JSON.parse(body), null, 2)); } catch { toast("The body is not valid JSON, so it cannot be formatted.", "error"); } }}>Format JSON</button>
            </label>
          )}

          {!built.ok && url.trim() && urlCheck?.ok && headerParse.ok && (
            <ul className="field-error-list" role="alert">{built.errors.map((e) => <li key={e}>{e}</li>)}</ul>
          )}
          {built.ok && built.warnings.map((w) => <div className="notice-inline" key={w}><Info size={15} aria-hidden="true" /> {w}</div>)}

          <button className="btn-primary send-btn" disabled={!built.ok || loading} onClick={send}>
            {loading ? <><Loader2 size={15} className="spin" aria-hidden="true" /> Sending…</> : <><Play size={15} aria-hidden="true" /> Send request</>}
          </button>
          <div className="security-note"><Info size={15} aria-hidden="true" /> Requests to localhost, private networks and cloud metadata addresses are blocked. Don't paste private API keys into any browser tool you don't control.</div>
        </section>

        <section className="content-panel response-panel" aria-labelledby="res-h" aria-busy={loading}>
          <div className="panel-heading"><div><div className="eyebrow">RESULT</div><h2 id="res-h">Response</h2></div>
            <div className="response-actions">
              <button className="quiet-button" disabled={!parsed || !parsed.raw} onClick={() => copy(bodyText, "Response copied")}><Copy size={14} aria-hidden="true" /> Response</button>
              <button className="quiet-button" onClick={() => copy(snippet, "Request code copied")}><Copy size={14} aria-hidden="true" /> Code</button>
            </div></div>
          <div className="response-meta" aria-live="polite">
            <span className={`pill ${statusClass}`}>{result?.ok ? `HTTP ${result.status} ${result.statusText ?? ""}` : result ? "No response" : "—"}</span>
            <span className="pill">{result ? `${result.elapsedMs} ms` : "No request yet"}</span>
            {parsed && <span className="pill">{parsed.sizeLabel}</span>}
            {parsed?.contentType && <span className="pill">{parsed.contentType.split(";")[0]}</span>}
            {result?.ok && <span className="pill">{mode === "proxy" ? "via proxy" : "from browser"}</span>}
            {result?.truncated && <span className="pill pill-warn">Truncated</span>}
          </div>
          <div className="tabs" role="tablist" aria-label="Response sections">
            {(["response", "headers", "request", "code"] as const).map((t) => <button key={t} role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls="tab-panel" className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
          </div>
          <div id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
            {tab === "code" ? (
              <>
                <div className="lang-row" role="group" aria-label="Language">{LANGUAGES.map((l) => <button key={l} className={lang === l ? "chip active" : "chip"} aria-pressed={lang === l} onClick={() => setLang(l)}>{l === "JavaScript" ? "JS (fetch)" : l === "Python" ? "Python" : l}</button>)}</div>
                <label className="check muted-small"><input type="checkbox" checked={envSecrets} onChange={(e) => setEnvSecrets(e.target.checked)} /> Read secrets from environment variables (otherwise use a placeholder)</label>
                <CodeSample code={snippet} label={`${lang} request`} />
              </>
            ) : tab === "request" ? (
              built.ok ? <><p className="muted-small">The request exactly as {sent ? "last sent" : "it will be sent"}; credential values are masked.</p><CodeSample code={describeRequest(sent ?? built.request)} label="Request details" /></>
                : <div className="empty-state compact"><h3>No valid request yet</h3><p>Fix the highlighted problems on the left to see the request.</p></div>
            ) : loading ? (
              <div className="skeleton-block" role="status"><div className="skeleton" /><div className="skeleton short" /><div className="skeleton" /><span className="sr-only">Waiting for response…</span></div>
            ) : result && !result.ok ? (
              <div className="error-state" role="alert"><AlertTriangle size={18} aria-hidden="true" />
                <div><strong>{failureTitle[result.failure ?? ""] ?? "Request failed"}</strong><p>{result.error}</p>
                  {result.failure === "browser-blocked" && (
                    <ul className="plain-list">
                      <li>Browsers only allow cross-origin responses when the API sends CORS headers. Many public APIs do not.</li>
                      <li>This is not evidence that the API is offline, and APIHub does not bypass the rule unsafely.</li>
                      <li>{proxyAvailable ? <button className="quiet-button" onClick={() => { setMode("proxy"); if (built.ok) void execute(built.request, "proxy"); }}>Retry through the APIHub proxy</button> : "This deployment has no proxy configured. Run the request from a server, or deploy the secure-proxy function (see the README)."}</li>
                    </ul>)}
                </div></div>
            ) : parsed && result ? (
              tab === "headers"
                ? <>{Object.keys(result.headers).length ? <dl className="header-list">{Object.entries(result.headers).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : <p className="muted-small">No response headers were exposed. In browser mode, CORS hides headers the server did not list in Access-Control-Expose-Headers.</p>}
                  <button className="quiet-button" onClick={() => copy(JSON.stringify(result.headers, null, 2), "Headers copied")}><Copy size={14} aria-hidden="true" /> Copy headers</button></>
                : <>
                  {result.dropped?.length ? <div className="notice-inline"><Info size={15} aria-hidden="true" /> Headers not forwarded by the proxy: {result.dropped.join(", ")}</div> : null}
                  {parsed.notes.map((n) => <div className="notice-inline" key={n}><Info size={15} aria-hidden="true" /> {n}</div>)}
                  {parsed.kind === "json" && <div className="lang-row" role="group" aria-label="Body view"><button className={view === "pretty" ? "chip active" : "chip"} aria-pressed={view === "pretty"} onClick={() => setView("pretty")}>Formatted</button><button className={view === "raw" ? "chip active" : "chip"} aria-pressed={view === "raw"} onClick={() => setView("raw")}>Raw</button></div>}
                  {parsed.kind === "empty" || parsed.kind === "binary" ? null : <JsonView text={bodyText} label="Response body" />}
                </>
            ) : (
              <div className="empty-state compact"><Play size={22} aria-hidden="true" /><h3>Ready when you are</h3><p>Configure a request and press Send to see the real server response.</p></div>
            )}
          </div>
        </section>
      </div>

      <section className="content-panel history-panel" aria-labelledby="hist-h">
        <div className="panel-heading"><div><div className="eyebrow">LOCAL HISTORY</div><h2 id="hist-h"><History size={15} aria-hidden="true" /> Recent requests</h2></div>
          {history.length > 0 && <button className="quiet-button danger" onClick={wipe}><Trash2 size={14} aria-hidden="true" /> Clear history</button>}</div>
        {history.length ? (
          <ul className="history-list">{history.map((h) => (
            <li key={h.id} className="history-item">
              <button className="history-main" onClick={() => restore(h)} aria-label={`Restore ${h.method} ${h.url}`}><span className="pill">{h.method}</span><code>{h.url}</code><small>{h.status ?? "no response"}{h.elapsedMs != null ? ` · ${h.elapsedMs} ms` : ""}</small></button>
              <button className="icon-button" onClick={() => rerun(h)} disabled={hasRedactions(h) || loading} title={hasRedactions(h) ? "Contains redacted credentials: restore it and re-enter them" : "Re-run this request"} aria-label={`Re-run ${h.method} ${h.url}`}><RotateCw size={14} /></button>
              <button className="icon-button" onClick={() => persist(togglePin(history, h.id))} aria-pressed={!!h.pinned} aria-label={h.pinned ? "Unpin request" : "Pin request so it is kept when history is cleared"}>{h.pinned ? <PinOff size={14} /> : <Pin size={14} />}</button>
              <button className="icon-button" onClick={() => persist(removeEntry(history, h.id))} aria-label={`Remove ${h.method} ${h.url} from history`}><X size={14} /></button>
            </li>))}</ul>
        ) : <p className="muted-small">Requests you send appear here.</p>}
        <p className="muted-small persist-note">Saved in this browser only (localStorage): the 25 most recent requests plus any you pin. Credentials, tokens and non-JSON bodies are redacted or dropped before saving. Nothing is synced to a server.</p>
      </section>
    </div>
  );
}
