// THE SHORT-TERM MEMORY (2026-12-22) — pinned.
//
// Run: node --env-file=.env.local --import tsx scripts/conversation-summary-test.ts
//
// WHY: measured on his own traffic — 776 messages in ONE conversation over 14 days, 388 user turns, and the
// model reads only the last 12 (chat.ts HISTORY_FOR_MODEL). 379 of his 388 turns were answered without
// anything older than the last dozen messages. The summary is the layer that carries the part that falls out.
//
// WHAT IS ASSERTED:
//   1. WHICH MESSAGES ARE DUE — pure, no model: the cursor is created_at, and a message without one cannot
//      be placed on the timeline and is ignored rather than corrupting the cursor.
//   2. IT ACTUALLY RUNS — a real refresh over six dropped messages produces a short German summary, stores
//      it with the last message as its cursor, and reading it back gives the same text.
//   3. IT DOES NOT RUN FOR NOTHING — calling again over the same messages is a no-op (no call, no row).
//   4. IT GROWS INCREMENTALLY — six newer messages update the row rather than starting over, and the cursor
//      moves with them.
//
// The test lives in a conversation id of its own and deletes its row afterwards.

import { createServiceClient } from "../src/lib/supabase";
import {
  SUMMARY_MAX_CHARS,
  SUMMARY_MIN_NEW,
  freshDropped,
  getConversationSummary,
  refreshConversationSummary,
  summaryBlock,
  summaryDue,
  type SpokenMessage,
} from "../src/lib/conversation-summary";

const db = createServiceClient();
const conversationId = crypto.randomUUID();

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

function msg(minutesAgo: number, role: "user" | "assistant", content: string): SpokenMessage {
  return { role, content, at: new Date(Date.now() - minutesAgo * 60_000).toISOString() };
}

async function cleanup(): Promise<void> {
  try {
    await db.from("conversation_summaries").delete().eq("conversation_id", conversationId);
  } catch {
    // best-effort
  }
}

async function main(): Promise<void> {
  // --- 1. the pure part
  const five = [0, 1, 2, 3, 4].map((i) => msg(60 - i, i % 2 ? "assistant" : "user", `nachricht ${i}`));
  const six = [...five, msg(50, "user", "nachricht 5")];
  check(
    "1a. five dropped messages are not enough, six are",
    summaryDue(five, null) === false && summaryDue(six, null) === true,
    `SUMMARY_MIN_NEW=${SUMMARY_MIN_NEW}`
  );
  const existing = { text: "alt", coversUntil: six[3].at as string, covered: 4 };
  check(
    "1b. a message at or behind the cursor is already folded in",
    freshDropped(six, existing).length === 2,
    `${freshDropped(six, existing).length} new`
  );
  const timeless: SpokenMessage[] = [{ role: "user", content: "ohne zeit" }, ...six];
  check(
    "1c. a message without created_at is ignored, never a cursor",
    freshDropped(timeless, null).length === six.length,
    `${freshDropped(timeless, null).length} of ${timeless.length}`
  );
  check("1d. no summary → no block; empty text → no block", summaryBlock(null) === "" && summaryBlock({ text: "  ", coversUntil: "x", covered: 1 }) === "");
  check(
    "1e. a summary is labelled as system data, not as his words",
    /Systemdaten/.test(summaryBlock({ text: "Zug um 17:40", coversUntil: "x", covered: 1 }))
  );

  // --- 2. the real refresh (one LLM call, LIGHT_REASONING)
  const dropped = [
    msg(90, "user", "ich fahr heute um 17:40 mit dem zug nach linz, tom wartet am bahnhof"),
    msg(89, "assistant", "Notiert — 17:40 nach Linz. Soll ich an ein Rückfahrt-Ticket denken?"),
    msg(80, "user", "ja bitte, und ich muss noch die wäsche machen bevor ich fahre"),
    msg(79, "assistant", "Wäsche vor der Abfahrt, Ticket für die Rückfahrt — steht."),
    msg(70, "user", "außerdem: morgen früh will ich um 6:30 laufen gehen"),
    msg(69, "assistant", "6:30 Lauf morgen früh."),
  ];
  const first = await refreshConversationSummary(conversationId, dropped, null);
  check(
    "2a. a real refresh produces a summary",
    !!first && first.text.length > 20 && first.text.length <= SUMMARY_MAX_CHARS,
    first ? `${first.text.length} chars: ${first.text.replace(/\n/g, " / ").slice(0, 120)}` : "null"
  );
  check(
    "2b. the cursor is the last dropped message, and the count is kept",
    first?.coversUntil === dropped[5].at && (first?.covered ?? 0) === 6,
    `${first?.coversUntil?.slice(11, 19)} covered=${first?.covered}`
  );
  const stored = await getConversationSummary(conversationId);
  check(
    "2c. it is STORED per conversation and reads back identically",
    !!stored && stored.text === first?.text && stored.coversUntil === first?.coversUntil,
    stored ? `${stored.text.length} chars` : "no row"
  );
  check(
    "2d. it carries what he actually said (the time / the place)",
    /17[:.]40/.test(first?.text ?? "") && /linz/i.test(first?.text ?? ""),
    first?.text.replace(/\n/g, " / ").slice(0, 160) ?? ""
  );

  // --- 3. nothing new → no call, no change
  const again = await refreshConversationSummary(conversationId, dropped, stored);
  const afterAgain = await getConversationSummary(conversationId);
  check(
    "3a. the same messages do not trigger another refresh",
    again === null && afterAgain?.text === stored?.text,
    again === null ? "no-op" : "ran again"
  );

  // --- 4. incremental: newer messages update the same row
  const newer = [
    ...dropped,
    msg(40, "user", "ach, und das rückfahrt-ticket hab ich jetzt gekauft"),
    msg(39, "assistant", "Rückfahrt-Ticket gekauft."),
    msg(30, "user", "tom bringt seine schwester mit"),
    msg(29, "assistant", "Toms Schwester kommt mit."),
    msg(20, "user", "ich nehm die regenjacke mit"),
    msg(19, "assistant", "Regenjacke eingepackt."),
  ];
  const second = await refreshConversationSummary(conversationId, newer, stored);
  check(
    "4a. newer messages produce an updated summary for the same row",
    !!second && second.text !== stored?.text && second.coversUntil === newer[newer.length - 1].at,
    second ? `${second.text.length} chars, covered ${second.covered}` : "null"
  );
  check(
    "4b. the new material is in it, the length budget still holds",
    /schwester|regenjacke|rückfahrt|ticket/i.test(second?.text ?? "") && (second?.text.length ?? 0) <= SUMMARY_MAX_CHARS,
    `${second?.text.length} chars`
  );

  await cleanup();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await cleanup();
  process.exit(1);
});
