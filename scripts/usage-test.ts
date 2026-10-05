// THE PHONE AS A WITNESS — the rules, tested.
//
// His words (2026-10-05): "in the first step i just want NOVA to see how i use my phone, like which apps i
// use when." That only works if the numbers are trustworthy in a specific, unglamorous way: a re-upload
// must not double-count, one broken row must not lose the other 200, and a day with no upload must never be
// reported as a day without phone use. Those three are what this file pins.
//
// Run: npm run usage:test  (= node --env-file=.env.local --import tsx scripts/usage-test.ts)

import { createServiceClient } from "../src/lib/supabase";
import { logicalDay } from "../src/lib/dates";
import {
  normaliseSession,
  summariseUsage,
  formatUsageSummary,
  formatDuration,
  recordUsageSessions,
  getUsageSummary,
  hourOfDay,
  MAX_SESSION_SECONDS,
  type UsageRow,
} from "../src/lib/usage";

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

const DAY = "2026-10-05";
/** +2h = Vienna in summer, the offset his phone reports and the one the fixtures use. */
const TZ = 120;
const row = (over: Partial<UsageRow>): UsageRow => ({
  package: "com.example.app",
  app_label: "Example",
  started_at: `${DAY}T10:00:00.000Z`,
  ended_at: `${DAY}T10:05:00.000Z`,
  duration_seconds: 300,
  tz_offset_minutes: TZ,
  day: DAY,
  ...over,
});

