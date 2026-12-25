// AN AFFIRMATION THAT FITS THE DAY — AND ONE FOR THE WEEK (his ask, 2026-12-08).
//
// His words: "the affirmation is always the same. do you see that? can you fix that? I want an affirmation matching my
// morning intention. also i want some kind of weekly affirmation matching my weekly reflection and intention on sundays.
// this affirmation or maybe qualitative goals rather is displayed in the today tab above the weekly todos."
//
// What this file guards, in the order the two bugs would bite:
//   1. THE DAY. His pool of ten rotated by a hash of the date and could never MATCH anything — so a line written by Nova
//      from that day's intention must WIN over the pool, and must be stored ONCE (the widget refreshes every 15 minutes;
//      a sentence that changes under him is noise). No intention that day → no row at all, the pool rotates as before.
//   2. THE REASONING BUDGET. Measured 2026-12-08: deepseek-v4-pro spent `max_tokens: 90` entirely on reasoning_tokens,
//      returned content "" with finish_reason "length", and the block silently fell back to the pool. The budget must
//      stay big, the WEEK must ask for exactly two sentences, and an empty answer must be retried once.
//   3. THE WEEK. Keyed to the Monday the lines are FOR (a Sunday reflection writes NEXT Monday, so the block says
//      "Diese Woche" on Monday), read from the seven days before that key, and never a checklist.

import { readFileSync } from "node:fs";
import { createServiceClient } from "../src/lib/supabase";
import { getAffirmations, affirmationForDay } from "../src/lib/affirmations";
import { logicalDay } from "../src/lib/dates";
import {
  affirmationForToday,
  appendWeekGoal,
  cleanLine,
  generateWeekGoals,
  getDayAffirmation,
  getWeekGoals,
  isSunday,
  nextWeekStart,
  parseGoalLines,
  weekStartOf,
} from "../src/lib/affirmation-day";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const read = (p: string): string => readFileSync(p, "utf8");

// ── pure: the calendar math the whole feature rests on ───────────────────────────────────────────────────────────────
function pureChecks(): void {
  check("1a Monday is its own week start", weekStartOf("2026-12-07") === "2026-12-07", weekStartOf("2026-12-07"));
  check("1b Tuesday points back to Monday", weekStartOf("2026-12-08") === "2026-12-07", weekStartOf("2026-12-08"));
  check("1c Sunday belongs to the week that ends", weekStartOf("2026-12-13") === "2026-12-07", weekStartOf("2026-12-13"));
  check(
    "1d a Sunday's lines are keyed to NEXT Monday",
    nextWeekStart("2026-12-06") === "2026-12-07" && nextWeekStart("2026-12-08") === "2026-12-14",
    `${nextWeekStart("2026-12-06")} / ${nextWeekStart("2026-12-08")}`
  );
  check("1e Sunday is recognised, Monday is not", isSunday("2026-12-06") && !isSunday("2026-12-07"));

  check("2a a JSON array in a code fence is read", JSON.stringify(parseGoalLines('```json\n["eins","zwei"]\n```')) === '["eins","zwei"]');
  check("2b a bullet list is read", JSON.stringify(parseGoalLines("- eins\n- zwei")) === '["eins","zwei"]');
  check(
    "2c the cap is three, however many come back",
    parseGoalLines('["a","b","c","d","e"]', 3).length === 3,
    JSON.stringify(parseGoalLines('["a","b","c","d","e"]', 3))
  );
  check("2d a duplicate is dropped", JSON.stringify(parseGoalLines('["Eins","eins","zwei"]')) === '["Eins","zwei"]');
  check("2e wrapping quotes and newlines are cleaned", cleanLine('  „Ich bin da.“  ') === "Ich bin da.", cleanLine('  „Ich bin da.“  '));
  check("2f nothing in, nothing out", parseGoalLines("") .length === 0 && cleanLine(null) === "");
}

