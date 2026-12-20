// Validates the API catalog (src/data/apis.ts). Exits 1 when any error-level issue exists.
//   npm run validate:catalog            human-readable report
//   npm run validate:catalog -- --json  machine-readable report
//   npm run validate:catalog -- --strict  warnings also fail
import { apis, categories } from "../src/data/apis.ts";
import { LEGACY_IDS } from "../src/data/legacyIds.ts";
import { validateCatalog, summarize } from "../src/lib/catalogQuality.ts";

const args = new Set(process.argv.slice(2));
const issues = validateCatalog(apis, { categories, legacyIds: LEGACY_IDS });
const { errors, warnings } = summarize(issues);

if (args.has("--json")) console.log(JSON.stringify({ total: apis.length, errors, warnings, issues }, null, 2));
else {
  console.log(`Catalog: ${apis.length} APIs, ${categories.length} categories`);
  const byCode = new Map();
  for (const i of issues) byCode.set(`${i.severity}:${i.code}`, (byCode.get(`${i.severity}:${i.code}`) ?? 0) + 1);
  for (const i of issues.filter((x) => x.severity === "error")) console.log(`  ERROR   ${i.apiId}.${i.field} [${i.code}] ${i.message}`);
  if (args.has("--verbose") || args.has("--strict")) for (const i of issues.filter((x) => x.severity === "warning")) console.log(`  warning ${i.apiId}.${i.field} [${i.code}] ${i.message}`);
  console.log(`\n${errors} error(s), ${warnings} warning(s)`);
  for (const [k, n] of [...byCode].sort()) console.log(`  ${String(n).padStart(4)}  ${k}`);
  if (warnings && !args.has("--verbose") && !args.has("--strict")) console.log("(run with --verbose to list warnings)");
}
process.exit(errors > 0 || (args.has("--strict") && warnings > 0) ? 1 : 0);
