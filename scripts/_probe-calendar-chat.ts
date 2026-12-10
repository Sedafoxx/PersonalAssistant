// Throwaway: he says he reported CALENDAR bugs in the chat today/yesterday. Find those turns, in order, verbatim.
import { createServiceClient } from "../src/lib/supabase";

const CALENDAR = /kalender|calendar|termin|event|google.?cal|uhrzeit|verschieb|doppel|überschneid|ueberschneid|einladung|\bics\b|zeitzone|ganztäg|ganztag|erinnerung/i;

interface Row {
  id: string;
  conversation_id: string | null;
  role: string;
  content: string;
  created_at: string;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const { data, error } = await db
    .from("chat_messages")
    .select("id,conversation_id,role,content,created_at")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(1000);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Row[];
  console.log(`since ${since} · ${rows.length} turns · conversations: ${new Set(rows.map((r) => r.conversation_id)).size}\n`);

  const hit = new Set<number>();
  rows.forEach((r, i) => {
    if (CALENDAR.test(r.content)) {
      hit.add(i);
      if (i > 0) hit.add(i - 1);
      if (i < rows.length - 1) hit.add(i + 1);
    }
  });

  let lastDay = "";
  for (const i of [...hit].sort((a, b) => a - b)) {
    const r = rows[i];
    const day = r.created_at.slice(0, 10) + " " + new Date(r.created_at).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" });
    if (day.slice(0, 10) !== lastDay.slice(0, 10)) console.log(`\n──── ${day.slice(0, 10)} ────`);
    lastDay = day;
    const who = r.role === "user" ? "DIMI" : "NOVA";
    const text = r.content.replace(/\s+/g, " ").trim();
    console.log(`[${day}] ${who}: ${text.length > 900 ? text.slice(0, 900) + " …" : text}\n`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
