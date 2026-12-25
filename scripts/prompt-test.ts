// The persona's own rules, asserted.
//
// Run: npm run prompt:test
//   (= node --env-file=.env.local --import tsx scripts/prompt-test.ts)
//
// WHY THIS EXISTS. On 25.09. and 26.09. he asked, three times in three days, for the same three
// things, in his own words:
//   "Ich finde, du redest viel zu viel gerade."
//   "du sollst mehr coachen und mehr Fragen stellen, gell? Und nicht immer die ganze Zeit mich
//    zusammenfassen. ... Was muss ich dir geben, dass du dich selber nachhaltig an deiner Person
//    und an deinem Verhalten etwas ändern kannst?"
//   "Ich heiße Dimi, nicht Bastian."
// A rule that lives only in a chat is not a rule, and a rule that lives only in the prompt is one
// edit away from being lost again. So the prompt is a tested artifact: these assertions fail the
// day someone drops the name, the sentence budget, or the verification rule — and they fail if the
// prompt is replaced wholesale by an older copy (which is exactly how they would be lost).
//
// It is also a SIZE guard: the prompt is re-sent with every turn, so growth is a real cost.

import { readFileSync } from "node:fs";
import { assistantSystemPrompt, liveContextBlock, SYSTEM_PROMPT } from "../src/lib/chat";
import { TOOL_DEFINITIONS } from "../src/lib/claude-tools";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

