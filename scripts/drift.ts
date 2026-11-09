// DRIFT: has the assistant's behaviour changed between two windows of its own ledger?
//
// WHY THIS AND NOT THE JVM TOOL (his question, 2026-11-09): github.com/minogin/ai-anomaly-detector does exactly this
// shape of check — structural and behavioural drift between two versions of an LLM workflow — but it is Kotlin,
// wants its own checkpoint files on disk, and needs every branch instrumented with `nextStep`. Nova already writes
// all of it to Postgres: `tool_events` holds every model call (tokens, reasoning, cache split, how many tools were
// asked for) and every tool call (name, arguments, ok/error). So the same report is ~250 lines here, with no new
// runtime, and it can compare a TIME WINDOW instead of a version — because part of Nova's drift is not a deploy at
// all, it is the model behaving differently on the same code.
//
// WHAT IT COMPARES — the last `days` against the `days` before that (default 7 vs the 7 before):
//   1. tool distribution      — a branch that quietly stopped being taken, or started being taken
//   2. argument shape         — the KEYS a tool is called with (the JVM repo's "a field got added/removed")
//   3. answers without a call — the semantic failure this app cares most about ("behauptet, ohne zu handeln")
//   4. error rate per tool    — with the error text, because "kaputt" is not a diagnosis
//   5. reasoning / cache      — a deploy that quietly doubled the thinking or lost the cache
//
// THE DISCIPLINE: a window with fewer than MIN_EVENTS events is reported as TOO LITTLE DATA and its deltas are NOT
// flagged. Four calls are not a trend, and a report that cries wolf on noise gets ignored — which is worse than no
// report. Every flag names the rule that fired.
//
// This is a REPORT, not a gate: it always exits 0 (except --selftest), because drift is a judgement for a human.
//
// Run: node --env-file=.env.local --import tsx scripts/drift.ts [days]
//      node --import tsx scripts/drift.ts --selftest      (no database, no network)

// No top-level database import: the pure half (buildWindow/compareWindows) must run under --selftest with no
// environment at all — a report tool whose own rules cannot be tested without a live database is a blind spot.
import { pathToFileURL } from "node:url";

const MIN_EVENTS = 5;
const SHARE_FLAG_PP = 10; // percentage points of the window's events
const CALLS_FOR_SHARE = 3; // a share means nothing on two calls

export interface Event {
  at: string;
  name: string;
  ok: boolean;
  error: string | null;
  /** The recorded arguments; for `llm_call` this is the ledger payload. */
  args: Record<string, unknown> | null;
}

export interface WindowStats {
  label: string;
  total: number;
  /** tool name → count, for everything that is not `llm_call`. */
  tools: Map<string, number>;
  /** tool name → key signature → count ("a,b" = the argument keys the model used). */
  shapes: Map<string, Map<string, number>>;
  /** tool name → error → count. */
  errors: Map<string, Map<string, number>>;
  /** llm_call counters. */
  llm: {
    calls: number;
    noToolAsked: number;
    completion: number;
    reasoning: number;
    cached: number;
    miss: number;
  };
}

export interface Finding {
  level: "FLAG" | "NOTE";
  text: string;
}

const pct = (a: number, b: number): number => (b === 0 ? 0 : Math.round((a / b) * 100));
const signature = (args: Record<string, unknown> | null): string =>
  Object.keys(args ?? {})
    .sort()
    .join(",") || "(no arguments)";

