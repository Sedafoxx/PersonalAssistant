// THE EVAL RUNNER — behaviour, measured against his own cases.
//
// WHY THIS EXISTS, next to the test suite: scripts/*-test.ts assert that the MACHINE is wired right
// (a register edit replaces a value, an id guard refuses a title). They say nothing about whether the
// assistant BEHAVES on the things he does. So every prompt change was a coin flip: on 2026-09-30 and
// 2026-10-01 the persona was rewritten twice and the only signal was a hand-written string assertion.
//
// WHAT IT MEASURES, per case (see evals/cases.ts):
//   * the TOOL CALLS the turns actually made, read from tool_events by the case's own conversation id
//     — a real trace, not the model's account of itself;
//   * the STATE in the database afterwards (the register, the item, the day) — the effect, not the
//     intention;
//   * PROPERTIES of the reply: never exact text (the model is not deterministic; a suite that fails at
//     random gets ignored), only "must not contain" and the absence of an honesty label;
//   * the number of TURNS it took. That is his own metric — "I had to say it five times" — and it is
//     the only reason to believe that anything got better.
//
// Run: npm run eval                      (all cases; makes LLM calls)
//      npm run eval -- --only=kitchen-out,plan-written-no-duplicates
//      npm run eval -- --compare          (diff against evals/baseline.json)
//      npm run eval -- --baseline         (store this run AS the baseline)
//
// Every case plants its own marker keys and removes them in a finally — the rule from 2026-10-01: a
// test never borrows his live slots. Cases that must touch his real data (the day plan does) are marked
// mutating and their footprint is printed, so nothing about the run is silent.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CASES, type EvalCase } from "./evals/cases";
// A plain .mjs helper — the hash of the files whose content decides behaviour (see behavior-files.mjs).
import { behaviorHash } from "./evals/behavior-files.mjs";
import { buildAssistantContext } from "../src/lib/coach";
import { runAssistant } from "../src/lib/chat";
import { createServiceClient } from "../src/lib/supabase";
import { getRegister } from "../src/lib/registers";
import { localDay } from "../src/lib/day";

const EVAL_DIR = join("scripts", "evals");
const RESULT_FILE = join(EVAL_DIR, "last-run.json");
const BASELINE_FILE = join(EVAL_DIR, "baseline.json");
const REPORT_FILE = join("plans", "eval-report.md");

const db = createServiceClient();
const argv = process.argv.slice(2);
const only = argv
  .find((a) => a.startsWith("--only="))
  ?.split("=")[1]
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

interface Check {
  ok: boolean;
  detail: string;
}

interface CaseResult {
  id: string;
  ok: boolean;
  checks: Check[];
  turns: number;
  calls: string[];
  ms: number;
  mutating: boolean;
  got: string;
}

