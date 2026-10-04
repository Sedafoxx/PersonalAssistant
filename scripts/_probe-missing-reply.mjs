// WHY IS NOVA'S LAST REPLY MISSING AFTER A REFRESH? Two candidate causes, and this tells them apart.
//
// His report (2026-10-04): "when i refresh the tab, i often dont see the last message of Nova in the
// conversation."
//
// CANDIDATE A — THE WRITE IS LOST WHEN THE TAB GOES AWAY. /api/chat streams the reply to the client and
// only THEN writes both rows (route.ts: `controller.enqueue(text)` on line 89, `logChatMessages` on line
// 94). On a serverless runtime, a client that disconnects mid-stream can take the rest of that function
// with it, so the insert may never run. If that is happening, conversations end with a USER message and no
// assistant row after it.
//
// CANDIDATE B — THE ORDERING IS UNDEFINED. Both rows are written in ONE insert, so they share `created_at`
// (Postgres now() is the transaction time), and every reader orders by `created_at` alone. For a tie the
// order is unspecified, so a pair can come back as (assistant, user) — which reads as "my question is the
// last message and the reply is above it", i.e. as a missing reply.
//
// Read-only. Run: node --env-file=.env.local scripts/_probe-missing-reply.mjs

import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? process.env.SUPABASE_KEY;
if (!url || !key) {
  console.error("No Supabase url/service key in the environment.");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

const { data, error } = await db
  .from("chat_messages")
  .select("id,conversation_id,role,content,created_at")
  .order("created_at", { ascending: false })
  .limit(600);
if (error) {
  console.error("chat_messages read failed:", error.message);
  process.exit(1);
}

const rows = data ?? [];
console.log(`\nread ${rows.length} newest chat_messages`);

// ---- CANDIDATE A: conversations whose last row is a user message ----------------
const byConversation = new Map();
for (const r of rows) {
  const cid = r.conversation_id ?? "(no conversation)";
  if (!byConversation.has(cid)) byConversation.set(cid, []);
  byConversation.get(cid).push(r); // already newest-first
}

// THE FIRST VERSION OF THIS CHECK WAS WRONG, and the newest-conversation dump below is what exposed it:
// it reported "19 of 19 conversations end with a user message" for conversations whose pairs are visibly
// complete. It was detecting the TIE, not a missing write — the same tie that is candidate B. A reply is
// only genuinely missing when there is no assistant row AT THE SAME INSTANT as the last user message.
const endsWithUser = [];
for (const [cid, list] of byConversation) {
  const last = list[0];
  if (!last || last.role !== "user") continue;
  const answered = list.some((r) => r.role === "assistant" && r.created_at === last.created_at);
  if (!answered) endsWithUser.push([cid, last]);
}

console.log(`\n=== CANDIDATE A: a user message with NO assistant row at the same instant (write lost?) ===`);
console.log(`  ${endsWithUser.length} of ${byConversation.size} conversations (tie artifacts excluded)`);
for (const [cid, last] of endsWithUser.slice(0, 8)) {
  const age = Math.round((Date.now() - Date.parse(last.created_at)) / 60000);
  console.log(`  ${cid.slice(0, 8)}  ${age} min ago  "${String(last.content).slice(0, 70)}"`);
}

// ---- CANDIDATE B: ties on created_at -------------------------------------------
const byStamp = new Map();
for (const r of rows) {
  if (!byStamp.has(r.created_at)) byStamp.set(r.created_at, []);
  byStamp.get(r.created_at).push(r);
}
const tieGroups = [...byStamp.values()].filter((g) => g.length > 1);
const userAssistantTies = tieGroups.filter((g) => {
  const roles = new Set(g.map((r) => r.role));
  return roles.has("user") && roles.has("assistant");
});

console.log(`\n=== CANDIDATE B: rows sharing one created_at (ordering is undefined for these) ===`);
console.log(`  ${tieGroups.length} timestamp(s) with more than one row`);
console.log(`  ${userAssistantTies.length} of them are a user+assistant pair — the tie that can render swapped`);
for (const g of userAssistantTies.slice(0, 5)) {
  console.log(
    `  ${g[0].created_at}  ${g.map((r) => r.role).join(" + ")}  ` +
      `("${String(g[0].content).slice(0, 40)}")`
  );
}

// ---- the newest conversation, row by row --------------------------------------
const newest = rows[0]?.conversation_id;
console.log(`\n=== THE NEWEST CONVERSATION (${String(newest).slice(0, 8)}) — newest 6 rows as stored ===`);
for (const r of rows.filter((x) => x.conversation_id === newest).slice(0, 6)) {
  console.log(`  ${r.created_at}  ${r.role.padEnd(9)}  ${String(r.content).slice(0, 60)}`);
}

// ---- the answer --------------------------------------------------------------
console.log(`\n=== WHAT THIS SAYS ===`);
console.log(
  endsWithUser.length > 0
    ? `  A is REAL: ${endsWithUser.length} conversation(s) have an unanswered last user message.`
    : "  A is NOT visible: every last user message has its reply in the same insert."
);
console.log(
  userAssistantTies.length > 0
    ? `  B is REAL: ${userAssistantTies.length} tie groups exist in the STORED history, so the pair's order is\n` +
        "  up to Postgres. Fixed twice over on 2026-10-04: new rows get increasing timestamps, and the\n" +
        "  readers (orderTurns) put a question before its answer — these old rows cannot be re-dated."
    : "  B is not visible: no user+assistant pair shares a timestamp."
);
