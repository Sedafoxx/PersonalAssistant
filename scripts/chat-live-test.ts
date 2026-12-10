// AN ANSWER ARRIVES WHEN IT ARRIVES (his report, 2026-12-09).
//
// His words: "manchmal ist eine Nachricht von Nova schon ready, aber ich muss den browser refreshen, kann das sein?
// wenn ja, müssen wir da was tun... ich will sie sofort sehen wenn sie da ist"
//
// IT WAS TRUE, and the queue proves it: 88 chat_turn jobs in three days, a dozen of them STARTED four to ten hours
// after the turn (see scripts/_probe-chat-latency.ts). Those answers were written while no tab was watching — by the
// queue, by the phone's poke, or by the morning run — so the row existed and the screen never knew. A refresh was the
// only thing that re-read the thread.
//
// What this file guards:
//   1. THE CHEAP QUESTION EXISTS. `newestMessageAt` answers "did anything land?" with one row, and the chat GET hands
//      it to the panel at `?head=1` — no thread, no model.
//   2. THE PANEL ASKS IT WHILE AN ANSWER IS OWED (streaming, watching the queue, or waiting), re-reads ONLY when the
//      timestamp moved, and asks once more when the tab becomes visible again (a suspended phone is exactly when the
//      answer lands unseen).
//   3. THE WAIT IS A STATE, NOT A BUBBLE. A dead stream used to push a fake assistant message, which made "the thread
//      ends on his message" false — the one signal that tells the panel an answer is still owed.
//   4. AN EMPTY STREAM IS A DEAD STREAM, and the queue's idempotence still stands (no second answer).

import { readFileSync } from "node:fs";
import { createServiceClient } from "../src/lib/supabase";
import { createConversation } from "../src/lib/conversations";
import { newestMessageAt } from "../src/lib/chat-log";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const read = (p: string): string => readFileSync(p, "utf8");

async function dataChecks(): Promise<void> {
  const db = createServiceClient();
  const conversation = await createConversation({ originClientId: "chat-live-test" });

  try {
    // 1b: an empty conversation is not an error, it is a null.
    check("1b a conversation with no messages has no newest row", (await newestMessageAt(conversation.id)) === null);

    await db.from("chat_messages").insert({
      conversation_id: conversation.id,
      role: "user",
      content: "test: die frage",
      client_id: "chat-live-test",
    });
    const first = await newestMessageAt(conversation.id);
    check("1a the newest row is found", typeof first === "string" && first.length > 10, String(first));

    // The answer lands a moment later — exactly the case the panel could not see.
    await new Promise((r) => setTimeout(r, 1100));
    await db.from("chat_messages").insert({
      conversation_id: conversation.id,
      role: "assistant",
      content: "test: die antwort",
      client_id: "chat-live-test",
    });
    const second = await newestMessageAt(conversation.id);
    check(
      "1a-moved the timestamp MOVES when an answer lands (that is the whole signal)",
      !!first && !!second && second > first,
      `${first} → ${second}`
    );
  } finally {
    await db.from("chat_messages").delete().eq("conversation_id", conversation.id);
    await db.from("conversations").delete().eq("id", conversation.id);
    console.log("cleaned up the scratch conversation");
  }
}

function wiringChecks(): void {
  const route = read("src/app/api/chat/route.ts");
  const panel = read("src/components/chat/ChatPanel.tsx");
  const runners = read("src/lib/job-runners.ts");

  check('2a the chat GET can answer `?head=1`', route.includes('params.get("head") === "1"') && route.includes("newestMessageAt"));
  check(
    "2b the panel asks that question while an answer is owed",
    panel.includes('/api/chat?head=1&conversation_id=') && panel.includes("const awaitingAnswer =")
  );
  check(
    "2c it re-reads ONLY when the timestamp moved (one reload per arrival, not a refresh loop)",
    panel.includes("if (data.at !== seen)") && panel.includes("reloads += 1")
  );
  check(
    "2d and it asks again the moment the tab becomes visible",
    panel.includes('addEventListener("visibilitychange"') && panel.includes('document.visibilityState === "visible"')
  );
  check(
    "2e the wait is a STATE, not a fake assistant message",
    panel.includes("const [waiting, setWaiting]") && !panel.includes('role: "assistant",\n            content: queued')
  );
  check(
    "2f an empty stream is sent through the failure path instead of looking like a finished turn",
    panel.includes("if (!assistantText.trim()) throw new Error")
  );
  check(
    "2g the queue is still idempotent — an answer that already exists is never delivered twice",
    runners.includes("already answered in-line — nothing delivered") && runners.includes("deliver: false")
  );
  check(
    "2h the poll is bounded (no polling for ever on a dead turn)",
    panel.includes("25 * 60_000") && panel.includes("reloads > 3")
  );
}

void (async () => {
  await dataChecks();
  wiringChecks();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed === 0 ? 0 : 1;
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