// ── the wiring: the block is where he asked for it, and nothing renders a checkbox ──────────────────────────────────
function wiringChecks(): void {
  const today = read("src/components/today/TodayPanel.tsx");
  const week = read("src/components/today/WeekGoalsBlock.tsx");
  const block = read("src/components/today/AffirmationBlock.tsx");
  const lib = read("src/lib/affirmation-day.ts");
  const tools = read("src/lib/claude-tools.ts");
  const api = read("src/app/api/affirmations/route.ts");

  const atBlock = today.indexOf("<WeekGoalsBlock day={date} />");
  // THE WEEK SECTION IS CALLED "Weekly" SINCE 2026-12-25 (his four-horizon Today tab: Daily / Weekly /
  // Monthly / Yearly — the section is the same BucketSection now, its title is the horizon's name). The
  // assertion is unchanged: the weekly lines must still sit ABOVE the weekly todos.
  const atWeekList = today.indexOf('title="Weekly"');
  check(
    "3a the week lines sit ABOVE the week list ('above the weekly todos')",
    atBlock > 0 && atWeekList > 0 && atBlock < atWeekList,
    `${atBlock} < ${atWeekList}`
  );
  check("3b the component is imported", today.includes('from "@/components/today/WeekGoalsBlock"'));
  check(
    "3c a direction is not a task: no checkbox anywhere in the block",
    !week.includes('type="checkbox"') && week.includes("Richtung, keine Aufgaben")
  );
  check("3d a stale week says WHICH week it was", week.includes("isCurrent") && week.includes("Letzte Woche"));
  check("3e the day's block says whose sentence it is", block.includes("von Nova"));

  // The measured regression: 90 tokens of headroom is 0 tokens of answer on a reasoning model.
  const dayCall = lib.slice(lib.indexOf("export async function generateDayAffirmation"));
  const budgets = (
    /for \(const budget of \[([\d,\s]+)\]\)/.exec(dayCall)?.[1]?.split(",").map((n) => Number(n.trim())) ?? []
  ).filter((n) => Number.isFinite(n));
  check(
    "3f the day's call has real reasoning headroom",
    budgets.length > 0 && Math.min(...budgets) >= 1000,
    budgets.join(" then ") || "no budget found"
  );
  check(
    "3g the week asks for exactly two and retries once when it wrote nothing",
    lib.includes("GENAU ZWEI") && lib.includes("for (const budget of [3000, 6000])")
  );
  // 2026-12-09: the model returned outputForm "EMPTY" for the DAY's line (3000 tokens of thought, no sentence) and
  // the block silently fell back to the pool — he noticed ("ich hab heute keine custom affirmation bekommen") before
  // any log did. The day's call must retry and must SAY when it gave up.
  check(
    "3g2 the day's call also retries, and a give-up is logged instead of silent",
    /for \(const budget of \[3000, 6000\]\)[\s\S]{0,600}?line = cleanLine/.test(lib) &&
      lib.includes("no sentence for ${day} after two attempts")
  );
  check(
    "3h the triggers: after an intention saved, and on SUNDAY's reflection against NEXT Monday",
    tools.includes("await generateDayAffirmation(day)") && tools.includes("generateWeekGoals(nextWeekStart(day), day)")
  );
  check("3i the API hands the week to the tab", api.includes("affirmationForToday") && api.includes("week"));

  // 2026-12-09, 22:40: "add sth related to that to my weekly affirmations or sentences or sth" — she wrote into his
  // DAILY POOL, said "in den Affirmationen steht jetzt …", and the block above "This week" never changed. He looked:
  // "es steht nicht drin". So the tool must carry both places, and the context must name which one is which.
  check(
    "3j add_affirmation knows BOTH places (where=pool|week) and says which block 'week' means",
    tools.includes('enum: ["pool", "week"]') &&
      tools.includes("ABOVE 'This") &&
      tools.includes("rotating daily sentences")
  );
  check(
    "3k where='week' writes the WEEK block, not the pool",
    tools.includes('if (input.where === "week")') && tools.includes("await appendWeekGoal(text)")
  );
  check(
    "3l her context says how to change the week block",
    read("src/lib/coach.ts").includes('add_affirmation with where="week"')
  );
}

// ── the data: precedence, and the week's key/fallback (snapshotted and restored) ─────────────────────────────────────
interface DayRow {
  day: string;
  text: string;
  author: string;
  intention_ref: string | null;
}
interface WeekRow {
  week_start: string;
  lines: string[];
  author: string;
  source_day: string | null;
}

const SCRATCH_DAY = "1990-01-02"; // a day nothing reads: getWeekGoals only looks at week_start <= the current Monday