async function main(): Promise<void> {
  console.log("The phone, as a witness.\n");

  // ---- 1. normalising what the phone reports ------------------------------------
  const open = normaliseSession({ package: "com.x.y", started_at: `${DAY}T09:00:00.000Z` }, DAY);
  check(
    "1a. a session with no end is kept with no length (the app in the foreground right now)",
    open !== null && open.ended_at === null && open.duration_seconds === 0,
    JSON.stringify(open && { end: open.ended_at, sec: open.duration_seconds })
  );

  const long = normaliseSession(
    { package: "com.x.y", started_at: `${DAY}T00:00:00.000Z`, ended_at: `${DAY}T23:00:00.000Z` },
    DAY
  );
  check(
    "1b. an implausible span is capped rather than claiming his whole day",
    long?.duration_seconds === MAX_SESSION_SECONDS,
    `${long?.duration_seconds}s`
  );

  check(
    "1c. a row without a package or a usable start is dropped, and says so by being null",
    normaliseSession({ package: "  ", started_at: `${DAY}T09:00:00.000Z` }, DAY) === null &&
      normaliseSession({ package: "com.x.y", started_at: "not a date" }, DAY) === null
  );

  const noLabel = normaliseSession({ package: "com.instagram.android", started_at: `${DAY}T09:00:00.000Z` }, DAY);
  check(
    "1d. a missing label is allowed (the package is the identity, the label is display)",
    noLabel?.app_label === null && noLabel?.package === "com.instagram.android"
  );

  // ---- 2. the summary -----------------------------------------------------------
  const summary = summariseUsage(
    [
      row({ package: "com.instagram.android", app_label: "Instagram", duration_seconds: 600, started_at: `${DAY}T07:00:00.000Z` }),
      row({ package: "com.instagram.android", app_label: "Instagram", duration_seconds: 300, started_at: `${DAY}T07:30:00.000Z` }),
      row({ package: "at.example.news", app_label: null, duration_seconds: 1800, started_at: `${DAY}T21:00:00.000Z` }),
    ],
    DAY
  );
  const insta = summary.apps.find((a) => a.package === "com.instagram.android");
  check(
    "2a. apps are ranked by time, and two sessions of one app add up",
    summary.apps[0].label === "News" && insta?.seconds === 900 && insta.sessions === 2,
    summary.apps.map((a) => `${a.label}=${a.seconds}`).join(" ")
  );
  check(
    "2b. total is the sum of foreground time",
    summary.totalSeconds === 2700 && formatDuration(summary.totalSeconds) === "45 min",
    formatDuration(summary.totalSeconds)
  );
  check(
    "2c. the hours are HIS hours (21:00Z with a +2h phone offset is 23:00 at home)",
    summary.busiestHour === 23 && summary.byHour[23] === 1800,
    `busiest=${summary.busiestHour}`
  );
  // A TIE IS POSSIBLE, so the rule is stated rather than left to the sort: the earlier hour is reported.
  // (The first version of this test fixture tied at 900s and the check failed — the fixture was wrong, and
  // the fact that it was ambiguous is exactly why the behaviour is now pinned.)
  const tie = summariseUsage(
    [
      row({ package: "a.a", app_label: "A", duration_seconds: 300, started_at: `${DAY}T07:00:00.000Z` }),
      row({ package: "b.b", app_label: "B", duration_seconds: 300, started_at: `${DAY}T21:00:00.000Z` }),
    ],
    DAY
  );
  check(
    "2g. on a tie the EARLIER hour is reported, and both hours keep their own time",
    tie.busiestHour === 9 && tie.byHour[9] === 300 && tie.byHour[23] === 300,
    `busiest=${tie.busiestHour}`
  );
  check(
    "2e. every second lands in exactly one hour bucket — nothing lost, nothing invented",
    summary.byHour.reduce((a, b) => a + b, 0) === summary.totalSeconds,
    `${summary.byHour.reduce((a, b) => a + b, 0)} vs ${summary.totalSeconds}`
  );
  check(
    "2f. without an offset from the phone it falls back to the configured zone, not the server's clock",
    hourOfDay(Date.parse(`${DAY}T21:00:00.000Z`), 120) === 23 &&
      hourOfDay(Date.parse(`${DAY}T21:00:00.000Z`), null, "UTC") === 21 &&
      hourOfDay(Date.parse(`${DAY}T21:00:00.000Z`), null, "not/a/zone") === null,
    `offset=23, UTC=21, garbage=null`
  );
  check(
    "2d. a package with no label still gets a readable name",
    summary.apps.some((a) => a.label === "News"),
    summary.apps.map((a) => a.label).join(", ")
  );

  // Both shapes were seen in his first real data: one package named twice (an early upload with no label,
  // a later one with it), and two different system packages both reading "Android" in the same summary.
  const renamed = summariseUsage(
    [
      row({ package: "com.x.y", app_label: null, started_at: `${DAY}T08:00:00.000Z`, duration_seconds: 60 }),
      row({ package: "com.x.y", app_label: "Real Name", started_at: `${DAY}T09:00:00.000Z`, duration_seconds: 60 }),
    ],
    DAY
  );
  check(
    "2h. the NEWEST label the phone gave wins for that package",
    renamed.apps.find((a) => a.package === "com.x.y")?.label === "Real Name",
    renamed.apps.find((a) => a.package === "com.x.y")?.label ?? "none"
  );

  const clash = summariseUsage(
    [
      row({ package: "com.a.settings", app_label: "Android", started_at: `${DAY}T08:00:00.000Z`, duration_seconds: 60 }),
      row({ package: "com.b.systemui", app_label: "Android", started_at: `${DAY}T09:00:00.000Z`, duration_seconds: 60 }),
    ],
    DAY
  );
  check(
    "2i. two apps wearing one name are told apart, so the list is not two identical rows",
    clash.apps.length === 2 &&
      new Set(clash.apps.map((a) => a.label)).size === 2 &&
      clash.apps.every((a) => a.label.startsWith("Android (")),
    clash.apps.map((a) => a.label).join(" | ")
  );

  // ---- 3. the honest sentence ---------------------------------------------------
  const empty = formatUsageSummary(summariseUsage([], DAY));
  check(
    "3. a day with no upload is NOT reported as a day without phone use",
    empty.includes("No phone usage recorded") && !empty.includes("0 min"),
    empty
  );

  // THE SENTENCE HAS TO SAY WHAT IT COVERS. The first real summary read "25 min of screen time" for a day
  // the app had only been watching for an hour, which was true and misleading at once.
  const sentence = formatUsageSummary(summary);
  check(
    "3b. the summary names the window it was recorded over",
    sentence.includes("recorded from") && sentence.includes("to"),
    sentence.slice(0, 120)
  );

  // ---- 4. the write path, against the live database -----------------------------
  const pkg = `test.usage.${Date.now()}`;
  const day = logicalDay();
  const db = createServiceClient();
  try {
    const first = await recordUsageSessions(
      [
        { package: pkg, app_label: "Usage Test", started_at: `${day}T08:00:00.000Z`, duration_seconds: 120 },
        { package: pkg, app_label: "Usage Test", started_at: `${day}T08:10:00.000Z`, duration_seconds: 60 },
        { package: "", started_at: `${day}T08:20:00.000Z` },
      ],
      { day }
    );
    check(
      "4a. it stores what it can and reports what it dropped",
      first.stored === 2 && first.dropped === 1,
      first.note
    );

    const again = await recordUsageSessions(
      [{ package: pkg, app_label: "Usage Test", started_at: `${day}T08:00:00.000Z`, duration_seconds: 120 }],
      { day }
    );
    check(
      "4b. re-uploading the same session changes NOTHING (the phone may not know what arrived)",
      again.stored === 0,
      again.note
    );

    const read = await getUsageSummary(day);
    const mine = read.apps.find((a) => a.package === pkg);
    check(
      "4c. it reads back through the summary with the right total",
      mine?.seconds === 180 && mine.sessions === 2,
      `seconds=${mine?.seconds}, sessions=${mine?.sessions}`
    );
  } finally {
    await db.from("app_usage_sessions").delete().eq("package", pkg);
    const { data: left } = await db.from("app_usage_sessions").select("id").eq("package", pkg);
    check("4d. cleanup: the test package is gone", (left ?? []).length === 0);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error("usage-test crashed:", err);
  process.exit(1);
});
