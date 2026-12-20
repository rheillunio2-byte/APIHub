// Request → code snippet generation. Pure functions, no DOM.
//
// Security rules enforced here (and covered by tests):
//  * credential header values are NEVER copied into a snippet: they become a placeholder, or an environment variable;
//  * every user-controlled value is emitted through a language-specific string-literal escaper, so it cannot break out of the literal;
//  * snippets describe the request that was configured (method, URL + query params, headers, body) and nothing else.
import { appendParams } from "./query.ts";

export const LANGUAGES = ["JavaScript", "TypeScript", "Axios", "Python", "PHP", "cURL", "React"] as const;
export type Language = (typeof LANGUAGES)[number];

export interface RequestSpec {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  /** Query parameters merged (and percent-encoded) into the URL. */
  params?: Record<string, string>;
}

/** "placeholder": `YOUR_API_KEY` literal. "env": read the secret from an environment variable at run time. */
export interface GenerateOptions { secrets?: "placeholder" | "env" }

const SENSITIVE_HEADER = /^(authorization|proxy-authorization|x-api-key|api-key|apikey|x-auth-token|x-access-token|cookie|x-token)$/i;
export const SECRET_PLACEHOLDER = "YOUR_API_KEY";

const secretPrefix = (v: string) => (/^bearer\s/i.test(v) ? "Bearer " : /^basic\s/i.test(v) ? "Basic " : "");

/** Replace credential header values so generated snippets never embed a real secret. */
export function maskSensitiveHeaders(headers: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) out[k] = SENSITIVE_HEADER.test(k) ? `${secretPrefix(v)}${SECRET_PLACEHOLDER}` : v;
  return out;
}

/** Environment variable name used for a credential header, e.g. Authorization → API_TOKEN, X-API-Key → X_API_KEY. */
export function envVarFor(headerName: string): string {
  if (/^(proxy-)?authorization$/i.test(headerName)) return "API_TOKEN";
  const n = headerName.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return !n ? "API_KEY" : /^\d/.test(n) ? `API_${n}` : n;
}

interface HeaderPart { name: string; value: string; env?: string; prefix?: string }

