// The two memory invariants that the 2026-09-22 cleanup kept repairing BY HAND, so that the next
// session is TOLD when they break instead of having to rediscover them.
//
// 1. NOTHING CLAIMED AS `durable` IS REALLY ABOUT NOW. The extractor typed plans as durable
//    ("täglich geplant, heute offen", next_dish = "Linsen-Dal"), and a durable fact never ages, so
//    it came back as current truth — the same defect as the garlic failure of 2026-09-20. inferKind
//    is the floor now, and these checks lock BOTH directions, including the false positive that
//    would make the floor untrustworthy: "morgen-workout" is the name of a routine, not a plan for
//    tomorrow, so a time word in a KEY must not count as evidence.
//
// 2. ONE SLOT PER TRUTH. key_norm is lower(btrim(key)), so "frozen mixed vegetables" and
//    "frozen_mixed_vegetables" were two LIVE slots for one truth and the unique partial index could
//    not see it. The merge fixed 12 groups; this is the RATCHET — it fails when a new one appears,
//    instead of being a report a human has to remember to run.
//
// The allowlist is what a human deliberately left, with the reason. Anything else colliding fails.
//
// Run: npm run memory:hygiene:test
import { createServiceClient } from "../src/lib/supabase";
import { defaultVerifyAfter, inferKind, isStandingInstruction, looksTransient } from "../src/lib/memory";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

/**
 * The norm the index WOULD need: umlauts expanded, every run of non-alphanumerics collapsed to one
 * underscore. Deliberately a copy of strictNorm() in scripts/memory-duplicates.ts — a test that
 * imports the measurement it is checking can pass while both are wrong.
 */
