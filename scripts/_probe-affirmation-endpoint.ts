// Throwaway: WHAT WOULD THE WIDGET ACTUALLY SHOW TODAY?
//
// The endpoint is three library calls, but the thing worth checking is not the wiring — it is the CONTENT:
// does his note contain the sentence he quoted ("Ich muss nicht gefallen, um zu genügen."), how many lines are
// there, and which one does today's hash choose? If his sentence exists but is not today's, the widget is
// technically working and practically wrong, and only printing it shows that.

import { affirmationForDay, getAffirmations } from "../src/lib/affirmations";
import { logicalDay } from "../src/lib/dates";

const HIS_SENTENCE = "Ich muss nicht gefallen, um zu genügen.";

async function main() {
  const day = logicalDay();
  const list = await getAffirmations();
  const today = affirmationForDay(list, day);

  console.log(`\n=== THE AFFIRMATION ENDPOINT, TODAY (${day}) ===`);
  console.log(`lines in the note: ${list.length}`);
  list.forEach((line, i) => console.log(`  ${String(i + 1).padStart(2)}. ${line}`));

  console.log(`\ntoday's line (the hash of "${day}" picks one):`);
  console.log(`  ${today ?? "— none: the note is missing or empty —"}`);

  const found = list.findIndex((l) => l.trim() === HIS_SENTENCE);
  console.log(`\nhis quoted sentence: ${found >= 0 ? `present at line ${found + 1}` : "NOT IN THE NOTE"}`);
  console.log(
    found >= 0 && today === HIS_SENTENCE
      ? "→ the widget shows exactly that sentence today."
      : found >= 0
        ? "→ it is in the note but is not today's; the widget rotates by day, so it returns."
        : "→ the note does not contain it, so no endpoint can show it. That is the one thing to fix in the note."
  );

  // The three shapes the clients use.
  console.log(`\nURL shapes (token omitted):`);
  console.log(`  plain text : /api/widget/affirmation?token=…`);
  console.log(`  json       : /api/widget/affirmation?token=…&format=json`);
  console.log(`  json body  : ${JSON.stringify({ text: today, day, total: list.length })}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
