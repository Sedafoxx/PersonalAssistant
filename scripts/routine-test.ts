// THE ROUTINE TAB: a sequence, a clock, and ONE tap that may count a streak.
//
// His ask (2026-11-29): "i can create a routine and i can build routine blocks … start the timer … it is a timer
// going to 5 minutes. when it goes over 5 minutes the number becomes red. when i press a button called Done, it
// moves on to the next routine block … basically what i am hoping is that this will help me streamline my morning."
//
// The timer itself is a browser stopwatch and is not testable here. What IS worth pinning is everything that can
// corrupt data or lie:
//   1. blocks keep their ORDER — a sequence whose order drifts is not a routine;
//   2. minutes are bounded (a typo cannot make a nine-hour block);
//   3. Done on a neutral block writes NOTHING;
//   4. Done on a block that names a streak writes that day ONCE — a second press (or a tap on the flame, or a
//      sentence in the chat) must not count it twice;
//   5. deleting a routine takes its blocks with it.
//
// Run: node --env-file=.env.local --import tsx scripts/routine-test.ts

import { readFileSync } from "node:fs";
import { createServiceClient } from "../src/lib/supabase";
import { createGoal, deleteGoal } from "../src/lib/goals";
import { logicalDay } from "../src/lib/dates";
import {
  addBlock,
  clampMinutes,
  completeBlock,
  createRoutine,
  defaultRoutineFor,
  deleteBlock,
  deleteRoutine,
  listRoutines,
  moveBlock,
  updateBlock,
} from "../src/lib/routines";

const db = createServiceClient();
const marker = `routine-${Date.now()}`;
const createdGoals: string[] = [];
let routineId: string | null = null;

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

