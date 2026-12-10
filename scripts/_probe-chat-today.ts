// Throwaway: today's conversation, verbatim, with the tool calls interleaved — so the review is about what happened,
// not about what the code looks like it would do.
import { createServiceClient } from "../src/lib/supabase";
import { logicalDay } from "../src/lib/dates";

interface Row {
  created_at: string;
  kind: "msg" | "tool" | "llm";
  role?: string;
  text?: string;
  name?: string;
  ok?: boolean;
  args?: unknown;
  error?: unknown;
  meta?: string;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  const day = logicalDay();
  const since = new Date(Date.now() - 20 * 3600_000).toISOString();
  console.log(`day ${day} · window since ${since}\n`);

  const { data: msgs } = await db
    .from("chat_messages")
    .select("role,content,created_at")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(400);

  const { data: events } = await db
    .from("tool_events")
    .select("*")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(800);

  const rows: Row[] = [];
  for (const m of (msgs ?? []) as { role: string; content: string; created_at: string }[]) {
    rows.push({ created_at: m.created_at, kind: "msg", role: m.role, text: m.content });
  }
  for (const e of (events ?? []) as Record<string, unknown>[]) {
    const name = String(e.name);
    if (name === "llm_call") {
      const args = (e.args ?? {}) as Record<string, unknown>;
      rows.push({
        created_at: String(e.created_at),
        kind: "llm",
        name: "llm_call",
        ok: e.ok === true,
        meta: `${args.lane ?? "?"} stream=${args.stream ?? false} ${args.prompt_tokens ?? "?"}→${args.completion_tokens ?? "?"} out=${args.outputForm ?? "?"}${args.maxTokens ? ` max=${args.maxTokens}` : ""}${args.turn_id ? ` turn=${String(args.turn_id).slice(0, 6)}` : ""}`,
      });
      continue;
    }
    rows.push({ created_at: String(e.created_at), kind: "tool", name, ok: e.ok === true, args: e.args, error: e.error });
  }
  rows.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));

  const clock = (iso: string): string => new Date(iso).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  for (const r of rows) {
    if (r.kind === "msg") {
      const who = r.role === "user" ? "DIMI" : "NOVA";
      console.log(`\n─── ${clock(r.created_at)} ${who} ───\n${r.text}`);
      continue;
    }
    if (r.kind === "llm") {
      console.log(`   ⟨${clock(r.created_at)} llm ${r.meta}⟩`);
      continue;
    }
    const args = JSON.stringify(r.args ?? {}).slice(0, 220);
    console.log(`   [${clock(r.created_at)} ${r.name} ok=${r.ok}] ${args}${r.error ? ` ERR ${JSON.stringify(r.error).slice(0, 160)}` : ""}`);
  }

  console.log(`\n\nmessages: ${(msgs ?? []).length} · events: ${(events ?? []).length}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
