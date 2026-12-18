// THE MORNING INTENTION, pinned.
//
// His note (2026-10-05): "Intentional Journaling: Morgen-Intention + Abend-Reflexion" — instead of only
// defining to-dos, ask what the day is FOR. The rules that can quietly go wrong are not the wording, they
// are the mechanics: a partial answer must not erase an earlier one (he answers ONE question at a time, so
// most saves are partial), gratitude must stay a short list instead of becoming an inventory, and the day
// the ritual belongs to must match the day he is living.
//
// Uses a synthetic day (1970-01-02) so it can never collide with a real intention, and deletes exactly that
// day afterwards — the registers-test lesson: a suite that seeds into his live store takes all of it back.
//
// Run: npm run intention:test

import { createServiceClient } from "../src/lib/supabase";
import {
  getGratitudeLog,
  getIntention,
  normaliseGratitude,
  formatIntentionLine,
  resolveIntentionDay,
  upsertIntention,
} from "../src/lib/intention";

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

const DAY = "1970-01-02";

async function main(): Promise<void> {
  console.log("The morning intention.\n");

  // ---- 1. the pure rules --------------------------------------------------------
  check(
    "1a. gratitude is trimmed, de-duplicated without regard to case, and capped at three",
    JSON.stringify(normaliseGratitude([" Kaffee ", "kaffee", "", "Sonne", "Ruhe", "Musik"])) ===
      JSON.stringify(["Kaffee", "Sonne", "Ruhe"]),
    JSON.stringify(normaliseGratitude([" Kaffee ", "kaffee", "", "Sonne", "Ruhe", "Musik"]))
  );
  check(
    "1b. one thing said as a sentence is a one-item list, not a rejection",
    JSON.stringify(normaliseGratitude("dass es heute ruhig ist")) ===
      JSON.stringify(["dass es heute ruhig ist"]),
    JSON.stringify(normaliseGratitude("dass es heute ruhig ist"))
  );
  check(
    "1c. no intention means no line in her context (not an empty heading)",
    formatIntentionLine(null) === "" && formatIntentionLine({ impact: null, focus: null, gratitude: [], not_today: null } as never) === ""
  );

  // THE BUG HER OWN ANSWER SURFACED (2026-10-05, 22:12): she said it was too late for today's intention and
  // offered tomorrow — and the handler would have written that onto TODAY, because it accepted an explicit
  // date but ignored the word. A wrong-day write that looks like a success is the worst kind, so the rule is
  // a pure function now and this pins it, including the month boundary.
  check(
    "1d. 'tomorrow' at night lands on tomorrow; an explicit date is honoured; nonsense falls back to today",
    resolveIntentionDay("tomorrow", "2026-10-05") === "2026-10-06" &&
      resolveIntentionDay("tomorrow", "2026-10-31") === "2026-11-01" &&
      resolveIntentionDay("yesterday", "2026-10-05") === "2026-10-04" &&
      resolveIntentionDay("2026-11-01", "2026-10-05") === "2026-11-01" &&
      resolveIntentionDay(undefined, "2026-10-05") === "2026-10-05" &&
      resolveIntentionDay("  nonsense ", "2026-10-05") === "2026-10-05",
    [
      resolveIntentionDay("tomorrow", "2026-10-05"),
      resolveIntentionDay("tomorrow", "2026-10-31"),
      resolveIntentionDay("  nonsense ", "2026-10-05"),
    ].join(" / ")
  );

  // AN EMPTY SAVE IS NOT A SAVE (2026-12-17, seen on gpt-6-luna): the model called save_intention before its
  // first question, with nothing but a day. The tool refuses instead of writing an empty row for tomorrow.
  const { executeTool } = await import("../src/lib/claude-tools");
  const empty = await executeTool("save_intention", { day: "tomorrow", completed: false });
  check(
    "1e. save_intention with no content is refused, with the next step in the error",
    /"success":false/.test(empty) && /Ask your ONE question first/.test(empty),
    empty.slice(0, 140)
  );

  // AN INTENTION FOR A DAY THAT IS OVER IS REFUSED (2026-12-18, the Luna replay): the model called it with
  // day:"yesterday" carrying today's whole intention, and would have written it onto the 16th.
  const past = await executeTool("save_intention", {
    day: "yesterday",
    impact: "Ich will heute stolz sein auf meine Arbeit und meine Wirkung.",
  });
  const ancient = await executeTool("save_intention", {
    day: "1990-01-01",
    impact: "Ein Tag, der längst vorbei ist.",
  });
  check(
    "1f. an intention for a day that is over is refused (yesterday, or any past date)",
    /"success":false/.test(past) && /already over/.test(past) && /"success":false/.test(ancient) && /already over/.test(ancient),
    `${past.slice(0, 100)} | ${ancient.slice(0, 100)}`
  );

  // ---- 2. the live round trip ---------------------------------------------------
  const db = createServiceClient();
  try {
    const first = await upsertIntention({
      day: DAY,
      impact: "Ich will heute stolz sein auf die Präsentation.",
      gratitude: ["Kaffee am Balkon"],
      completed: true,
    });
    check(
      "2a. it stores the impact sentence in his words, and the flag that the step was done",
      first.impact === "Ich will heute stolz sein auf die Präsentation." &&
        first.gratitude.join() === "Kaffee am Balkon" &&
        first.completed === true,
      first.impact ?? "(none)"
    );

    // THE MECHANIC THAT MATTERS MOST: he answers one question at a time, so the second save is partial and
    // must not wipe what the first one recorded.
    const second = await upsertIntention({ day: DAY, focus: "Die eine Sache: der Vortrag." });
    check(
      "2b. a partial save does NOT erase an earlier answer (one question at a time)",
      second.impact === first.impact && second.focus === "Die eine Sache: der Vortrag.",
      `impact kept=${second.impact === first.impact}`
    );

    const read = await getIntention(DAY);
    check(
      "2c. it reads back the same day, with the list normalised",
      read?.impact === first.impact && read.gratitude.length === 1,
      `gratitude=${JSON.stringify(read?.gratitude ?? null)}`
    );

    const line = formatIntentionLine(read);
    check(
      "2d. the context line names what he set out to do, in one line",
      line.includes("stolz") && line.includes("Vortrag") && line.split("\n").length === 1,
      line
    );

    const log = await getGratitudeLog(3650);
    check(
      "2e. the gratitude log picks the day up, so patterns can appear over weeks",
      log.some((entry) => entry.day === DAY && entry.items.includes("Kaffee am Balkon")),
      `${log.length} day(s) with gratitude`
    );
  } finally {
    await db.from("daily_intentions").delete().eq("day", DAY);
    const { data: left } = await db.from("daily_intentions").select("id").eq("day", DAY);
    check("3. cleanup: the synthetic day is gone from his store", (left ?? []).length === 0);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error("intention-test crashed:", err);
  process.exit(1);
});