async function dataChecks(): Promise<void> {
  const db = createServiceClient();
  const today = logicalDay();
  const thisMonday = weekStartOf(today);
  const lastMonday = weekStartOf(new Date(new Date(`${thisMonday}T00:00:00Z`).getTime() - 7 * 86400000).toISOString().slice(0, 10));

  // Snapshot EVERYTHING this test touches, so his real lines come back exactly as they were.
  const snapDay = await db.from("day_affirmations").select("day,text,author,intention_ref").eq("day", SCRATCH_DAY);
  const snapWeeks = await db.from("week_goals").select("week_start,lines,author,source_day").in("week_start", [thisMonday, lastMonday]);
  const dayBackup = (snapDay.data ?? []) as DayRow[];
  const weekBackup = (snapWeeks.data ?? []) as WeekRow[];

  try {
    // 4a/4b: the day's own sentence wins, and it is stored once.
    await db.from("day_affirmations").delete().eq("day", SCRATCH_DAY);
    await db.from("day_affirmations").insert({ day: SCRATCH_DAY, text: "Ich bin heute genau richtig.", author: "nova", intention_ref: "test" });
    const own = await getDayAffirmation(SCRATCH_DAY);
    check(
      "4a a stored day line is read back whole (text + author + the words it came from)",
      own?.text === "Ich bin heute genau richtig." && own?.author === "nova" && own?.intentionRef === "test"
    );

    const pool = await getAffirmations();
    const withOwn = await affirmationForToday(SCRATCH_DAY);
    const rotated = affirmationForDay(pool, SCRATCH_DAY);
    check(
      "4b NOVA'S LINE WINS over the rotating pool — this is the bug he reported",
      withOwn.source === "nova" && withOwn.author === "nova" && withOwn.text === "Ich bin heute genau richtig.",
      `source=${withOwn.source}`
    );

    await db.from("day_affirmations").delete().eq("day", SCRATCH_DAY);
    const withoutOwn = await affirmationForToday(SCRATCH_DAY);
    check(
      "4c no line for the day → his pool rotates, nothing is invented",
      withoutOwn.source === (pool.length ? "affirmations" : null) && withoutOwn.text === rotated,
      `source=${withoutOwn.source} text=${withoutOwn.text ?? "null"}`
    );

    // 4d/4e/4f: the week's key, its fallback, and that a written week is never rewritten.
    await db.from("week_goals").delete().in("week_start", [thisMonday, lastMonday]);
    await db.from("week_goals").insert({ week_start: lastMonday, lines: ["Letzte Woche eine Zeile."], author: "nova", source_day: null });
    const stale = await getWeekGoals(today);
    check(
      "4d without this week's lines the LAST week's are shown, marked not-current",
      stale?.weekStart === lastMonday && stale?.isCurrent === false,
      `weekStart=${stale?.weekStart} isCurrent=${stale?.isCurrent}`
    );

    await db.from("week_goals").insert({ week_start: thisMonday, lines: ["Diese Woche eins.", "Diese Woche zwei.", "Diese Woche drei."], author: "nova", source_day: null });
    const current = await getWeekGoals(today);
    check(
      "4e this week's lines win and say 'Diese Woche', capped at three",
      current?.weekStart === thisMonday && current?.isCurrent === true && (current?.lines.length ?? 0) <= 3,
      `weekStart=${current?.weekStart} lines=${current?.lines.length}`
    );

    const again = await generateWeekGoals(thisMonday, today);
    const after = await db.from("week_goals").select("lines").eq("week_start", thisMonday).maybeSingle();
    check(
      "4f a week that already has lines is READ, never regenerated (no model call, same text)",
      JSON.stringify(again?.lines) === JSON.stringify(current?.lines) &&
        JSON.stringify((after.data as { lines: string[] } | null)?.lines) === JSON.stringify(current?.lines)
    );

    // 4h/4i/4j: the HAND-WRITE path he asked for at 22:40 ("add sth to my weekly affirmations") — and the cap that
    // keeps the block a direction instead of a growing wish list. (After 4f on purpose: these change the row.)
    const added = await appendWeekGoal("Test-Weichenstellung für diese Woche.", today);
    check(
      "4h a line written by hand lands in THIS week and names what was there before",
      added.weekStart === thisMonday &&
        added.lines.includes("Test-Weichenstellung für diese Woche.") &&
        Array.isArray(added.previous),
      `${added.lines.length} line(s), before ${added.previous?.length ?? 0}`
    );
    const twice = await appendWeekGoal("Test-Weichenstellung für diese Woche.", today);
    check("4i the same line twice is a no-op, not a second line", twice.lines.length === added.lines.length);

    const overflow = await appendWeekGoal("Eine vierte Zeile.", today);
    check(
      "4j the block never holds more than three lines, and says what fell out",
      overflow.lines.length === 3 && overflow.dropped.length === 1,
      `kept ${overflow.lines.length}, dropped ${overflow.dropped.length}`
    );

    // 4g: the Sunday case end to end, on a scratch key — the lines land on NEXT Monday, data read from the week before.
    const scratchMonday = "1990-01-08";
    await db.from("week_goals").delete().eq("week_start", scratchMonday);
    const scratch = await generateWeekGoals(scratchMonday, "1990-01-07");
    const readBack = await db.from("week_goals").select("week_start,lines").eq("week_start", scratchMonday).maybeSingle();
    check(
      "4g Sunday writes NEXT Monday (or honestly writes nothing when that week is empty)",
      scratch === null ? readBack.data === null : readBack.data?.week_start === scratchMonday,
      scratch ? `${scratch.lines.length} lines` : "null (no data in 1990 — correct)"
    );
    await db.from("week_goals").delete().eq("week_start", scratchMonday);
  } finally {
    await db.from("day_affirmations").delete().eq("day", SCRATCH_DAY);
    for (const row of dayBackup) await db.from("day_affirmations").upsert(row);
    await db.from("week_goals").delete().in("week_start", [thisMonday, lastMonday]);
    for (const row of weekBackup) await db.from("week_goals").upsert(row);
    console.log(`\nrestored: ${dayBackup.length} day row(s), ${weekBackup.length} week row(s)`);
  }
}

// ── main ────────────────────────────────────────────────────────────────────────────────────────────────────────────
void (async () => {
  pureChecks();
  wiringChecks();
  await dataChecks();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed === 0 ? 0 : 1;
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
