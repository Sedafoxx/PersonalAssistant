// THE RITUAL PLAYBOOKS (2026-12-08) — his ask: "can't you do like an evening reflection skill? or is that what you
// are doing?" Option 1: the METHOD of the two rituals lives in one editable file and is loaded into the context only
// when the ritual is in play.
//
// What this pins, and why each one matters:
//   · the TRIGGER is a word check, not a model call — so it must fire on his real sentences and stay silent on the
//     other 95% of his messages (a playbook on every turn is just more persona);
//   · the PLAYBOOK is a method, not a question bank: no numbered script, no field list read out. That is the failure
//     this whole thing exists to stop (four fixed questions, two mornings in a row).
//   · it is WIRED ONLY WHEN IN PLAY: coach.ts asks for it by trigger or mid-ritual state, and pushes nothing otherwise.

import { readFileSync } from "node:fs";
import { ritualBlock, ritualFor } from "../src/lib/ritual-playbook";
import { resolveReflectionDay } from "../src/lib/dates";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

function main(): void {
  console.log("The two rituals: a method in one file, loaded only when the ritual is in play.");

  // --- 1. THE TRIGGER ---------------------------------------------------------------
  check(
    "1a. his two sentences start their ritual",
    ritualFor("machen wir die abend reflexion") === "reflection" &&
      ritualFor("machen wir die morgenintention") === "intention" &&
      ritualFor("okay machen wir meine morgen intention") === "intention" &&
      ritualFor("lass uns die abendreflexion machen") === "reflection",
    `${ritualFor("machen wir die abend reflexion")} / ${ritualFor("machen wir die morgenintention")}`
  );
  check(
    "1b. and ordinary messages do NOT",
    [
      "wie spät ist es",
      "plan meinen tag",
      "was steht heute an?",
      "hab heute beine gemacht: 12x40, 12x50, 12x70",
      "kauf milch auf die liste",
      "wie viele male diese woche?",
    ].every((m) => ritualFor(m) === null),
    "six everyday sentences, no false trigger"
  );

  // --- 2. THE METHOD, NOT A FORM -----------------------------------------------------
  const reflection = ritualBlock("reflection");
  const intention = ritualBlock("intention");
  check(
    "2a. no ritual in play → NO block (it must cost nothing on an ordinary turn)",
    ritualBlock(null) === "",
    "empty string"
  );
  check(
    "2b. the reflection block is a method: it says what to pick from, and it forbids the form",
    /kein Formular/.test(reflection) &&
      /OFFENE THEMEN/.test(reflection) &&
      /EINS pro Nachricht/.test(reflection) &&
      /save_reflection/.test(reflection),
    `${reflection.length} chars`
  );
  check(
    "2c. neither block is a question bank (no numbered script, no field list read out)",
    !/\n\s*\d+\.\s/.test(reflection) &&
      !/\n\s*\d+\.\s/.test(intention) &&
      !/The four, in this order/.test(reflection + intention),
    "no `1. … 2. …` anywhere"
  );
  check(
    "2d. the intention block says the four fields are what she KEEPS, not what she asks",
    /WAS du behältst/.test(intention) && /save_intention/.test(intention),
    `${intention.length} chars`
  );
  check(
    "2e. it warns that one message carries ONE question, never two",
    /EINE Frage/.test(intention) && /nie zwei/.test(reflection),
    "the rule that the four-slot morning broke"
  );
  check(
    "2f. the evening is a real conversation: two follow-ups, a long answer is material, a one-word answer is not a stop (his 2026-12-16: 'zu schnell aus')",
    /MINDESTENS ZWEI NACHFRAGEN/.test(reflection) &&
      /KEIN SCHLUSS/.test(reflection) &&
      /KEIN STOPP/.test(reflection),
    `${reflection.length} chars`
  );

  // --- 3. WIRED ONLY WHEN IN PLAY -----------------------------------------------------
  const coach = readFileSync("src/lib/coach.ts", "utf8");
  check(
    "3a. the context builder asks for it by trigger OR by mid-ritual state",
    /ritualFor\(opts\.intent/.test(coach) &&
      /intention && !intention\.completed/.test(coach) &&
      /const method = ritualBlock\(ritual\)/.test(coach),
    "word trigger + unfinished intention + open evening"
  );
  check(
    "3b. and only pushes it when there is one",
    /if \(method\) parts\.push\(method\)/.test(coach),
    "no empty section in the prompt"
  );

  // --- 4. WHICH DAY A REFLECTION GOES TO ------------------------------------------------
  // The live bug at 00:42 on 2026-12-17: the model passed day:"yesterday" while reflecting on the day that had
  // just ended. "yesterday" was computed from the LOGICAL day — which before 04:00 already IS that day — so the
  // reflection landed a second time one day earlier: same text, mood 4, an evening check-in that never happened.
  check(
    "4a. at 00:42, 'yesterday' is the day that just ended, not the one before it",
    resolveReflectionDay("yesterday", "2026-12-16", "2026-12-17") === "2026-12-16",
    resolveReflectionDay("yesterday", "2026-12-16", "2026-12-17")
  );
  check(
    "4b. in the evening, 'yesterday' is the calendar day before",
    resolveReflectionDay("yesterday", "2026-12-16", "2026-12-16") === "2026-12-15"
  );
  check(
    "4c. 'tomorrow' is the day he gets up to",
    resolveReflectionDay("tomorrow", "2026-12-16", "2026-12-17") === "2026-12-17" &&
      resolveReflectionDay("tomorrow", "2026-12-16", "2026-12-16") === "2026-12-17"
  );
  check(
    "4d. no day given → the logical day (the one he is still living)",
    resolveReflectionDay(undefined, "2026-12-16", "2026-12-17") === "2026-12-16"
  );
  check(
    "4e. an explicit date is taken as it is",
    resolveReflectionDay("2026-12-14", "2026-12-16", "2026-12-17") === "2026-12-14"
  );

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL RITUAL CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exitCode = failed === 0 ? 0 : 1;
}

main();
