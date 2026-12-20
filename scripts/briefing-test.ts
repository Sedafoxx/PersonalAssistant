// A CONVERSATION BRIEFING, pinned (2026-12-20).
//
// His spec, from the chat of 2026-12-19 14:15 ("info an die coding ki"):
//   "wenn es heisst du sollst mich briefen, dann will ich einerseits so eine zusammenfassung über was wir letztes
//    mal geredet haben und so follow up fragen, also auch wenn sie gemeint hat sie hat in den nächsten tagen das
//    und das will ich fragen wie das und das war. plus eine zusammenfassung über die dinge die bei mir so waren.
//    und zwar nicht dass ich ein date hatte sondern halt themen, die vielleicht passen für ein date … aber ich
//    würd halt nicht sagen, mit der kathi war ich auf einem konzert"
// and on 2026-12-20: "es geht mir darum, dass ich für ein gespräch geprepped werde. natürlich je nach context".
//
// Two halves: the pure rules (kind, timely fact, follow-up list, his recent lines) take no database, and one
// live round trip seeds a throwaway person + thread, reads the briefing back, and deletes exactly what it made.
//
// Run: npm run briefing:test

import { createServiceClient } from "../src/lib/supabase";
import {
  briefKind,
  buildBriefing,
  followUpsFrom,
  formatBriefing,
  hisRecentLines,
  isTimely,
  recipeFor,
} from "../src/lib/briefing";
import { slugifyTopic, type MemoryFact, type MemoryTopic } from "../src/lib/memory";
import type { OpenLoop } from "../src/lib/loops";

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

const MARK = `ZZBRIEF-${Date.now()}`;

function fakeFact(over: Partial<MemoryFact> & { topicSlug?: string }): MemoryFact & { topicSlug?: string } {
  return {
    id: Math.random().toString(36).slice(2),
    topic_id: "t",
    key: "k",
    value: "",
    status: "active",
    kind: "durable",
    pinned: false,
    source: null,
    source_ref: null,
    confidence: 1,
    verify_after: null,
    verified_at: null,
    superseded_by: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...over,
  };
}

