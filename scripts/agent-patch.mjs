#!/usr/bin/env node
// A PATCH THAT CANNOT HALF-APPLY.
//
// WHY THIS EXISTS (2026-10-14): roughly nine of my edits that day failed, because the SEARCH text was written
// from memory while a SECOND session was editing the same files — and when one block of a batch failed, the
// other blocks still applied, so I then had to read the file again just to learn which part had landed. Each
// of those cost two round trips. This script makes that impossible:
//
//   EVERY block must match EXACTLY ONCE in its file, or NOTHING is written anywhere.
//
// And when a block does not match, you do not get "no sufficiently similar match" — you get the closest lines
// in the file, WITH line numbers, ready to copy. Guessing is what wastes the time; the hint is what removes it.
//
// Usage:
//   node scripts/agent-patch.mjs patch.json            # dry run: says exactly what would change
//   node scripts/agent-patch.mjs patch.json --apply    # writes, all or nothing
//   node scripts/agent-patch.mjs --stdin --apply < patch.json
//
// patch.json:
//   [{ "file": "src/lib/example.ts", "find": "exact old text", "replace": "exact new text" }]

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const fromStdin = argv.includes("--stdin");
const path = argv.find((a) => !a.startsWith("--"));

function die(message) {
  console.error(message);
  process.exit(1);
}

let blocks;
try {
  const raw = fromStdin ? readFileSync(0, "utf8") : readFileSync(resolve(path ?? ""), "utf8");
  blocks = JSON.parse(raw);
} catch (err) {
  die(`could not read the patch: ${err.message}\n  (write the blocks to a JSON file, or pipe them with --stdin)`);
}

if (!Array.isArray(blocks) || blocks.length === 0) die("the patch must be a non-empty array of blocks");

/** How many times does `find` occur in `text`? Used to demand exactly one. */
const occurrences = (text, find) => text.split(find).length - 1;

/** Lines that look closest to the search text — the hint that replaces a guess. */
function nearestLines(text, find, limit = 3) {
  const wanted = (find.split("\n").find((l) => l.trim().length > 8) ?? find).trim();
  const wantedWords = new Set(wanted.split(/\s+/).filter(Boolean));
  if (wantedWords.size === 0) return [];
  const scored = text.split("\n").map((line, index) => {
    const words = line.trim().split(/\s+/).filter(Boolean);
    const hits = words.filter((w) => wantedWords.has(w)).length;
    return { index: index + 1, line, score: words.length ? hits / Math.max(wantedWords.size, words.length) : 0 };
  });
  return scored
    .filter((s) => s.score >= 0.3)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// ---- 1. CHECK EVERYTHING FIRST. Nothing is written until all blocks are proven. ----
const files = new Map();
/** Each file's dominant line ending, so a patch cannot silently rewrite a CRLF file as LF (or the reverse). */
const eols = new Map();
const problems = [];

blocks.forEach((block, i) => {
  const label = `block ${i + 1} (${block.file})`;
  if (typeof block?.file !== "string" || typeof block?.find !== "string" || typeof block?.replace !== "string") {
    problems.push(`${label}: needs { file, find, replace } — all strings`);
    return;
  }
  if (!files.has(block.file)) {
    try {
      const raw = readFileSync(resolve(block.file), "utf8");
      // MATCH ON \n ALWAYS. Git rewrites line endings on checkout (CRLF on Windows), so a `find` written with
      // plain \n would never match — and that failure looks exactly like a wrong anchor, which is the thing
      // this tool exists to stop. Normalise going in, restore the file's own ending coming out.
      eols.set(block.file, raw.includes("\r\n") ? "\r\n" : "\n");
      files.set(block.file, raw.replace(/\r\n/g, "\n"));
    } catch (err) {
      problems.push(`${label}: cannot read the file — ${err.message}`);
      return;
    }
  }
  const text = files.get(block.file);
  const count = occurrences(text, block.find);
  if (count === 0) {
    const hints = nearestLines(text, block.find);
    problems.push(
      `${label}: NOT FOUND. Closest lines in that file:\n` +
        (hints.length
          ? hints.map((h) => `    ${String(h.index).padStart(4)} | ${h.line.trim()}`).join("\n")
          : "    (nothing similar — re-read the region)")
    );
  } else if (count > 1) {
    problems.push(`${label}: matches ${count} times. Add surrounding lines until it is unique.`);
  }
});

if (problems.length > 0) {
  console.error(`\nNOTHING WAS WRITTEN — ${problems.length} of ${blocks.length} block(s) cannot be applied:\n`);
  console.error(problems.join("\n\n"));
  console.error(`\nNothing was changed. Read the region, fix the block, run again.\n`);
  process.exit(1);
}

// ---- 2. APPLY, per file, reporting the line numbers that moved. ----
const summary = [];
for (const block of blocks) {
  const before = files.get(block.file);
  const lineOf = before.slice(0, before.indexOf(block.find)).split("\n").length;
  const after = before.replace(block.find, block.replace);
  files.set(block.file, after);
  summary.push({
    file: block.file,
    line: lineOf,
    removed: block.find.split("\n").length,
    added: block.replace.split("\n").length,
  });
}

if (apply) {
  for (const [file, text] of files) {
    writeFileSync(resolve(file), text.replace(/\n/g, eols.get(file) ?? "\n"), "utf8");
  }
}

console.log(`${apply ? "APPLIED" : "DRY RUN (add --apply)"} — ${blocks.length} block(s), all matched exactly once:\n`);
for (const s of summary) {
  console.log(
    `  ${s.file}:${s.line}  ${s.removed} line(s) → ${s.added} line(s)${s.added === 0 ? "  (DELETION)" : ""}`
  );
}
if (!apply) console.log(`\nNothing was written. Re-run with --apply.`);
