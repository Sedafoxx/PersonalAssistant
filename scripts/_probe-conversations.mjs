#!/usr/bin/env node
// Throwaway: WHICH conversation holds today's turns, and what each row's client_id is.
//
// Written because "my desktop opens yesterday's conversation" is a claim about DATA, not about
// code: either today's turns went into a different conversation than the one the desktop resumed,
// or they went into the same one and the desktop is reading something else. This prints the
// conversations by last activity and the newest turns with their conversation_id and client_id, so
// the answer is visible instead of inferred.
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const db = createClient(url, key, { auth: { persistSession: false } });

const { data: convs, error: cErr } = await db
  .from("conversations")
  .select("id,title,origin_client_id,created_at,updated_at")
  .order("updated_at", { ascending: false });
if (cErr) {
  console.error(cErr.message);
  process.exit(1);
}

const { data: msgs, error: mErr } = await db
  .from("chat_messages")
  .select("conversation_id,client_id,role,created_at")
  .order("created_at", { ascending: false })
  .limit(400);
if (mErr) {
  console.error(mErr.message);
  process.exit(1);
}

const perConv = new Map();
for (const m of msgs ?? []) {
  const k = m.conversation_id ?? "(none)";
  const e = perConv.get(k) ?? { n: 0, first: m.created_at, last: m.created_at, clients: new Set() };
  e.n++;
  if (m.created_at < e.first) e.first = m.created_at;
  if (m.created_at > e.last) e.last = m.created_at;
  e.clients.add(m.client_id ?? "(null)");
  perConv.set(k, e);
}

const today = new Date().toISOString().slice(0, 10);
console.log(`${convs?.length ?? 0} conversation(s); newest ${msgs?.length ?? 0} turns inspected\n`);
for (const c of convs ?? []) {
  const e = perConv.get(c.id);
  console.log(
    `  ${c.updated_at}  ${c.id}  "${(c.title ?? "(untitled)").slice(0, 40)}"`
  );
  console.log(
    `      created ${c.created_at}  origin_client=${c.origin_client_id ?? "-"}` +
      (e
        ? `  ${e.n} turn(s) in the newest 400, ${e.first} → ${e.last}, clients: ${[...e.clients].join(", ")}`
        : "  (no turns in the newest 400)")
  );
}

console.log(`\nturns from ${today} (UTC) and later:`);
const recent = (msgs ?? []).filter((m) => (m.created_at ?? "") >= today);
if (recent.length === 0) console.log("  NONE — nothing was written today at all");
for (const m of recent.slice(0, 30)) {
  console.log(
    `  ${m.created_at}  ${m.role.padEnd(9)} conv=${m.conversation_id ?? "-"}  client=${m.client_id ?? "-"}`
  );
}

const stranded = (msgs ?? []).filter((m) => !m.conversation_id).length;
console.log(`\nturns in the newest 400 with NO conversation_id: ${stranded}`);
