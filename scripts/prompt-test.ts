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
    "5. the persona stays under 22000 characters (it rides on every single turn)",
    SYSTEM_PROMPT.length < 22000,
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

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL PERSONA CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main();