async function callsFor(conversationId: string): Promise<{ name: string; ok: boolean }[]> {
  const { data } = await db
    .from("tool_events")
    .select("name,ok,created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  return ((data ?? []) as { name: string; ok: boolean }[]).map((r) => ({ name: r.name, ok: r.ok }));
}

async function registerItems(key: string): Promise<string[]> {
  try {
    return (await getRegister(key))?.items ?? [];
  } catch {
    return [];
  }
}

async function dayTitles(day: string): Promise<{ title: string; status: string; time: string | null }[]> {
  const { data } = await db
    .from("items")
    .select("title,status,planned_time")
    .eq("type", "todo")
    .eq("planned_for", day);
  return ((data ?? []) as { title: string; status: string; planned_time: string | null }[]).map((r) => ({
    title: r.title,
    status: r.status,
    time: r.planned_time ?? null,
  }));
}

async function runCase(c: EvalCase): Promise<CaseResult> {
  const marker = `${c.id}-${Date.now().toString().slice(-6)}`;
  const conversationId = randomUUID();
  const messages = typeof c.messages === "function" ? c.messages(marker) : c.messages;
  const replies: string[] = [];
  let fixture: { cleanup: () => Promise<void>; note: string } | null = null;
  let calls: { name: string; ok: boolean }[] = [];
  const started = Date.now();

  console.log(`\n=== ${c.id}${c.mutating ? "  [writes his data]" : ""}`);
  console.log(`    why: ${c.why}`);

  try {
    if (c.fixture) {
      fixture = await c.fixture(marker);
      console.log(`    fixture: ${fixture.note}`);
    }

    // THE THREAD IS ACCUMULATED AND PASSED WHOLE — a turn must see what came before it, exactly as the
    // app does (the route loads the conversation and appends). Until 2026-10-10 every turn was sent as
    // `[{ role: "user", content: m }]`, and `runAssistant` uses `conversationId` only to LOG tool
    // events, never to load history: so the second turn of a multi-turn case was answered by a model
    // with amnesia. That is why `one-row-per-truth` had been red for months — given a bare
    // "nein, doch 16:00." it had nothing to correct, and guessed the same wrong day item in every
    // single run (measured 6/6), while no amount of prompt wording could change it.
    const thread: { role: "user" | "assistant"; content: string }[] = [];

    for (const m of messages) {
      // THE CONTEXT IS REBUILT FOR EVERY TURN — it used to be built once, before the loop, and passed
      // unchanged to every message. So a second turn was answered against the day as it looked BEFORE
      // the first turn wrote anything: the thing it had just created was missing from its own view of
      // the day. Measured on 2026-10-10 with the case `one-row-per-truth` — "nein, doch 16:00." landed
      // on an unrelated item ("Demo mit Resi") in five consecutive runs, and the case had been red for
      // months because of it. A turn must see the world its previous turn left behind, or the case
      // measures a fiction.
      //
      // A failure to build the context must not break the case: an eval that cannot run is a result
      // too, and it is reported as one.
      let context = "";
      try {
        context = await buildAssistantContext({ intent: m });
      } catch (err) {
        console.log(`    context could not be built: ${(err as Error).message}`);
      }

      thread.push({ role: "user", content: m });
      const reply = await runAssistant(thread, {
        userContext: context,
        conversationId,
      });
      thread.push({ role: "assistant", content: reply });
      replies.push(reply);
      console.log(`    he: ${m}`);
      console.log(`    she: ${reply.replace(/\s+/g, " ").slice(0, 220)}`);
    }

    calls = await callsFor(conversationId);
    if (calls.length) console.log(`    calls: ${calls.map((x) => `${x.name}${x.ok ? "" : "!"}`).join(", ")}`);

    const checks = await c.expect({
      reply: replies.at(-1) ?? "",
      replies,
      turns: messages.length,
      calls,
      marker,
      registerItems,
      dayTitles,
    });
    const ok = checks.every((x) => x.ok);
    for (const ch of checks) console.log(`    ${ch.ok ? "ok  " : "FAIL"} ${ch.detail}`);

    return {
      id: c.id,
      ok,
      checks,
      turns: messages.length,
      calls: calls.map((x) => `${x.name}${x.ok ? "" : "!"}`),
      ms: Date.now() - started,
      mutating: !!c.mutating,
      got: (replies.at(-1) ?? "").slice(0, 300),
    };
  } finally {
    if (fixture) {
      try {
        await fixture.cleanup();
        // A cleanup that is not verified is a cleanup that leaks into his store.
        if (c.id === "kitchen-in") {
          const left = await registerItems("vorratsschrank");
          console.log(`    cleanup: Mangold still in the pantry: ${left.some((i) => /mangold/i.test(i))}`);
        } else {
          console.log("    cleanup: done");
        }
      } catch (err) {
        console.log(`    cleanup FAILED: ${(err as Error).message}`);
      }
    }
  }
}

function loadJson<T>(path: string): T | null {
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const selected = only ? CASES.filter((c) => only.includes(c.id)) : CASES;
  console.log(
    `Evals: ${selected.length} case(s) of ${CASES.length}${only ? ` (--only=${only.join(",")})` : ""}. ` +
      `Each is a sentence he actually said.`
  );

  const results: CaseResult[] = [];
  for (const c of selected) {
    results.push(await runCase(c));
  }

  const passed = results.filter((r) => r.ok).length;
  const turns = results.reduce((s, r) => s + r.turns, 0);
  console.log(`\n${passed}/${results.length} case(s) passed | ${turns} turn(s) needed in total`);
  for (const r of results.filter((x) => !x.ok)) {
    console.log(`  FAILED ${r.id}: ${r.checks.filter((c) => !c.ok).map((c) => c.detail).join(" | ")}`);
  }

  // The record, so a change can be judged instead of remembered.
  //
  // `behaviorHash` is stamped ONLY by a FULL run. A --only run covers some of the cases, so stamping
  // it would let a partial eval satisfy eval-guard.mjs — the guard has to mean "every case ran against
  // this exact code".
  mkdirSync(EVAL_DIR, { recursive: true });
  const previousRecord = loadJson<{ behaviorHash?: string | null }>(RESULT_FILE);
  const snapshot = {
    ranAt: new Date().toISOString(),
    passed,
    total: results.length,
    turns,
    // A --only run does NOT stamp the hash, but it must not ERASE the one a FULL run stamped: writing
    // null over it made the guard demand a complete eval again for code that had already passed one
    // (hit on 2026-10-10 — "no FULL eval has been recorded" straight after a --only run). Failing
    // closed is right; forgetting what was earned is not.
    behaviorHash: only ? (previousRecord?.behaviorHash ?? null) : behaviorHash(),
    partial: only ? results.map((r) => r.id) : null,
    results,
  };
  writeFileSync(RESULT_FILE, JSON.stringify(snapshot, null, 2));
  if (only) {
    console.log(
      "\nnote: --only run — the behaviour hash is NOT stamped, so `npm run eval:guard` will keep " +
        "asking for a full run until one happens."
    );
  }

  const previous = loadJson<typeof snapshot>(BASELINE_FILE);
  if (argv.includes("--baseline")) {
    writeFileSync(BASELINE_FILE, JSON.stringify(snapshot, null, 2));
    console.log(`\nbaseline stored → ${BASELINE_FILE}`);
  } else if (previous) {
    const before = new Map(previous.results.map((r) => [r.id, r.ok]));
    const fixed = results.filter((r) => r.ok && before.get(r.id) === false).map((r) => r.id);
    const broke = results.filter((r) => !r.ok && before.get(r.id) === true).map((r) => r.id);
    console.log(
      `\nagainst the baseline of ${previous.ranAt.slice(0, 16)} (${previous.passed}/${previous.total}): ` +
        `${fixed.length ? `fixed: ${fixed.join(", ")}` : "nothing newly fixed"}; ` +
        `${broke.length ? `BROKEN: ${broke.join(", ")}` : "nothing newly broken"}`
    );
  } else {
    console.log(`\nno baseline yet — store this run with --baseline to get a before/after next time`);
  }

  // The report he can read, in the same voice as the other reports in this repo.
  const lines = [
    `# Evals — ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
    ``,
    `${passed}/${results.length} cases passed, ${turns} turns needed in total.`,
    ``,
    `| case | result | turns | what it is |`,
    `|---|---|---|---|`,
    ...results.map((r) => `| ${r.id} | ${r.ok ? "pass" : "FAIL"} | ${r.turns} | ${CASES.find((c) => c.id === r.id)?.why ?? ""} |`),
    ``,
    `## Detail`,
    ...results.flatMap((r) => [
      ``,
      `### ${r.id} — ${r.ok ? "pass" : "FAIL"}`,
      `calls: ${r.calls.join(", ") || "(none)"}`,
      ...r.checks.map((c) => `- ${c.ok ? "ok" : "**FAIL**"} ${c.detail}`),
      `last reply: ${r.got.replace(/\s+/g, " ")}`,
    ]),
  ];
  try {
    mkdirSync("plans", { recursive: true });
    writeFileSync(REPORT_FILE, lines.join("\n"));
    console.log(`report → ${REPORT_FILE}`);
  } catch {
    // plans/ is gitignored and optional; the JSON is the record that matters.
  }

  process.exitCode = passed === results.length ? 0 : 1;
}

main().catch((err) => {
  console.error("eval run failed:", err);
  process.exitCode = 1;
});
