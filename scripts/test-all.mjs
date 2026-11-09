#!/usr/bin/env node
// ONE command for every test script, because "did you run all the tests?" has to
// be answerable with a single line instead of a memory.
//
// WHY THIS EXISTS: the tests are not one suite. They grew one per feature, some
// make REAL LLM calls, some write to the live database (and clean up after
// themselves), and until now each was run individually and only when it felt
// relevant. That is exactly how a regression slips through: when the Coach tab
// was deleted, nothing re-checked that the memory panel still worked, and
// brief-test kept asserting a section title that had been renamed.
//
// So: two tiers. `cheap` is DB-only (plus embeddings) and can be run after every
// change. `llm` costs real model calls, writes real rows, and is run
// deliberately — before a deploy, or when a change touches the model's path.
//
// Run: node scripts/test-all.mjs                       # the cheap tier
//      node scripts/test-all.mjs --tier all            # everything
//      node scripts/test-all.mjs --tier llm            # only the costly ones
//      node scripts/test-all.mjs --only brief          # one file, by substring
//      node scripts/test-all.mjs --verbose             # stream each test's output
//
// A test PASSES when its exit code is 0 and its output contains no "FAIL" line.
// Exit code 1 if anything failed, so this is usable as a gate.
import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** tier: "cheap" = no model call, "llm" = makes real completions (costs money). */
const TESTS = [
  { file: "todo-lifecycle-test.ts", tier: "cheap", what: "todo resolution: done work leaves the day, history survives" },
  { file: "llm-test.ts", tier: "cheap", what: "one model client and one model name, so the provider switch cannot half-apply" },
  { file: "voice-test.ts", tier: "cheap", what: "the register rules reach every prose prompt and none of the JSON extractors" },
  { file: "loops-editable-test.ts", tier: "cheap", what: "promises and threads can be closed, reworded and dropped by their words" },
  { file: "chat-order-test.ts", tier: "cheap", what: "a question is never rendered after its answer (the same-instant tie)" },
  { file: "block-policy-test.ts", tier: "cheap", what: "the apps-until-done decision, and that its endpoint is gated" },
  { file: "usage-test.ts", tier: "cheap", what: "what the phone reports: idempotent uploads, honest summaries" },
  { file: "intention-test.ts", tier: "cheap", what: "the morning intention: partial saves never erase, gratitude stays a list" },
  { file: "feed-medium-test.ts", tier: "cheap", what: "the medium chooser: threads is short, articles include HN/arXiv, a typo means ALL" },
  { file: "bluesky-accounts-test.ts", tier: "cheap", what: "bluesky by named account: only the account's own posts, real permalinks, capped picks" },
  { file: "brief-day-test.ts", tier: "cheap", what: "the daily brief after the New-chat button: once per day, never twice, still shows" },
  { file: "chat-days-test.ts", tier: "cheap", what: "the chat's date separators: once per day change, never mid-session, 04:00 boundary" },
  { file: "options-test.ts", tier: "cheap", what: "event options are POSSIBILITIES, not tasks: one row per poster, offered by day" },
  { file: "images-test.ts", tier: "cheap", what: "a poster becomes text: images are recognised, and vision stays on OPENAI_API_KEY (not the swappable chat client)" },
  { file: "affirmations-test.ts", tier: "cheap", what: "the block at the top of Today reads a note: stable within a day, rotating across days, nothing invented" },
  { file: "weekly-review-test.ts", tier: "cheap", what: "the weekly review: his own sentences verbatim, an empty week is NOT invented, and it may not become a task list or a diagnosis" },
  { file: "reminders-test.ts", tier: "cheap", what: "reminders: the Vienna↔UTC conversion is DST-correct on the switch day, delivery is idempotent, and the phone's exact alarm silences the server" },
  { file: "jobs-test.ts", tier: "cheap", what: "the background queue: one intention is one job, a claim is atomic, an expired lease is reclaimed, retries stop and say why" },
  { file: "job-not-before-test.ts", tier: "cheap", what: "a job may not be claimed before its not_before: the chat turn's own retry waits 90s so the stream cannot be answered twice (2026-10-20, two contradictory replies 11s apart)" },
  { file: "week-test.ts", tier: "cheap", what: "the week view's contract: four kinds in one list on the right day and time, a reminder never doubling as a todo, and a kind switch that leaves one block" },
  { file: "chat-timing-test.ts", tier: "cheap", what: "a turn's duration survives into the transcript: the user row is when he asked, the reply row when it answered, and the order stays strict" },
  { file: "composer-test.ts", tier: "cheap", what: "the composer is never locked and he can type ahead: a message sent mid-turn is queued and drained one turn at a time, and the box shrinks the moment it is empty (his report, 2026-10-26)" },
  { file: "goal-overview-test.ts", tier: "cheap", what: "the Today tab's three horizons: day streaks first, then '1/1 diese Woche', then the month — one goal in ONE bucket, nothing guessed into a horizon it does not have" },
  { file: "drift-test.ts", tier: "cheap", what: "the drift report's own thresholds: a vanished branch, a changed argument shape, a jump in answers without a tool call and a new failure are FLAGGED — while a week with less use, or one event, is not" },
  { file: "chat-turn-job-test.ts", tier: "llm", what: "the queue finishes a turn the route could not: his message is answered by a chat_turn job, in the conversation, after the question — and a job without its message fails instead of guessing" },
  { file: "register-identity-test.ts", tier: "cheap", what: "one register, one identity: Kühlschrank and kuehlschrank are the same name" },
  { file: "goal-kind-test.ts", tier: "cheap", what: "one goal, both natures: 'both' keeps a streak AND owns its number through a tree" },
  { file: "search-rank-test.ts", tier: "cheap", what: "search ranking + bilingual query normalisation (position, not presence)" },
  { file: "memory-retrieval-test.ts", tier: "cheap", what: "retrieval: floor, per-topic cap, stale labelling" },
  { file: "youtube-quality-test.ts", tier: "cheap", what: "view-count parsing + the video quality cap (pure)" },
  { file: "memory-slots-test.ts", tier: "cheap", what: "the slot vocabulary the extractor reuses (topics + matching keys)" },
  { file: "day-phase-test.ts", tier: "cheap", what: "the assistant knows what time it is: the parts of the day, and what each one means for advice" },
  { file: "memory-hygiene-test.ts", tier: "cheap", what: "one slot per truth, and nothing durable that is really about now" },
  { file: "feed-rules-test.ts", tier: "cheap", what: "Apple links are refused, and a tap is translated before the ranker sees it" },
  { file: "db-backup-test.ts", tier: "cheap", what: "the backup restores a destroyed row and never overwrites a newer one" },
  { file: "conversations-test.ts", tier: "cheap", what: "a conversation is found by its id alone, so a chat follows you between devices" },
  { file: "same-checkmark-test.ts", tier: "cheap", what: "one item, one checkmark: both views write one field, resolution stays separate" },
  { file: "habits-test.ts", tier: "cheap", what: "habit streaks: the union of every source, idempotent, derived progress" },
  { file: "prompt-test.ts", tier: "cheap", what: "the persona: his name, the length budget, the truth rules" },
  { file: "tool-events-test.ts", tier: "cheap", what: "every tool call is logged, a bad id is refused, a list write is verified" },
  { file: "day-dedupe-test.ts", tier: "cheap", what: "a task he did not do is the same task tomorrow (moved, not duplicated)" },
  { file: "claim-check-test.ts", tier: "cheap", what: "a claim with no call behind it is caught, an honest answer is left alone" },
  { file: "atomic-writes-test.ts", tier: "cheap", what: "a plan written in one call (idempotent), one appointment row, rules that stay rules" },
  { file: "registers-test.ts", tier: "cheap", what: "a register is kept current: 'Linsen sind alle' removes a line, nothing accumulates" },
  { file: "auth-gate-test.ts", tier: "cheap", what: "who gets in: the browser, the NextAuth handshake, the crons, and the one owner" },
  { file: "rewards-test.ts", tier: "cheap", what: "the coin economy cannot mint or lose money: idempotent payouts, exponential prices, refusals that change nothing" },
  { file: "day-lifecycle-test.ts", tier: "cheap", what: "a habit todo expires with its day instead of resurfacing forever, and a todo can leave today without being deleted" },
  { file: "options-test.ts", tier: "cheap", what: "event options: a possibility, not a task and not a booking (his calendar note, 2026-10-10)" },
  // The eval tier: behaviour on his own sentences. It makes model calls, so it runs in --tier all (and
  // on its own via `npm run eval`), never in the fast loop.
  { file: "eval-run.ts", tier: "eval", what: "behaviour on his own cases: the tool calls made, the state left behind, and how many turns it took" },
  { file: "backup-alarm-test.ts", tier: "cheap", what: "the backup alarm judges staleness right and is scheduled after the backup" },
  { file: "memory-test.ts", tier: "llm", what: "commitments ledger, loops lifecycle, capture check" },
  { file: "memory-oneshop-test.ts", tier: "llm", what: "one write path (facts only) + consolidation safety" },
  { file: "review-test.ts", tier: "llm", what: "nightly review: one row per run, it reports and changes nothing" },
  { file: "brief-test.ts", tier: "llm", what: "the brief reports state and changes none of it" },
  { file: "backlog-test.ts", tier: "llm", what: "planning ammunition reaches the model and the tool" },
  { file: "coach-test.ts", tier: "llm", what: "check-in generation + day plan, then restores your rows" },
  { file: "feed-test.ts", tier: "llm", what: "interest derivation + a real discovery round" },
  { file: "feed-rank-test.ts", tier: "llm", what: "the real ranker, on calibration and junk cases" },
  { file: "feed-page-test.ts", tier: "llm", what: "paging the pool, top-up cost, in-app reading" },
  { file: "journal-ai-test.ts", tier: "llm", what: "journal memory round-trip and reflect" },
  { file: "agent-test.ts", tier: "llm", what: "the coding agent" },
  { file: "feature-test.ts", tier: "llm", what: "Alexa skill features" },
  { file: "alexa-smoke.ts", tier: "llm", what: "Alexa end-to-end smoke" },
];

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i === -1 ? fallback : args[i + 1];
};
const tier = flag("--tier", "cheap");
const only = flag("--only", null);
const verbose = args.includes("--verbose");
const perTestTimeout = Number(flag("--timeout", "600")) * 1000;

