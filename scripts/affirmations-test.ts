// AFFIRMATIONS, pinned — his ask of 2026-10-09: "Affirmationen sollen als Block oben im Today-Tab
// erscheinen, gespeist aus einer Notiz".
//
// What must not drift, and why each is here:
//   * the SOURCE is a note, and the day's sentence is one of ITS lines — never a sentence this code made up;
//   * the pick is STABLE within a day and moves across days (a sentence that changes on every render is
//     noise; one that never changes stops being read);
//   * a missing note produces NOTHING, not an empty frame or a placeholder.
//
// Read-only against the real note: it creates no rows and touches none.
//
// Run: npm run affirmations:test

import { AFFIRMATION_NOTE, affirmationForDay, affirmationOfDay, getAffirmations, parseAffirmations } from "../src/lib/affirmations";
import { logicalDay } from "../src/lib/dates";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

async function main(): Promise<void> {
  console.log("Affirmations: a sentence from his note, once a day.\n");

  // --- pure -----------------------------------------------------------------
  check(
    "1. bullets, numbering, wrapping quotes and blank lines are tolerated",
    parseAffirmations('- "Ich baue Dinge."\n\n1) Ich verwalte nicht.\n• Ohne Quote\n# Überschrift') .join(" | ") ===
      "Ich baue Dinge. | Ich verwalte nicht. | Ohne Quote",
    parseAffirmations('- "Ich baue Dinge."\n1) Ich verwalte nicht.\n• Ohne Quote\n# Überschrift').join(" | ")
  );
  check("2. an empty note yields no lines at all", parseAffirmations(null).length === 0 && parseAffirmations("   \n\n").length === 0);

  const three = ["A", "B", "C"];
  check(
    "3. the same day always gives the same sentence",
    affirmationForDay(three, "2026-10-10") === affirmationForDay(three, "2026-10-10")
  );
  check(
    "4. across a week it does NOT always give the same one",
    new Set(["2026-10-10", "2026-10-11", "2026-10-12", "2026-10-13", "2026-10-14"].map((d) => affirmationForDay(three, d))).size > 1
  );
  check("5. one sentence → always that sentence", affirmationForDay(["Nur eine"], "2026-10-10") === "Nur eine");
  check("6. no sentences → nothing (no placeholder is ever invented)", affirmationForDay([], logicalDay()) === null);

  // --- the real note ---------------------------------------------------------
  const lines = await getAffirmations();
  const today = await affirmationOfDay();
  console.log(`\n  note "${AFFIRMATION_NOTE}": ${lines.length} line(s)`);
  for (const l of lines.slice(0, 5)) console.log(`    - ${l}`);

  check(
    "7. the note is found and read (his line is in it)",
    lines.length > 0,
    lines.length ? `${lines.length} line(s)` : "NO NOTE — the block will render nothing"
  );
  check(
    "8. today's sentence IS one of the note's lines — nothing is generated",
    today.text !== null && lines.includes(today.text),
    today.text ?? "(none)"
  );
  check(
    "9. the count matches what the note holds",
    today.count === lines.length,
    `${today.count} of ${lines.length}`
  );
  check(
    "10. a missing note is a quiet nothing, not a fake sentence",
    Array.isArray(lines) && (lines.length > 0 || today.text === null)
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

void main();
