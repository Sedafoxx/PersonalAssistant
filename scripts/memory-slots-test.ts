// Checks for the extractor's SLOT VOCABULARY (memory.slotVocabulary).
//
// WHY THIS TEST EXISTS: the extractor prompt asks the model to reuse existing
// topics and keys, and until 2026-09-20 it was never shown any. The result was two
// topics for one kitchen and duplicate keys for the same spice rack — duplication
// that then had to be merged by hand, which is how 14 fact rows were destroyed
// (plans/data-loss-2026-09-20.md). So the block is load-bearing and is checked
// here, in the cheap tier, because it is pure + one read.
//
// Run: npm run memory:slots:test
import {
  slotMatches,
  slotVocabulary,
  slotWords,
  getTopics,
  getActiveFacts,
} from "../src/lib/memory";

let failures = 0;
let checks = 0;

function check(name: string, ok: boolean, detail = ""): void {
  checks++;
  if (ok) {
    console.log(`  PASS  ${name}`);
    return;
  }
  failures++;
  console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

/**
 * The key names listed for one topic inside the block, e.g. ["gewürze_vorrat"].
 * The block puts every topic's keys on ONE line joined by "; ", so the lookup is
 * by entry, not by whole line — a line-anchored match only ever finds the first
 * topic and silently returns nothing for the rest (it did, and the check below
 * caught it).
 */
function keysListedFor(block: string, topic: string): string[] {
  const line =
    block.split("\n").find((l) => l.startsWith("Keys this exchange touches")) ?? "";
  const prefix = `${topic} › `;
  const at = line.indexOf(prefix);
  if (at === -1) return [];
  const entry = line.slice(at + prefix.length).split("; ")[0];
  return entry
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function main(): Promise<void> {
  console.log("slot vocabulary\n");

  // --- 1. the pure half ----------------------------------------------------
  const w = slotWords("Ich habe keine Gewürze mehr und will Curry kochen");
  check("umlauts are folded, so 'Gewürze' matches a key spelled 'gewuerze'", w.has("gewurze"), [...w].join(","));
  check("'Gewürze' and 'gewuerze' fold to the SAME token", slotWords("gewuerze").has("gewurze"));
  check(
    "listed stopwords are dropped; the floor is a 3-character word",
    !w.has("ich") && !w.has("und") && w.has("will"),
    [...w].join(",")
  );
  check(
    "a key token matches on either side (compound slot names)",
    slotMatches(w, "gewürze_vorrat") && slotMatches(w, "curry")
  );
  check(
    "an unrelated slot does NOT match",
    !slotMatches(slotWords("Ich habe keine Gewürze mehr"), "salary_target", "gehalt") &&
      !slotMatches(slotWords("Ich habe keine Gewürze mehr"), "tennispartner")
  );
  check("empty text matches nothing", !slotMatches(slotWords("   "), "gewürze_vorrat"));

  // --- 2. the live half ----------------------------------------------------
  const [topics, facts] = await Promise.all([getTopics(), getActiveFacts()]);
  if (topics.length === 0) {
    console.log("  SKIP  live checks — the memory store is empty");
    return report();
  }

  const block = await slotVocabulary("ich habe keine gewürze mehr, ich will curry kochen");
  check("the block is labelled so the model knows what it is", block.includes("EXISTING SLOTS"));
  check("it states the store's actual topic count", block.includes(`Topics (${topics.length})`));
  check(
    "it names the topics verbatim (the kitchen duplicate is the one that cost us)",
    topics.every((t) => block.includes(t.title))
  );
  check(
    "the kitchen topic's keys are listed under its own title",
    /Küche & Vorräte › .*(gewürz|curry)/i.test(block),
    block.split("\n").find((l) => l.startsWith("Küche & Vorräte › ")) ?? "(no kitchen line)"
  );
  check("it tells the model to reuse the slot verbatim", block.includes("verbatim"));

  // A key it lists must actually exist as an active fact of that topic, or the
  // block is teaching the model a vocabulary the store does not have.
  //
  // ROBUST TO THE DUPLICATE IT WAS BUILT FOR (2026-11-22). The first version picked ONE topic with
  // `topics.find(/küche/)` and only unioned the FACTS over all kitchen topics. His store has more than one
  // topic whose title contains "Küche", and the block printed the keys of the other one — so `listed` came
  // back empty and the gate went red on data, not on code. The keys are now collected for EVERY matching
  // title, and the detail says how many were listed, so the next failure is readable instead of silent.
  const kitchenTopics = topics.filter((t) => /küche/i.test(t.title));
  if (kitchenTopics.length) {
    const listed = kitchenTopics.flatMap((t) => keysListedFor(block, t.title));
    const kitchenIds = kitchenTopics.map((t) => t.id);
    const live = new Set(facts.filter((f) => kitchenIds.includes(f.topic_id)).map((f) => f.key));
    const bogus = listed.filter((k) => !live.has(k));
    check(
      "every listed key is a real active key of that topic",
      listed.length > 0 && bogus.length === 0,
      `listed ${listed.length} (${listed.join(", ")}); not in the store: ${bogus.join(", ") || "none"}`
    );
  } else {
    check("a kitchen topic exists to check against", false, "no topic matching /küche/");
  }

  // --- 2b. WHAT THE TOUCHED SLOTS SAY NOW (2026-12-25) ----------------------
  // The block carried the KEYS ONLY, and the extractor invents its keys, so it could rewrite a slot it had
  // never seen. Measured: his reading stack ("Ethical Slut, Radical Candor, Made to Stick, Models, Designing
  // Your Life") was replaced by "5 Bücher fix, darunter Designing Your Life …" because the exchange said
  // "wir sind bei 5 büchern" and nowhere named the titles. So the VALUE rides along now, clipped and never
  // invented — and matched on the key OR on the value, because "5 bücher" is in no key.
  const valueHead = block.indexOf("Current values of the slots this exchange touches");
  const valueLines = (valueHead === -1 ? "" : block.slice(valueHead))
    .split("\n")
    .filter((l) => l.startsWith("- ") && l.includes(": "));
  check(
    "the block prints what the touched slots SAY NOW, not only their names",
    valueHead !== -1 && valueLines.length > 0,
    valueLines.length ? `${valueLines.length} value line(s)` : "(no value block)"
  );
  const valueOf = new Map<string, string[]>();
  for (const f of facts) valueOf.set(f.key, [...(valueOf.get(f.key) ?? []), f.value]);
  const invented = valueLines.filter((l) => {
    const rest = l.slice(2);
    const at = rest.indexOf(": ");
    const key = rest.slice(0, at);
    const printed = rest.slice(at + 2).replace(/…$/, "");
    return !(valueOf.get(key) ?? []).some((v) => v.replace(/\s+/g, " ").trim().startsWith(printed));
  });
  check(
    "every printed value is that key's live value, clipped — never a paraphrase",
    invented.length === 0,
    invented.join(" | ").slice(0, 200)
  );

  // --- 3. the budget -------------------------------------------------------
  check("the block stays inside its budget", block.length <= 3200, `${block.length} chars`);
  const tiny = await slotVocabulary("ich habe keine gewürze mehr", 3);
  const tinyCount = Number(/Keys this exchange touches \((\d+)\)/.exec(tiny)?.[1] ?? "-1");
  check("maxKeys is honoured", tinyCount >= 0 && tinyCount <= 3, `reported ${tinyCount}`);

  // Empty text: no key can match, and the block must say so rather than
  // pretending the store has nothing in it.
  const none = await slotVocabulary("");
  check(
    "with no exchange text it still lists the topics and admits no key matched",
    none.includes("EXISTING SLOTS") &&
      none.includes(`Topics (${topics.length})`) &&
      none.includes("No existing key in the store matches")
  );

  report();
}

function report(): void {
  console.log(`\n${checks - failures}/${checks} checks passed`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
