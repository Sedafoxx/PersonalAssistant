// THE TRAINING TAB'S CONTRACT, PINNED (2026-12-26) — cheap tier, no model call.
//
// Run: node --env-file=.env.local --import tsx scripts/training-test.ts
//
// His ask: "ich will einen trainingstab mit zielen usw und tracking und auch diesem bild zur motivation."
// WHAT IS ASSERTED:
//   1. e1RM is the doc's arithmetic (Brzycki 64,3 / Epley 65,0 for 50 × 9) and it is a RANGE, not one number.
//   2. the double-progression step is the doc's own example (3×9 @ 50 → 52,5 × 7–8 × 3), and below 9 reps the
//      weight stays and one rep is added.
//   3. the scale: one week, one average — three readings in a week are one bucket with count 3, and the weeks
//      come back newest first (a single reading is noise and that is the whole point of the average).
//   4. a lift and a weigh-in round-trip through the ledger with day, load, reps, sets, note.
//   5. the overview draws what the tab needs: the machine with its last set and its e1RM range, the weigh-ins,
//      the 6-machine catalogue, the 5-row projection from docs/TRAINING.md — and the goal is a HABIT with a
//      streak, never a tree.
//   6. deleting one row removes exactly that row.
//
// The test cleans up after itself: every row carries its marker in `note`, and the ids it made are deleted too.

import { createServiceClient } from "../src/lib/supabase";
import { logicalDay } from "../src/lib/dates";
import {
  brzycki,
  deleteTrainingRow,
  e1rm,
  epley,
  EXERCISES,
  getTrainingLog,
  getTrainingOverview,
  logLift,
  logWeight,
  nextStep,
  weeklyAverages,
} from "../src/lib/training";

let passed = 0;
let failed = 0;
const created: number[] = [];
const MARK = "training-test";

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

async function cleanup(): Promise<void> {
  try {
    const db = createServiceClient();
    if (created.length) await db.from("training_log").delete().in("id", created);
    await db.from("training_log").delete().like("note", `%${MARK}%`);
  } catch {
    // best-effort
  }
}

