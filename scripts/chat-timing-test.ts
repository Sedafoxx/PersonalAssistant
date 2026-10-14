// THE TURN'S DURATION SURVIVES INTO THE TRANSCRIPT — pinned (2026-10-14).
//
// WHY THIS IS A TEST AND NOT A THROWAWAY PROBE. Until today `logChatMessages` wrote BOTH rows at the END of
// the turn, one millisecond apart, because of a deliberate ordering fix on 2026-10-04. The side effect went
// unnoticed for ten days and cost a whole review: the transcript claimed he had asked at the moment the
// answer arrived, so the wait was recorded NOWHERE, and "the chat feels slow" could not be checked against
// anything. Every one of his 12 turns that day read as 0.0s while 62 tool calls were recorded around them.
//
// The invariant: the user row carries when he asked, the assistant row when it answered, and the order stays
// STRICT — a tie is precisely the 2026-10-04 rendering bug, so a tie must remain impossible.

import { createServiceClient } from "../src/lib/supabase";
import { logChatMessages } from "../src/lib/chat-log";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail: string) {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  (${detail})`);
}

async function main() {
  const db = createServiceClient();
  const marker = `chat-timing-test ${Date.now()}`;
  const startedAt = Date.now() - 30_000;

  const ids = await logChatMessages(
    [
      { role: "user", content: `${marker} frage` },
      { role: "assistant", content: `${marker} antwort` },
    ],
    { startedAt }
  );
  if (ids.length !== 2) throw new Error(`expected 2 rows, got ${ids.length}`);

  const { data, error } = await db
    .from("chat_messages")
    .select("role,created_at")
    .in("id", ids)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const [user, assistant] = (data ?? []) as { role: string; created_at: string }[];
  const gap = (new Date(assistant.created_at).getTime() - new Date(user.created_at).getTime()) / 1000;
  const increasing = new Date(assistant.created_at).getTime() > new Date(user.created_at).getTime();

  check("1. a 30s turn leaves a 30s gap in the transcript", gap >= 29 && gap <= 31, `${gap.toFixed(1)}s`);
  check(
    "2. the two rows are still strictly increasing (a tie re-breaks the ordering of 2026-10-04)",
    increasing,
    `${user.created_at.slice(11, 23)} → ${assistant.created_at.slice(11, 23)}`
  );

  const { error: delErr } = await db.from("chat_messages").delete().in("id", ids);
  if (delErr) {
    console.log(`cleanup FAILED: ${delErr.message}`);
    failed++;
  } else {
    console.log(`cleanup: 2 test row(s) removed`);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
