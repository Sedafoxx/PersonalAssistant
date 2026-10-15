// Throwaway: HOW DID THE CHAT ACTUALLY FEEL TODAY, measured instead of remembered?
//
// He said (2026-10-14, evening): "review the NOVA conversation of today — that one felt slow and chunky too."
// "Slow" and "chunky" are both testable:
//   slow     = the gap between his message and Nova's reply, per turn, and how much of it was tool calls
//   chunky   = how LONG the replies are, how many tool calls a single turn made, how many turns died
//              without an answer at all, and how many needed a follow-up question instead of an answer.
//
// No guessing which of those it was: this prints every turn of the day with its numbers.

import { createServiceClient } from "../src/lib/supabase";

interface Msg {
  id: string;
  role: string;
  content: string;
  created_at: string;
  conversation_id: string | null;
}
interface Ev {
  name: string;
  ok: boolean;
  error: string | null;
  duration_ms: number | null;
  created_at: string;
  conversation_id: string | null;
}

const seconds = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 1000;
const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const median = (xs: number[]) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

async function main() {
  // A DAY OFFSET (2026-10-15). Reviewing "today" at 00:21 local looks at an empty day: the day that felt slow
  // is the one that just ended. `node scripts/_probe-chat-feel.ts 1` = yesterday, 2 = the day before.
  const offset = Number(process.argv[2] ?? 0) || 0;
  const start = new Date();
  start.setDate(start.getDate() - offset);
  start.setHours(0, 0, 0, 0);
  const since = start.toISOString();
  const db = createServiceClient();

  const { data: msgs, error: mErr } = await db
    .from("chat_messages")
    .select("id,role,content,created_at,conversation_id")
    .gte("created_at", since)
    .order("created_at", { ascending: true });
  if (mErr) throw new Error(mErr.message);

  const { data: events } = await db
    .from("tool_events")
    .select("name,ok,error,duration_ms,created_at,conversation_id")
    .gte("created_at", since)
    .order("created_at", { ascending: true });

  const messages = (msgs ?? []) as Msg[];
  const evs = (events ?? []) as Ev[];

  const label = start.toLocaleDateString("de-AT", { weekday: "long", day: "2-digit", month: "2-digit" });
  console.log(`\n=== ${offset === 0 ? "TODAY" : `${offset} DAY(S) AGO`} (${label}) — the chat, measured ===`);
  console.log(`messages: ${messages.length}  (you ${messages.filter((m) => m.role === "user").length}, nova ${
    messages.filter((m) => m.role === "assistant").length
  })   tool calls: ${evs.length} (${evs.filter((e) => !e.ok).length} failed)\n`);

  // One turn = a user message and the next assistant message in the same conversation.
  const turns: { at: string; wait: number; you: number; nova: number; tools: number; failed: number; opened: boolean }[] = [];
  const byConv = new Map<string, Msg[]>();
  for (const m of messages) {
    const key = m.conversation_id ?? "(no conversation)";
    byConv.set(key, [...(byConv.get(key) ?? []), m]);
  }

  for (const [conv, rows] of byConv) {
    let pending: Msg | null = null;
    console.log(`--- ${conv.slice(0, 8)} — ${rows.length} message(s)`);
    for (const m of rows) {
      if (m.role === "user") {
        if (pending) {
          // A second user message with no reply in between: the previous turn never answered.
          turns.push({ at: pending.created_at, wait: -1, you: pending.content.length, nova: 0, tools: 0, failed: 0, opened: true });
          console.log(`  ${hhmm(pending.created_at)}  you: "${pending.content.slice(0, 60)}…"  >>> NO REPLY BEFORE THE NEXT MESSAGE`);
        }
        pending = m;
        continue;
      }
      const wait = pending ? seconds(pending.created_at, m.created_at) : 0;
      const window = pending ? evs.filter((e) => e.created_at >= pending!.created_at && e.created_at <= m.created_at) : [];
      const toolMs = window.reduce((sum, e) => sum + (e.duration_ms ?? 0), 0);
      const flags = [
        wait >= 20 ? "SLOW" : "",
        m.content.length >= 1200 ? "LONG" : "",
        window.length >= 5 ? `TOOLS×${window.length}` : "",
      ]
        .filter(Boolean)
        .join(" ");
      turns.push({
        at: pending?.created_at ?? m.created_at,
        wait,
        you: pending?.content.length ?? 0,
        nova: m.content.length,
        tools: window.length,
        failed: window.filter((e) => !e.ok).length,
        opened: false,
      });
      console.log(
        `  ${hhmm(m.created_at)}  wait ${wait.toFixed(1)}s  you ${pending?.content.length ?? 0}c → nova ${m.content.length}c` +
          `  tools ${window.length} (${(toolMs / 1000).toFixed(1)}s, ${window.filter((e) => !e.ok).length} failed)${
            flags ? "  " + flags : ""
          }`
      );
      pending = null;
    }
    if (pending) {
      turns.push({ at: pending.created_at, wait: -1, you: pending.content.length, nova: 0, tools: 0, failed: 0, opened: true });
      console.log(`  ${hhmm(pending.created_at)}  you: "${pending.content.slice(0, 60)}…"  >>> NO REPLY AT ALL`);
    }
  }

  const answered = turns.filter((t) => t.wait >= 0);
  const waits = answered.map((t) => t.wait);
  const sizes = answered.map((t) => t.nova);
  const slowest = [...answered].sort((a, b) => b.wait - a.wait).slice(0, 5);

  console.log(`\n=== SUMMARY ===`);
  console.log(`turns answered: ${answered.length}   never answered: ${turns.length - answered.length}`);
  console.log(`wait — median ${median(waits).toFixed(1)}s, worst ${Math.max(0, ...waits).toFixed(1)}s`);
  console.log(`reply length — median ${median(sizes)}c, longest ${Math.max(0, ...sizes)}c`);
  console.log(`turns with 5+ tool calls: ${answered.filter((t) => t.tools >= 5).length}`);
  console.log(`\nslowest turns:`);
  for (const t of slowest) {
    console.log(`  ${hhmm(t.at)}  ${t.wait.toFixed(1)}s  (you ${t.you}c → nova ${t.nova}c, tools ${t.tools}, ${t.failed} failed)`);
  }

  const last = messages.filter((m) => m.role === "assistant").slice(-3);
  console.log(`\n=== THE LAST 3 REPLIES, verbatim (does this read like an answer or a report?) ===`);
  for (const m of last) {
    console.log(`\n[${hhmm(m.created_at)}] ${m.content.length}c\n${m.content.slice(0, 400)}${m.content.length > 400 ? " …" : ""}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
