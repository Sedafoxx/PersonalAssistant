#!/usr/bin/env node
// Throwaway: HIS OWN WORDS about affirmations.
//
// There is no affirmation note in `items` — only memory facts about it ("als Block oben im Today-Tab",
// "aus einer Notiz", "ohne Rückfrage passend in die Tagesplanung") plus one quoted line. So the actual
// requirement is in the conversation log, and that is what the feature should be built from.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const line of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// The log's table name is not worth guessing: try the plausible ones and use the first that answers.
let rows = [];
for (const table of ["messages", "chat_messages", "conversation_messages"]) {
  const { data, error } = await db
    .from(table)
    .select("*")
    .ilike("content", "%affirmation%")
    .order("created_at", { ascending: true })
    .limit(60);
  if (!error) {
    rows = data ?? [];
    console.log(`table "${table}": ${rows.length} message(s) mentioning affirmations\n`);
    break;
  }
  console.log(`table "${table}": ${error.message}`);
}

for (const m of rows) {
  const who = m.role === "assistant" ? "NOVA" : "HE";
  console.log(`--- ${m.created_at?.slice(0, 16)} [${who}]\n${String(m.content ?? "").slice(0, 1200)}\n`);
}