async function main(): Promise<void> {
  console.log("Routines: order, limits, one tap.\n");

  // --- 0. which routine the tab opens on (2026-12-16) -----------------------
  // His ask: "den default tab ändern, der aufgeht um 16 uhr. und dann auf morning routine umsteigen um 4 uhr?"
  const paar = [
    { id: "m", title: "morgen routine" },
    { id: "a", title: "abend routine" },
  ];
  const at = (hour: number) => new Date(2026, 11, 16, hour, 0, 0);
  check("0a. at 10:00 the tab opens on the morning routine", defaultRoutineFor(paar, at(10)) === "m");
  check("0b. at 16:00 it is the evening routine", defaultRoutineFor(paar, at(16)) === "a");
  check("0c. at 04:00 it is the morning routine again", defaultRoutineFor(paar, at(4)) === "m");
  check("0d. at 03:59 it is still the evening routine", defaultRoutineFor(paar, at(3)) === "a");
  check(
    "0e. a title that says neither falls back to the first routine",
    defaultRoutineFor([{ id: "x", title: "irgendwas" }], at(20)) === "x"
  );
  check("0f. no routines, no selection", defaultRoutineFor([], at(20)) === null);
  check(
    "0g. the panel actually asks for it on load (a picker nobody calls is not a feature)",
    /defaultRoutineFor\(/.test(readFileSync("src/components/routine/RoutinePanel.tsx", "utf8"))
  );

  // --- 1. the limits --------------------------------------------------------
  check(
    "1a. minutes are clamped to 1–180 (a typo is not a nine-hour block)",
    clampMinutes(0) === 1 && clampMinutes(999) === 180 && clampMinutes("7") === 7 && clampMinutes(undefined) === 5,
    `${clampMinutes(0)}, ${clampMinutes(999)}, ${clampMinutes("7")}, ${clampMinutes(undefined)}`
  );

  // --- 2. the sequence ------------------------------------------------------
  const routine = await createRoutine(`${marker} Morgen`);
  routineId = routine.id;
  const a = await addBlock(routine.id, { title: "Stretching", minutes: 5 });
  const b = await addBlock(routine.id, { title: "Meditation", minutes: 10 });
  const c = await addBlock(routine.id, { title: "Duschen", minutes: 8 });

  const listed = (await listRoutines()).find((r) => r.id === routine.id);
  check(
    "2a. blocks come back in the order they were built",
    listed?.blocks.map((x) => x.title).join("|") === "Stretching|Meditation|Duschen",
    listed?.blocks.map((x) => `${x.position}:${x.title}`).join(" ") ?? "missing"
  );
  check(
    "2b. a new block lands at the END (building a routine means laying blocks in a row)",
    b.position === 1 && c.position === 2,
    `${a.position}, ${b.position}, ${c.position}`
  );

  await moveBlock(c.id, -1);
  const moved = (await listRoutines()).find((r) => r.id === routine.id);
  check(
    "2c. a block can swap with its neighbour, and the order stays dense",
    moved?.blocks.map((x) => x.title).join("|") === "Stretching|Duschen|Meditation" &&
      moved?.blocks.map((x) => x.position).join(",") === "0,1,2",
    moved?.blocks.map((x) => x.title).join("|") ?? "missing"
  );

  await updateBlock(a.id, { minutes: 0 });
  const clamped = (await listRoutines()).find((r) => r.id === routine.id)?.blocks.find((x) => x.id === a.id);
  check(
    "2d. changing the minutes on a block is clamped too",
    clamped?.minutes === 1,
    `minutes=${clamped?.minutes}`
  );
  await updateBlock(a.id, { minutes: 5 });

  // --- 3. Done on a neutral block writes nothing ----------------------------
  const day = logicalDay();
  const neutral = await completeBlock(b.id);
  check(
    "3. a block with no streak is neutral — Done records nothing",
    neutral.ok && neutral.recorded === false && neutral.goalTitle === null,
    `recorded=${neutral.recorded}`
  );

  // --- 4. Done on a streak block counts the day ONCE ------------------------
  const habit = await createGoal({ title: `${marker} Stretching`, kind: "habit" });
  createdGoals.push(habit.id);
  await updateBlock(a.id, { goal_id: habit.id });

  const first = await completeBlock(a.id);
  const second = await completeBlock(a.id);
  const { data: rows } = await db
    .from("goal_evidence")
    .select("id,source,source_ref")
    .eq("goal_id", habit.id)
    .eq("day", day);

  check(
    "4a. the first Done counts today for that streak",
    first.ok && first.recorded === true && first.day === day,
    `recorded=${first.recorded} day=${first.day}`
  );
  check(
    "4b. a second Done reports it as already counted instead of adding a unit",
    second.ok && second.recorded === false && second.alreadyRecorded === true,
    `recorded=${second.recorded} already=${second.alreadyRecorded}`
  );
  check(
    "4c. and the ledger holds exactly ONE row for that day",
    (rows ?? []).length === 1,
    `${(rows ?? []).length} row(s): ${(rows ?? []).map((r) => (r as { source_ref: string }).source_ref).join(",")}`
  );

  // --- 5. deleting a routine takes its blocks -------------------------------
  await deleteBlock(c.id);
  const afterBlockDelete = (await listRoutines()).find((r) => r.id === routine.id);
  check(
    "5a. deleting a block leaves the rest in order",
    afterBlockDelete?.blocks.map((x) => x.title).join("|") === "Stretching|Meditation",
    afterBlockDelete?.blocks.map((x) => x.title).join("|") ?? "missing"
  );

  await deleteRoutine(routine.id);
  routineId = null;
  const { data: orphans } = await db
    .from("routine_blocks")
    .select("id")
    .in("id", [a.id, b.id]);
  const stillListed = (await listRoutines()).some((r) => r.id === routine.id);
  check(
    "5b. deleting the routine deletes its blocks (cascade), and it leaves the list",
    (orphans ?? []).length === 0 && !stillListed,
    `${(orphans ?? []).length} block(s) left`
  );

  // --- the tab must be SCROLLABLE (his report, 2026-12-05: "i cannot scroll in the routine tab") ----------
  //
  // The tab container in page.tsx is `overflow-hidden`, so each panel has to own its scrolling — TodayPanel does,
  // RoutinePanel did not, and a long routine was clipped with the rest unreachable. Checked in the source, because
  // the failure is invisible to every database assertion above: the rows were right, the screen was not.
  const panelSrc = readFileSync(
    new URL("../src/components/routine/RoutinePanel.tsx", import.meta.url),
    "utf8"
  );
  check(
    "6a. the panel's root element scrolls (the tab container clips everything else)",
    /h-full overflow-y-auto overscroll-contain/.test(panelSrc),
    /overflow-y-auto/.test(panelSrc) ? "scroll container present" : "NO overflow — content is clipped"
  );
  const paths = (panelSrc.match(/\$\{SCROLL\}/g) ?? []).length;
  check(
    "6b. …and all THREE render paths use it (loading, run, build) — a new path must not forget it",
    paths >= 3,
    `${paths} usage(s)`
  );

  // --- cleanup --------------------------------------------------------------
  for (const id of createdGoals) await deleteGoal(id).catch(() => undefined);
  const { data: leftovers } = await db.from("routines").select("id").ilike("title", `${marker}%`);
  check("6. every fixture is removed", (leftovers ?? []).length === 0, `${(leftovers ?? []).length} routine(s) left`);

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL ROUTINE CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error("routine test crashed:", err);
  try {
    if (routineId) await deleteRoutine(routineId);
    for (const id of createdGoals) await deleteGoal(id).catch(() => undefined);
  } catch {
    // best effort
  }
  process.exit(1);
});
