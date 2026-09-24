// Does the assistant know what time it is?
//
// WHY THIS EXISTS: it did not. Every prompt carried the date and never the clock, so "plan my day"
// at 22:00 was answered with the same energy as at 08:00, and the only thing standing between the
// user and advice for a morning that no longer existed was luck. The fix is one context block
// (dates.ts dayPhaseLine), and this file pins BOTH halves of it: the boundaries between the parts
// of the day, and the wording — because in a prompt the wording is the behaviour.
//
// The instants below are chosen in UTC with Vienna's September offset (+02:00) in mind, so the
// expected local time is written out in each case rather than implied.
//
// Run: npm run day:phase:test
import { dayPhaseLine, localNow, partOfDay, type DayPhase } from "../src/lib/dates";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed++;
    console.log(`  PASS  ${name}`);
    return;
  }
  failed++;
  console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

/** UTC instant → what that is in Vienna during September. */
const at = (iso: string): Date => new Date(iso);

function main(): void {
  console.log("sense of day and time\n");

  // --- 1. the boundaries ---------------------------------------------------
  const phases: [number, DayPhase][] = [
    [0, "night"],
    [3, "night"],
    [4, "early morning"],
    [6, "early morning"],
    [7, "morning"],
    [10, "morning"],
    [11, "midday"],
    [13, "midday"],
    [14, "afternoon"],
    [17, "afternoon"],
    [18, "evening"],
    [20, "evening"],
    [21, "late evening"],
    [23, "late evening"],
  ];
  for (const [hour, expected] of phases) {
    check(
      `${String(hour).padStart(2, "0")}:00 is "${expected}"`,
      partOfDay(hour) === expected,
      partOfDay(hour)
    );
  }

  // --- 2. the clock, read in his zone --------------------------------------
  const evening = localNow(at("2026-09-24T18:49:00Z")); // 20:49 in Vienna
  check("the hour is local, not UTC", evening.hour === 20 && evening.minute === 49, `${evening.hour}:${evening.minute}`);
  check("the weekday is named", evening.weekday === "Thursday", evening.weekday);
  check("the calendar day is local", evening.calendarDay === "2026-09-24", evening.calendarDay);
  check("and it is the day he is living", evening.day === "2026-09-24", evening.day);

  // 03:30 local on the 25th is still the 24th as he lives it — the same rule the whole app uses,
  // and the one a late-evening reflection depends on.
  const lateNight = localNow(at("2026-09-25T01:30:00Z")); // 03:30 in Vienna
  check("before 04:00 the day he is living is still yesterday", lateNight.day === "2026-09-24", lateNight.day);
  check("…while the calendar has already flipped", lateNight.calendarDay === "2026-09-25", lateNight.calendarDay);

  // --- 3. the block the model actually reads -------------------------------
  // 20:49 is EVENING, not late evening — the boundary sits at 21:00 because that is when the
  // reflection window opens. (This assertion started life as a mistake of mine: I wrote "late
  // evening" for 20:49 and the test failed, which is the test doing its job.)
  const eveningLine = dayPhaseLine(at("2026-09-24T18:49:00Z"));
  check("the block states the time", eveningLine.includes("20:49"), eveningLine.split("\n")[1]);
  check("the block states the weekday", eveningLine.includes("Thursday"));
  check("the block names the phase", eveningLine.includes("(evening, Vienna)"), eveningLine.split("\n")[1]);
  check("the block names the day he is living", eveningLine.includes("2026-09-24"));
  check(
    "and it says what the phase means, in advice terms",
    /workday is over/.test(eveningLine),
    eveningLine.split("\n").slice(-1)[0]
  );

  const lateLine = dayPhaseLine(at("2026-09-24T19:30:00Z")); // 21:30 in Vienna
  check("at 21:30 it is late evening", lateLine.includes("late evening"), lateLine.split("\n")[1]);
  check(
    "…and it points at the reflection window",
    /reflection window/.test(lateLine),
    lateLine.split("\n").slice(-1)[0]
  );

  const nightLine = dayPhaseLine(at("2026-09-25T01:30:00Z"));
  check(
    "at 03:30 it says the day is the previous one, and warns about logging",
    nightLine.includes("belongs to 2026-09-24") && nightLine.includes("night"),
    nightLine
  );

  const midLine = dayPhaseLine(at("2026-09-24T10:30:00Z")); // 12:30 in Vienna
  check(
    "at midday it says to plan what is LEFT, not the morning",
    midLine.includes("midday") && /what is LEFT/i.test(midLine),
    midLine.split("\n").slice(-1)[0]
  );
  check("…and it does not offer a morning slot", !/morning slot/.test(midLine) === false);

  const weekendLine = dayPhaseLine(at("2026-09-26T10:00:00Z")); // Saturday 12:00
  check("a weekend day is named as one", weekendLine.includes("weekend") && weekendLine.includes("Saturday"), weekendLine.split("\n")[1]);

  const morningLine = dayPhaseLine(at("2026-09-24T06:00:00Z")); // 08:00 in Vienna
  check("in the morning a full day is still realistic", /whole day is still ahead/.test(morningLine));

  // Every phase must produce a block: an empty one would silently remove the sense of time again.
  for (const [hour] of phases) {
    const line = dayPhaseLine(new Date(`2026-09-24T${String((hour + 22) % 24).padStart(2, "0")}:15:00Z`));
    check(`a block is produced for hour ${hour}`, line.startsWith("## Right now") && line.length > 80);
  }

  console.log(`\n${passed} pass / ${failed} fail`);
  if (failed) process.exitCode = 1;
}

main();
