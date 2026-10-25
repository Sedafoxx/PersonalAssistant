#!/usr/bin/env node
// THE GUARD: has Nova's behaviour changed since the last eval run?
//
// WHY THIS EXISTS, in his words (2026-10-09): "are you running these evals in the future? i can count
// on that?" — and the honest answer was NO, because remembering is not a mechanism. On 2026-10-08/09
// the persona and the agent loop were changed twice and the eval was never run; the failure he felt
// that morning was already a red eval case at the time.
//
// So this is the mechanism instead of the promise: it hashes the files that decide behaviour
// (evals/behavior-files.mjs) and compares that to the hash stamped into scripts/evals/last-run.json
// by the eval runner. If they differ, the last eval says nothing about the current code and this
// exits non-zero — a behaviour change cannot pass unnoticed.
//
// Run: npm run eval:guard        (passes only when the eval is CURRENT)
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BEHAVIOR_FILES, behaviorHash } from "./evals/behavior-files.mjs";

const current = behaviorHash();
const resultFile = join("scripts", "evals", "last-run.json");
let stamped = null;
let when = null;
let passed = null;
let total = null;
let reds = [];
try {
  if (existsSync(resultFile)) {
    const snapshot = JSON.parse(readFileSync(resultFile, "utf8"));
    stamped = snapshot.behaviorHash ?? null;
    when = snapshot.ranAt ?? null;
    passed = typeof snapshot.passed === "number" ? snapshot.passed : null;
    total = typeof snapshot.total === "number" ? snapshot.total : null;
    reds = (snapshot.results ?? []).filter((r) => r.ok === false).map((r) => r.id);
  }
} catch {
  stamped = null;
}

console.log(`behaviour hash now: ${current}`);
console.log(
  `last eval:          ${stamped ?? "(none)"}${when ? `  (${String(when).slice(0, 16).replace("T", " ")})` : ""}`
);

if (!stamped) {
  console.error(
    `\nFAIL — no FULL eval has been recorded for this code.\n` +
      `  Run: npm run eval -- --compare\n` +
      `  (a --only run does not stamp the hash, because it does not cover all the cases)`
  );
  process.exit(1);
}
if (stamped !== current) {
  console.error(
    `\nFAIL — Nova's behaviour changed since the last eval.\n` +
      `  behaviour files: ${BEHAVIOR_FILES.join(", ")}\n` +
      `  The last eval says NOTHING about the current code.\n` +
      `  Run: npm run eval -- --compare   (then, if it is genuinely better: npm run eval:baseline)`
  );
  process.exit(1);
}
// A RED EVAL CANNOT AUTHORISE A DEPLOY (2026-10-21).
//
// Until today this file only compared HASHES, so a run that failed 6 of 8 cases still stamped the current code as
// "covered" — and the next deploy of that same code sailed through with the eval skipped. That is worse than no
// guard: it converts a red result into a green one by waiting a few minutes. Found on 2026-10-21, in the run that
// fixed the duplicate answers: the gate had just pushed code whose eval said 6/8.
//
// The record already carries `passed`/`total`, so the question is asked directly. `partial` runs never reach here
// (they do not stamp the hash), so this can only see a full run.
if (passed !== null && total !== null && passed < total) {
  console.error(
    `\nFAIL — the recorded eval has ${total - passed} red case(s): ${reds.join(", ") || "(unnamed)"}\n` +
      `  ${passed}/${total} passed. A red eval does not authorise a deploy, however current it is.\n` +
      `  Fix the case (or, if the baseline genuinely moved, \`npm run eval:baseline\` with the reason in the commit).\n` +
      // THE WAY OUT, SPELLED OUT (2026-10-25). \`ship\` runs this guard BEFORE the eval, so a red stamp blocks
      // the very command that could refresh it — a session reading only "fix the case" looks stuck. The door is
      // \`npm run eval -- --compare\`, which re-measures and re-stamps without deploying anything.
      `  To re-measure first (this is the door): npm run eval -- --compare`
  );
  process.exit(1);
}

console.log("\nOK — the recorded eval is current for this exact code.");