/** Fold a set of events into the counters one window needs. Pure, so --selftest can drive it. */
export function buildWindow(label: string, events: Event[]): WindowStats {
  const w: WindowStats = {
    label,
    total: events.length,
    tools: new Map(),
    shapes: new Map(),
    errors: new Map(),
    llm: { calls: 0, noToolAsked: 0, completion: 0, reasoning: 0, cached: 0, miss: 0 },
  };

  for (const e of events) {
    if (e.name === "llm_call") {
      const a = e.args ?? {};
      w.llm.calls++;
      const asked = typeof a.toolCallsAsked === "number" ? a.toolCallsAsked : 0;
      if (asked === 0) w.llm.noToolAsked++;
      w.llm.completion += typeof a.completionTokens === "number" ? a.completionTokens : 0;
      w.llm.reasoning += typeof a.reasoningTokens === "number" ? a.reasoningTokens : 0;
      w.llm.cached += typeof a.cachedTokens === "number" ? a.cachedTokens : 0;
      w.llm.miss += typeof a.cacheMissTokens === "number" ? a.cacheMissTokens : 0;
      continue;
    }
    w.tools.set(e.name, (w.tools.get(e.name) ?? 0) + 1);
    const sig = signature(e.args);
    const perTool = w.shapes.get(e.name) ?? new Map<string, number>();
    perTool.set(sig, (perTool.get(sig) ?? 0) + 1);
    w.shapes.set(e.name, perTool);
    if (!e.ok) {
      const msg = (e.error ?? "unknown").slice(0, 80);
      const perError = w.errors.get(e.name) ?? new Map<string, number>();
      perError.set(msg, (perError.get(msg) ?? 0) + 1);
      w.errors.set(e.name, perError);
    }
  }
  return w;
}

