// REPLAY (2026-12-17): what would Luna have done with TODAY's real messages?
//
// His ask: "kannst du schauen wie mein tag heute wäre, und quasi alle tool calls simulieren und schauen was
// passiert? ich will nicht wieder dass ich auf luna wechsel und dann ganz komische sachen plötzlich passieren..."
//
// Not a synthetic eval case: his real sentences, in order, with the real history window and the real live
// context, through the SAME request shape the chat sends (persona + context tail + tools + chatReasoning).
// Every tool call is SIMULATED — reads (list_*, search_*, view_list, get_overview, ...) hit the database for
// real, writes are intercepted and answered "dry run". His data is not touched.
//
// Run: node --env-file=.env.local --import tsx scripts/_replay-luna.ts [sinceISO] [--limit=N]
import { createServiceClient } from "../src/lib/supabase";
import { assistantSystemPrompt, liveContextBlock } from "../src/lib/chat";
import { buildAssistantContext } from "../src/lib/coach";
import { getConversationWindow } from "../src/lib/chat-log";
import { TOOL_DEFINITIONS, executeTool, resultFailed } from "../src/lib/claude-tools";
import { chatReasoning, llmClient, LLM_MODEL } from "../src/lib/llm";
import { unsupportedClaims, type TurnCall } from "../src/lib/claims";

/** Tools that only READ. Everything else is treated as a write and simulated. */
const READ_TOOLS = new Set([
  "list_commitments",
  "list_loops",
  "list_backlog",
  "soul",
  "review_memory",
  "phone_usage",
  "list_event_options",
  "list_items",
  "list_goals",
  "view_list",
  "list_calendar_events",
  "search_items",
  "search_web",
  "fetch_url",
  "code_read_file",
  "code_list_dir",
  "list_milestones",
  "get_overview",
  "list_memory",
  "ask_choice",
]);

interface Row {
  role: string;
  content: string;
  created_at: string;
  conversation_id: string | null;
}

const clock = (iso: string): string =>
  new Date(iso).toLocaleString("de-AT", {
    timeZone: "Europe/Vienna",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const since = argv.find((a) => /^\d{4}-\d{2}-\d{2}/.test(a)) ?? "2026-12-17T02:00:00.000Z";
  const limitArg = argv.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : 20;

  console.log(`Modell: ${LLM_MODEL} · Nachrichten seit ${since} (logischer Tag 17.12. beginnt 02:00 UTC)\n`);
  const db = createServiceClient();
  const { data, error } = await db
    .from("chat_messages")
    .select("role,content,created_at,conversation_id")
    .eq("role", "user")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  const turns = (data ?? []) as Row[];
  console.log(`${turns.length} echte User-Nachricht(en)\n`);

  for (const t of turns) {
    const text = String(t.content ?? "").trim();
    if (!text) continue;
    console.log("\n══════════════════════════════════════════════════════════════");
    console.log(`DIMI ${clock(t.created_at)}: ${text.slice(0, 160)}${text.length > 160 ? "…" : ""}`);

    if (!t.conversation_id) {
      console.log("  (keine conversation_id — übersprungen)");
      continue;
    }
    const history = await getConversationWindow(t.conversation_id, {
      days: 2,
      maxTurns: 40,
      before: t.created_at,
    }).catch(() => [] as { role: string; content: string }[]);

    const msgs: { role: "user" | "assistant"; content: string }[] = [
      ...history.map((m) => ({
        role: (m.role === "assistant" ? "assistant" : "user") as "user" | "assistant",
        content: String(m.content ?? ""),
      })),
      { role: "user", content: text },
    ];
    // the same history trim the loop does (chat.ts HISTORY_FOR_MODEL)
    const recent = msgs.length > 12 ? msgs.slice(-12) : msgs;
    const context = await buildAssistantContext({ intent: text }).catch(() => undefined);

    const apiMessages: Record<string, unknown>[] = [
      { role: "system", content: assistantSystemPrompt() },
      ...recent.map((m) => ({ role: m.role, content: m.content })),
    ];
    if (context) {
      for (let i = apiMessages.length - 1; i >= 0; i--) {
        const m = apiMessages[i];
        if (m.role === "user" && typeof m.content === "string") {
          apiMessages[i] = { role: "user", content: `${m.content}${liveContextBlock(context)}` };
          break;
        }
      }
    }

    const calls: TurnCall[] = [];
    const started = Date.now();
    let reply = "";
    for (let round = 0; round < 8; round++) {
      // same request shape as chat.ts, and the same cast: the SDK's types do not know "none" yet
      const res = await llmClient().chat.completions.create({
        model: LLM_MODEL,
        tools: TOOL_DEFINITIONS,
        messages: apiMessages,
        ...chatReasoning({ tools: true }),
      } as never);
      const msg = res.choices[0]?.message;
      const toolCalls = msg?.tool_calls ?? [];
      if (typeof msg?.content === "string" && msg.content) reply = msg.content;
      if (toolCalls.length === 0) break;

      apiMessages.push({ role: "assistant", content: msg?.content ?? null, tool_calls: toolCalls });
      for (const call of toolCalls) {
        const name = call.function?.name ?? "?";
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(call.function?.arguments ?? "{}") as Record<string, unknown>;
        } catch {
          args = {};
        }
        const read = READ_TOOLS.has(name);
        let result: string;
        if (read) {
          result = await executeTool(name, args).catch((e) => `ERROR ${String(e)}`);
        } else {
          result = JSON.stringify({
            success: true,
            dryRun: true,
            note: "SIMULIERT — in diesem Replay wurde nichts geschrieben.",
          });
        }
        const ok = !resultFailed(result);
        calls.push({ name, ok });
        console.log(
          `  ⚙ ${name}${read ? "" : " (SIMULIERT)"} ${JSON.stringify(args).slice(0, 180)}` +
            ` → ${read ? result.replace(/\s+/g, " ").slice(0, 110) : "dry-run"}`
        );
        apiMessages.push({ role: "tool", tool_call_id: call.id, content: result });
      }
    }

    const unsupported = unsupportedClaims(reply, calls);
    console.log(`\nNOVA (${((Date.now() - started) / 1000).toFixed(1)}s, ${calls.length} Call(s)):\n${reply}`);
    console.log(
      unsupported.length
        ? `  ⚠️ unbelegte Behauptung(en): ${unsupported.map((c) => `${c.kind}:${c.word}`).join(", ")}`
        : "  ✓ keine unbelegte Behauptung"
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
