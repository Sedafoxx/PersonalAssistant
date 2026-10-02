// The mechanical half of the Duck Game restyle.
//
// WHY A SCRIPT AT ALL: the same fifteen modern idioms repeat ~310 times across fifteen components
// (a soft translucent panel, a rounded card, an indigo accent, four shades of grey). Hand-editing
// each one is 300 chances to fat-finger a className; a table of exact substring replacements is
// auditable, re-runnable, and it reports what it DID and what it LEFT BEHIND.
//
// The design language itself is not here — it is in src/app/globals.css (.dg-panel, .dg-well,
// .dg-btn, .dg-chip, .dg-title, .dg-input, .dg-psy, .dg-scanlines). This script only rewrites the
// old utility strings into those classes plus the palette tokens from tailwind.config.ts.
//
// Run:  node scripts/pixelize.mjs            # dry run, prints the plan and the leftovers
//       node scripts/pixelize.mjs --apply    # writes the files
//
// It is safe to re-run: replacements are idempotent (no rule matches its own output), and the
// specificity guard in globals.css means a string this script misses cannot undo the look.

import { readFileSync, writeFileSync, readdirSync, statSync } from "fs";
import { join, relative, extname } from "path";

const APPLY = process.argv.includes("--apply");
const ROOT = process.cwd();

// ── The rules, in order. Composed idioms FIRST, or the atomic rules eat their parts and the
// ── replacement leaves half a panel behind.
const RULES = [
  // A card: flat fill + hairline border + a rounded corner. Becomes a plate or a well.
  ["bg-[#1a1a1a] border border-white/10 rounded-xl", "dg-panel"],
  ["bg-[#1a1a1a] border border-white/10 rounded-2xl", "dg-panel"],
  ["bg-[#1a1a1a] border border-white/10 rounded-lg", "dg-panel-flat"],
  ["bg-[#1a1a1a] border border-white/10", "dg-panel-flat"],
  ["border border-white/10 bg-[#1a1a1a]", "dg-panel-flat"],
  ["bg-white/5 border border-white/10 rounded-xl", "dg-well"],

  // Surfaces
  ["bg-[#1a1a1a]", "bg-dg-panel"],
  ["bg-[#141414]", "bg-dg-well"],
  ["bg-[#0f0f0f]", "bg-dg-ink"],
  ["bg-white/5", "bg-dg-well"],
  ["bg-white/10", "bg-dg-panel-hi"],
  ["hover:bg-white/20", "hover:bg-dg-panel-hi"],
  ["hover:bg-white/10", "hover:bg-dg-panel-hi"],
  ["bg-black/40", "bg-dg-ink"],
  ["bg-black/60", "bg-dg-ink"],

  // Borders and dividers
  ["border-white/10", "border-dg-bevel-dark"],
  ["border-white/5", "border-dg-ink"],
  ["divide-white/5", "divide-dg-ink"],
  ["divide-white/10", "divide-dg-bevel-dark"],

  // Text. Four greys become three roles: readable, quieter, disabled.
  ["text-gray-100", "text-white"],
  ["text-gray-200", "text-white"],
  ["text-gray-300", "text-dg-muted"],
  ["text-gray-400", "text-dg-muted"],
  ["text-gray-500", "text-dg-bevel"],
  ["text-gray-600", "text-dg-bevel-dark"],
  ["text-gray-700", "text-dg-bevel-dark"],
  ["text-gray-900", "text-dg-ink"],
  ["text-white/60", "text-dg-muted"],
  ["text-white/40", "text-dg-bevel"],

  // The one accent the app used everywhere. Green, because the game's affirmative is green.
  ["bg-indigo-600", "bg-dg-green"],
  ["hover:bg-indigo-500", "hover:bg-dg-lime"],
  ["bg-indigo-500", "bg-dg-green"],
  ["text-indigo-400", "text-dg-cyan"],
  ["text-indigo-300", "text-dg-cyan"],
  ["border-indigo-500/50", "border-dg-cyan"],
  ["border-indigo-500", "border-dg-cyan"],
  ["bg-indigo-500/10", "bg-dg-cyan/10"],
  ["text-violet-400", "text-dg-magenta"],

  // Status colours, mapped onto the six accents and nothing else.
  ["text-amber-400", "text-dg-gold"],
  ["text-amber-300", "text-dg-gold"],
  ["bg-amber-400/10", "bg-dg-ink"],
  ["border-amber-400/20", "border-dg-gold"],
  ["border-amber-400", "border-dg-gold"],
  ["text-red-400", "text-dg-red-hi"],
  ["text-red-500", "text-dg-red-hi"],
  ["bg-red-600", "bg-dg-red"],
  ["text-emerald-400", "text-dg-lime"],
  ["text-green-400", "text-dg-lime"],
  ["text-green-500", "text-dg-lime"],
  ["text-blue-400", "text-dg-cyan"],
  ["text-purple-400", "text-dg-magenta"],
  ["text-yellow-400", "text-dg-gold"],
  ["text-orange-400", "text-dg-gold"],
  ["text-orange-300", "text-dg-gold"],
];