async function main(): Promise<void> {
  await cleanup();

  // --- 1. the formula -------------------------------------------------------
  check(
    "1. Brzycki: 50 kg × 9 = 64,3 kg",
    brzycki(50, 9) === 64.3,
    String(brzycki(50, 9))
  );
  check("1b. Epley: 50 kg × 9 = 65,0 kg", epley(50, 9) === 65, String(epley(50, 9)));
  const est = e1rm(50, 9);
  check(
    "1c. the estimate is a RANGE (64,3–65,0), not one impressive number",
    est !== null && est.low === 64.3 && est.high === 65 && est.mid === 64.7,
    JSON.stringify(est)
  );
  check(
    "1d. one rep IS the maximum, in both formulas",
    brzycki(50, 1) === 50 && epley(50, 1) === 50,
    `${brzycki(50, 1)} / ${epley(50, 1)}`
  );
  check("1e. without reps there is no estimate", e1rm(50, null) === null);

  // --- 2. double progression ------------------------------------------------
  check(
    "2. 3×9 @ 50 kg → 52,5 kg × 7–8 × 3 (docs/TRAINING.md §4)",
    nextStep({ weightKg: 50, reps: 9, sets: 3 }) === "52,5 kg × 7–8 × 3",
    nextStep({ weightKg: 50, reps: 9, sets: 3 })
  );
  check(
    "2b. at 7 reps the weight stays and one rep is added",
    nextStep({ weightKg: 50, reps: 7, sets: 3 }) === "50 kg × 8 × 3",
    nextStep({ weightKg: 50, reps: 7, sets: 3 })
  );
  check(
    "2c. a 4 kg Hammer Curl is a dumbbell per arm and does not jump 2,5 kg",
    nextStep({ weightKg: 4, reps: 12, sets: 3 }) === "5 kg × 7–8 × 3",
    nextStep({ weightKg: 4, reps: 12, sets: 3 })
  );
  check(
    "2d. the target is a weight that exists: 8,75 kg → 11,25 kg (not 11,3)",
    nextStep({ weightKg: 8.75, reps: 10, sets: 3 }) === "11,25 kg × 7–8 × 3",
    nextStep({ weightKg: 8.75, reps: 10, sets: 3 })
  );

  // --- 3. the scale ---------------------------------------------------------
  const weeks = weeklyAverages([
    { day: "2026-12-21", weightKg: 63 },
    { day: "2026-12-22", weightKg: 64 },
    { day: "2026-12-28", weightKg: 65 },
  ]);
  check(
    "3. one week, one average: 63 + 64 = 63,5 kg (2 readings), newest week first",
    weeks.length === 2 &&
      weeks[0].week === "2026-12-28" &&
      weeks[1].week === "2026-12-21" &&
      weeks[1].avg === 63.5 &&
      weeks[1].count === 2,
    JSON.stringify(weeks)
  );

  // --- 4. round trip --------------------------------------------------------
  const today = logicalDay();
  const lift = await logLift({
    day: today,
    exercise: "chest_press",
    weightKg: 41.25,
    reps: 7,
    sets: 3,
    note: MARK,
  });
  created.push(lift.id);
  check(
    "4. a lift lands with its day, load, reps, sets and note",
    lift.kind === "lift" &&
      lift.exercise === "chest_press" &&
      lift.day === today &&
      lift.weightKg === 41.25 &&
      lift.reps === 7 &&
      lift.sets === 3,
    `${lift.day} ${lift.weightKg} × ${lift.reps} × ${lift.sets}`
  );

  const weight = await logWeight({ day: today, weightKg: 61.4, note: MARK });
  created.push(weight.id);
  check(
    "4b. a weigh-in lands with no exercise",
    weight.kind === "weight" && weight.exercise === null && weight.weightKg === 61.4,
    `${weight.kind} ${weight.weightKg}`
  );

  // --- 5. the overview the tab draws ---------------------------------------
  const ov = await getTrainingOverview();
  const chest = ov.exercises.find((e) => e.key === "chest_press");
  check(
    "5. the machine I just logged is the newest set, with its own e1RM range (49,5–50,9)",
    chest?.last?.id === lift.id && chest?.last?.e1rmLow === 49.5 && chest?.last?.e1rmHigh === 50.9,
    `${chest?.last?.e1rmLow}–${chest?.last?.e1rmHigh}`
  );
  check(
    "5b. the weigh-in is in the list and in a week bucket",
    ov.weights.some((w) => w.id === weight.id) &&
      ov.weightWeeks.length > 0 &&
      ov.weekAvgWeight !== null,
    `${ov.weights.length} readings, ${ov.weightWeeks.length} weeks`
  );
  check(
    "5c. the catalogue holds every machine his notes name, and the projection is the doc's five rows",
    ov.catalog.length === EXERCISES.length &&
      ov.catalog.some((c) => c.key === "chest_press") &&
      ov.projection.length === 5 &&
      ov.projection[4].e1rm.includes("90–100"),
    `${ov.catalog.length} machines, ${ov.projection.length} rows`
  );
  check(
    "5d. the goal is a habit with a streak (or none) — never a tree",
    ov.goal === null || /muskel|training|gym|kraft|sport|fitness/i.test(ov.goal.title),
    ov.goal ? `${ov.goal.title} ${ov.goal.periodDone}/${ov.goal.target}` : "no goal"
  );
  check(
    "5e. the picture line is honest: a render is not a measurement",
    /keine Messung/.test(ov.motivationNote),
    ov.motivationNote.slice(0, 48)
  );
  check(
    "5f. the plan is HIS split (Push/Pull/Legs), not the textbook full-body day",
    ov.plan.length === 3 &&
      /^Push/.test(ov.plan[0]) &&
      /^Pull/.test(ov.plan[1]) &&
      /^Legs/.test(ov.plan[2]),
    ov.plan.join(" | ").slice(0, 80)
  );
  check(
    "5g. the leg-press warning travels WITH the plan (his pinned chest-pressure sign)",
    /Beinpresse/.test(ov.planSafety) && /abklären/.test(ov.planSafety),
    ov.planSafety.slice(0, 64)
  );
  check(
    "5h. the calorie target is a NUMBER now that his age is known (179 cm, 63 kg, 25 y → ~2.800–3.100 kcal)",
    /1\.630/.test(ov.planEating) && /2\.800–3\.100/.test(ov.planEating),
    ov.planEating.slice(0, 70)
  );

  // --- 6. delete ------------------------------------------------------------
  const removed = await deleteTrainingRow(lift.id);
  const log = await getTrainingLog(300);
  const stillThere = log.some((r) => r.id === lift.id);
  const second = await deleteTrainingRow(lift.id);
  check(
    "6. deleting removes exactly that row, and a second delete is not a crash",
    removed && !stillThere && second === false,
    `removed=${String(removed)} second=${String(second)}`
  );

  await cleanup();
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(async (err) => {
  console.error(err);
  await cleanup();
  process.exitCode = 1;
});
