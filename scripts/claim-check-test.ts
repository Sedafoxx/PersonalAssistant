// Does the verification pass catch a claim with nothing behind it — and only that?
//
// Run: npm run claims:test
//   (= node --env-file=.env.local --import tsx scripts/claim-check-test.ts)
//
// WHY THIS EXISTS. On 2026-09-26 he was told "Beide drauf" and "steht drauf" for items that were on
// no list, twice in one conversation, and the reply was the only record — nothing could contradict
// it. The harness now checks the reply against the calls the turn actually made (src/lib/claims.ts)
// and asks for one repair round, or labels the sentence.
//
// This is the pure half, and it is checked in BOTH directions: it must catch an unsupported claim,
// and it must NOT touch an honest answer. A checker that cries wolf would be worse than none — it
// would burn a model round on every message and teach him to ignore the label.

import { findClaims, honestyLine, repairInstruction, unsupportedClaims, type TurnCall } from "../src/lib/claims";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const ok = (name: string): TurnCall => ({ name, ok: true });

function kinds(reply: string, calls: TurnCall[]): string[] {
  return unsupportedClaims(reply, calls).map((c) => c.kind);
}

function main(): void {
  console.log("Claims checked against what the turn actually did.");

  // --- 1. the exact failure of 26.09. ----------------------------------------
  const lie = "Beide drauf: Karotten und Kichererbsen stehen jetzt auf der Liste.";
  check(
    "1a. 'Beide drauf' with no add_to_list is caught",
    kinds(lie, []).includes("list_add"),
    kinds(lie, []).join(", ") || "(nothing detected — this is the sentence he caught)"
  );
  // THE OTHER DIRECTION, ON THE SAME FAMILY (2026-10-25). The pantry rule looks for "ist alle" ("die Linsen
  // ist alle"), and without a trailing word boundary it also matched "also **ist alle**s so geblieben" — an
  // ordinary German sentence. That fired the ⚠️ label on an honest reply twice, which teaches him to ignore the
  // label instead of the claim. Both halves are pinned so neither can drift silently.
  const harmless = "Dein Gedächtnis war schon sauber, also ist alles so geblieben, wie es war.";
  check(
    "1a2. 'also ist alles so geblieben' is NOT a register claim (the word boundary)",
    kinds(harmless, []).length === 0,
    kinds(harmless, []).join(", ") || "no claims — 'ist alle' inside 'ist alles' is not the pantry phrase"
  );
  check(
    "1a3. but the pantry phrase itself is still caught",
    kinds("Die Linsen ist alle.", []).includes("register_change"),
    kinds("Die Linsen ist alle.", []).join(", ") || "(nothing — the original 30.09 failure would slip through)"
  );
  check(
    "1b. the same sentence is fine once add_to_list succeeded",
    kinds(lie, [ok("add_to_list")]).length === 0,
    kinds(lie, [ok("add_to_list")]).join(", ") || "no claims — the call backs it up"
  );
  check(
    "1c. a FAILED call does not launder the claim",
    kinds(lie, [{ name: "add_to_list", ok: false }]).includes("list_add"),
    "ok:false is not evidence — it is the reason this check exists"
  );
  check(
    "1d. and a read is enough to state where things stand",
    kinds("Auf der Liste stehen: Karotten, Kichererbsen.", [ok("view_list")]).length === 0,
    "a state claim is satisfied by the read that produced it"
  );

  // --- 2. it must not flag honest answers ------------------------------------
  check(
    "2a. a negated sentence is not a claim",
    kinds("Das ist leider nicht durchgegangen — nichts wurde angelegt.", []).length === 0,
    "he already gets an honest failure; flagging it would be noise"
  );
  check(
    "2b. an ordinary answer has no claims at all",
    findClaims("Hey Dimi, wie gehts dir? Was machen wir heute?").length === 0
  );
  check(
    "2c. a question about his day is not a claim",
    findClaims("Soll ich den Hausarzt-Anruf für morgen einplanen?").length === 0,
    "asking is not claiming"
  );

  // --- 3. the other families ------------------------------------------------
  check(
    "3a. 'angelegt' without create_item is caught",
    kinds("Ich habe das To-do angelegt.", []).includes("item_create")
  );
  check(
    "3b. 'angelegt' with create_item is fine",
    kinds("Ich habe das To-do angelegt.", [ok("create_item")]).length === 0
  );
  check(
    "3c. moving a task without update_item/add_day_task is caught",
    kinds("Ich habe den Termin auf morgen verschoben.", []).includes("item_change")
  );
  check(
    "3d. a booked appointment without a calendar call is caught",
    kinds("Termin angelegt: Zahnarzt Dienstag 15:00.", []).includes("calendar_write")
  );

  // --- 4. the two things it says --------------------------------------------
  const missing = unsupportedClaims("Ich habe das To-do angelegt.", []);
  // 4a USED TO ASSERT THE OLD WORDING ("correct your sentence") and it broke the moment that sentence was
  // rewritten on 2026-10-03 to make the repair invisible — a test on prose, not on intent, which would have
  // blocked exactly the fix he asked for ("the messages are inflated"). It pins the three things that
  // matter instead: the claim is named, BOTH ways out are offered, and the meta-report is forbidden —
  // because "Korrektur: …" is the register he complained about.
  const repair = repairInstruction(missing);
  check(
    "4a. the repair names the claim, offers both paths, and forbids the meta-report",
    /angelegt/.test(repair) &&
      /make the call now/.test(repair) &&
      /rewrite the reply/.test(repair) &&
      /Do NOT write "Korrektur"/.test(repair),
    repair.slice(0, 60) + "…"
  );
  // The line follows the language of the REPLY it labels — the first version looked only at the
  // matched verb, so a German sentence got an English warning (this check caught that).
  const germanReply = "Ich habe das To-do angelegt und alles ist erledigt.";
  const germanLine = honestyLine(unsupportedClaims(germanReply, []), germanReply);
  const englishReply = "I created the todo and it is done.";
  const englishLine = honestyLine(unsupportedClaims(englishReply, []), englishReply);
  check(
    "4b. the honesty line follows the language of the reply",
    /Nicht durch einen Tool-Call belegt/.test(germanLine) &&
      /Not backed by a tool call/.test(englishLine),
    `${germanLine.slice(0, 34)}… / ${englishLine.slice(0, 34)}…`
  );
  check(
    "4c. the honesty line points at the log, so he can check it himself",
    /What I actually did/.test(germanLine) && /What I actually did/.test(englishLine)
  );

  // --- 5. THE SUBJECT DECIDES WHICH TOOL CAN SATISFY A CLAIM (2026-11-11) -----
  //
  // Two of his replies carried the ⚠️ while the write HAD happened: "das ZIEL ist archiviert" (done with
  // `update_goal`, but the word `archiviert` lives in the item rule) and "Impro-Theater ist raus" about the day
  // PLAN (done with `triage_day_task drop`, but the phrase belongs to the pantry rule). Both false, both fixed —
  // and this block pins BOTH directions, because a check that stops firing is not an improvement.
  const goalArchived = 'Das Ziel „Impro-Theater machen“ ist archiviert.';
  check(
    "5a. 'das Ziel … ist archiviert' is satisfied by update_goal",
    kinds(goalArchived, [ok("update_goal")]).length === 0,
    kinds(goalArchived, [ok("update_goal")]).join(", ") || "no claim — the goal really was archived"
  );
  check(
    "5b. …and STILL caught when nothing happened",
    kinds(goalArchived, []).length > 0,
    kinds(goalArchived, []).join(", ") || "(nothing — an archived goal with no call would slip through)"
  );
  check(
    "5c. …and an ITEM edit does not excuse a claim about a GOAL",
    kinds(goalArchived, [ok("update_item")]).length > 0,
    kinds(goalArchived, [ok("update_item")]).join(", ") || "(nothing — the refinement was too broad)"
  );
  const planOut = "Impro-Theater ist raus.";
  check(
    "5d. 'ist raus' about the plan is satisfied by triage_day_task",
    kinds(planOut, [ok("triage_day_task")]).length === 0,
    kinds(planOut, [ok("triage_day_task")]).join(", ") || "no claim — the task really was dropped"
  );
  check(
    "5e. …and the pantry reading still fires when only an unrelated write happened",
    kinds("Die Linsen ist alle.", [ok("triage_day_task")]).includes("register_change"),
    kinds("Die Linsen ist alle.", [ok("triage_day_task")]).join(", ") || "(nothing — a pantry claim was excused by a plan edit)"
  );

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL CLAIM CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main();