/** Compare the two windows. Pure: the rules live here, the report is just printing. */
export function compareWindows(current: WindowStats, previous: WindowStats): Finding[] {
  const out: Finding[] = [];
  const thin = current.total < MIN_EVENTS || previous.total < MIN_EVENTS;
  if (thin) {
    out.push({
      level: "NOTE",
      text:
        `TOO LITTLE DATA — ${current.label}: ${current.total} event(s), ${previous.label}: ${previous.total}. ` +
        `Below ${MIN_EVENTS} a change is not a trend, so nothing below is flagged.`,
    });
  }

  const toolEvents = (w: WindowStats): number => [...w.tools.values()].reduce((a, b) => a + b, 0);
  const curTools = toolEvents(current);
  const prevTools = toolEvents(previous);

  // VOLUME FIRST (found live, 2026-11-09). The first real run reported sixteen "tool DISAPPEARED" findings — because
  // he simply used the app a third as much that week (780 → 220 events), and with a third of the use most tools are
  // absent for the most boring reason there is. A report that treats "less use" as "a branch changed" is a report
  // that gets ignored, so volume is judged BEFORE the tools are: fewer than 60% of the events demotes every
  // disappearance to a NOTE, and says why.
  const volumeRatio = prevTools === 0 ? 1 : curTools / prevTools;
  const thinVolume = volumeRatio < 0.6;
  if (thinVolume && !thin) {
    out.push({
      level: "NOTE",
      text:
        `volume fell to ${pct(curTools, prevTools)}% of the previous window (${prevTools} → ${curTools} tool calls). ` +
        `Disappearances below are demoted to NOTEs: with less use, absence proves nothing.`,
    });
  }

  // 1. which tools ran at all, and how often
  const names = new Set([...current.tools.keys(), ...previous.tools.keys()]);
  for (const name of names) {
    const c = current.tools.get(name) ?? 0;
    const p = previous.tools.get(name) ?? 0;
    const delta = pct(c, curTools) - pct(p, prevTools);
    if (!thin && ((c === 0 && p >= CALLS_FOR_SHARE) || (p === 0 && c >= CALLS_FOR_SHARE))) {
      // A disappearance only means a branch if there was comparable traffic to take that branch.
      out.push({
        level: thinVolume ? "NOTE" : "FLAG",
        text: `tool ${c === 0 ? "DISAPPEARED" : "APPEARED"}: ${name} — ${p} call(s) before, ${c} now${
          thinVolume ? " (less use overall — see the volume note)" : " (a branch changed, silently or not)"
        }`,
      });
    } else if (!thin && Math.abs(delta) >= SHARE_FLAG_PP && Math.max(c, p) >= CALLS_FOR_SHARE) {
      out.push({
        level: "FLAG",
        text: `tool share moved: ${name} ${pct(p, prevTools)}% → ${pct(c, curTools)}% (${p} → ${c} calls)`,
      });
    }
  }

  // 2. the KEYS a tool was called with — the "a field got wrapped in a new object" case
  for (const [name, curShapes] of current.shapes) {
    const prevShapes = previous.shapes.get(name);
    if (!prevShapes) continue;
    const curMain = [...curShapes.entries()].sort((a, b) => b[1] - a[1])[0];
    const prevMain = [...prevShapes.entries()].sort((a, b) => b[1] - a[1])[0];
    if (!curMain || !prevMain) continue;
    if (curMain[0] !== prevMain[0] && !thin && curMain[1] >= CALLS_FOR_SHARE) {
      out.push({
        level: "FLAG",
        text: `argument shape changed: ${name} — [${prevMain[0]}] → [${curMain[0]}] (${curMain[1]} call(s) now)`,
      });
    }
  }

  // 3. answers that asked for no tool at all — the shape of "she said it without doing it"
  if (!thin && current.llm.calls >= MIN_EVENTS && previous.llm.calls >= MIN_EVENTS) {
    const c = pct(current.llm.noToolAsked, current.llm.calls);
    const p = pct(previous.llm.noToolAsked, previous.llm.calls);
    if (Math.abs(c - p) >= 15) {
      out.push({
        level: "FLAG",
        text: `answers with NO tool call moved: ${p}% → ${c}% of model calls (${previous.llm.noToolAsked}/${previous.llm.calls} → ${current.llm.noToolAsked}/${current.llm.calls})`,
      });
    }
  }

  // 4. errors per tool — named, not counted
  for (const [name, curErrors] of current.errors) {
    const prevErrors = previous.errors.get(name);
    const curCount = [...curErrors.values()].reduce((a, b) => a + b, 0);
    const prevCount = prevErrors ? [...prevErrors.values()].reduce((a, b) => a + b, 0) : 0;
    const callsCur = current.tools.get(name) ?? 0;
    const callsPrev = previous.tools.get(name) ?? 0;
    if (thin) continue;
    if (prevCount === 0 && curCount >= CALLS_FOR_SHARE) {
      const first = [...curErrors.entries()].sort((a, b) => b[1] - a[1])[0];
      out.push({
        level: "FLAG",
        text: `new failures: ${name} failed ${curCount}x, never before — "${first?.[0] ?? "?"}"`,
      });
    } else if (callsPrev > 0 && callsCur > 0) {
      const rateC = pct(curCount, callsCur);
      const rateP = pct(prevCount, callsPrev);
      if (Math.abs(rateC - rateP) >= 15) {
        out.push({ level: "FLAG", text: `failure rate moved: ${name} ${rateP}% → ${rateC}%` });
      }
    }
  }

  // 5. cost shape — thinking and cache. These are NOTEs: a change here is a decision, not a bug.
  if (!thin && previous.llm.completion > 0 && current.llm.completion > 0) {
    const rp = pct(previous.llm.reasoning, previous.llm.completion);
    const rc = pct(current.llm.reasoning, current.llm.completion);
    if (Math.abs(rc - rp) >= 20) {
      out.push({ level: "NOTE", text: `thinking share moved: ${rp}% → ${rc}% of all output tokens` });
    }
    const cacheTotalP = previous.llm.cached + previous.llm.miss;
    const cacheTotalC = current.llm.cached + current.llm.miss;
    const hitP = pct(previous.llm.cached, cacheTotalP);
    const hitC = pct(current.llm.cached, cacheTotalC);
    if (cacheTotalP > 0 && cacheTotalC > 0 && hitP - hitC >= 15) {
      out.push({ level: "FLAG", text: `cache hit rate DROPPED: ${hitP}% → ${hitC}% (the prompt order probably changed)` });
    }
  }

  return out;
}

// ── the live report ──────────────────────────────────────────────────────────

function line(label: string, cur: string, prev: string): string {
  return `  ${label.padEnd(26)} ${prev.padStart(10)} ${cur.padStart(10)}`;
}

