// Create the affirmation note ONCE, from the line he already keeps.
//
// WHY A SCRIPT AND NOT A MIGRATION: the source of the block is a NOTE he owns (his words: "gespeist aus
// einer Notiz"), and the note does not exist yet — the idea lives in memory only. Writing it here keeps
// that one act visible and repeatable instead of hiding it in a schema change.
//
// THE LINE IS HIS, taken verbatim from his own memory (2026-10-10): "Ich baue Dinge, nicht nur ich
// verwalte sie." Nothing is added to it — the note is his to grow, and the block reads whatever is in it.
//
// Run: node --env-file=.env.local --import tsx scripts/seed-affirmations.ts
import { AFFIRMATION_NOTE, getAffirmations } from "../src/lib/affirmations";
import { createItem } from "../src/lib/db";

const HIS_LINE = "Ich baue Dinge, nicht nur ich verwalte sie.";

async function main(): Promise<void> {
  const existing = await getAffirmations();
  if (existing.length > 0) {
    console.log(`"${AFFIRMATION_NOTE}" already holds ${existing.length} line(s) — nothing to do:`);
    for (const l of existing) console.log(`  - ${l}`);
    return;
  }

  const note = await createItem({
    type: "note",
    title: AFFIRMATION_NOTE,
    content: HIS_LINE,
  });
  console.log(`created the note "${AFFIRMATION_NOTE}" (${note.id}) with one line:`);
  console.log(`  - ${HIS_LINE}`);
  console.log("\nHe can add more lines in the app; the block at the top of Today reads this note.");
}

void main();