function main(): void {
  console.log("The persona: his name, the length budget, and the truth rules.");

  // --- 1. his name -----------------------------------------------------------
  check(
    "1a. the persona NAMES him (the model invented 'Bastian' when nothing did)",
    /DIMI/.test(SYSTEM_PROMPT) && /Call him Dimi/.test(SYSTEM_PROMPT),
    SYSTEM_PROMPT.includes("DIMI") ? "Dimi is named" : "no name anywhere"
  );

  // --- 1b. the phone: report first, suggest later (his instruction, 2026-10-05) --------
  //
  // He said it plainly: "instead of judging, Nova should for now just register what i see when i am
  // asking about it and then slowly give me suggestions". A rule that lives only in a tool description
  // is one careless edit from being gone — the whole reason this file exists — so it is asserted here.
  const phone = TOOL_DEFINITIONS.find((t) => t.function.name === "phone_usage");
  const phoneText = phone?.function.description ?? "";
  check(
    "1b. the phone tool says REPORT, DO NOT JUDGE",
    /REPORT, DO NOT JUDGE/.test(phoneText),
    phoneText.slice(0, 60) || "no phone_usage tool"
  );
  check(
    "1c. and that a habit claim needs more than one day of data",
    /HABIT claim needs several days/.test(phoneText) && /window/.test(phoneText),
    /HABIT claim/.test(phoneText) ? "pinned" : "missing"
  );
  // --- 1d. the size guard, because he noticed the cost ---------------
  //
  // His words (2026-10-05): "i do not need this context in every message loaded. just when i ask for it".
  // The DATA is already lazy — this description is the only thing that rides along on every turn, since
  // function-calling has no lazy loading. So the rules have to stay terse to earn that price, and this
  // assertion is what keeps a well-meaning paragraph from being added back tomorrow.
  check(
    "1d. the phone description stays under 400 characters (it is re-sent every turn)",
    phoneText.length > 0 && phoneText.length < 400,
    `${phoneText.length} characters`
  );
  check(
    "1b. inventing a name is called what it is",
    /Bastian/.test(SYSTEM_PROMPT) && /no name at all/i.test(SYSTEM_PROMPT),
    "the 25.09. incident is quoted in the prompt so it cannot be re-learned"
  );

  // --- 2. the length and coaching budget -------------------------------------
  check(
    "2a. there is a hard default length",
    /at most 4 sentences/i.test(SYSTEM_PROMPT)
  );
  check(
    "2b. restating his own message is forbidden",
    /NEVER restate what he just told you/i.test(SYSTEM_PROMPT)
  );
  check(
    "2c. at most one question per message",
    /AT MOST ONE question/i.test(SYSTEM_PROMPT)
  );
  check(
    "2d. an evening reflection is answered as a person, not summarised back",
    /do NOT summarise his day back to him/i.test(SYSTEM_PROMPT)
  );

  // --- 3. the verification rules (2026-09-26) --------------------------------
  check(
    "3a. a failed tool result must be reported as a failure",
    /"verified": false means it DID NOT HAPPEN/i.test(SYSTEM_PROMPT) ||
      /verified": false/i.test(SYSTEM_PROMPT)
  );
  check(
    "3b. the log is named, so a claim is checkable by him",
    /What I actually did/.test(SYSTEM_PROMPT)
  );
  check(
    "3c. the rule that invited unverified list claims is GONE",
    !/never first search to check/i.test(SYSTEM_PROMPT),
    "that line is what produced 'Karotten und Kichererbsen stehen noch drauf' with nothing behind it"
  );
  check(
    "3d. list state may not be claimed without a read in the same turn",
    /without a view_list result in THIS turn/i.test(SYSTEM_PROMPT)
  );

  // --- 4. the plan, the calendar and the register (2026-09-29) ---------------
  check(
    "4a. a day plan is WRITTEN with plan_day before it is described",
    /ONE plan_day call/.test(SYSTEM_PROMPT) &&
      /NEVER describe a plan you have not written/i.test(SYSTEM_PROMPT),
    "2026-09-28: six requests in five minutes, and the day was never written"
  );
  check(
    "4b. the three-ways-and-a-recommendation stance is gone from day planning",
    /NO "three different ways"/.test(SYSTEM_PROMPT) &&
      /das ist urunnötig/.test(SYSTEM_PROMPT) &&
      !/BRAINSTORM TWO OR THREE/i.test(SYSTEM_PROMPT)
  );
  check(
    "4c. the calendar follows one-truth-one-row",
    /ONE TRUTH, ONE ROW/.test(SYSTEM_PROMPT) && /allow_duplicate/.test(SYSTEM_PROMPT),
    "2026-09-29: the doctor's appointment across Monday, Wednesday and Thursday"
  );
  // The rule this guards was REWRITTEN on 2026-09-30, on purpose: the old one told her to go and
  // CONSULT a register, which is the thing that kept failing (he was offered chickpeas five days after
  // saying there were none). The register is now injected into every turn and edited with
  // update_register, so the guard checks the stronger promise: it is in her context, and she has a way
  // to change it.
  check(
    "4d. the register is in her context and she can edit it, and a rule is not a note",
    /REGISTER IS[^\n]*IN YOUR CONTEXT/.test(SYSTEM_PROMPT) &&
      /update_register/.test(SYSTEM_PROMPT) &&
      /STANDING INSTRUCTION/.test(SYSTEM_PROMPT),
    "chickpeas twice in five days, and a rule that had been superseded"
  );

  // --- 5. the 2026-10-07/08 conversation: retry, do the obvious, source everything -----------
  //
  // Three things he named himself after reading his own chat back:
  //   "mehr Loops, mehr Iterationen … versuch es nochmal, auf eine andere Art" (retry),
  //   "ich muss alles approven" (stop asking for the obvious),
  //   "wo hast du das her?" (a plan with invented tasks — "Deutsche Bahn", "Steuerausgleich").
  check(
    "5a. a failed call means TRY ANOTHER ROUTE, not narrate defeat",
    /TRY AGAIN BEFORE YOU GIVE UP/.test(SYSTEM_PROMPT) &&
      /two or three times/.test(SYSTEM_PROMPT)
  );
  check(
    "5b. it does not ask permission for work he already asked for",
    /DO THE OBVIOUS/.test(SYSTEM_PROMPT) && /ask NOTHING this turn/i.test(SYSTEM_PROMPT)
  );
  check(
    "5c. every stated line must come from a tool result in THIS turn",
    /SOURCE EVERY LINE/.test(SYSTEM_PROMPT) && /Deutsche Bahn/.test(SYSTEM_PROMPT),
    "the 2026-10-08 fabricated day plan is quoted so it cannot be re-learned"
  );
  check(
    "5e. a STALLED thread means DO it, not re-record it",
    /⏳ STALLED/.test(SYSTEM_PROMPT) && /do not re-record it/.test(SYSTEM_PROMPT),
    "the COMOS thread was re-recorded for weeks instead of produced"
  );

  // --- 5d. it stays a prompt, not a document ---------------------------------
  // The label said 24,000 while the assertion enforced 22,000 — a test that names a number it does not check
  // teaches the wrong budget. The headroom is deliberate: 1,100 characters of room under the advertised ceiling,
  // because every sentence added here rides on EVERY turn.
  check(
    // RAISED FROM 24800 TO 25200 ON 2026-12-25: HORIZONTE & VORSÄTZE — the Today tab's four sections and the
    // Vorsatz. His words to Nova ("ich will dass du die todos und qualitativen ziele zuordnest") were answered
    // with goal_id links because the model had no word for a bucket or for a Vorsatz. Measured 25,155.
    // RAISED FROM 24400 TO 24800 ON 2026-12-23: LOOSE TODOS — the someday list is in the context now (30 dayless
    // todos, oldest 179 days, none of them ever visible to her), and she needs to know what to DO with them.
    // Measured 24,770.
    // RAISED FROM 24100 TO 24400 ON 2026-12-23: the rule that makes the short-lived tier work before the model is
    // told twice — what is true only today gets an end (ttl on remember_fact); the eval case today-only-fact was
    // red without it (remember_fact was called, no ttl). Measured 24,315. The next growth has to come out of it.
    // RAISED FROM 23600 TO 24100 ON 2026-12-22: the gym session he lost ("i think something broke … this cannot
    // happen anymore"). Two failures in one evening needed a rule, not only a mechanism: she offered a generic push
    // plan (Bankdrücken/Incline/Seitheben) instead of HIS four machines, and she reported "Aktualisiert" four times
    // for weights the tool had refused. Measured 24,006. The next growth has to come out of the persona again.
    // RAISED FROM 23100 TO 23600 ON 2026-12-21: one rule he asked for by name ("nova tends to create notes for no
    // reason? … most of them should be nova internal") — what a note is NOT for. Measured 23,5xx. The next growth
    // has to come out of the persona again.
    // RAISED FROM 22500 TO 23100 ON 2026-12-21: his own correction of the weekly reflection ("das sind schon wieder
    // meine streaks. nicht meine areas... bitte lern mit mir zu reflektieren") — one paragraph, areas not streaks.
    // Measured 23,02x. The next growth has to come out of the persona again.
    // RAISED FROM 22000 TO 22500 ON 2026-12-04, and the raise is smaller than the addition: the three planning rules he
    // asked for (week todos are a proposal + left_out_weeks, ask before guessing, his working hours) were written as
    // terse as they could be, and ~460 characters came OUT of the web-search, coding-agent and morning-planning prose
    // to pay for them. Measured: 22,470. The ratchet exists so the persona cannot DRIFT upwards; a measured, paid-for
    // change is not drift, but the next growth has to come out of it again.
    //
    // RAISED FROM 22500 TO 22700 ON 2026-12-20: ONE rule he asked for by name (his spec of 2026-12-19): "brief mich"
    // → brief_me. Written as one line; the raise (+200) is smaller than the line, so the next growth has to come out
    // of the persona again.
    "5. the persona stays under 25200 characters (it rides on every single turn)",
    SYSTEM_PROMPT.length < 25200,
    `${SYSTEM_PROMPT.length} chars`
  );

  // THE DATE IS BUILT PER REQUEST (2026-10-20). It used to be interpolated into SYSTEM_PROMPT, a module-level
  // template literal — so it froze at import (a warm instance could be days out of date) and it used UTC, which
  // names YESTERDAY between 00:00 and 02:00 Vienna. He caught the symptom first: on 2026-10-20 at 04:48 she wrote
  // "Heute (Di 21.10.)" and then asked him which day it was.
  const localIso = (d = new Date()): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  check(
    "6a. the persona carries NO frozen date — it is built per request",
    !/Today's date is/.test(SYSTEM_PROMPT) && !/HEUTE ist/.test(SYSTEM_PROMPT)
  );
  // The live context is no longer part of the system message (2026-10-26): it is appended to the final user turn so
  // the prefix stays cacheable. A test of "what the model actually reads" must therefore concatenate both.
  const built = `${assistantSystemPrompt()}${liveContextBlock("context")}`;
  check(
    "6b. a built prompt states today, yesterday AND tomorrow (his correction was arithmetic)",
    built.includes("HEUTE ist") &&
      built.includes("GESTERN war") &&
      built.includes("MORGEN ist") &&
      built.includes(localIso()),
    built.slice(built.indexOf("HEUTE ist"), built.indexOf("HEUTE ist") + 80)
  );

  // --- 7. THE PAYLOAD BUDGET (2026-11-30) ----------------------------------
  //
  // His complaint: "quick answers should not take too long and arrive fast instead of doing the whole harness
  // looping". The measurements said the loop was rarely the cost — the PAYLOAD was: 31k chars of tool catalogue and
  // 15.6k chars of persona on every call, plus twenty messages of history, for a turn that often needed ONE call
  // (12 s median). Two guards so neither can creep back unnoticed.
  //
  // A RATCHET, not a compliment: measured 2026-11-30 at 50,216 chars (~12k tokens) of JSON schema, re-sent on every
  // single call. That block, plus 15.6k chars of persona, is why a one-call answer still takes ~12 s. The number
  // below may only go DOWN — trimming the essays in the tool descriptions is the next real win, and this line makes
  // sure it cannot silently grow back in the meantime.
  const catalogue = JSON.stringify(TOOL_DEFINITIONS).length;
  check(
    // RAISED FROM 51_800 TO 53_500 ON 2026-12-25: the four horizons and the Vorsatz. `update_item` gained
    // planned_week/planned_month/planned_year (the week bucket REALLY was not writable before), create_item's
    // `when` gained month|year, and ONE new tool `save_vow` for the qualitative line. His own words to Nova on
    // the day ("ordne die todos und qualitativen ziele zu") were answered with goal_id links, because the model
    // had no tool and no word for any of it. Measured 53,408. Every other growth still comes out of the catalogue.
    // RAISED FROM 51_400 TO 51_800 ON 2026-12-23: ONE new property on create_item — `when`
    // ("today"|"week"|"someday") plus one sentence in its description. Reason: 14 of the 31 loose todos were born
    // in that one tool because it had NO way to name a day, so a todo captured in chat could only be undated.
    // Measured 51,742 (+449). Every other growth still has to come out of the catalogue.
    // RAISED FROM 51_200 TO 51_400 ON 2026-12-23: ONE new property on remember_fact — `ttl` ("today"|"24h"|
    // "week"), the short-lived tier that stops today's workout from becoming a permanent fact. Measured 51,293
    // (+165). Every other growth still has to come out of the catalogue.
    // RAISED FROM 50_500 TO 51_200 ON 2026-12-20, for ONE new tool: brief_me (his spec of 2026-12-19). It is not
    // drift — a capability that did not exist — and its schema is two fields and two lines of description; that
    // measured 700 characters. Every other growth still has to come out of the catalogue.
    "7a. the tool catalogue does not GROW past 53.5k chars (it is re-sent on every single call; it may only shrink)",
    catalogue <= 53_500,
    `${catalogue} chars`
  );

  const chatSrc = readFileSync("src/lib/chat.ts", "utf8");
  check(
    "7b. the model reads a BOUNDED history — the screen's 40 turns are not all sent",
    /const HISTORY_FOR_MODEL = \d+;/.test(chatSrc) && /messages\.slice\(-HISTORY_FOR_MODEL\)/.test(chatSrc),
    (chatSrc.match(/const HISTORY_FOR_MODEL = \d+;/) ?? ["missing"])[0]
  );

  // --- 8. THE PLANNING RULES HE ASKED FOR (2026-12-04) ------------------------------
  //
  // Verbatim: "the plan my day stuff is pretty random… nova should think okay which of those [weekly todos] fit into
  // my day and maybe when in doubt, nova should be able to ask before setting the day plan." Three things have to be
  // in the persona for that to be possible at all — the list of what did not fit (`left_out_weeks`), permission to
  // ask BEFORE writing, and his working hours, which she did not know and planned straight through.
  check(
    "8a. the plan rule names left_out_weeks, so the week todos that did not fit can be raised",
    /left_out_weeks/.test(chatSrc) && /WEEK TODOS ARE A PROPOSAL/.test(chatSrc),
    /left_out_weeks/.test(chatSrc) ? "named" : "MISSING — she could never ask about them"
  );
  check(
    "8b. asking BEFORE writing is allowed for a plan she cannot write honestly",
    /ASK BEFORE YOU GUESS/.test(chatSrc) && /ask BEFORE plan_day/.test(chatSrc),
    "one question, then the plan"
  );
  check(
    "8c. his working hours are in the persona (Mo-Do 9-17, Fri until ~13:00)",
    /Mo–Do work 9–17/.test(chatSrc),
    /Mo–Do work 9–17/.test(chatSrc) ? "present" : "MISSING — she planned into his working day"
  );

  // --- 9. THE RITUALS ARE CONVERSATIONS, NOT FORMS (his report, 2026-12-08) -------------------------
  //
  // His words: "look at my morning intentions and evening reflections with nova. i would like to have it more
  // dynamic... nova asking me questions applying to my answers and so on. currently it feels like i am feeling out a
  // form." The transcript agreed: four fixed questions in the same order every morning, each answered by
  // "Steht drin." — and the four were literally written into the save_intention tool, in order.
  const intentionTool = TOOL_DEFINITIONS.find((t) => t.function.name === "save_intention");
  const intentionText = intentionTool?.function.description ?? "";
  check(
    "9a. the intention is a CONVERSATION in the persona, and the tool calls the fields a shape, not a script",
    /THE INTENTION IS A CONVERSATION, NOT A FORM/.test(chatSrc) && /never a script/.test(intentionText),
    /THE INTENTION IS A CONVERSATION/.test(chatSrc) ? "present" : "MISSING"
  );
  check(
    "9b. the FOUR scripted questions are gone from the tool (they were the form)",
    !/The four, in this order/.test(intentionText) && !/Worauf willst du heute stolz sein — in einem Satz\? \(2\)/.test(intentionText),
    intentionText.length ? `${intentionText.length} chars` : "save_intention MISSING"
  );
  check(
    "9c. the evening may not close after his FIRST answer — a follow-up must quote him",
    /at least one follow-up must quote something he actually said/.test(chatSrc),
    /magst du nix mehr fragen/.test(chatSrc) ? "his 2026-12-07 sentence is quoted" : "quoted evidence missing"
  );
  const coachSrc = readFileSync("src/lib/coach.ts", "utf8");
  check(
    "9d. yesterday's reflection reaches her context, so a question can refer to what he said",
    /## Gestern, in seinen Worten/.test(coachSrc) && /prior\?\.could_improve/.test(coachSrc),
    "the block that makes a follow-up specific instead of generic"
  );

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL PERSONA CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main();