const js = (s: string) => JSON.stringify(s);                       // valid JS and Python string literal
const php = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const shDq = (s: string) => s.replace(/[\\"$`!]/g, "\\$&");        // inside double quotes
const pad = (text: string, n: number) => text.split("\n").map((l, i) => (i ? " ".repeat(n) + l : l)).join("\n");
const hasBody = (s: RequestSpec) => !!s.body?.trim() && ["POST", "PUT", "PATCH", "DELETE"].includes(s.method.toUpperCase());

function normalise(spec: RequestSpec, mode: "placeholder" | "env") {
  const method = spec.method.toUpperCase();
  const base = spec.url.trim() || "https://api.example.com/endpoint";
  const url = appendParams(base, spec.params);
  const body = hasBody(spec) ? spec.body! : undefined;
  const parts: HeaderPart[] = [];
  for (const [name, raw] of Object.entries(spec.headers ?? {})) {
    if (SENSITIVE_HEADER.test(name)) {
      const prefix = secretPrefix(raw);
      parts.push(mode === "env" ? { name, value: "", env: envVarFor(name), prefix } : { name, value: `${prefix}${SECRET_PLACEHOLDER}` });
    } else parts.push({ name, value: raw });
  }
  if (body && !parts.some((p) => p.name.toLowerCase() === "content-type")) parts.push({ name: "Content-Type", value: "application/json" });
  // distinct env vars only, in first-use order
  const envs = [...new Set(parts.flatMap((p) => (p.env ? [p.env] : [])))];
  return { method, url, parts, body, envs };
}

// ---- per-language header literals
const jsHeaders = (parts: HeaderPart[], indent: number) => {
  const sp = " ".repeat(indent);
  const rows = parts.map((p) => `${sp}  ${js(p.name)}: ${p.env ? (p.prefix ? `\`${p.prefix}\${${p.env}}\`` : p.env) : js(p.value)},`);
  return `{\n${rows.join("\n")}\n${sp}}`;
};

function fetchInit(method: string, parts: HeaderPart[], body: string | undefined, indent: number): string {
  if (method === "GET" && !parts.length) return "";
  const sp = " ".repeat(indent);
  const rows = [`${sp}  method: ${js(method)},`];
  if (parts.length) rows.push(`${sp}  headers: ${pad(jsHeaders(parts, 0), indent + 2)},`);
  if (body) rows.push(`${sp}  body: ${js(body)},`);
  return `, {\n${rows.join("\n")}\n${sp}}`;
}

const jsEnvSetup = (envs: string[], ts: boolean) => envs.flatMap((e) => [
  `const ${e}${ts ? ": string | undefined" : ""} = process.env.${e};`,
  `if (!${e}) throw new Error("Set the ${e} environment variable.");`,
]);

export function generateSnippet(spec: RequestSpec, language: Language, options: GenerateOptions = {}): string {
  // Browser-side React code must never read secrets from the environment, so it always uses placeholders.
  const mode = language === "React" ? "placeholder" : options.secrets ?? "placeholder";
  const { method, url, parts, body, envs } = normalise(spec, mode);

  switch (language) {
    case "cURL": {
      const lines = [`curl --request ${method}`, `  --url ${sh(url)}`, "  --fail-with-body", "  --max-time 15"];
      for (const p of parts) {
        lines.push(p.env
          ? `  --header "${shDq(p.name)}: ${shDq(p.prefix ?? "")}\${${p.env}}"`
          : `  --header ${sh(`${p.name}: ${p.value}`)}`);
      }
      if (body) lines.push(`  --data ${sh(body)}`);
      const setup = envs.map((e) => `: "\${${e}:?Set the ${e} environment variable}"`);
      return [...setup, lines.join(" \\\n")].join("\n");
    }
    case "Python": {
      const args = ["url"];
      if (parts.length) args.push("headers=headers");
      if (body) args.push("data=payload");
      args.push("timeout=15");
      const hdr = parts.length
        ? `headers = {\n${parts.map((p) => `    ${js(p.name)}: ${p.env ? (p.prefix ? `${js(p.prefix)} + os.environ[${js(p.env)}]` : `os.environ[${js(p.env)}]`) : js(p.value)},`).join("\n")}\n}`
        : "";
      return [
        envs.length ? "import os" : "", "import requests", "",
        `url = ${js(url)}`, hdr, body ? `payload = ${js(body)}` : "", "",
        "try:",
        `    response = requests.${method.toLowerCase()}(${args.join(", ")})`,
        "    response.raise_for_status()",
        "except requests.RequestException as error:",
        `    raise SystemExit(f"Request failed: {error}")`, "",
        "if not response.content:",
        `    print("(empty response)")`,
        "else:",
        "    try:",
        "        print(response.json())",
        "    except ValueError:",
        "        print(response.text)",
      ].filter((l, i, a) => l !== "" || (a[i - 1] !== "" && i !== 0)).join("\n");
    }
    case "PHP": {
      const setup = envs.flatMap((e) => [`$${e.toLowerCase()} = getenv(${php(e)});`, `if ($${e.toLowerCase()} === false) { throw new Exception(${php(`Set the ${e} environment variable.`)}); }`]);
      const hdrs = parts.map((p) => (p.env ? `${php(`${p.name}: ${p.prefix ?? ""}`)} . $${p.env.toLowerCase()}` : php(`${p.name}: ${p.value}`)));
      return [
        "<?php", ...setup,
        `$ch = curl_init(${php(url)});`,
        "curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);",
        "curl_setopt($ch, CURLOPT_TIMEOUT, 15);",
        `curl_setopt($ch, CURLOPT_CUSTOMREQUEST, ${php(method)});`,
        hdrs.length ? `curl_setopt($ch, CURLOPT_HTTPHEADER, [${hdrs.join(", ")}]);` : "",
        body ? `curl_setopt($ch, CURLOPT_POSTFIELDS, ${php(body)});` : "",
        "$response = curl_exec($ch);",
        "if ($response === false) { throw new Exception(curl_error($ch)); }",
        "$status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);",
        "curl_close($ch);",
        "if ($status >= 400) { throw new Exception(\"Request failed: $status\"); }",
        "var_dump(json_decode($response, true) ?? $response);",
      ].filter(Boolean).join("\n");
    }
    case "React": {
      const init = fetchInit(method, parts, body, 6);
      return [
        `import { useEffect, useState } from "react";`, "",
        "// Never put real secrets in browser code. Call your own backend, which holds the key.",
        "export function ApiData() {",
        "  const [data, setData] = useState<unknown>(null);",
        "  const [error, setError] = useState<string | null>(null);", "",
        "  useEffect(() => {",
        "    const controller = new AbortController();",
        `    fetch(${js(url)}${init ? init.replace(/\n(\s*)\}$/, `\n$1  signal: controller.signal,\n$1}`) : ", { signal: controller.signal }"})`,
        "      .then((response) => {",
        "        if (!response.ok) throw new Error(`Request failed: ${response.status}`);",
        "        return response.json();",
        "      })",
        "      .then(setData)",
        "      .catch((err) => { if (err.name !== \"AbortError\") setError(err.message); });",
        "    return () => controller.abort();",
        "  }, []);", "",
        `  if (error) return <p role="alert">{error}</p>;`,
        "  return <pre>{JSON.stringify(data, null, 2)}</pre>;",
        "}",
      ].join("\n");
    }
    case "Axios": {
      const rows = [`    url,`, `    method: ${js(method.toLowerCase())},`];
      if (parts.length) rows.push(`    headers: ${pad(jsHeaders(parts, 0), 4)},`);
      if (body) rows.push(`    data: ${js(body)},`);
      rows.push("    timeout: 15000,");
      return [
        `import axios from "axios";`, "",
        `const url = ${js(url)};`, ...jsEnvSetup(envs, false), "",
        "try {",
        "  const response = await axios.request({", ...rows, "  });",
        "  console.log(response.data);",
        "} catch (error) {",
        "  if (axios.isAxiosError(error)) {",
        "    console.error(error.response?.status ?? error.code, error.message);",
        "  } else {",
        "    throw error;",
        "  }",
        "}",
      ].join("\n");
    }
    default: {
      const ts = language === "TypeScript";
      return [
        `const url${ts ? ": string" : ""} = ${js(url)};`, ...jsEnvSetup(envs, ts), "",
        `const response${ts ? ": Response" : ""} = await fetch(url${fetchInit(method, parts, body, 0)});`,
        "if (!response.ok) {", "  throw new Error(`Request failed: ${response.status}`);", "}", "",
        `const data${ts ? ": unknown" : ""} = (response.headers.get("content-type") ?? "").includes("json")`,
        "  ? await response.json()", "  : await response.text();",
        "console.log(data);",
      ].join("\n");
    }
  }
}

export const FILE_EXTENSION: Record<Language, string> = { JavaScript: "js", TypeScript: "ts", Axios: "js", Python: "py", PHP: "php", cURL: "sh", React: "tsx" };