function fakeLoop(subject: string, thread: string): OpenLoop {
  return {
    id: Math.random().toString(36).slice(2),
    subject,
    thread,
    state: "open",
    waiting_on: null,
    detail: null,
    due_date: null,
    kind: "person",
    next_step: null,
    last_touched_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

async function main(): Promise<void> {
  console.log("The conversation briefing.\n");

  // ---- 1. the pure rules ------------------------------------------------------
  check(
    "1a. the kind comes from his words: 'date mit der Kathi' → date, 'das Gespräch mit Joule' → talk",
    briefKind("date", "gib mir ein briefing für das date mit der kathi") === "date" &&
      briefKind(undefined, "ich hab gleich das gespräch mit joule!! bitte gib mir ein briefing") === "talk" &&
      briefKind(undefined, "briefing für das meeting morgen") === "work" &&
      briefKind(undefined, "brief mich für josie") === "general",
    [
      briefKind("date", "date mit der kathi"),
      briefKind(undefined, "gespräch mit joule"),
      briefKind(undefined, "briefing für das meeting"),
      briefKind(undefined, "brief mich für josie"),
    ].join(" / ")
  );

  // "sie hat in den nächsten tagen das und das" → only a fact with a time anchor can become that question.
  check(
    "1b. a fact with something still to come is timely; a plain fact about her is not",
    isTimely("Weihnachtsfeier der Nachhilfe-Crew im 22. (weit weg), fährt jetzt hin", "nachhilfe_feier") === true &&
      isTimely("morgen: Beitrag von ihrer Freundin und ihr; gemeinsam hören") === true &&
      isTimely("wohnt beim Keplerplatz, ~10 min zu Fuß zum Belvedere 21", "wohnen") === false &&
      isTimely("mag Raye (Sängerin)", "mag") === false
  );

  const loop = fakeLoop("Denise", "Nachfragen, wie ihre Nachhilfe-Weihnachtsfeier im 22. war");
  const timely = fakeFact({ key: "suedtirol_reise", value: "fährt nach Südtirol, 2 Tage Skifahren", updated_at: "2026-12-18T10:00:00Z" });
  const plain = fakeFact({ key: "studium", value: "Pädagogische Hochschule im 10. (Lehramt)", updated_at: "2026-12-18T10:00:00Z" });
  const followUps = followUpsFrom([loop], [timely, plain]);
  check(
    "1c. the open thread comes first, the dated fact follows, the plain fact is not a question",
    followUps[0] === loop.thread &&
      followUps.some((f) => f.includes("suedtirol_reise")) &&
      !followUps.some((f) => f.includes("studium")),
    followUps.join(" | ").slice(0, 150)
  );

  const reflections = [
    { day: "2026-12-20", went_well: "Zuhause mit Lichtern dekoriert. 3× Gym, Jahresabo abgeschlossen." },
    { day: "2026-12-19", went_well: "Radfahren mit Josie, dann mit Dani bei Creative Connection." },
  ];
  const hisLines = hisRecentLines(
    reflections,
    [
      fakeFact({ key: "deko", value: "Mit neuen Lichtern dekoriert", topicSlug: "zuhause" }),
      fakeFact({ key: "krank", value: "Fühlt sich ein bissl krank heute", topicSlug: "gesundheit" }),
      fakeFact({ key: "eis", value: "sie geht eh eislaufen", topicSlug: "denise" }),
      fakeFact({ key: "reis", value: "vorhanden im Schrank", topicSlug: "kueche-vorraete", kind: "register" }),
    ],
    "denise"
  );
  check(
    "1d. his own days: the reflection is the source, a fact that only repeats it is dropped, her topic and registers never",
    hisLines.some((l) => l.startsWith("2026-12-20:")) &&
      !hisLines.some((l) => /Lichtern dekoriert$/.test(l) && !l.startsWith("2026-12-20")) &&
      hisLines.some((l) => /krank/.test(l)) &&
      !hisLines.some((l) => /eislaufen/.test(l)) &&
      !hisLines.some((l) => /vorhanden/.test(l)),
    hisLines.join(" | ").slice(0, 200)
  );

  // ---- 2. the live round trip -------------------------------------------------
  const db = createServiceClient();
  const name = MARK;
  let topicId: string | null = null;
  let loopId: string | null = null;
  try {
    const topic = await db.from("memory_topics").insert({ slug: slugifyTopic(name), title: name }).select("id").maybeSingle();
    topicId = (topic.data as { id: string } | null)?.id ?? null;
    if (!topicId) throw new Error(`could not seed a topic: ${topic.error?.message ?? "no row"}`);

    await db.from("memory_facts").insert([
      { topic_id: topicId, key: "wohnen", value: "wohnt im 3., fährt nur Rad", kind: "durable" },
      { topic_id: topicId, key: "feier", value: "Feier der Crew im 22.", kind: "durable" },
    ]);
    const seededLoop = await db
      .from("open_loops")
      .insert({ subject: name, thread: "Nachfragen, wie die Feier im 22. war", state: "open", kind: "person" })
      .select("id")
      .maybeSingle();
    loopId = (seededLoop.data as { id: string } | null)?.id ?? null;

    const b = await buildBriefing({ about: name, kind: "date" });
    const text = formatBriefing(b);
    check(
      "2a. her facts and the open follow-up are in the briefing, and nothing is reported missing",
      b.aboutThem.some((f) => f.includes("wohnt im 3.")) &&
        b.followUps.some((f) => /Feier im 22/.test(f)) &&
        b.missing.length === 0,
      `${b.aboutThem.length} fact(s), ${b.followUps.length} follow-up(s), missing: ${b.missing.join("; ") || "none"}`
    );
    check(
      "2b. a date briefing carries the three sections he asked for: Letztes Mal, Fragen, Deine Themen",
      text.includes("Letztes Mal") && text.includes("Fragen") && text.includes("Deine Themen") && text.includes("Name einer Person"),
      `${text.length} chars`
    );
    const talkText = formatBriefing({ ...b, kind: "talk" });
    check(
      "2c. a talk briefing is a different shape (Worum es geht / Was du sicher weißt / Dein Ziel) and has no 'Deine Themen'",
      talkText.includes("Worum es geht") && talkText.includes("Was du sicher weißt") && !talkText.includes("Deine Themen"),
      recipeFor("talk").split("\n")[1] ?? ""
    );
    check(
      "2d. a talk briefing drops 'was bei dir los war' (his week is not the material there)",
      (await buildBriefing({ about: name, kind: "talk" })).yourLife.length === 0
    );

    // The tool the prompt points at: same block, and it reads (nothing to verify, nothing written).
    const { executeTool } = await import("../src/lib/claude-tools");
    const toolOut = await executeTool("brief_me", { about: name, kind: "date" });
    check(
      "2e. brief_me returns the briefing block (and the same facts)",
      /=== BRIEFING \(date/.test(toolOut) && toolOut.includes("wohnt im 3.") && toolOut.includes("Deine Themen"),
      toolOut.slice(0, 90)
    );

    // Somebody the store knows nothing about: the briefing SAYS so instead of being an empty shell the model
    // would fill with invention. (The name is unrelated to MARK on purpose: a longer name whose slug CONTAINS a
    // topic's slug does resolve to that topic — "Denise Müller" → denise — which is wanted.)
    const nobody = await buildBriefing({ about: `ZZNIEMAND-${Date.now()}`, kind: "date" });
    check(
      "2f. a person with no topic and no facts is reported as missing, not silently empty",
      nobody.missing.some((m) => /keine Fakten/.test(m)) && formatBriefing(nobody).includes("Fehlt:"),
      nobody.missing.join("; ")
    );
  } finally {
    if (loopId) await db.from("open_loops").delete().eq("id", loopId);
    if (topicId) await db.from("memory_facts").delete().eq("topic_id", topicId);
    if (topicId) await db.from("memory_topics").delete().eq("id", topicId);
    const { data: leftTopics } = await db.from("memory_topics").select("id").eq("slug", slugifyTopic(name));
    const { data: leftLoops } = await db.from("open_loops").select("id").eq("subject", name);
    check(
      "3. cleanup: the throwaway topic and thread are gone from his store",
      (leftTopics ?? []).length === 0 && (leftLoops ?? []).length === 0
    );
  }

  // the types are used, so a later refactor cannot quietly drop them
  const _topic: MemoryTopic | null = null;
  void _topic;

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error("briefing-test crashed:", err);
  process.exit(1);
});
