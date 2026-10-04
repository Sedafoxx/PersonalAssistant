// A QUESTION IS NEVER RENDERED AFTER ITS ANSWER — pinned, because that is what he saw.
//
// His report (2026-10-04): "when i refresh the tab, i often dont see the last message of Nova in the
// conversation." The cause: both rows of a turn were written in ONE insert, so they shared `created_at`,
// and every reader sorted by `created_at` alone. For a tie the order is unspecified, and it came back
// wrong — all 300 pairs in the table were tied and PostgREST returned the user row first in every one, so
// after the readers' `.reverse()` the reply rendered ABOVE the question and the bottom of the thread was
// his own message. (scripts/_probe-missing-reply.mjs is the probe that found it.)
//
// Two fixes, both checked here: new rows get strictly increasing timestamps, and the readers put a
// question before its answer when a tie already exists in the stored history.
//
// Run: npm run chat:order:test  (= node --env-file=.env.local --import tsx scripts/chat-order-test.ts)

import { createServiceClient } from "../src/lib/supabase";
import { createConversation } from "../src/lib/conversations";
import {
  logChatMessages,
  getConversationTurns,
  orderTurns,
  type ChatMessageRow,
} from "../src/lib/chat-log";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

const T = "2026-10-04T07:55:47.695777+00:00";
const turn = (role: string, content: string, created_at = T): ChatMessageRow => ({
  role,
  content,
  created_at,
});

async function main(): Promise<void> {
  // ---- the pure half: orderTurns ------------------------------------------------
  const swapped = [turn("assistant", "Allein, ohne Musik."), turn("user", "Es gibt zwei Läufe.")];
  check(
    "1. a tied pair stored answer-first comes back question-first",
    orderTurns(swapped).map((r) => r.role).join(",") === "user,assistant",
    orderTurns(swapped).map((r) => r.role).join(",")
  );

  const correct = [turn("user", "Es gibt zwei Läufe."), turn("assistant", "Allein, ohne Musik.")];
  check(
    "2. a tied pair already in order is left alone",
    orderTurns(correct).map((r) => r.role).join(",") === "user,assistant"
  );

  const sequence = [
    turn("user", "a", "2026-10-04T07:00:00.000Z"),
    turn("assistant", "b", "2026-10-04T07:00:05.000Z"),
    turn("user", "c", "2026-10-04T07:01:00.000Z"),
  ];
  check(
    "3. ordinary timestamps keep their order",
    orderTurns(sequence).map((r) => r.content).join("") === "abc"
  );

  const sameRole = [turn("user", "first"), turn("user", "second")];
  check(
    "4. two rows of the SAME role at one instant keep the stored order (nothing invented)",
    orderTurns(sameRole).map((r) => r.content).join(",") === "first,second"
  );

  // ---- the write half: new rows are strictly increasing --------------------------
  const conversation = await createConversation({ originClientId: "chat-order-test" });
  try {
    await logChatMessages(
      [
        { role: "user", content: "chat-order-test question" },
        { role: "assistant", content: "chat-order-test answer" },
      ],
      { conversationId: conversation.id }
    );

    const turns = await getConversationTurns(conversation.id, 10);
    const mine = turns.filter((t) => t.content.startsWith("chat-order-test"));
    check(
      "5. what it writes reads back as question then answer",
      mine.length === 2 && mine[0].role === "user" && mine[1].role === "assistant",
      mine.map((t) => t.role).join(",")
    );
    check(
      "6. and the two rows no longer share a timestamp (the tie is gone at the source)",
      mine.length === 2 && Date.parse(mine[1].created_at) > Date.parse(mine[0].created_at),
      mine.map((t) => t.created_at).join(" vs ")
    );
  } finally {
    // Only rows this test created, in the conversation this test created.
    const db = createServiceClient();
    await db.from("chat_messages").delete().eq("conversation_id", conversation.id);
    await db.from("conversations").delete().eq("id", conversation.id);
    const { data: left } = await db
      .from("chat_messages")
      .select("id")
      .eq("conversation_id", conversation.id);
    check("7. cleanup: the test conversation is gone", (left ?? []).length === 0);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error("chat-order-test crashed:", err);
  process.exit(1);
});
