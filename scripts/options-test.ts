// EVENT OPTIONS — his "Event-Tab" note (2026-10-10), pinned.
//
// The properties that must not drift, and each is one of his sentences:
//   * an option is a POSSIBILITY: not a todo, not a goal, not a booking;
//   * re-sending the same poster is ONE row, not a twin (the "same poster twice" case);
//   * an option whose day has passed is not offered as if it were still coming;
//   * the day planner's line reads like something he could say out loud.
//
// Run: npm run options:test

import { createServiceClient } from "../src/lib/supabase";
import {
  createOption,
  deleteOption,
  groupOptionsByDay,
  isOpenOption,
  listOptionsForDay,
  optionLine,
  optionTimeLabel,
  parseKind,
  parseStatus,
  sortOptions,
  updateOption,
  type EventOption,
} from "../src/lib/options";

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

const marker = `evalopt-${Date.now().toString().slice(-6)}`;
const db = createServiceClient();

/** A whole EventOption from the few fields a case cares about. */
function mk(over: Partial<EventOption>): EventOption {
  return {
    id: over.id ?? Math.random().toString(36).slice(2),
    title: over.title ?? "Event",
    day: over.day ?? "2026-10-11",
    start_time: over.start_time ?? null,
    end_time: over.end_time ?? null,
    location: over.location ?? null,
    kind: over.kind ?? "other",
    note: over.note ?? null,
    source: "test",
    status: over.status ?? "idea",
    created_at: over.created_at ?? new Date().toISOString(),
    updated_at: over.updated_at ?? new Date().toISOString(),
  };
}

async function main(): Promise<void> {
  console.log("Event options: possibilities, not tasks.\n");

  // --- pure -----------------------------------------------------------------

  check(
    "1. an unknown kind or status falls back instead of throwing",
    parseKind("nonsense") === "other" && parseStatus(undefined) === "idea" && parseKind("concert") === "concert",
    `${parseKind("nonsense")} / ${parseStatus(undefined)}`
  );

  check(
    "2. the time label reads the way a person writes it",
    optionTimeLabel({ start_time: "19:30:00", end_time: "22:00:00" }) === "19:30–22:00" &&
      optionTimeLabel({ start_time: "19:30" }) === "19:30" &&
      optionTimeLabel({ start_time: null }) === "",
    optionTimeLabel({ start_time: "19:30:00", end_time: "22:00:00" })
  );

  const sorted = sortOptions([
    mk({ title: "Zeltfest", day: "2026-10-12", start_time: "18:00" }),
    mk({ title: "Flohmarkt", day: "2026-10-11", start_time: "09:00" }),
    mk({ title: "Abendvortrag", day: "2026-10-11", start_time: "19:00" }),
    mk({ title: "Ganztags", day: "2026-10-11", start_time: null }),
  ]);
  check(
    "3. sorted by day, then time, and an untimed option last within its day",
    sorted.map((o) => o.title).join(" | ") === "Flohmarkt | Abendvortrag | Ganztags | Zeltfest",
    sorted.map((o) => o.title).join(" | ")
  );

  check(
    "4. an option is OPEN only while its day is today-or-later and it is not skipped/attended",
    isOpenOption({ day: "2026-10-11", status: "idea" }, "2026-10-11") === true &&
      isOpenOption({ day: "2026-10-10", status: "idea" }, "2026-10-11") === false &&
      isOpenOption({ day: "2026-10-11", status: "skipped" }, "2026-10-11") === false &&
      isOpenOption({ day: "2026-10-11", status: "planned" }, "2026-10-11") === true
  );

  const groups = groupOptionsByDay([
    mk({ title: "A", day: "2026-10-12" }),
    mk({ title: "B", day: "2026-10-11" }),
    mk({ title: "C", day: "2026-10-11" }),
  ]);
  check(
    "5. grouped into day buckets, in day order",
    groups.length === 2 && groups[0].day === "2026-10-11" && groups[0].options.length === 2
  );

  const line = optionLine(
    mk({ title: "Flohmarkt", day: "2026-10-12", start_time: "09:00", location: "Karlsplatz", kind: "market" }),
    "2026-10-11"
  );
  check(
    "6. the planner's line names time, place, kind and (only for a later day) the day",
    /Flohmarkt/.test(line) && /09:00/.test(line) && /Karlsplatz/.test(line) && /market/.test(line) && /2026-10-12/.test(line),
    line
  );

  // --- database -------------------------------------------------------------

  const created = await createOption({
    title: `${marker} Flohmarkt`,
    day: "2027-03-06",
    start_time: "09:00",
    location: "Karlsplatz",
    kind: "market",
  });
  check("7. an option is stored and read back for its day", created.id !== "" && created.kind === "market");

  const sameDay = await listOptionsForDay("2027-03-06");
  check(
    "8. it is found by DAY, and it is NOT a task — no items row carries that title",
    sameDay.some((o) => o.id === created.id) &&
      (await db.from("items").select("id").ilike("title", `%${marker}%`)).data?.length === 0,
    `${sameDay.length} option(s) on the day`
  );

  // The poster sent twice: the second send may carry better detail, and must UPDATE the one row.
  const again = await createOption({
    title: `${marker} Flohmarkt`,
    day: "2027-03-06",
    start_time: "10:00",
    kind: "market",
  });
  const rows = await listOptionsForDay("2027-03-06");
  check(
    "9. sending the same title for the same day UPDATES the one row (no twin)",
    rows.filter((o) => o.title === `${marker} Flohmarkt`).length === 1 && again.id === created.id,
    `${rows.filter((o) => o.title === `${marker} Flohmarkt`).length} row(s)`
  );

  const planned = await updateOption(created.id, { status: "planned" });
  check("10. he can take it up (status changes) without it becoming a booking", planned.status === "planned");

  await deleteOption(created.id);
  const after = await listOptionsForDay("2027-03-06");
  check("11. it can be removed", after.every((o) => o.id !== created.id));

  // Clean up anything a failed run left behind.
  await db.from("event_options").delete().ilike("title", `%${marker}%`);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

main().catch(async (err) => {
  console.error(err);
  await db.from("event_options").delete().ilike("title", `%${marker}%`);
  process.exitCode = 1;
});
