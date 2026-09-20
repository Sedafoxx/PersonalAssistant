// Checks for CONVERSATIONS — the fix for "I switch device and my chat is gone".
//
// The bug: history was stored but addressed by a browser id kept in localStorage, so a
// phone and a laptop were two different lives (946 rows, 14 threads, no way to find the
// other one). The property that must hold now is the one checked first below: a
// conversation is found by ITS ID, from anywhere, with no browser identity involved.
//
// Run: npm run conversations:test
import { createServiceClient } from "../src/lib/supabase";
import { logChatMessages, getConversationTurns } from "../src/lib/chat-log";
import {
  createConversation,
  getConversation,
  listConversations,
  setTitleIfEmpty,
  touchConversation,
  conversationLabel,
} from "../src/lib/conversations";

const db = createServiceClient();
const marker = `convtest-${Date.now()}`;
const ABSENT = "00000000-0000-0000-0000-000000000000";

let checks = 0;
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  checks++;
  if (ok) {
    console.log(`  PASS  ${name}`);
    return;
  }
  failures++;
  console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function main(): Promise<void> {
  console.log("conversations\n");

  // --- the whole point: an id is enough, from any device -------------------
  const conversation = await createConversation({ originClientId: `${marker}-browser-A` });
  await logChatMessages(
    [
      { role: "user", content: `${marker} first question` },
      { role: "assistant", content: `${marker} first answer` },
      { role: "user", content: `${marker} second question` },
      { role: "assistant", content: `${marker} second answer` },
    ],
    // Deliberately a DIFFERENT client id from the one that created the conversation: the
    // read must not depend on it. That dependence was the bug.
    { conversationId: conversation.id, clientId: `${marker}-browser-B` }
  );

  const turns = await getConversationTurns(conversation.id, 200);
  check(
    "a conversation is readable by its id alone (no browser id involved)",
    turns.length === 4 && turns.some((t) => t.content.includes("second answer")),
    `${turns.length} turn(s) read back`
  );
  check(
    "turns come back oldest first, which is what the model needs",
    turns[0]?.content.includes("first question") === true &&
      turns[turns.length - 1]?.content.includes("second answer") === true,
    `${turns[0]?.content?.slice(0, 40)} … ${turns[turns.length - 1]?.content?.slice(0, 40)}`
  );

  const window = await getConversationTurns(conversation.id, 2);
  check(
    "the model window is the NEWEST n turns, still in order",
    window.length === 2 &&
      window[0].content.includes("second question") &&
      window[1].content.includes("second answer"),
    window.map((w) => w.content.slice(0, 20)).join(" | ")
  );

  const other = await getConversationTurns(ABSENT);
  check("an unrelated conversation sees none of it", other.length === 0);
  check(
    "an unknown conversation id resolves to null (so the route can create one instead of failing)",
    (await getConversation(ABSENT)) === null
  );

  // --- titles --------------------------------------------------------------
  await setTitleIfEmpty(conversation.id, `${marker} first question`);
  const titled = await getConversation(conversation.id);
  check("it is titled from the first user message", titled?.title === `${marker} first question`, String(titled?.title));

  await setTitleIfEmpty(conversation.id, `${marker} SOMETHING ELSE`);
  const again = await getConversation(conversation.id);
  check(
    "a later turn does NOT rename it (a label that changes every message is noise)",
    again?.title === `${marker} first question`,
    String(again?.title)
  );

  check(
    "an untitled conversation still has a usable label",
    conversationLabel({ title: null, created_at: new Date().toISOString() }).startsWith("New conversation"),
    conversationLabel({ title: null, created_at: new Date().toISOString() })
  );

  // --- the list ------------------------------------------------------------
  const before = await listConversations(100);
  const mine = before.find((c) => c.id === conversation.id);
  check("it appears in the list", !!mine);
  check("the list carries its turn count", mine?.turns === 4, `turns=${mine?.turns}`);

  // Activity ordering: the sidebar must lead with what you were just doing.
  await touchConversation(conversation.id);
  const after = await listConversations(100);
  check("touching it moves it to the top of the list", after[0]?.id === conversation.id, after[0]?.id ?? "(empty list)");

  // --- the invariant the migration promised --------------------------------
  // Every stored turn belongs to a conversation. Before 0031 there were 946 rows and no
  // such link; this check keeps the hole from reopening.
  const { count: orphanCount } = await db
    .from("chat_messages")
    .select("id", { count: "exact", head: true })
    .is("conversation_id", null);
  check(
    "no stored turn is stranded without a conversation",
    (orphanCount ?? 0) === 0,
    `${orphanCount ?? "?"} row(s) with no conversation_id`
  );

  // --- cleanup -------------------------------------------------------------
  await db.from("chat_messages").delete().eq("conversation_id", conversation.id);
  await db.from("conversations").delete().eq("id", conversation.id);
  const gone = await getConversation(conversation.id);
  check("cleanup removed the test conversation", gone === null);

  console.log(`\n${checks - failures}/${checks} checks passed`);
  if (failures > 0) process.exitCode = 1;
}

main().catch(async (err) => {
  console.error(err);
  await db.from("chat_messages").delete().like("content", `%${marker}%`);
  process.exitCode = 1;
});
