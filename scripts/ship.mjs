#!/usr/bin/env node
// ONE COMMAND FOR THE GATE.
//
// WHY THIS EXISTS (2026-10-14): shipping one change took four separate commands — tsc, the cheap tier, the
// eval, the guard, then a deploy — and because each was a separate message I habitually shipped per EDIT
// rather than per FEATURE: about eight production deploys in a day, 2 minutes of waiting each, plus four
// eval cycles at 10 minutes. None of that waiting produced a single insight; it was pure latency.
//
// So: `npm run ship` does the whole gate in one call and prints ONE summary. `npm run ship -- --deploy`
// also deploys when everything is green. Nothing here is new logic — it is the existing scripts, run in the
// right order, with the answer at the end instead of in four places.
//
// The guard is what makes the eval decision FOR you: it hashes the files whose content decides what the
// assistant says or writes, so if that hash has not moved since the last eval, the eval's verdict still
// stands and re-running it would only burn ten minutes.
//
// Usage:
//   npm run ship                 tsc + cheap tier + (eval if the behaviour hash moved) + guard
//   npm run ship -- --deploy     the same, then `vercel --prod` when green
//   npm run ship -- --fast       skip the cheap tier (tsc + eval-if-needed + guard only)

import { execSync } from "node:child_process";

const argv = process.argv.slice(2);
const deploy = argv.includes("--deploy");
const fast = argv.includes("--fast");

const results = [];

function step(name, command, { timeout = 900_000, allowFail = false } = {}) {
  process.stdout.write(`\n=== ${name} ===\n`);
  try {
    const output = execSync(command, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout });
    const tail = output.trim().split("\n").slice(-6).join("\n");
    if (tail) console.log(tail);
    results.push({ name, ok: true });
    return { ok: true, output };
  } catch (err) {
    const output = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    console.log(output.trim().split("\n").slice(-25).join("\n"));
    results.push({ name, ok: allowFail });
    return { ok: false, output };
  }
}

function summary() {
  console.log(`\n=== SHIP SUMMARY ===`);
  // Three states, not two: a step that is ALLOWED to fail (the known reds) says WARN. Printing OK beside
  // failing tests is how a gate teaches you to skim past it.
  for (const r of results) console.log(`  ${r.ok ? (r.warn ? "WARN" : "OK  ") : "FAIL"}  ${r.name}`);
}

// 1. types first: cheapest way to catch a broken edit, and nothing below it means anything if this fails.
const tsc = step("tsc", "npx tsc --noEmit");
if (!tsc.ok) {
  summary();
  console.log(`\nSTOPPED: the code does not typecheck. Nothing was deployed.`);
  process.exit(1);
}

// 2. the cheap tier: ~2 minutes, no model calls, and it is what caught the "ticking must not resolve it"
//    contract the day this script was written. Skippable, never advisable.
if (!fast) {
  const cheap = step("cheap tier", "node scripts/test-all.mjs", { allowFail: true });
  // The step is allowed to be red (there are pre-existing reds), but the SUMMARY must never call it OK:
  // a green tick beside failing tests is how a tool teaches you to ignore failures.
  if (!cheap.ok) {
    // Only the RUNNER's per-FILE lines, not the inner "FAIL" labels the test files print themselves — the
    // first version of this matched those and reported "11 failing: stopwords, 2., 3.", which is worse than
    // saying nothing. A warning that misnames what is broken is a warning nobody can act on.
    const reds = (cheap.output.match(/^FAIL\s+(\S+\.(?:ts|mjs))/gm) ?? []).map((l) => l.replace(/^FAIL\s+/, ""));
    const row = results.findLast((r) => r.name === "cheap tier");
    if (row) {
      row.name =
        `cheap tier — ${reds.length} file(s) failing: ${reds.join(", ")}` +
        `${reds.length === 0 ? " (no file-level line found; read the output above)" : ""}`;
      // Allowed to be red, but it must never wear the same green tick as a passing step.
      row.warn = true;
    }
  }
}

// 3. the eval, but only if the behaviour hash moved: an eval is valid only for the code it ran against.
const guardBefore = step("guard (before)", "node scripts/eval-guard.mjs", { allowFail: true });
const guardSaysCurrent = /OK — the recorded eval is current/.test(guardBefore.output ?? "");
if (!guardSaysCurrent) {
  console.log(`\nthe behaviour hash moved, so the last eval says nothing about this code — running it now`);
  step("eval", "npm run eval -- --compare");
  step("guard (after)", "node scripts/eval-guard.mjs");
} else {
  console.log(`\nthe behaviour hash is unchanged: the recorded eval still stands, no eval needed`);
}

summary();

if (deploy) {
  const green = results.every((r) => r.ok);
  if (!green) {
    console.log(`\nNOT DEPLOYING: something above failed.`);
    process.exit(1);
  }
  step("deploy", "npx vercel --prod --yes", { timeout: 600_000 });
  summary();
  console.log(`\nDeployed. Verify it in production with one cheap call — a 401/200 pair, a row, a message.`);
} else {
  console.log(`\nGreen unless a line above says FAIL. Add --deploy to push it.`);
}
