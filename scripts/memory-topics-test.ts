// ONE SUBJECT, ONE TOPIC — the vocabulary pinned (2026-12-05).
//
// His words: "Nova has trouble organising important information… I want the overall memory system to improve." The
// probe found 73 topics for one life, with Arbeit split over six and relationships over five — because every write took
// the extractor's free-form title. This pins the closed vocabulary and its alias map, including the two cases that are
// easy to get wrong: a typo is not a new subject, and a genuine new area must still be storable.
//
// Run: npm run memory:topics:test

import { CANONICAL_TOPICS, canonicalTopic, normaliseTopic, sameTopic } from "../src/lib/memory-topics";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const where = (title: string): string => canonicalTopic(title).title;

function main(): void {
  console.log(`vocabulary: ${CANONICAL_TOPICS.join(", ")}\n`);

  // --- 1. the fragmentation the probe found --------------------------------------
  const work = ["Arbeit", "Arbeit & KI", "Arbeit & Soziales", "Arbeit & Führung", "Arbeit & Projekte", "Arbeit & Social"];
  const workTargets = [...new Set(work.map(where))];
  check(
    "1a. six work topics collapse onto ONE",
    workTargets.length === 1 && workTargets[0] === "Arbeit",
    work.map((t) => `${t} → ${where(t)}`).join(", ")
  );

  const relation = ["Beziehung", "Beziehung & Kontakt", "Beziehung & Theresa", "Beziehungen & Kommunikation", "Beziehungen"];
  const relationTargets = [...new Set(relation.map(where))];
  check(
    "1b. five relationship topics collapse onto ONE (Beziehung)",
    relationTargets.length === 1 && relationTargets[0] === "Beziehung",
    relation.map((t) => `${t} → ${where(t)}`).join(", ")
  );

  const planning = ["Tagesplan", "Tagesplanung", "Planung", "To-do-Liste", "To-Do-App", "Backlog"];
  check(
    "1c. six planning topics collapse onto Tagesplan",
    new Set(planning.map(where)).size === 1 && where("Tagesplanung") === "Tagesplan",
    planning.map((t) => `${t} → ${where(t)}`).join(", ")
  );

  const routines = ["Routinen", "Morgenroutine", "Alltag & Routinen", "Gewohnheiten"];
  check(
    "1d. four routine topics collapse onto Routinen",
    new Set(routines.map(where)).size === 1 && where("Gewohnheiten") === "Routinen",
    routines.map((t) => `${t} → ${where(t)}`).join(", ")
  );

  // --- 2. the sports data itself --------------------------------------------------
  check(
    "2a. Sport, Training and Fitness are one topic — where the gym facts live",
    where("Sport") === "Sport" && where("Training") === "Sport" && where("Fitness") === "Sport",
    `${where("Sport")} / ${where("Training")} / ${where("Fitness")}`
  );
  check(
    "2b. 'Ausstattung' (his home gym) goes to Zuhause, not to Sport",
    where("Ausstattung") === "Zuhause",
    where("Ausstattung")
  );
  check(
    "2c. 'Kochen' and 'Küche & Vorräte' stay apart (cooking is not the pantry)",
    where("Kochen") === "Ernährung" && where("Küche & Vorräte") === "Küche & Vorräte",
    `${where("Kochen")} / ${where("Küche & Vorräte")}`
  );

  // --- 3. typos are spellings, not subjects --------------------------------------
  check(
    "3a. 'Sotsiales' (his typo) lands on Soziales",
    where("Sotsiales") === "Soziales",
    where("Sotsiales")
  );
  check(
    "3b. …and a genuinely new subject is still stored, and REPORTED",
    canonicalTopic("Astronomie").title === "Astronomie" && canonicalTopic("Astronomie").known === false,
    `${canonicalTopic("Astronomie").title}, known=${canonicalTopic("Astronomie").known}`
  );
  check(
    "3c. an empty title lands somewhere sane instead of throwing",
    canonicalTopic("   ").title === "Persönliches",
    canonicalTopic("   ").title
  );

  // --- 4. identity and normalisation ---------------------------------------------
  check(
    "4a. canonical names are identities (no aliasing of the canonical set onto itself)",
    CANONICAL_TOPICS.every((t) => where(t) === t),
    CANONICAL_TOPICS.filter((t) => where(t) !== t).join(", ") || "all stable"
  );
  check(
    "4b. umlauts and case fold before matching",
    normaliseTopic("Küche & Vorräte") === "kueche & vorraete" && where("KÜCHE & VORRÄTE") === "Küche & Vorräte",
    normaliseTopic("Küche & Vorräte")
  );
  check(
    "4c. sameTopic() says two rows about work are the same subject",
    sameTopic("Arbeit & KI", "Arbeit") && !sameTopic("Arbeit", "Sport"),
    "Arbeit & KI ≡ Arbeit"
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
