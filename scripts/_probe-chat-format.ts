// Throwaway: WHAT FORMATTING DOES SHE ACTUALLY TRY? His ask (2026-12-05): "i think Nova wants to use ** to make
// things bold... look todays messages". So this prints today's assistant turns verbatim where they contain
// markdown-ish syntax, and counts every construct, so the decision is made on her real output and not on a guess
// about what a model "probably" does.

import { createServiceClient } from "../src/lib/supabase";

interface Row {
  role: string;
  content: string;
  created_at: string;
  conversation_id: string | null;
}

const PATTERNS: { name: string; re: RegExp }[] = [
  { name: "**bold**", re: /\*\*[^*\n]+\*\*/g },
  { name: "_italic_", re: /(^|[\s(])_[^_\n]+_(?=[\s.,;:!?)]|$)/g },
  { name: "*italic*", re: /(^|[\s(])\*[^*\n]+\*(?=[\s.,;:!?)]|$)/g },
  { name: "__bold__", re: /__[^_\n]+__/g },
  { name: "`code`", re: /`[^`\n]+`/g },
  { name: "``` fence```", re: /```/g },
  { name: "# heading", re: /^#{1,6}\s+\S/gm },
  { name: "- bullet", re: /^\s*[-–—]\s+\S/gm },
  { name: "1. number", re: /^\s*\d+[.)]\s+\S/gm },
  { name: "| table |", re: /^\s*\|.+\|\s*$/gm },
  { name: "[link](url)", re: /\[[^\]\n]+\]\([^)\n]+\)/g },
  { name: "> quote", re: /^\s*>\s+\S/gm },
  { name: "• bullet", re: /^\s*•\s+\S/gm },
  { name: "emoji", re: /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu },
];

function count(text: string, re: RegExp): number {
  return (text.match(re) ?? []).length;
}

async function main(): Promise<void> {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const db = createServiceClient();

  const { data, error } = await db
    .from("chat_messages")
    .select("role,content,created_at,conversation_id")
    .gte("created_at", start.toISOString())
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as Row[];
  const assistant = rows.filter((r) => r.role === "assistant");
  const mine = rows.filter((r) => r.role === "user");
  console.log(`\n=== TODAY: ${rows.length} rows — ${mine.length} mine, ${assistant.length} hers ===`);
  console.log(`assistant chars: ${assistant.reduce((n, r) => n + r.content.length, 0)}`);

  console.log(`\n=== HOW OFTEN EACH CONSTRUCT APPEARS (assistant turns) ===`);
  for (const p of PATTERNS) {
    const hits = assistant.filter((r) => p.re.test(r.content)).length;
    const total = assistant.reduce((n, r) => n + count(r.content, p.re), 0);
    // `re` is global: reset lastIndex so the "turns containing it" filter is honest.
    p.re.lastIndex = 0;
    if (total > 0) console.log(`${p.name.padEnd(14)} ${String(total).padStart(4)} uses across ${hits} of ${assistant.length} turns`);
  }

  const starred = assistant.filter((r) => /\*\*/.test(r.content));
  console.log(`\n=== TURNS CONTAINING ** (${starred.length}) — VERBATIM ===`);
  for (const r of starred) {
    console.log(`\n--- ${r.created_at} conv=${(r.conversation_id ?? "-").slice(0, 8)} (${r.content.length}c) ---`);
    console.log(r.content);
  }

  const shaped = assistant.filter(
    (r) => /^#{1,6}\s|^\s*[-–—•]\s|^\s*\d+[.)]\s|^\s*\|/m.test(r.content) && !/\*\*/.test(r.content)
  );
  console.log(`\n=== TURNS SHAPED WITHOUT ** (${shaped.length}) — first 3, to see her plain-text structure ===`);
  for (const r of shaped.slice(0, 3)) {
    console.log(`\n--- ${r.created_at} ---`);
    console.log(r.content.slice(0, 900));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