function strictNorm(key: string): string {
  return key
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Pairs a human decided to leave alone. Adding to this list is a DECISION, not a fix.
 *
 * EMPTY SINCE 2026-12-05, and that is the honest state: both entries were resolved rather than tolerated. All seven rows
 * behind them (`jakob_app` ×5, `curry_gewuerzmischung` ×2) are now `superseded` — so the list was hiding nothing while
 * it sat there, which is exactly what the "allowlist entry is still real" check exists to catch. With the collisions
 * gone, `npm run ship` treats this file as a hard gate: a NEW duplicate fails it instead of being waved through.
 */
const ALLOWED: { topic: string; norm: string; why: string }[] = [];

function testKindFloor(): void {
  console.log("1. the kind floor (inferKind / looksTransient)");

  // The cases that caused the damage: every one of these was written as `durable`.
  const mustBeState: [string, string][] = [
    ["morning workout", "täglich geplant, heute offen"],
    ["essen_mitnehmen", "heute geplant"],
    ["jakob-app", "webcoden um 18:00"],
    ["next_dish", "Linsen-Dal"],
    ["viktoria_gespräch", "Heute hat Viktoria sich viel Zeit genommen"],
    ["reste", "hat Tofu-Curry und Basmati vom 15.09. im Kühlschrank"],
    ["frisches_gemüse", "unklar, Karotten und Paprika standen mal auf kaufen"],
    ["soja-joghurt", "auf Einkaufsliste"],
    ["abendreflexion", "tägliche Abendreflexion, geplant gegen 21:30"],
    ["aktuelles_buch", "Secure, 10 Seiten pro Tag"],
    ["ki-plan-slot", "17:00"],
  ];
  for (const [key, value] of mustBeState) {
    check(
      `durable is downgraded: ${key}`,
      inferKind(key, value, "durable") === "state",
      `got ${inferKind(key, value, "durable")} for "${value}"`
    );
  }

  // The other direction matters just as much: a floor that demotes routines is a floor nobody
  // trusts, and "morgen-workout" is exactly the trap (a time word inside a slot NAME).
  const mustStayDurable: [string, string][] = [
    ["morgen-workout", "täglich"],
    ["morning_workout", "macht morgens Workout als tägliche Gewohnheit"],
    ["kochstil", "kocht asiatisch-orientiert"],
    ["pharmagruppe_mittagessen", "gehört zur Pharmagruppe bei der Arbeit und isst regelmäßig mit ihnen"],
    ["frozen_mixed_vegetables", "in stock"],
    ["peanut_butter", "nicht gewünscht"],
    ["leadership_role", "step-by-step plan active, 5 steps"],
    ["oliven", "vorhanden"],
  ];
  for (const [key, value] of mustStayDurable) {
    check(
      `durable survives: ${key}`,
      inferKind(key, value, "durable") === "durable",
      `got ${inferKind(key, value, "durable")} for "${value}"`
    );
  }

  // A DATE inside a long description is not a plan. Found on my own writing (2026-09-27): the
  // preference "kurz antworten ... (25.-26.09.2026)" was demoted to `state` by the quoted date,
  // which would have handed a communication preference a re-check date it can never satisfy. A plan
  // is SHORT; a sentence long enough to be a description is describing something.
  const longWithDate =
    "Kurz und menschlich antworten: max ~4 Saetze (ausser ein Tagesplan), genau EINE Frage pro " +
    "Nachricht, mehr coachen statt zusammenfassen. Woertlich: 'du redest viel zu viel' (25.-26.09.2026).";
  check(
    "a date inside a LONG description does not demote a durable fact",
    inferKind("kommunikationsstil", longWithDate, "durable") === "durable",
    `${longWithDate.length} chars → ${inferKind("kommunikationsstil", longWithDate, "durable")}`
  );
  check(
    "a SHORT value that names a date is still a plan",
    looksTransient("termin", "Zahnarzt 3.10.") === true && looksTransient("termin", "Anruf 20:00") === true
  );

  // state and derived are not second-guessed.
  check("state passes through", inferKind("next_dish", "Linsen-Dal", "state") === "state");
  check("derived passes through", inferKind("muster", "heute war zäh", "derived") === "derived");
  check("the default claim is durable", inferKind("kochstil", "kocht asiatisch-orientiert") === "durable");
  check("an empty value is not transient", looksTransient("wohnort", "") === false);

  // WHY the floor matters, asserted directly: this is the difference between a plan that ages and a
  // plan that lies. The garlic failure was a durable fact with no re-check date.
  const asState = inferKind("next_dish", "Linsen-Dal", "durable") === "state" ? "state" : "durable";
  check(
    "a plan gets a re-check date once it is state",
    defaultVerifyAfter("Küche & Vorräte", asState) !== null
  );
  check(
    "…and none at all while it is durable",
    defaultVerifyAfter("Küche & Vorräte", "durable") === null
  );
}

interface Fact {
  topic_id: string;
  key: string;
  value: string;
  kind: string;
}

async function testOneSlotPerTruth(): Promise<void> {
  console.log("\n2. one slot per truth (the strict-norm ratchet)");
  const db = createServiceClient();

  const { data: topicRows, error: tErr } = await db.from("memory_topics").select("id,title");
  if (tErr) throw new Error(tErr.message);
  const titleOf = new Map(
    ((topicRows ?? []) as { id: string; title: string }[]).map((t) => [t.id, t.title])
  );

  const { data, error } = await db
    .from("memory_facts")
    .select("topic_id,key,value,kind")
    .eq("status", "active");
  if (error) throw new Error(error.message);
  const facts = (data ?? []) as Fact[];

  const groups = new Map<string, Fact[]>();
  for (const f of facts) {
    const bucket = `${f.topic_id}|${strictNorm(f.key)}`;
    const list = groups.get(bucket);
    if (list) list.push(f);
    else groups.set(bucket, [f]);
  }

  const allowedKeys = new Set(ALLOWED.map((a) => `${a.topic}|${a.norm}`));
  const collisions = [...groups.values()].filter((g) => g.length > 1);
  const unexpected: Fact[][] = [];

  for (const g of collisions) {
    const topic = titleOf.get(g[0].topic_id) ?? "?";
    const norm = strictNorm(g[0].key);
    const known = ALLOWED.find((a) => a.topic === topic && a.norm === norm);
    const keys = g.map((f) => `"${f.key}" = ${f.value.slice(0, 40)}`).join("  vs  ");
    if (known) {
      check(`allowlisted: ${topic} › ${norm}`, true);
      console.log(`          (${known.why})`);
    } else {
      unexpected.push(g);
      check(`NEW collision: ${topic} › ${norm}`, false, keys);
    }
  }

  check(
    `${facts.length} active fact(s), ${collisions.length} collision group(s), all accounted for`,
    unexpected.length === 0,
    unexpected.length ? `${unexpected.length} new group(s) — merge them (npm run memory:duplicates -- --norm)` : ""
  );

  // A stale entry in ALLOWED is also a defect: it hides nothing while it sits there, but it stops
  // being a decision and becomes furniture. Failing on it keeps the list honest.
  for (const a of ALLOWED) {
    const stillThere = collisions.some(
      (g) => titleOf.get(g[0].topic_id) === a.topic && strictNorm(g[0].key) === a.norm
    );
    check(`allowlist entry is still real: ${a.topic} › ${a.norm}`, stillThere);
  }
  // The list may only be empty or carry entries that are real — either way the number is asserted, so a quiet re-add
  // has to change this line on purpose (2026-12-05: both former entries were resolved, list now 0).
  check(`the allowlist is ${ALLOWED.length} entr(y/ies), all of them real`, ALLOWED.length === 0);
}

// 3. THE PINNED SET IS SMALL, AND IT IS NOT A BOOKMARK (2026-12-22, "please get it under control").
//
// Pinning is not storage: a pinned fact rides in EVERY turn (lane 3 of retrieveMemory). Measured that night:
// 39 pinned facts, 3,417 characters of the block in every request — nine of them gym weights, several of them
// the same rule twice, and a few feature descriptions that decided nothing any more. The weights were the part
// that went stale, and because a pinned fact's value is frozen against background writes, every weight he
// reported was refused (see scripts/memory-pinned-test.ts).
//
// Two invariants keep it from creeping back:
//   · a state fact is never pinned — a measurement is the one thing a pin must not freeze. `upsertFact`
//     enforces it (and unpins a fact re-derived as state); a standing instruction (`regel_…`) keeps its pin,
//     because a rule is pinned against being forgotten, not against being true today.
//   · the pinned set as a whole has a ceiling, so "pin it so I don't lose it" cannot become the default again.
const PINNED_CEILING = 20;

async function testPinnedSet(): Promise<void> {
  console.log("\n3. the pinned set is small and is not a bookmark");
  const db = createServiceClient();
  const { data, error } = await db
    .from("memory_facts")
    .select("key,value,kind,pinned")
    .eq("status", "active")
    .eq("pinned", true);
  if (error) throw new Error(error.message);
  const pinned = (data ?? []) as { key: string; value: string; kind: string }[];

  // `isStandingInstruction` is the one definition of "this key is a rule" — imported, not copied.
  const statePinned = pinned.filter((f) => f.kind === "state" && !isStandingInstruction(f.key));
  check(
    `3a. no pinned fact is a measurement (state) — ${pinned.length} pinned, ${statePinned.length} of them state`,
    statePinned.length === 0,
    statePinned.map((f) => `${f.key} = ${f.value.slice(0, 30)}`).join(" | ")
  );
  check(
    `3b. the pinned set stays at or under ${PINNED_CEILING} facts (39 on 2026-12-22, ridden in every turn)`,
    pinned.length <= PINNED_CEILING,
    `${pinned.length} pinned, ${pinned.reduce((s, f) => s + f.value.length, 0)} chars`
  );
}

async function main(): Promise<void> {
  console.log("memory hygiene\n");
  testKindFloor();
  await testOneSlotPerTruth();
  await testPinnedSet();
  console.log(`\n${pass} pass / ${fail} fail`);
  if (fail) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
