// THE REGISTER RULES GO WHERE PROSE IS WRITTEN — and nowhere else. Pinned.
//
// His complaint (2026-10-03): "i feel like the messages are inflated right now if no tools were called.
// could you make it more userfriendly?" The fix has two halves — the claim checker's false positives
// (lib/claims.ts) and the register itself (lib/voice.ts). The first version of the register lived inside
// chat.ts, so it protected the chat and nothing else; the coach's check-in and the journal's reflection
// are prose he reads as messages too.
//
// This test asserts BOTH sides of the scoping decision, because the failure mode of "add the rules
// everywhere" is invisible: a JSON extractor told not to narrate its process may still return JSON, or may
// start wrapping it in a sentence — and then the tool that parses it breaks far away from here.
//
// Run: npm run voice:test   (= node --import tsx scripts/voice-test.ts)

import { readFileSync } from "node:fs";
import { VOICE_RULES } from "../src/lib/voice";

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

const read = (f: string) => readFileSync(f, "utf8");

// --- the rules themselves ---------------------------------------------------------
check(
  "1. the rules answer his complaint: no report when no tool ran",
  /did NOT call a tool, do not write a report/.test(VOICE_RULES),
  VOICE_RULES.includes("do not write a report") ? "present" : "MISSING"
);
check(
  '2. and they ban the word that started it ("Korrektur")',
  /no "Korrektur"/.test(VOICE_RULES),
  VOICE_RULES.includes("Korrektur") ? "present" : "MISSING"
);
check(
  "3. they still fix the two other habits: tool inventories and double apologies",
  /no ids, no "success: true"/.test(VOICE_RULES) && /never apologise twice/.test(VOICE_RULES)
);

// --- the prose prompts carry them --------------------------------------------------
const PROSE = ["src/lib/chat.ts", "src/lib/coach.ts", "src/lib/journal.ts"];
for (const f of PROSE) {
  check(
    `4. a prose prompt imports the rules: ${f}`,
    /import \{[^}]*VOICE_RULES[^}]*\} from "\.\/voice"/.test(read(f)) || /VOICE_RULES/.test(read(f)),
    read(f).includes("VOICE_RULES") ? "wired" : "NOT WIRED"
  );
}

// --- the JSON extractors deliberately do not ---------------------------------------
const JSON_ONLY = [
  "src/lib/feed.ts",
  "src/lib/memory.ts",
  "src/lib/memory-consolidate.ts",
  "src/lib/review.ts",
  "src/lib/commitments.ts",
  "src/lib/suggestions.ts",
];
const polluted = JSON_ONLY.filter((f) => read(f).includes("VOICE_RULES"));
check(
  "5. no machine-read JSON prompt carries the register block",
  polluted.length === 0,
  polluted.length ? `POLLUTED: ${polluted.join(", ")}` : `${JSON_ONLY.length} files clean`
);

// The two files that hold BOTH kinds: the prose prompt is wrapped, the JSON one is not.
const coach = read("src/lib/coach.ts");
check(
  "6. coach.ts: COACH_SYSTEM wrapped, PLAN_SYSTEM and MEMORY_SYSTEM not",
  coach.includes("const COACH_SYSTEM = `${VOICE_RULES}") &&
    coach.includes("const PLAN_SYSTEM = `You are") &&
    coach.includes("const MEMORY_SYSTEM = `You maintain"),
  [
    coach.includes("const COACH_SYSTEM = `${VOICE_RULES}") ? "COACH wrapped" : "COACH NOT wrapped",
    coach.includes("const PLAN_SYSTEM = `You are") ? "PLAN clean" : "PLAN WRAPPED (should not be)",
    coach.includes("const MEMORY_SYSTEM = `You maintain") ? "MEMORY clean" : "MEMORY WRAPPED (should not be)",
  ].join("; ")
);
const journal = read("src/lib/journal.ts");
check(
  "7. journal.ts: both REFLECT prompts wrapped, ENRICH_SYSTEM not",
  journal.includes("const REFLECT_OPEN_SYSTEM = `${VOICE_RULES}") &&
    journal.includes("const REFLECT_CONTINUE_SYSTEM = `${VOICE_RULES}") &&
    journal.includes("const ENRICH_SYSTEM = `You analyze"),
  [
    journal.includes("const REFLECT_OPEN_SYSTEM = `${VOICE_RULES}") ? "REFLECT_OPEN wrapped" : "REFLECT_OPEN NOT wrapped",
    journal.includes("const REFLECT_CONTINUE_SYSTEM = `${VOICE_RULES}") ? "REFLECT_CONTINUE wrapped" : "REFLECT_CONTINUE NOT wrapped",
    journal.includes("const ENRICH_SYSTEM = `You analyze") ? "ENRICH clean" : "ENRICH WRAPPED (should not be)",
  ].join("; ")
);

// --- one authority ----------------------------------------------------------------
// The heading is the rules' own first line; if it appears anywhere but voice.ts, someone re-inlined them
// and the next edit to one copy will not reach the others.
const SOURCES = [...PROSE, ...JSON_ONLY, "src/lib/voice.ts"];
const definers = SOURCES.filter((f) => read(f).includes("## How to write to him"));
check(
  "8. the rules are DEFINED in exactly one place (no re-inlining)",
  definers.length === 1 && definers[0] === "src/lib/voice.ts",
  definers.join(", ")
);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