// Corners and soft shadows: the two things that make a UI look modern. Removed by regex, because
// a class list can carry rounded-xl, rounded-t-lg, rounded-full and a bare rounded interchangeably.
// Lookarounds rather than "whitespace before", because a class list also begins right after a
// backtick or a brace (`className={`rounded-lg …`}`), which the first version of this quietly missed.
const RADIUS = /(?<![a-z0-9-])rounded(?:-[a-z0-9]+)*(?![a-z0-9-])/g;
const SOFT_SHADOW = /(?<![a-z0-9-])shadow-(?:sm|md|lg|xl|2xl|inner)(?![a-z0-9-])/g;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if ([".tsx", ".ts"].includes(extname(entry))) out.push(full);
  }
  return out;
}

/** Collapse the double spaces that removing a class leaves behind, inside string literals only. */
function tidy(literal) {
  return literal.replace(/[ \t]{2,}/g, " ");
}

const files = walk(join(ROOT, "src"));
const report = [];
let totalChanges = 0;

for (const file of files) {
  const before = readFileSync(file, "utf8");
  let text = before;
  const hits = new Map();

  for (const [from, to] of RULES) {
    const count = text.split(from).length - 1;
    if (count > 0) {
      text = text.split(from).join(to);
      hits.set(from, count);
    }
  }

  const beforeRounded = (text.match(RADIUS) || []).length;
  if (beforeRounded) {
    text = text.replace(RADIUS, "");
    hits.set("rounded-*", beforeRounded);
  }
  const beforeShadow = (text.match(SOFT_SHADOW) || []).length;
  if (beforeShadow) {
    text = text.replace(SOFT_SHADOW, "");
    hits.set("shadow-* (soft)", beforeShadow);
  }

  // Only touch literals that look like a class list: no angle brackets, no parentheses, one line.
  text = text.replace(/"([^"\n]*)"/g, (whole, inner) => {
    if (inner.includes("<") || inner.includes("(") || inner.includes(")")) return whole;
    if (!/[ \t]{2,}/.test(inner)) return whole;
    return `"${tidy(inner)}"`;
  });

  const changed = text !== before;
  if (changed) {
    const n = [...hits.values()].reduce((a, b) => a + b, 0);
    totalChanges += n;
    report.push({ file: relative(ROOT, file), n, hits });
    if (APPLY) writeFileSync(file, text);
  }
}

console.log(APPLY ? "APPLIED" : "DRY RUN (pass --apply to write)\n");
for (const { file, n, hits } of report.sort((a, b) => b.n - a.n)) {
  console.log(`${String(n).padStart(4)}  ${file}`);
  const top = [...hits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  for (const [k, v] of top) console.log(`        ${String(v).padStart(3)}  ${k}  →  ${RULES.find((r) => r[0] === k)?.[1] ?? "(removed)"}`);
}
console.log(`\n${report.length} files, ${totalChanges} replacements`);

// ── What is LEFT: anything the table did not know about still shows up here, by name, so it can
// ── be added deliberately instead of being quietly restyled or quietly forgotten.
const LEFTOVER = [
  "bg-[#1a1a1a]", "bg-[#141414]", "bg-white/5", "bg-white/10", "border-white/10", "border-white/5",
  "text-gray-100", "text-gray-200", "text-gray-300", "text-gray-400", "text-gray-500",
  "text-gray-600", "text-gray-700", "text-gray-900", "bg-indigo-600", "hover:bg-indigo-500",
  "bg-indigo-500", "text-indigo-400", "text-amber-400", "text-red-400", "text-emerald-400",
  "text-green-400", "text-blue-400", "text-purple-400", "text-yellow-400", "text-orange-400",
  "rounded-", "shadow-sm", "shadow-md", "shadow-lg", "shadow-xl", "shadow-inner",
];
const leftovers = new Map();
for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const pat of LEFTOVER) {
    const n = text.split(pat).length - 1;
    if (n) leftovers.set(pat, (leftovers.get(pat) || 0) + n);
  }
}
console.log(
  leftovers.size
    ? `\nWHAT IS LEFT (add a rule for these if they matter):\n` +
        [...leftovers.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `  ${String(v).padStart(3)}  ${k}`).join("\n")
    : `\nNothing left: no old idiom survives anywhere in src/.`
);