const selected = TESTS.filter((t) => {
  if (only && !t.file.includes(only)) return false;
  if (tier === "all") return true;
  return t.tier === tier;
});

if (!selected.length) {
  console.log(`No tests match --tier ${tier}${only ? ` --only ${only}` : ""}.`);
  process.exit(0);
}

console.log(
  `Running ${selected.length} test${selected.length === 1 ? "" : "s"} (tier: ${tier})` +
    (tier === "llm" || tier === "all"
      ? " — these make REAL model calls and write real rows.\n"
      : " — no model calls.\n")
);

const results = [];
for (const t of selected) {
  const path = `scripts/${t.file}`;
  if (!existsSync(path)) {
    console.log(`SKIP  ${t.file} (missing)`);
    results.push({ ...t, status: "missing", pass: 0, fail: 0, seconds: 0 });
    continue;
  }
  const started = Date.now();
  const run = spawnSync(
    process.execPath,
    ["--env-file=.env.local", "--import", "tsx", path],
    { encoding: "utf8", timeout: perTestTimeout, maxBuffer: 32 * 1024 * 1024 }
  );
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  const pass = (out.match(/^\s*PASS\b/gm) ?? []).length;
  const fail = (out.match(/^\s*FAIL\b/gm) ?? []).length;
  const crashed = run.error || run.status === null;
  // A test that cannot run here is not a failing test. agent-test needs a local
  // worker (`npm run agent`); reporting that as "5 checks failed" sends you
  // hunting for five broken features that are all one missing process.
  const skipLine = out.match(/^\s*SKIPPED[^\n]*/m)?.[0]?.trim();
  const status = crashed
    ? "crash"
    : skipLine
      ? "skipped"
      : run.status === 0 && fail === 0
        ? "ok"
        : "failed";

  console.log(
    `${status === "ok" ? "PASS" : status.toUpperCase().padEnd(7)} ${t.file}  (${seconds}s, ${pass} pass / ${fail} fail)`
  );
  console.log(`      ${t.what}`);
  if (status === "crash") {
    console.log(`      !! ${run.error?.message ?? "process died"}${run.signal ? ` (signal ${run.signal})` : ""}`);
  }
  if (status === "skipped") {
    console.log(`      -- ${skipLine}`);
    const why = out.split("\n").find((l) => /start it with/.test(l));
    if (why) console.log(`      -- ${why.trim()}`);
  }
  if (verbose || status !== "ok") {
    // On failure the individual FAIL lines matter more than the transcript.
    const lines = out.split("\n").filter((l) => /FAIL|Error|error:|^NOTE/.test(l));
    for (const l of (status === "ok" ? out.split("\n") : lines).slice(0, 60)) {
      if (l.trim()) console.log(`      | ${l.trim()}`);
    }
  }
  results.push({ ...t, status, pass, fail, seconds });
}

