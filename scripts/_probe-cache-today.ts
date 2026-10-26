// Throwaway: TODAY'S BILL, SPLIT BY WHAT IS DISCOUNTED AND WHAT IS NOT.
//
// The weekly probe shows totals. His question (2026-10-26) is narrower and more useful: "today a lot of tokens were
// spent ... is there something about UNCACHED tokens?" So this reads the ledger for the last N hours and reports,
// per hour and per call, how much of the prompt the provider served from its cache and how much was paid in full.
//
// Why the split decides everything: a cached prompt token costs a fraction of a fresh one. 1.38M prompt tokens
// sounds catastrophic; 1.38M where 90% is a cache hit is a rounding error next to the OUTPUT, which is never
// discounted. This probe therefore also prints output-per-hour, because that is the real bill.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-cache-today.ts [hours]

import { createServiceClient } from "../src/lib/supabase";

interface Payload {
  model?: string;
  messages?: number;
  promptChars?: number;
  systemChars?: number;
  toolsChars?: number;
  maxTokens?: number;
  reasoningEffort?: string;
  stream?: boolean;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  cacheMissTokens?: number;
}

async function main(): Promise<void> {
  const hours = Number(process.argv[2] ?? 24);
  const since = new Date(Date.now() - hours * 3_600_000).toISOString();
  const db = createServiceClient();

  const { data, error } = await db
    .from("tool_events")
    .select("id,name,created_at,args")
    .eq("name", "llm_call")
    .gte("created_at", since)
    .order("created_at", { ascending: true });
  if (error) {
    console.log(`ERR ${error.message}`);
    process.exit(1);
  }

  // The ledger writes the usage fields straight onto `args` (verified on a real row, 2026-10-26) — the older
  // weekly probe also accepts a nested `.payload`, which is why reading only that path printed a page of zeros.
  const calls = ((data ?? []) as { created_at: string; args: (Payload & { payload?: Payload }) | null }[]).map(
    (r) => ({
      at: new Date(r.created_at),
      p: (r.args?.payload ?? r.args ?? {}) as Payload,
    })
  );

  const n = (v: unknown): number => (typeof v === "number" ? v : 0);
  const tot = {
    calls: calls.length,
    prompt: 0,
    cached: 0,
    miss: 0,
    out: 0,
    reasoning: 0,
    noCacheField: 0,
  };
  for (const c of calls) {
    tot.prompt += n(c.p.promptTokens);
    tot.out += n(c.p.completionTokens);
    tot.reasoning += n(c.p.reasoningTokens);
    if (c.p.cachedTokens === undefined && c.p.cacheMissTokens === undefined) tot.noCacheField++;
    tot.cached += n(c.p.cachedTokens);
    tot.miss += n(c.p.cacheMissTokens);
  }

  const pct = (a: number, b: number): string => (b === 0 ? "—" : `${Math.round((a / b) * 100)}%`);

  console.log(`=== last ${hours}h: ${tot.calls} model call(s), since ${since.slice(0, 16).replace("T", " ")} ===\n`);
  console.log(`prompt tokens:     ${tot.prompt.toLocaleString("de-AT")}`);
  console.log(`  from cache:      ${tot.cached.toLocaleString("de-AT")}  (${pct(tot.cached, tot.prompt)})`);
  console.log(`  paid in full:    ${tot.miss.toLocaleString("de-AT")}  (${pct(tot.miss, tot.prompt)})`);
  console.log(`  unrecorded:      ${tot.prompt - tot.cached - tot.miss >= 0 ? (tot.prompt - tot.cached - tot.miss).toLocaleString("de-AT") : "n/a"} (calls before the cache field existed: ${tot.noCacheField})`);
  console.log(`completion:        ${tot.out.toLocaleString("de-AT")}`);
  console.log(`  of which thinking: ${tot.reasoning.toLocaleString("de-AT")}  (${pct(tot.reasoning, tot.out)})`);

  console.log("\n=== per hour ===");
  console.log("  hour    calls   prompt   cached   miss%   out   thinking");
  const byHour = new Map<string, { c: number; p: number; ca: number; m: number; o: number; r: number }>();
  for (const c of calls) {
    const k = c.at.toISOString().slice(0, 13).replace("T", " ") + "h";
    const e = byHour.get(k) ?? { c: 0, p: 0, ca: 0, m: 0, o: 0, r: 0 };
    e.c++;
    e.p += n(c.p.promptTokens);
    e.ca += n(c.p.cachedTokens);
    e.m += n(c.p.cacheMissTokens);
    e.o += n(c.p.completionTokens);
    e.r += n(c.p.reasoningTokens);
    byHour.set(k, e);
  }
  for (const [k, e] of [...byHour.entries()].sort()) {
    console.log(
      `  ${k}  ${String(e.c).padStart(4)}  ${String(e.p).padStart(8)}  ${String(e.ca).padStart(7)}  ${pct(e.m, e.p).padStart(6)}  ${String(e.o).padStart(6)}  ${String(e.r).padStart(7)}`
    );
  }

  console.log("\n=== the calls that paid the most in FULL-PRICE input ===");
  const byMiss = [...calls].sort((a, b) => n(b.p.cacheMissTokens) - n(a.p.cacheMissTokens)).slice(0, 12);
  for (const c of byMiss) {
    const t = c.at.toISOString().slice(5, 16).replace("T", " ");
    console.log(
      `  ${t}  miss ${String(n(c.p.cacheMissTokens)).padStart(7)}  cached ${String(n(c.p.cachedTokens)).padStart(7)}  prompt ${String(n(c.p.promptTokens)).padStart(7)}  out ${String(n(c.p.completionTokens)).padStart(5)} (think ${n(c.p.reasoningTokens)})  effort=${c.p.reasoningEffort ?? "default"}${c.p.stream ? " stream" : ""}`
    );
  }

  console.log("\n=== the calls that cost the most OUTPUT (never discounted) ===");
  const byOut = [...calls].sort((a, b) => n(b.p.completionTokens) - n(a.p.completionTokens)).slice(0, 12);
  for (const c of byOut) {
    const t = c.at.toISOString().slice(5, 16).replace("T", " ");
    console.log(
      `  ${t}  out ${String(n(c.p.completionTokens)).padStart(5)} (think ${String(n(c.p.reasoningTokens)).padStart(5)})  prompt ${String(n(c.p.promptTokens)).padStart(7)} cached ${String(n(c.p.cachedTokens)).padStart(7)}  effort=${c.p.reasoningEffort ?? "default"}`
    );
  }
}

void main();
