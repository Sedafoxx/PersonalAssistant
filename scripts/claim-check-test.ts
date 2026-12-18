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

  // --- 3k–3l. THE SENTENCE OF 2026-12-16 23:42 (tonight) ---------------------
  // He said "ich werde am Freitag ins Gym gehen" — a promise. She moved it with update_commitment (due
  // 2026-12-18) and wrote "Gym ist auf Freitag verschoben, das Tableau steht im Haushalt-Register." — true,
  // backed by a write — and the ⚠️ "Nicht durch einen Tool-Call belegt: verschoben" landed in his chat, plus a
  // repair round that could not fix it: the sentence was right, the checker was wrong.
  const gym = "Gym ist auf Freitag verschoben, das Tableau steht im Haushalt-Register.";
  check(
    "3k. 'verschoben' backed by update_commitment is supported",
    kinds(gym, [ok("update_commitment"), ok("update_register")]).length === 0,
    kinds(gym, [ok("update_commitment"), ok("update_register")]).join(", ") ||
      "no claims — the commitment write backs it"
  );
  check(
    "3l. but 'verschoben' with no write at all is still caught (not a blanket excuse)",
    kinds(gym, [ok("update_register")]).includes("item_change"),
    kinds(gym, [ok("update_register")]).join(", ") || "(nothing — the label would disappear for the wrong reason)"
  );

  // --- 3m–3n. THE SENTENCE OF 2026-12-17 07:14 ---------------------------------
  // "Gym und WLAN-Priorisierung liegen auf Freitag, die 7 alten KSA-/Geburtstags-Reste sind weg, und
  // „Polster (Kissen)" steht auf der Einkaufsliste." — `triage_day_task drop` ran seven times and two
  // commitments were closed; the sentence was true. `sind weg` was read as the PANTRY rule (only
  // `update_register` satisfies it) because "Reste" was not a subject word there, and the ⚠️ landed in his chat.
  const aufgeraeumt =
    'Gym und WLAN-Priorisierung liegen auf Freitag, die 7 alten KSA-/Geburtstags-Reste sind weg, und „Polster (Kissen)" steht auf der Einkaufsliste.';
  const dayCalls = [ok("triage_day_task"), ok("plan_day"), ok("add_to_list"), ok("close_commitment")];
  check(
    "3m. 'sind weg' about leftovers is backed by triage_day_task / close_commitment",
    kinds(aufgeraeumt, dayCalls).length === 0,
    kinds(aufgeraeumt, dayCalls).join(", ") || "no claims — the day was really tidied"
  );
  check(
    "3n. but 'Die Linsen sind alle.' still needs update_register (the pantry stays narrow)",
    kinds("Die Linsen sind alle.", [ok("triage_day_task")]).includes("register_change"),
    kinds("Die Linsen sind alle.", [ok("triage_day_task")]).join(", ") ||
      "(nothing — the pantry reading must not be widened by this fix)"
  );

  // --- 3o–3p. "EINGETRAGEN" IN A REGISTER (2026-12-17, seen on gpt-6-luna) -------------
  // "Mangold ist im Vorratsschrank eingetragen." — `update_register` returned ok; the ⚠️ fired because
  // "eingetragen" lives in the CREATE rule, whose tools are all create_*. The subject (a register) now picks
  // the register's own write.
  check(
    "3o. 'im Vorratsschrank eingetragen' is backed by update_register",
    kinds("Mangold ist im Vorratsschrank eingetragen.", [ok("update_register")]).length === 0,
    kinds("Mangold ist im Vorratsschrank eingetragen.", [ok("update_register")]).join(", ") ||
      "no claims — the register write is the write"
  );
  check(
    "3p. but a plain 'angelegt' with no register named still needs a create tool",
    kinds("Ich habe das To-do angelegt.", [ok("update_register")]).includes("item_create"),
    kinds("Ich habe das To-do angelegt.", [ok("update_register")]).join(", ") ||
      "(nothing — a register write must not cover a created task)"
  );

  // --- 3e–3j. THE TWO SENTENCES OF 2026-12-09, which were TRUE and got the ⚠️ anyway ----
  //
  // 14:32 he asked her to cancel table tennis; `delete_calendar_event` returned ok and her reply
  // ("… der Termin am 11.12. ist gelöscht") was labelled unproven. 22:42 he asked her to drop a habit and put
  // something in his WEEK lines; `update_goal status: archived` returned ok, she said "… ist jetzt archiviert", and
  // the same label came out. In both cases the repair round could not fix it: the claim was right, the checker was
  // wrong. Pinned in both directions so the fix cannot become a blanket excuse.
  const tischtennis = "Tischtennis mit Clemens ist abgesagt — der Termin am 11.12. ist gelöscht.";
  check(
    "3e. 'der Termin … ist gelöscht' is backed by delete_calendar_event",
    kinds(tischtennis, [ok("delete_calendar_event")]).length === 0,
    kinds(tischtennis, [ok("delete_calendar_event")]).join(", ") || "no claims — the calendar write backs it"
  );
  check(
    "3f. … and an ITEM write does not launder it (the subject decides)",
    kinds(tischtennis, [ok("update_item")]).includes("item_change"),
    "a Termin is not made deleted by editing a task"
  );
  const goalsTurn = "Deine Social-Goals sind aufgeräumt. „Mit Gleichgesinnten connecten“ ist jetzt archiviert.";
  check(
    "3g. 'archiviert' after update_goal is fine — even when the goal is named only by its title",
    kinds(goalsTurn, [ok("update_goal")]).length === 0,
    kinds(goalsTurn, [ok("update_goal")]).join(", ") || "no claims — the subject sits one sentence back"
  );
  check(
    "3h. 'ist raus' about a goal is backed by update_goal",
    kinds("Deine Social-Goals sind aufgeräumt. Social Momentum ist raus.", [ok("update_goal")]).length === 0,
    kinds("Deine Social-Goals sind aufgeräumt. Social Momentum ist raus.", [ok("update_goal")]).join(", ") || "no claims"
  );
  // The widening is subject-bound, and these two are what keep it that way.
  check(
    "3i. a pantry line is STILL not satisfied by a goal write",
    kinds("Die Linsen ist alle.", [ok("update_goal")]).includes("register_change"),
    "the reply-level subject must never launder the pantry rule"
  );
  check(
    "3j. and 'ist raus' with no subject anywhere is still flagged",
    kinds("Social Momentum ist raus.", [ok("update_goal")]).includes("register_change"),
    "without a goal word in the reply, a goal write is not evidence"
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

  // --- 6. THE FOUR FALSE ⚠️s OF 2026-12-01…04 ---------------------------------
  //
  // Four sentences from his real log grew the label while they were TRUE: the rule was bound to the wrong tool
  // family, or to this turn only. Both directions are pinned here, because loosening a checker is only an
  // improvement if the true catches survive it.
  const appointmentIn = "Hab ich dir als Termin eingetragen.";
  check(
    "6a. 'als Termin eingetragen' is satisfied by create_calendar_event (03.12 15:58)",
    kinds(appointmentIn, [ok("create_calendar_event")]).length === 0,
    kinds(appointmentIn, [ok("create_calendar_event")]).join(", ") || "no claim — the event really was created"
  );
  check(
    "6b. …and still caught when nothing was called",
    kinds(appointmentIn, []).length > 0,
    "an entry with no call behind it is exactly what the check is for"
  );

  const lookedUp = "Auf der Einkaufsliste sind abgehakt: Sojasoße, Brot, Nüsse.";
  check(
    "6c. a STATE claim about a list is satisfied by the read that produced it (04.12 13:34)",
    kinds(lookedUp, [ok("view_list")]).length === 0,
    kinds(lookedUp, [ok("view_list")]).join(", ") || "no claim — he asked her to look, and she looked"
  );
  check(
    "6d. …but a PAST-TENSE action still needs its write (the narrowing that keeps 5e honest)",
    kinds("Hab ich von der Liste gelöscht.", [ok("view_list")]).length > 0,
    "reading a list is not removing something from it"
  );

  check(
    "6e. 'rausgenommen' is satisfied by delete_item — an action, not a pantry state (03.12 18:07)",
    kinds("Zwei Sachen habe ich rausgenommen.", [ok("delete_item")]).length === 0,
    kinds("Zwei Sachen habe ich rausgenommen.", [ok("delete_item")]).join(", ") || "no claim — two items really were deleted"
  );
  check(
    "6f. …while 'Die Linsen ist alle.' still needs the register: the split is grammatical, not blanket",
    kinds("Die Linsen ist alle.", [ok("delete_item")]).includes("register_change"),
    "a state phrase about the pantry stays pinned to update_register"
  );

  check(
    "6g. a write from the PREVIOUS turn counts as evidence (03.12 16:36)",
    unsupportedClaims("Das Bedanken ist als offenes Versprechen notiert.", [], ["log_commitment"]).length === 0,
    "it really was noted — forty seconds earlier, in this same conversation"
  );
  check(
    "6h. …and without that channel the same sentence is still caught",
    unsupportedClaims("Das Bedanken ist als offenes Versprechen notiert.", [], []).length > 0,
    "the channel must not become a blanket excuse"
  );

  // --- 7. A RECALL OF HIS OWN NOTE IS NOT A CLAIM ABOUT THIS TURN (2026-12-18, Luna replay) ----
  // "Du hattest dir notiert, romantischere Fragen zu stellen …" was flagged `item_create: notiert` — the verb's
  // subject is he and the tense is past perfect; it quotes his own earlier note (a memory fact), not a write
  // Nova just made. Skipped like a question or a negation — and the reverse direction stays pinned.
  const recall =
    "Du hattest dir notiert, romantischere Fragen zu stellen und Interesse zu zeigen statt im „Friends-Vibe“ zu bleiben.";
  check(
    "7a. 'Du hattest dir notiert …' is a recall, not a claim",
    kinds(recall, []).length === 0,
    kinds(recall, []).join(", ") || "no claim — he is the subject and the tense is past perfect"
  );
  check(
    "7b. …but 'Ich habe das für dich notiert' with no call is still caught",
    kinds("Ich habe das für dich notiert.", []).includes("item_create"),
    kinds("Ich habe das für dich notiert.", []).join(", ") || "(nothing — the recall skip became a blanket excuse)"
  );

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL CLAIM CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main();
