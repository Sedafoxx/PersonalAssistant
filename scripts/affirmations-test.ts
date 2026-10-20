// AFFIRMATIONS, pinned — his ask of 2026-10-09: "Affirmationen sollen als Block oben im Today-Tab
// erscheinen, gespeist aus einer Notiz".
//
// THE SOURCE CHANGED ON 2026-10-20: the note was deleted and took the whole feature with it (block, widget, lock
// screen — all silent, because nothing may invent a sentence). The sentences now live in the `affirmations` table,
// which he never sees. The checks below are the same INVARIANTS, against the new source:
//   * the day's sentence is one of HIS — never one this code made up;
//   * the pick is STABLE within a day and moves across days;
//   * an empty list produces NOTHING, not an empty frame or a placeholder;
//   * the tool WRITES (the half that was missing), and the test leaves nothing of its own behind.
//
// Run: npm run affirmations:test

import { affirmationForDay, affirmationOfDay, getAffirmations, parseAffirmations } from "../src/lib/affirmations";
import { executeTool } from "../src/lib/claude-tools";
import { logicalDay } from "../src/lib/dates";
import { createServiceClient } from "../src/lib/supabase";

const db = createServiceClient();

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

  // --- the real table --------------------------------------------------------
  const lines = await getAffirmations();
  const today = await affirmationOfDay();
  console.log(`\n  affirmations table: ${lines.length} sentenced(s)`);
  for (const l of lines.slice(0, 6)) console.log(`    - ${l}`);

  check(
    "7. his sentences are read from the table",
    lines.length > 0,
    lines.length ? `${lines.length} sentence(s)` : "EMPTY — the block, the widget and the lock screen render nothing"
  );
  check(
    "8. today's sentence IS one of his — nothing is generated",
    today.text !== null && lines.includes(today.text),
    today.text ?? "(none)"
  );
  check(
    "9. the count matches the table",
    today.count === lines.length,
    `${today.count} of ${lines.length}`
  );
  check(
    "10. an empty list is a quiet nothing, not a fake sentence",
    Array.isArray(lines) && (lines.length > 0 || today.text === null)
  );
  // The pin the app on his phone uses. If the order ever shifted, the widget and the lock screen would quietly
  // show a different sentence than the one he chose.
  check(
    "10b. line 2 is the sentence he named (the widget and the lock screen pin it by position)",
    lines.length < 2 || lines[1] === "Ich muss nicht gefallen, um zu genügen.",
    lines[1] ?? "(fewer than two sentences)"
  );

  // --- 4. the writer (the half that was missing on 2026-10-12) ----------------
  //
  // Driven through the REAL tool, because the failure was a claim with no call behind it: "steht als
  // Affirmation für heute" and nothing that could have stored it. The row the test writes is DELETED again —
  // a test may add a sentence to test the writer, but it may not leave anything of its own in his data.
  const probeLine = `Testsatz ${Date.now().toString().slice(-6)} — ich pruefe den Schreiber`;
  const call = await executeTool("add_affirmation", { text: probeLine });
  const afterAdd = await getAffirmations();
  const stored = afterAdd.some((l) => l.includes("Testsatz") && l.includes("Schreiber"));
  check(
    "11. the TOOL writes into the table (the call a claim can point at)",
    call.includes('"success":true') && stored,
    `${afterAdd.length} sentence(s) now; call says: ${call.slice(0, 90)}`
  );

  const { error: delErr } = await db.from("affirmations").delete().eq("text", probeLine);
  const restored = await getAffirmations();
  check(
    "12. the test leaves nothing of its own behind",
    !delErr && restored.length === lines.length && !restored.some((l) => l.includes("Testsatz")),
    delErr ? delErr.message : `${restored.length} sentence(s) before and after`
  );

  const twice = await executeTool("add_affirmation", { text: "   " });
  check(
    "13. an empty sentence is refused instead of writing a blank line",
    twice.includes('"success":false') || twice.includes("needs words"),
    twice.slice(0, 80)
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

void main();
