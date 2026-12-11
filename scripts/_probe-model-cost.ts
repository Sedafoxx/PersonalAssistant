// Throwaway: what did the two eval runs actually cost and take, per reasoning setting?
import { createServiceClient } from "../src/lib/supabase";

interface Row {
  created_at: string;
  args: Record<string, unknown> | null;
  duration_ms: number | null;
  error: string | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function main(): Promise<void> {
  const db = createServiceClient();
  const since = new Date(Date.now() - 3 * 3600_000).toISOString();
  const { data, error } = await db
    .from("tool_events")
    .select("created_at,args,duration_ms,error")
    .eq("name", "llm_call")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(600);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Row[];
  console.log(`llm calls in the last 3h: ${rows.length}\n`);

  const groups = new Map<string, { n: number; ms: number[]; prompt: number; completion: number; reasoning: number; fails: number }>();
  for (const r of rows) {
    const a = (r.args ?? {}) as Record<string, unknown>;
    const model = String(a.model ?? "?");
    const effort = a.reasoningEffort ? String(a.reasoningEffort) : "(default)";
    const key = `${model} · effort=${effort} · ${a.stream === true ? "stream" : "plain"}`;
    const g = groups.get(key) ?? { n: 0, ms: [], prompt: 0, completion: 0, reasoning: 0, fails: 0 };
    g.n++;
    const duration = num(r.duration_ms);
    if (duration) g.ms.push(duration);
    g.prompt += num(a.promptTokens) ?? 0;
    g.completion += num(a.completionTokens) ?? 0;
    g.reasoning += num(a.reasoningTokens) ?? 0;
    if (r.error) g.fails++;
    groups.set(key, g);
  }

  for (const [key, g] of [...groups.entries()].sort((a, b) => b[1].n - a[1].n)) {
    const sorted = [...g.ms].sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] / 1000 : null;
    const max = sorted.length ? sorted[sorted.length - 1] / 1000 : null;
    console.log(`${key}`);
    console.log(
      `  ${g.n} call(s)${g.fails ? ` · ${g.fails} failed` : ""} · median ${median?.toFixed(1) ?? "?"}s · max ${max?.toFixed(1) ?? "?"}s · tokens ${g.prompt}→${g.completion} (${g.reasoning} reasoning)`
    );
  }

  console.log("\nlast row, for reference:");
  console.log(JSON.stringify(rows[rows.length - 1] ?? null, null, 1).slice(0, 500));
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