async function report(days: number): Promise<void> {
  const now = Date.now();
  const since = new Date(now - days * 2 * 86_400_000).toISOString();
  const split = now - days * 86_400_000;

  const { createServiceClient } = await import("../src/lib/supabase");
  const db = createServiceClient();
  const { data, error } = await db
    .from("tool_events")
    .select("created_at,name,ok,error,args")
    .gte("created_at", since)
    .order("created_at", { ascending: true });
  if (error) {
    console.log(`ERR ${error.message}`);
    return;
  }

  const rows = (data ?? []) as { created_at: string; name: string; ok: boolean; error: string | null; args: Record<string, unknown> | null }[];
  const previousEvents: Event[] = [];
  const currentEvents: Event[] = [];
  for (const r of rows) {
    const at = Date.parse(r.created_at);
    const e: Event = { at: r.created_at, name: r.name, ok: r.ok !== false, error: r.error, args: r.args };
    if (at >= split) currentEvents.push(e);
    else previousEvents.push(e);
  }

  const current = buildWindow(`last ${days}d`, currentEvents);
  const previous = buildWindow(`the ${days}d before`, previousEvents);

  console.log(`drift: "${previous.label}" vs "${current.label}"  (since ${since.slice(0, 10)})\n`);
  console.log(line("events", String(current.total), String(previous.total)));

  const llmRow = (label: string, pick: (w: WindowStats) => number): void => {
    console.log(line(label, String(pick(current)), String(pick(previous))));
  };
  console.log("\n=== model calls ===");
  llmRow("calls", (w) => w.llm.calls);
  llmRow("answered w/o any tool", (w) => w.llm.noToolAsked);
  llmRow("  share", (w) => pct(w.llm.noToolAsked, w.llm.calls));
  llmRow("completion tokens", (w) => w.llm.completion);
  llmRow("reasoning tokens", (w) => w.llm.reasoning);
  llmRow("  thinking share %", (w) => pct(w.llm.reasoning, w.llm.completion));
  llmRow("cache hit %", (w) => pct(w.llm.cached, w.llm.cached + w.llm.miss));

  console.log("\n=== tool calls, previous → current ===");
  const names = [...new Set([...previous.tools.keys(), ...current.tools.keys()])].sort((a, b) => {
    const ca = current.tools.get(a) ?? 0;
    const cb = current.tools.get(b) ?? 0;
    return cb - ca || a.localeCompare(b);
  });
  for (const name of names) {
    console.log(line(name, String(current.tools.get(name) ?? 0), String(previous.tools.get(name) ?? 0)));
  }

  const findings = compareWindows(current, previous);
  console.log(`\n=== findings (${findings.length}) ===`);
  if (findings.length === 0) {
    console.log("  nothing crossed a threshold — the two windows look like the same behaviour");
  }
  for (const f of findings) console.log(`  ${f.level.padEnd(5)} ${f.text}`);

  console.log(
    `\nrules: share ≥ ${SHARE_FLAG_PP}pp and ≥ ${CALLS_FOR_SHARE} calls · no-tool share ≥ 15pp · failure rate ≥ 15pp · ` +
      `thinking ≥ 20pp · windows under ${MIN_EVENTS} events are not judged`
  );
}

// ── the self-test: does the report catch what it claims? ─────────────────────