// Leave a trace for the system map (plans/system-map.html), so "what exists and
// does it work" is one page instead of two commands.
try {
  mkdirSync(join(process.cwd(), "plans"), { recursive: true });
  writeFileSync(
    join(process.cwd(), "plans", "test-status.json"),
    JSON.stringify(Object.fromEntries(results.map((r) => [r.file, r.status])), null, 2)
  );
} catch {
  // a report file is a convenience, never a reason to fail the run
}

const ok = results.filter((r) => r.status === "ok").length;
const skipped = results.filter((r) => r.status === "skipped").length;
const bad = results.length - ok - skipped;
console.log("\n================ SUMMARY ================");
for (const r of results) {
  const mark =
    r.status === "ok" ? "  ok   " : r.status === "skipped" ? " skip  " : " FAIL  ";
  console.log(
    `${mark} ${r.file.padEnd(26)} ${String(r.seconds).padStart(6)}s  ${r.pass}p/${r.fail}f` +
      (r.status === "skipped" ? "  (needs a local process)" : "")
  );
}
console.log(
  `${ok}/${results.length} passed` +
    (skipped ? `, ${skipped} skipped` : "") +
    (bad ? ` — ${bad} NEED ATTENTION` : "")
);
if (tier === "cheap") {
  console.log("(cheap tier only; run --tier llm for the model-touching tests)");
}
process.exit(bad === 0 ? 0 : 1);
