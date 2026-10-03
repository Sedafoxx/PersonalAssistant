// THE SHAPE OF THE CODEBASE — numbers for a refactor review, so the review argues from measurement
// instead of from whichever file I happened to open last.
//
// Read-only, no DB, no network. Run: node scripts/_probe-code-shape.mjs

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src", "scripts"];
const SKIP = new Set(["node_modules", ".next", ".git"]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(entry)) out.push(full);
  }
  return out;
}

const files = ROOTS.flatMap((r) => walk(r));

const rows = files.map((f) => {
  const text = readFileSync(f, "utf8");
  const lines = text.split("\n");
  const imports = [...text.matchAll(/^\s*(?:import|export)[^"'\n]*from\s+["']([^"']+)["']/gm)].map(
    (m) => m[1]
  );
  return {
    file: f.replace(/\\/g, "/"),
    loc: lines.length,
    // Blank and comment-only lines, so "large" can be told apart from "merely long".
    code: lines.filter((l) => {
      const t = l.trim();
      return t.length > 0 && !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*");
    }).length,
    comments: lines.filter((l) => l.trim().startsWith("//")).length,
    imports,
    exports: [...text.matchAll(/^export\s+/gm)].length,
    serviceClient: (text.match(/createServiceClient\(/g) ?? []).length,
    modelCalls: (text.match(/chat\.completions\.create|messages\.create|create\({\s*model/g) ?? []).length,
    jsonParseOfModel: (text.match(/JSON\.parse\(/g) ?? []).length,
    anyCast: (text.match(/\bas any\b|as unknown as/g) ?? []).length,
  };
});

const total = rows.reduce((n, r) => n + r.loc, 0);
const src = rows.filter((r) => r.file.startsWith("src/"));
const scripts = rows.filter((r) => r.file.startsWith("scripts/"));

console.log(`\n=== SIZE ===`);
console.log(`  ${rows.length} files, ${total} lines (${src.length} in src, ${scripts.length} in scripts)`);
console.log(`  src:     ${src.reduce((n, r) => n + r.loc, 0)} lines`);
console.log(`  scripts: ${scripts.reduce((n, r) => n + r.loc, 0)} lines`);

const testish = scripts.filter((r) => /-test\.|test-all|eval-run|evals\//.test(r.file));
console.log(`  of scripts: ${testish.length} are test/eval files (${testish.reduce((n, r) => n + r.loc, 0)} lines)`);

const top = (list, n = 15) =>
  [...list].sort((a, b) => b.loc - a.loc).slice(0, n);

console.log(`\n=== THE 15 BIGGEST FILES (loc / code / comment lines) ===`);
for (const r of top(rows)) {
  console.log(
    `  ${String(r.loc).padStart(5)}  ${String(r.code).padStart(5)}  ${String(r.comments).padStart(5)}  ${r.file}`
  );
}

console.log(`\n=== BIGGEST src/ FILES ONLY ===`);
for (const r of top(src, 12)) console.log(`  ${String(r.loc).padStart(5)}  ${r.file}`);

// Fan-in: how many src files import a given src module. The load-bearing modules.
//
// FIRST VERSION OF THIS WAS WRONG and the numbers were nonsense: it kept "./supabase" and
// "@/lib/supabase" as two different modules (so the real hotspot read as two halves of itself), and it
// could not match "SYSTEM_PROMPT" at all because `\bSYSTEM\b` never matches inside SYSTEM_PROMPT —
// underscore is a word character, so there is no boundary there. Both fixed; a review arguing from a
// broken instrument is worse than no review.
const canonical = (file, imp) => {
  if (imp.startsWith("@/")) return `src/${imp.slice(2)}`;
  if (imp.startsWith(".")) {
    const dir = file.split("/").slice(0, -1);
    for (const part of imp.split("/")) {
      if (part === "." || part === "") continue;
      if (part === "..") dir.pop();
      else dir.push(part);
    }
    return dir.join("/");
  }
  return null; // a package
};

const fanIn = new Map();
for (const r of src) {
  const seen = new Set();
  for (const imp of r.imports) {
    const key = canonical(r.file, imp);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    fanIn.set(key, (fanIn.get(key) ?? 0) + 1);
  }
}
console.log(`\n=== MOST-IMPORTED MODULES (fan-in within src) ===`);
const byFanIn = [...fanIn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
for (const [m, n] of byFanIn) console.log(`  ${String(n).padStart(4)} importers  ${m}`);

console.log(`\n=== FAN-OUT: files importing the most modules ===`);
for (const r of [...src].sort((a, b) => b.imports.length - a.imports.length).slice(0, 12)) {
  console.log(`  ${String(r.imports.length).padStart(4)} imports  ${r.file}`);
}

// Coupling smells that matter for this app specifically.
const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
console.log(`\n=== COUPLING SMELS ===`);
console.log(`  files that construct a service client: ${rows.filter((r) => r.serviceClient).length}`);
console.log(`  total createServiceClient() call sites: ${sum((r) => r.serviceClient)}`);
console.log(`  files with JSON.parse (model output passed through): ${rows.filter((r) => r.jsonParseOfModel).length}`);
console.log(`  total JSON.parse sites: ${sum((r) => r.jsonParseOfModel)}`);
console.log(`  "as any" / "as unknown as" casts: ${sum((r) => r.anyCast)}`);

// Where do the PROMPTS live? The persona text is the product's behaviour, and the app has no single
// place for it: this counts the sites that hold one or more model-facing instructions.
const promptRows = rows
  .map((r) => {
    const text = readFileSync(r.file, "utf8");
    const named = [...text.matchAll(/^(?:export )?const ([A-Z][A-Z0-9_]*)/gm)]
      .map((m) => m[1])
      .filter((n) => /SYSTEM|PROMPT|PERSONA|INSTRUCT|GUIDE/.test(n));
    const youAre = (text.match(/You are (a|the|an) /g) ?? []).length;
    return { ...r, named, youAre };
  })
  .filter((r) => r.named.length || r.youAre);
console.log(`\n=== WHERE THE PROMPTS LIVE (${promptRows.length} files) ===`);
for (const r of promptRows.sort((a, b) => b.loc - a.loc)) {
  console.log(
    `  ${String(r.loc).padStart(5)}  ${(r.named.join(", ") || "-").padEnd(38)} youAre=${r.youAre}  ${r.file}`
  );
}
