// Throwaway: WHY ARE THERE NO ANSWERS?
//
// His report (2026-10-18, three days after the durability fix): "i kinda get no responses".
//
// That is the most severe symptom so far and the first suspect is my own change, so this prints the raw facts
// for today and the two days before it:
//   * the messages (is his sentence saved? did ANY answer get stored?)
//   * every `llm_call` row with its ok flag and error — the model gateway is instrumented since 2026-10-15,
//     so a provider refusal (balance, key, rate limit, timeout) is written down
//   * every failed tool event, with its message
//
// No theory. If the provider is refusing, it will say so in its own words.

import { createServiceClient } from "../src/lib/supabase";

interface Row {
  [k: string]: unknown;
}

async function day(db: ReturnType<typeof createServiceClient>, label: string, offset: number) {
  const start = new Date();
  start.setDate(start.getDate() - offset);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);

  const { data: msgs } = await db
    .from("chat_messages")
    .select("role,content,created_at")
    .gte("created_at", start.toISOString())
    .lt("created_at", end.toISOString())
    .order("created_at", { ascending: true });

  const { data: calls } = await db
    .from("tool_events")
    .select("name,ok,error,duration_ms,args,created_at")
    .gte("created_at", start.toISOString())
    .lt("created_at", end.toISOString())
    .eq("name", "llm_call")
    .order("created_at", { ascending: true });

  const { data: fails } = await db
    .from("tool_events")
    .select("name,ok,error,duration_ms,created_at")
    .gte("created_at", start.toISOString())
    .lt("created_at", end.toISOString())
    .eq("ok", false)
    .order("created_at", { ascending: true });

  const messages = (msgs ?? []) as Row[];
  const llmCalls = (calls ?? []) as Row[];
  const failed = (fails ?? []) as Row[];

  console.log(`\n=== ${label} (${start.toLocaleDateString("de-AT", { weekday: "short", day: "2-digit", month: "2-digit" })}) ===`);
  console.log(
    `messages: ${messages.length}  (you ${messages.filter((m) => m.role === "user").length}, nova ${
      messages.filter((m) => m.role === "assistant").length
    })   model calls: ${llmCalls.length} (${llmCalls.filter((c) => !c.ok).length} failed)   failed tool events: ${failed.length}`
  );

  for (const m of messages) {
    const content = String(m.content ?? "");
    const when = String(m.created_at).slice(11, 19);
    console.log(`  ${when}  ${String(m.role).padEnd(9)} ${String(content.length).padStart(4)}c  ${content.slice(0, 90).replace(/\n/g, " ")}`);
  }

  for (const c of llmCalls) {
    const args = (c.args ?? {}) as Record<string, unknown>;
    console.log(
      `  MODEL ${String(c.created_at).slice(11, 19)}  ${c.ok ? "ok  " : "FAIL"} ${String(c.duration_ms ?? "-").padStart(7)}ms  ` +
        `in=${args.promptTokens ?? "?"} out=${args.completionTokens ?? "?"} reasoning=${args.reasoningTokens ?? "?"}` +
        `${c.error ? `\n        └─ ${String(c.error).slice(0, 300)}` : ""}`
    );
  }

  for (const f of failed) {
    console.log(
      `  FAIL ${String(f.created_at).slice(11, 19)}  ${f.name}  ${String(f.error ?? "").slice(0, 200)}`
    );
  }
}

async function main() {
  const db = createServiceClient();
  await day(db, "TODAY", 0);
  await day(db, "YESTERDAY", 1);
  await day(db, "2 DAYS AGO", 2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
