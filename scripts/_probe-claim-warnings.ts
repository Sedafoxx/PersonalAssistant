// Throwaway: what happened in the two turns where the reply carried "Nicht durch einen Tool-Call belegt"?
//
// His question (2026-11-11): look at yesterday's and today's messages, especially the ones with that warning.
// The warning comes from the claim check (src/lib/claims.ts): a reply stated something ("archiviert", "ist raus")
// and no successful tool call in THAT turn backs it. Two readings, and only the data can tell them apart:
//   · a false alarm — the write happened through a path the check does not see (code-side, another turn, a job), or
//   · a real miss — she said it and nothing was written.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-claim-warnings.ts

import { createServiceClient } from "../src/lib/supabase";

async function main(): Promise<void> {
  const db = createServiceClient();

  console.log("=== 1. the goals the two replies talked about ===");
  const goals = await db
    .from("goals")
    .select("id,title,status,kind,updated_at")
    .order("updated_at", { ascending: false });
  if (goals.error) {
    console.log(`ERR ${goals.error.message}`);
    return;
  }
  for (const g of goals.data ?? []) {
    const title = String(g.title ?? "");
    if (/dankbar|impro/i.test(title)) {
      console.log(`  ${String(g.status).padEnd(9)} updated ${String(g.updated_at).slice(5, 16).replace("T", " ")}  ${g.kind}  ${title}`);
    }
  }

  console.log("\n=== 2. the messages that carried the warning ===");
  const msgs = await db
    .from("chat_messages")
    .select("created_at,role,content")
    .ilike("content", "%Tool-Call belegt%")
    .order("created_at", { ascending: true });
  if (msgs.error) {
    console.log(`ERR ${msgs.error.message}`);
    return;
  }
  for (const m of msgs.data ?? []) {
    console.log(`  ${String(m.created_at).slice(5, 16).replace("T", " ")}  ${m.role}  ${String(m.content).slice(0, 120)}`);
  }

  console.log("\n=== 3. every tool event of 11-11 (CET 00:00 → 23:59) ===");
  const events = await db
    .from("tool_events")
    .select("created_at,name,ok,error,args")
    .gte("created_at", "2026-11-10T23:00:00Z")
    .lte("created_at", "2026-11-11T23:00:00Z")
    .order("created_at", { ascending: true });
  if (events.error) {
    console.log(`ERR ${events.error.message}`);
    return;
  }
  for (const e of events.data ?? []) {
    const a = (e.args ?? {}) as Record<string, unknown>;
    const extra =
      typeof a.toolCallsAsked === "number" ? `  llm: asked=${a.toolCallsAsked} msgs=${a.messages}` : `  ${JSON.stringify(a).slice(0, 90)}`;
    const ok = e.ok === false ? `FAILED: ${String(e.error ?? "").slice(0, 70)}` : "ok";
    console.log(`  ${String(e.created_at).slice(11, 19)}  ${String(e.name).padEnd(20)} ${ok}${extra}`);
  }
}

void main();