/** Exported so scripts/drift-test.ts can pin these rules in the cheap tier (it never touches the database). */
export function selftest(): number {
  let pass = 0;
  const fails: string[] = [];
  const check = (name: string, ok: boolean, detail = ""): void => {
    if (ok) {
      pass++;
      console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
    } else {
      fails.push(name);
      console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
    }
  };

  const ev = (name: string, args: Record<string, unknown> | null = {}, ok = true, error: string | null = null): Event => ({
    at: "2026-11-09T00:00:00Z",
    name,
    ok,
    error,
    args,
  });
  const many = (n: number, e: () => Event): Event[] => Array.from({ length: n }, e);

  // a steady baseline: plan_day called with the same keys, no failures
  const base = many(12, () => ev("plan_day", { date: "x", tasks: [] }));

  console.log("-- 1. a quiet pair of windows is not flagged --");
  const quiet = compareWindows(buildWindow("cur", base), buildWindow("prev", base));
  check(
    "1a. identical windows produce no FLAG",
    quiet.filter((f) => f.level === "FLAG").length === 0,
    `${quiet.length} finding(s)`
  );

  console.log("\n-- 2. a branch that disappeared --");
  const prevWithTool = [...base, ...many(5, () => ev("triage_day_task", { item: "x" }))];
  const disappeared = compareWindows(buildWindow("cur", base), buildWindow("prev", prevWithTool));
  check(
    "2a. a tool that stopped being called is FLAGGED",
    disappeared.some((f) => f.level === "FLAG" && /DISAPPEARED/.test(f.text) && /triage_day_task/.test(f.text)),
    disappeared.map((f) => f.text).join(" | ")
  );

  console.log("\n-- 3. the argument shape drifting --");
  const prevShape = many(6, () => ev("add_to_list", { title: "x", list: "y" }));
  const curShape = many(6, () => ev("add_to_list", { title: "x", list: "y", meta: { done: false } }));
  const shapeDrift = compareWindows(buildWindow("cur", curShape), buildWindow("prev", prevShape));
  check(
    "3a. a new key in a tool's arguments is FLAGGED",
    shapeDrift.some((f) => f.level === "FLAG" && /argument shape changed/.test(f.text)),
    shapeDrift.map((f) => f.text).join(" | ")
  );

  console.log("\n-- 4. answers that stopped doing anything --");
  const prevBusy = many(12, () => ev("llm_call", { toolCallsAsked: 2, completionTokens: 100, reasoningTokens: 80 }));
  const curIdle = [
    ...many(6, () => ev("llm_call", { toolCallsAsked: 0, completionTokens: 100, reasoningTokens: 80 })),
    ...many(6, () => ev("llm_call", { toolCallsAsked: 2, completionTokens: 100, reasoningTokens: 80 })),
  ];
  const idleDrift = compareWindows(buildWindow("cur", curIdle), buildWindow("prev", prevBusy));
  check(
    "4a. a jump in 'no tool call' is FLAGGED",
    idleDrift.some((f) => f.level === "FLAG" && /answers with NO tool call/.test(f.text)),
    idleDrift.map((f) => f.text).join(" | ")
  );

  console.log("\n-- 5. a new failure is named, not just counted --");
  const curFail = [...base, ...many(4, () => ev("triage_day_task", { item: "x" }, false, "No task matching"))];
  const failDrift = compareWindows(buildWindow("cur", curFail), buildWindow("prev", prevWithTool));
  check(
    "5a. new failures carry the error text",
    failDrift.some((f) => f.level === "FLAG" && /new failures/.test(f.text) && /No task matching/.test(f.text)),
    failDrift.map((f) => f.text).join(" | ")
  );

  console.log("\n-- 6. and it refuses to judge noise --");
  const thin = compareWindows(buildWindow("cur", [ev("plan_day")]), buildWindow("prev", prevWithTool));
  check(
    "6a. one event is NOT a trend (nothing flagged, a NOTE instead)",
    thin.filter((f) => f.level === "FLAG").length === 0 && thin.some((f) => /TOO LITTLE DATA/.test(f.text)),
    thin.map((f) => `${f.level}: ${f.text.slice(0, 60)}`).join(" | ")
  );

  console.log("\n-- 7. a drop in USE is not a change in BEHAVIOUR --");
  const prevBusyWeek = [
    ...many(30, () => ev("plan_day", { tasks: [] })),
    ...many(30, () => ev("triage_day_task", { item: "x" })),
  ];
  const curQuietWeek = many(10, () => ev("plan_day", { tasks: [] }));
  const volume = compareWindows(buildWindow("cur", curQuietWeek), buildWindow("prev", prevBusyWeek));
  check(
    "7a. with a third of the use, a missing tool is a NOTE, not a FLAG",
    volume.filter((f) => f.level === "FLAG" && /DISAPPEARED/.test(f.text)).length === 0 &&
      volume.some((f) => f.level === "NOTE" && /volume fell/.test(f.text)),
    volume.map((f) => `${f.level}: ${f.text.slice(0, 55)}`).join(" | ")
  );

  console.log(fails.length === 0 ? `\n${pass} passed, 0 failed` : `\n${pass} passed, ${fails.length} failed`);
  return fails.length === 0 ? 0 : 1;
}

// RUN AS A TOOL ONLY WHEN IT IS THE ENTRY POINT. scripts/drift-test.ts imports this file for its rules, and without
// this guard the import would start the live report (and demand a database) just to check a threshold.
const invokedDirectly =
  !!process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  if (process.argv.includes("--selftest")) {
    process.exit(selftest());
  } else {
    const days = Number(process.argv[2] ?? 7);
    void report(Number.isFinite(days) && days > 0 ? days : 7);
  }
}
