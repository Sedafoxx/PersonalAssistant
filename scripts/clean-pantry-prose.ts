// Take CONVERSATION PROSE out of the pantry registers (one-off, 2026-11-30).
//
// Why it is there: the code-side pantry sweep used to accept up to 40 characters with spaces as an "item", and a
// dictation ("… und dann noch das Zeug, ein iPhone, wichtige Sachen") was stored line by line. A register that
// holds sentences is a register whose matches fail — which is how "rote Paprika" kept hiding among them.
//
// DRY RUN BY DEFAULT. It prints what it WOULD remove and changes nothing; `--apply` removes exactly the lines it
// printed. Only prose is removed: more than four words, a filler word at the start, or a known non-food fragment.
//
// Run: npm run pantry:clean           (look first)
//      npm run pantry:clean -- --apply

import { createServiceClient } from "../src/lib/supabase";
import { getRegisters, updateRegister } from "../src/lib/registers";

const apply = process.argv.slice(2).includes("--apply");

/** Words a grocery never starts with. */
const FILLER = /^(ja|ich|du|er|sie|wir|erst|dann|dort|da|noch|gleich|gerade|diese|dieser|dieses|wichtige|einige|ein|eine|viel|wenig|nichts|alles|zeug)\b/i;

/** Fragments seen in his live pantry that are not food, whatever the words look like. */
const KNOWN_JUNK = /^(boots|lampenschirme|tennistickets|pflanzen|ein iphone|wichtige sachen)$/i;

function isProse(item: string): boolean {
  const clean = item.replace(/^[- ]+/, "").trim();
  const words = clean.split(/\s+/);
  // Six, because "Sonnencreme LSF 30+ fürs Gesicht" is a real item — the filler and junk rules carry the rest.
  if (words.length > 6) return true;
  if (FILLER.test(clean)) return true;
  return KNOWN_JUNK.test(clean);
}

async function main(): Promise<void> {
  const registers = await getRegisters();
  let total = 0;
  for (const r of registers) {
    const junk = r.items.filter((i) => isProse(i));
    if (!junk.length) continue;
    console.log(`\n${r.key}: ${junk.length} of ${r.items.length} line(s) look like prose`);
    for (const j of junk) console.log(`  - ${j}`);
    total += junk.length;
    if (apply && junk.length) {
      const result = await updateRegister(r.key, { remove: junk });
      console.log(`  removed ${result.edit.removed.length} — ${result.register.items.length} item(s) left`);
    }
  }
  console.log(
    `\n${total} line(s) ${apply ? "handled" : "would be removed — rerun with --apply to do it"}`
  );
}

main().catch((err) => {
  console.error("pantry clean failed:", err);
  process.exitCode = 1;
});
