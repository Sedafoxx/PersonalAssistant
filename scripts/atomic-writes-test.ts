// The writes that must not be half-done: a plan, an appointment, and a rule.
//
// Run: npm run atomic:test
//   (= node --env-file=.env.local --import tsx scripts/atomic-writes-test.ts)
//
// WHY EACH PART IS HERE, from the live record:
//   1. PLAN_DAY — on 2026-09-28 a plan was described to him while only part of it had been written.
//      Six requests in five minutes ("lost, probier nochmal", "plan meinen Tag mann was los") and
//      that evening: "Wir haben absolut nicht irgendwie meinen Tag geplant". The log shows three
//      honesty corrections before four writes finally landed. So: ONE call writes the whole day, the
//      result carries the day READ BACK, and a second call with the same blocks changes nothing.
//   2. CALENDAR — on 2026-09-29 his doctor's appointment had multiplied across Monday, Wednesday and
//      Thursday ("Bitte sag diese anderen Hausarzttermine ab ... weg aus meinem Kalender"). An
//      appointment that already exists must be recognised by its SUBJECT, not booked again.
//   3. STANDING INSTRUCTIONS — his rule of 2026-09-24 ("das Register ist die Source of Truth") was
//      stored as an ordinary fact and superseded two days later. A rule about how the assistant works
//      must be pinned by the SHAPE of its key, not by anyone remembering a flag.
//
// It writes marker todos and removes them again; nothing of his is touched.

import { randomUUID } from "node:crypto";
import { createServiceClient } from "../src/lib/supabase";
import { localDay, updateDayTask } from "../src/lib/day";
import { executeTool } from "../src/lib/claude-tools";
import { titlesLookSame, findExistingSameTitle, type CalEvent } from "../src/lib/calendar";
import { isStandingInstruction } from "../src/lib/memory";

const db = createServiceClient();
const marker = `atomic-${Date.now()}`;
// Every call this test makes is tagged, so the log IT writes can be removed again: his tool log is
// the record of what the APP did, and test rows in it are noise he would have to read past. (The
// first run left 12 `plan_day` rows in there — that is exactly the clutter this prevents.)
const turnIds: string[] = [];
const turn = (): string => {
  const id = randomUUID();
  turnIds.push(id);
  return id;
};

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

interface PlanResult {
  success?: boolean;
  created?: string[];
  moved?: string[];
  kept?: string[];
  failures?: { title: string; error: string }[];
  on_the_day?: { title: string; status: string }[];
}

async function onDay(title: string, day: string): Promise<{ id: string; status: string }[]> {
  const { data, error } = await db
    .from("items")
    .select("id,status")
    .eq("type", "todo")
    .eq("title", title)
    .eq("planned_for", day);
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; status: string }[];
}

function event(title: string, start: string | null): CalEvent {
  return {
    id: `e-${title}`,
    title,
    start,
    end: null,
    allDay: false,
    location: null,
    description: null,
    htmlLink: null,
  };
}

