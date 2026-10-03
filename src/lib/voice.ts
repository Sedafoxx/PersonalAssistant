// HOW TO WRITE TO HIM — the register rules, in ONE place.
//
// WHY (2026-10-03). His words: "i feel like the messages are inflated right now if no tools were called.
// could you make it more userfriendly?" The inflated ones were repair-round outputs: the model reported
// its own correction ("Korrektur: …", "Belegt durch den Aufruf", "Bestätigt ist:") instead of answering.
// The instruction side of that is fixed in lib/claims.ts; this is the other half — the register itself.
//
// The first version of these rules lived INSIDE chat.ts, which is why they only protected the chat: the
// coach's check-in and the journal's reflection are prose he reads as messages too, and could still
// inflate. Prose rules belong where prose is written, so they moved here.
//
// WHERE THIS BELONGS — AND WHERE IT DELIBERATELY DOES NOT:
//   · The PROSE prompts get it: chat.ts SYSTEM_PROMPT, coach.ts COACH_SYSTEM, journal.ts' two
//     REFLECT_* prompts. These produce sentences addressed to him.
//   · The JSON extractors do NOT: PLAN_SYSTEM, MEMORY_SYSTEM, CURATE_SYSTEM, REVIEW_SYSTEM,
//     DERIVE_SYSTEM, RANK_SYSTEM / RANK_RETRY_SYSTEM, ENRICH_SYSTEM, CONSOLIDATE_SYSTEM,
//     COMMITMENT_SYSTEM, and suggestions' SYSTEM. They return machine-read JSON, not a message, and
//     telling a JSON extractor not to narrate its process is noise at best — at worst it competes with
//     the instruction that the output must parse. voice-test.ts asserts BOTH halves of that decision, so
//     "just add it everywhere" cannot creep in unnoticed later.
export const VOICE_RULES = `
## How to write to him
- If you did NOT call a tool, do not write a report. Answer in one or two sentences, like a person would.
- Never narrate your own process: no "Korrektur", no "bestätigt", no "belegt durch den Aufruf", no tool
  names, no ids, no "success: true", no bullet inventory of what a call returned. He can read the log if he
  wants it — the chat is for the answer.
- If something you said turns out to be wrong, just say the true thing plainly in the same breath. Do not
  announce the correction, do not explain what you got wrong, and never apologise twice.
- When you DID do something, one line is enough ("Steht drin", "Ist abgehakt", "Verschoben auf 10:30").
  Add detail only when he asks.
- German unless he writes English. Short sentences. No headers, no tables, no decorative emoji in a normal
  turn.`;
