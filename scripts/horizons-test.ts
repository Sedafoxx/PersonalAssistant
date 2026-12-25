// THE FOUR HORIZONS ON TODAY (2026-12-25) — the month and year buckets and the Vorsatz, pinned.
//
// Run: node --env-file=.env.local --import tsx scripts/horizons-test.ts
//
// WHY: his ask —
//   "im today tab, ich will die daily componente, die weekly componente, die monthly und die yearly. und jedes
//    dieser sections soll einerseits todos enthalten können und andererseits, wenn ich ziele hab, die kein todo
//    haben, dann will ich dass qualitativ da was steht also ein vorsatz oder sowas."
//   "vorsätze sind halt sachen, die nicht todos sind. also zB ich will overall offener sein gegenüber menschen."
//
// WHAT IS ASSERTED:
//   1. the pure arithmetic: month key, year key, the month/year before, the horizon parser.
//   2. a month todo lands in the MONTH lane and in no other list (not week, not backlog, not today).
//   3. a year todo lands in the YEAR lane; pulling it onto today CLEARS the year bucket in the same write.
//   4. the carry: last month's unfinished month todo moves into this month ONCE; one carried before falls into
//      the backlog (the same rule his week todos already have).
//   5. a Vorsatz round-trips per horizon (add → read → duplicate is a no-op → archived → gone).

import { createServiceClient } from "../src/lib/supabase";
import { logicalDay } from "../src/lib/dates";
import { getDay, addMonthTask, addYearTask, moveBucketTaskToDay, carryMonthTodos } from "../src/lib/day";
import {
  monthKey,
  yearKey,
  prevMonth,
  prevYear,
  parseHorizon,
  linesOf,
  addVow,
  getVows,
  archiveVow,
} from "../src/lib/horizons";

const db = createServiceClient();
const unique = `horizon-${Date.now()}`;
const MONTH_TITLE = `HZN ${unique} Monatsaufgabe`;
const YEAR_TITLE = `HZN ${unique} Jahresaufgabe`;
const CARRY_TITLE = `HZN ${unique} Uebertrag Monat`;
const DROP_TITLE = `HZN ${unique} alter Monat`;
const VOW_TEXT = `Vorsatz ${unique}: offener sein`;

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

async function cleanup(): Promise<void> {
  try {
    await db.from("items").delete().ilike("title", `%${unique}%`);
    await db.from("vows").delete().ilike("text", `%${unique}%`);
  } catch {
    // best-effort
  }
}

async function main(): Promise<void> {
  await cleanup();
  const day = logicalDay();
  const month = monthKey(day);
  const year = yearKey(day);

  // --- 1. pure ---------------------------------------------------------------
  check("1a. monthKey / yearKey split a day", monthKey("2026-12-25") === "2026-12" && yearKey("2026-12-25") === "2026");
  check(
    "1b. prevMonth walks the year boundary, prevYear walks the number",
    prevMonth("2026-01") === "2025-12" && prevMonth("2026-03") === "2026-02" && prevYear("2026") === "2025",
    `${prevMonth("2026-01")} / ${prevYear("2026")}`
  );
  check(
    "1c. parseHorizon coerces junk to day, linesOf filters by horizon",
    parseHorizon("month") === "month" && parseHorizon("quatsch") === "day" &&
      linesOf([{ id: "1", horizon: "year", text: "a" }, { id: "2", horizon: "day", text: "b" }], "year").join(",") === "a"
  );

  // --- 2. the month bucket ---------------------------------------------------
  const monthItem = await addMonthTask({ title: MONTH_TITLE, priority: 2 });
  const view = await getDay(day);
  const inMonth = view.month.some((i) => i.id === monthItem.id);
  const inWeek = view.week.some((i) => i.id === monthItem.id);
  const inBacklog = view.backlog.some((i) => i.id === monthItem.id);
  const inToday = view.today.some((i) => i.id === monthItem.id);
  check(
    "2a. a month todo is in the MONTH lane and in no other list",
    inMonth && !inWeek && !inBacklog && !inToday,
    `month=${inMonth} week=${inWeek} backlog=${inBacklog} today=${inToday}`
  );
  const again = await addMonthTask({ title: MONTH_TITLE, priority: 2 });
  check("2b. the same title twice in the bucket is one row (idempotent)", again.id === monthItem.id, again.id.slice(0, 8));

  // --- 3. the year bucket and the move onto today ----------------------------
  const yearItem = await addYearTask({ title: YEAR_TITLE });
  const view2 = await getDay(day);
  check(
    "3a. a year todo is in the YEAR lane",
    view2.year.some((i) => i.id === yearItem.id) && !view2.month.some((i) => i.id === yearItem.id),
    `planned_year=${yearItem.planned_year ?? "?"}`
  );
  const moved = await moveBucketTaskToDay(yearItem.id, day);
  check(
    "3b. 'Today' sets the day AND clears the year bucket in one write",
    moved.planned_for === day && moved.planned_year == null && moved.planned_month == null,
    `planned_for=${moved.planned_for} planned_year=${moved.planned_year ?? "null"}`
  );

  // --- 4. the carry ----------------------------------------------------------
  const prev = prevMonth(month);
  const twoAgo = new Date(Date.now() - 70 * 864e5).toISOString();
  const lastMonth = new Date(Date.now() - 30 * 864e5).toISOString();
  const { error: e1 } = await db.from("items").insert({
    type: "todo",
    title: CARRY_TITLE,
    status: "active",
    priority: 3,
    required: true,
    planned_month: prev,
    created_at: lastMonth,
    updated_at: lastMonth,
  });
  const { error: e2 } = await db.from("items").insert({
    type: "todo",
    title: DROP_TITLE,
    status: "active",
    priority: 3,
    required: true,
    planned_month: prevMonth(prev),
    created_at: twoAgo,
    updated_at: twoAgo,
  });
  if (e1 || e2) throw new Error((e1 ?? e2)!.message);
  const carried = await carryMonthTodos(month);
  const { data: after } = await db
    .from("items")
    .select("id,title,planned_month")
    .or(`title.eq.${CARRY_TITLE},title.eq.${DROP_TITLE}`);
  const rows = (after ?? []) as { id: string; title: string; planned_month: string | null }[];
  const carryRow = rows.find((r) => r.title === CARRY_TITLE);
  const dropRow = rows.find((r) => r.title === DROP_TITLE);
  check(
    "4a. last month's unfinished month todo moved into THIS month",
    carryRow?.planned_month === month,
    `planned_month=${carryRow?.planned_month ?? "null"} (carried=${carried.carried} dropped=${carried.dropped})`
  );
  check(
    "4b. one that already carried before falls into the backlog",
    dropRow?.planned_month === null,
    `planned_month=${dropRow?.planned_month ?? "null"}`
  );

  // --- 5. the Vorsatz --------------------------------------------------------
  const added = await addVow("year", VOW_TEXT);
  const dup = await addVow("year", VOW_TEXT);
  const list = await getVows();
  const mine = list.filter((v) => v.text === VOW_TEXT);
  check(
    "5a. a Vorsatz round-trips under its horizon (and a repeat is a duplicate, not a second row)",
    added.vow !== null && dup.duplicate === true && mine.length === 1 && mine[0].horizon === "year",
    `mine=${mine.length} duplicate=${dup.duplicate}`
  );
  const archived = added.vow ? await archiveVow(added.vow.id) : false;
  const list2 = await getVows();
  check(
    "5b. archiving takes it off the list without deleting the row",
    archived && !list2.some((v) => v.text === VOW_TEXT)
  );

  await cleanup();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await cleanup();
  process.exit(1);
});