async function main(): Promise<void> {
  console.log("The writes that must not be half-done.");
  const today = localDay();

  // --- 1. plan_day: one call, whole day, read back --------------------------
  const blocks = [
    { title: `${marker} Frühstück`, time: "08:30" },
    { title: `${marker} Arbeit`, time: "09:00" },
    { title: `${marker} Abend-Reflexion`, time: "21:30" },
  ];
  const first = JSON.parse(
    await executeTool("plan_day", { day: today, blocks }, { turnId: turn() })
  ) as PlanResult;

  check(
    "1a. plan_day reports success and says what it created",
    first.success === true && (first.created ?? []).length >= 3,
    `created=${(first.created ?? []).length}, moved=${(first.moved ?? []).length}, kept=${(first.kept ?? []).length}`
  );
  check(
    "1b. the result contains the day READ BACK, including every block",
    blocks.every((b) => (first.on_the_day ?? []).some((r) => r.title === b.title)),
    `${(first.on_the_day ?? []).length} row(s) on the day`
  );
  const realRows = await onDay(blocks[0].title, today);
  check(
    "1c. and the rows are really in the table (the read-back is not a promise)",
    realRows.length === 1 && realRows[0].status === "active",
    `${realRows.length} row(s) in the database`
  );

  // The same call again: a re-plan must MOVE and REUSE, not duplicate.
  const second = JSON.parse(
    await executeTool("plan_day", { day: today, blocks }, { turnId: turn() })
  ) as PlanResult;
  const dupes = (
    await Promise.all(blocks.map((b) => onDay(b.title, today)))
  ).map((rows) => rows.length);
  check(
    "1d. planning the same day twice changes nothing (no duplicates)",
    dupes.every((n) => n === 1),
    `rows per block: ${dupes.join(", ")}`
  );
  check(
    "1e. the second call says 'kept', not 'created'",
    (second.kept ?? []).length >= 3 && (second.created ?? []).length === 0,
    `kept=${(second.kept ?? []).length}, created=${(second.created ?? []).length}`
  );

  // A block whose task is open on an EARLIER day: moved, not twinned.
  const carriedTitle = `${marker} carried block`;
  const earlier = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000)
    .toISOString()
    .slice(0, 10);
  const { data: carried } = await db
    .from("items")
    .insert({
      type: "todo",
      title: carriedTitle,
      planned_for: earlier,
      status: "active",
      priority: 3,
    })
    .select("id")
    .maybeSingle();
  const third = JSON.parse(
    await executeTool(
      "plan_day",
      { day: today, blocks: [{ title: carriedTitle, time: "10:00" }] },
      { turnId: turn() }
    )
  ) as PlanResult;
  const carriedRows = await onDay(carriedTitle, today);
  check(
    "1f. a block already open on an earlier day is MOVED here, not duplicated",
    third.moved?.includes(carriedTitle) === true &&
      carriedRows.length === 1 &&
      carriedRows[0].id === (carried as { id: string } | null)?.id,
    `moved=${JSON.stringify(third.moved ?? [])}`
  );

  // 1g: no blocks is a REFUSAL, not an empty success.
  const emptyCall = JSON.parse(
    await executeTool("plan_day", { blocks: [] }, { turnId: turn() })
  ) as PlanResult;
  check(
    "1g. plan_day refuses an empty block list instead of reporting success",
    emptyCall.success === false,
    emptyCall.failures?.length ? "failures reported" : "error reported"
  );

  // --- 2. the calendar's one-truth-one-row ----------------------------------
  check(
    "2a. the same appointment under different wording is recognised",
    titlesLookSame("Hausarzt anrufen", "Hausarzt-Termin") &&
      titlesLookSame("Hausarzt", "Beim Hausarzt anrufen") &&
      titlesLookSame("Zahnarzt Kontrolle", "zahnarzt kontrolle"),
    "this is the doctor's appointment that multiplied across three days"
  );
  check(
    "2b. genuinely different appointments are NOT conflated",
    !titlesLookSame("Hausarzt anrufen", "Dani mischen") &&
      !titlesLookSame("Zahnarzt Kontrolle", "Kilian Songs mischen") &&
      // A shared VERB is not a shared appointment: "mischen" appears in both, the subjects differ.
      !titlesLookSame("Dani mischen", "Kilian Songs mischen") &&
      !titlesLookSame("", "Irgendwas"),
    "matching on any shared word would block a legitimate second evening"
  );
  check(
    "2c. the matcher finds the existing event inside a list",
    findExistingSameTitle(
      [event("Dani mischen", "2026-09-29T11:00:00"), event("Hausarzt anrufen", "2026-09-30T09:00:00")],
      "Hausarzt-Termin"
    )?.id === "e-Hausarzt anrufen"
  );

  // --- 3. a standing instruction is recognisable by its key -----------------
  check(
    "3a. rule-shaped keys are recognised",
    isStandingInstruction("regel_vorrat_register") &&
      isStandingInstruction("standing_instruction_food") &&
      isStandingInstruction("kommunikationsstil") &&
      isStandingInstruction("preference_language")
  );
  check(
    "3b. ordinary facts are NOT turned into rules",
    !isStandingInstruction("wohnort") &&
      !isStandingInstruction("kichererbsen") &&
      !isStandingInstruction("bestes_gericht") &&
      !isStandingInstruction("vorrat_aktuell"),
    "a guess that pins the wrong fact would be worse than a missed pin"
  );

  // --- cleanup --------------------------------------------------------------
  await db.from("items").delete().like("title", `${marker}%`);
  if (turnIds.length) await db.from("tool_events").delete().in("turn_id", turnIds);
  console.log("\ncleanup: the marker todos and this run's log rows were removed");

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL ATOMIC-WRITE CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch(async (err) => {
  console.error("atomic-writes test crashed:", err);
  try {
    await db.from("items").delete().like("title", `${marker}%`);
    if (turnIds.length) await db.from("tool_events").delete().in("turn_id", turnIds);
  } catch {
    // best effort
  }
  process.exitCode = 1;
});
