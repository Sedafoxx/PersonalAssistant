// Throwaway: WHAT DO WE ACTUALLY KNOW ABOUT TOKEN COST?
//
// llm.ts already writes promptTokens/completionTokens/reasoningTokens into tool_events for every model call — except
// when the call STREAMS, where it records "streaming: only the setup is timed" and no tokens at all. So before
// designing a ledger, this asks the database what is there: how many calls, how many carry tokens, what a turn
// costs, and whether the prompt is being paid for once per step (the tool loop) as the structure suggests.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-llm-usage.ts [days]

import { createServiceClient } from "../src/lib/supabase";

interface Row {
  id: string;
  name: string;
  created_at: string;
  args: Record<string, unknown> | null;
  /** Normalised below: llm.ts nests the usage under args.payload. */
  payload: Record<string, unknown> | null;
}

async function main(): Promise<void> {
const days = Number(process.argv[2] ?? 7);
const since = new Date(Date.now() - days * 86_400_000).toISOString();
const db = createServiceClient();

const { data, error } = await db
  .from("tool_events")
  .select("id,name,created_at,args")
  .gte("created_at", since)
  .order("created_at", { ascending: false });
if (error) {
  console.log(`ERR ${error.message}`);
  process.exit(1);
}
const rows = ((data ?? []) as Row[]).map((r) => ({
  ...r,
  payload: ((r.args?.payload as Record<string, unknown> | undefined) ?? r.args ?? null) as Record<string, unknown> | null,
}));
console.log(`tool_events since ${since.slice(0, 10)}: ${rows.length} row(s)\n`);

// Which event names exist at all — the model call has to be findable before anything else matters.
const byName = new Map<string, number>();
for (const r of rows) byName.set(r.name, (byName.get(r.name) ?? 0) + 1);
console.log("=== rows by name ===");
for (const [name, n] of [...byName.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${name}`);

const calls = rows.filter((r) => r.payload && ("promptTokens" in r.payload || "promptChars" in r.payload));
const withTokens = calls.filter((r) => typeof r.payload?.promptTokens === "number");
const withOut = calls.filter((r) => typeof r.payload?.completionTokens === "number");

const sum = (list: Row[], key: string): number =>
  list.reduce((s, r) => s + (typeof r.payload?.[key] === "number" ? (r.payload[key] as number) : 0), 0);

console.log(`\n=== model calls: ${calls.length} ===`);
console.log(`  with prompt_tokens:     ${withTokens.length} (${Math.round((withTokens.length / Math.max(calls.length, 1)) * 100)}%)`);
console.log(`  with completion_tokens: ${withOut.length}`);
console.log(`  prompt tokens:     ${sum(withTokens, "promptTokens").toLocaleString("de-AT")}`);
console.log(`  completion tokens: ${sum(withOut, "completionTokens").toLocaleString("de-AT")}`);
console.log(`  reasoning tokens:  ${sum(withOut, "reasoningTokens").toLocaleString("de-AT")}`);
const avgPrompt = withTokens.length ? sum(withTokens, "promptTokens") / withTokens.length : 0;
const avgOut = withOut.length ? sum(withOut, "completionTokens") / withOut.length : 0;
if (withTokens.length) {
  console.log(`\n  average per call: ${Math.round(avgPrompt).toLocaleString("de-AT")} in / ${Math.round(avgOut).toLocaleString("de-AT")} out`);
  // The number that decides where the money goes: is the prompt mostly PERSONA+TOOLS (fixed, re-sent every step)
  // or the conversation (which grows)?
  console.log(`  per-call prompt characters: ${Math.round(sum(withTokens, "promptChars") / withTokens.length)} (≈ ${Math.round(sum(withTokens, "promptChars") / withTokens.length / 4)} tokens at 4 chars/token)`);
}

// Per day, so a trend is visible rather than a single total.
const byDay = new Map<string, { calls: number; pin: number; pout: number }>();
for (const r of calls) {
  const day = r.created_at.slice(0, 10);
  const e = byDay.get(day) ?? { calls: 0, pin: 0, pout: 0 };
  e.calls++;
  e.pin += typeof r.payload?.promptTokens === "number" ? (r.payload.promptTokens as number) : 0;
  e.pout += typeof r.payload?.completionTokens === "number" ? (r.payload.completionTokens as number) : 0;
  byDay.set(day, e);
}
console.log("\n=== per day (calls, prompt tokens, completion tokens) ===");
for (const [day, e] of [...byDay.entries()].sort()) {
  console.log(`  ${day}  ${String(e.calls).padStart(4)} calls  ${String(e.pin).padStart(9)} in  ${String(e.pout).padStart(7)} out`);
}

// The calls that carry tools are the loop's steps; a turn with 12 tool calls paid the prompt 12 times.
const asked = calls.filter((r) => typeof r.payload?.toolCallsAsked === "number" && (r.payload.toolCallsAsked as number) > 0);
console.log(`\n=== tool-loop steps ===`);
console.log(`  calls that requested at least one tool: ${asked.length}`);
console.log(`  total tool calls requested: ${sum(asked, "toolCallsAsked")}`);

// The heaviest single calls, verbatim — a name and a size, no content.
console.log("\n=== heaviest prompt calls ===");
for (const r of [...withTokens].sort((a, b) => (b.payload!.promptTokens as number) - (a.payload!.promptTokens as number)).slice(0, 8)) {
  console.log(
    `  ${r.created_at.slice(5, 16)}  ${String(r.payload!.promptTokens).padStart(7)} in / ${String(r.payload!.completionTokens ?? "?").padStart(5)} out  ` +
      `${r.payload!.model ?? ""}  tools asked: ${r.payload!.toolCallsAsked ?? 0}`
  );
}

reasoningBreakdown(rows);
}

// WHERE THE MONEY ACTUALLY GOES (2026-10-25).
//
// A cache probe settled the input side: the same prefix sent twice costs 99.8% cache hits on the second call, so
// inside a tool loop the 12k tokens of tool schemas are already nearly free. That leaves the OUTPUT: 862k completion
// tokens in a week of which 797k are invisible reasoning. This splits that by call type, because "cut the tools" and
// "cut the thinking" are different projects and only one of them is where the tokens are.
function reasoningBreakdown(rows: Row[]): void {
  const sumOf = (list: Row[], key: string): number =>
    list.reduce((s, r) => s + (typeof r.payload?.[key] === "number" ? (r.payload[key] as number) : 0), 0);
  const calls = rows.filter((r) => typeof r.payload?.completionTokens === "number");
  const withTools = calls.filter((r) => ((r.payload?.toolCallsAsked as number | undefined) ?? 0) > 0);
  const without = calls.filter((r) => ((r.payload?.toolCallsAsked as number | undefined) ?? 0) === 0);
  const avg = (list: Row[], key: string): number => {
    if (!list.length) return 0;
    return sumOf(list, key) / list.length;
  };
  const pct = (list: Row[]): number => {
    const out = sumOf(list, "completionTokens");
    return out ? Math.round((sumOf(list, "reasoningTokens") / out) * 100) : 0;
  };

  console.log("\n=== reasoning share, by call type ===");
  console.log(
    `  calls that ASKED for a tool: ${String(withTools.length).padStart(4)}  avg ${Math.round(avg(withTools, "completionTokens")).toString().padStart(4)} out, ` +
      `${Math.round(avg(withTools, "reasoningTokens")).toString().padStart(4)} of it reasoning (${pct(withTools)}%)`
  );
  console.log(
    `  calls with NO tool call:     ${String(without.length).padStart(4)}  avg ${Math.round(avg(without, "completionTokens")).toString().padStart(4)} out, ` +
      `${Math.round(avg(without, "reasoningTokens")).toString().padStart(4)} of it reasoning (${pct(without)}%)`
  );

  const heaviest = [...calls].sort((a, b) => ((b.payload!.reasoningTokens as number) ?? 0) - ((a.payload!.reasoningTokens as number) ?? 0)).slice(0, 8);
  console.log("\n=== the eight calls that thought the longest ===");
  for (const r of heaviest) {
    console.log(
      `  ${r.created_at.slice(5, 16)}  ${String(r.payload!.reasoningTokens ?? 0).padStart(5)} reasoning / ${String(r.payload!.completionTokens ?? 0).padStart(5)} out  ` +
        `${String(r.payload!.resultChars ?? 0).padStart(4)} visible chars  tools asked: ${r.payload!.toolCallsAsked ?? 0}`
    );
  }

  // THE EMPTY CALLS (2026-10-25). Every one of the eight longest-thinking calls had result_chars NULL and no tool
  // call: it thought for ~15,000 tokens and produced NOTHING. A call like that is a failure that was recorded as
  // ok — and it is the sort of thing that hides behind a token total. This counts them and shows the budget they
  // were given, because a reasoning model whose max_tokens is smaller than its thinking spends the whole budget
  // thinking and answers with nothing.
  const empty = calls.filter(
    (r) => ((r.payload?.toolCallsAsked as number | undefined) ?? 0) === 0 && !((r.payload?.resultChars as number | undefined) ?? 0)
  );
  console.log(`\n=== calls that produced NOTHING (no text, no tool call): ${empty.length} of ${calls.length} ===`);
  if (empty.length) {
    console.log(`  they burnt ${sumOf(empty, "completionTokens").toLocaleString("de-AT")} output tokens, of which ${sumOf(empty, "reasoningTokens").toLocaleString("de-AT")} reasoning`);
    const byHour = new Map<string, number>();
    for (const r of empty) {
      const hour = `${r.created_at.slice(5, 10)} ${r.created_at.slice(11, 13)}h`;
      byHour.set(hour, (byHour.get(hour) ?? 0) + 1);
    }
    console.log("  per day+hour:");
    for (const [k, n] of [...byHour.entries()].sort()) console.log(`    ${k}  ${n}`);
    console.log("  their budgets:");
    for (const r of empty.slice(0, 12)) {
      console.log(
        `    ${r.created_at.slice(5, 16)}  maxTokens ${String(r.payload?.maxTokens ?? "?").padStart(6)}  ` +
          `out ${String(r.payload?.completionTokens ?? 0).padStart(6)}  reasoning ${String(r.payload?.reasoningTokens ?? 0).padStart(6)}  ` +
          `prompt ${String(r.payload?.promptTokens ?? 0).padStart(6)}  stream ${r.payload?.stream}`
      );
    }
  }

  // The blunt arithmetic that matters to him: cached input is a fraction of output, so compare the two as
  // "full-price equivalents" rather than raw token counts, which flatter the input side by 10x.
  const out = sumOf(calls, "completionTokens");
  console.log(`\n  total output (≈ full price): ${out.toLocaleString("de-AT")} tokens`);
  console.log(`  of which reasoning:          ${sumOf(calls, "reasoningTokens").toLocaleString("de-AT")} (${pct(calls)}%)`);
}

void main();
