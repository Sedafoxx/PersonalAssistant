// Throwaway: the LAST few Nova messages, verbatim — what did he just experience?
import { createServiceClient } from "../src/lib/supabase";

async function main(): Promise<void> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("chat_messages")
    .select("role,content,created_at")
    .order("created_at", { ascending: false })
    .limit(16);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as { role: string; content: string; created_at: string }[];
  for (const r of rows.reverse()) {
    const t = new Date(r.created_at).toLocaleString("de-AT", { hour: "2-digit", minute: "2-digit", second: "2-digit", day: "2-digit", month: "2-digit" });
    console.log(`\n─── ${t} ${r.role === "user" ? "DIMI" : "NOVA"} ───\n${r.content}`);
  }

  const events = await db
    .from("tool_events")
    .select("*")
    .gte("created_at", rows[0]?.created_at ?? new Date(Date.now() - 3600_000).toISOString())
    .order("created_at", { ascending: true })
    .limit(200);
  console.log("\n\n=== tool events in that window ===");
  for (const e of (events.data ?? []) as Record<string, unknown>[]) {
    const name = String(e.name);
    const t = new Date(String(e.created_at)).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    if (name === "llm_call") {
      const a = (e.args ?? {}) as Record<string, unknown>;
      console.log(`   ⟨${t} llm lane=${a.lane ?? "?"} stream=${a.stream ?? false} out=${a.outputForm ?? "?"}${a.maxTokens ? ` max=${a.maxTokens}` : ""}⟩`);
      continue;
    }
    console.log(`   [${t} ${name} ok=${e.ok}] ${JSON.stringify(e.args ?? {}).slice(0, 200)}${e.error ? ` ERR ${JSON.stringify(e.error).slice(0, 200)}` : ""}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
