// The alarm on the backup: does it judge correctly, and does it actually answer?
//
// Run: npm run backup:alarm:test
//   (= node --env-file=.env.local --import tsx scripts/backup-alarm-test.ts)
//
// HIS FIRST REQUEST IN THIS PROJECT: "can we do a regular data base back up or sth?"
//
// The chain (Vercel cron → Supabase Storage, restore tested in db-backup-test.ts) works. What was
// missing is the ability to notice it STOPPING: a scheduled job that dies quietly leaves a chain of
// alarms going off in nobody's head, and the failure surfaces on the day the data is needed.
//
// The threshold logic is pure and checked here in both directions. The live read is reported as a
// NOTE rather than a PASS/FAIL: whether the bucket is stale is a fact about the world, not about the
// code, and a red test suite is the wrong way to find out that a backup is missing — that is what
// the cron's push is for.

import { backupIsStale, checkBackupHealth, stampFromName } from "../src/lib/backup-health";
import { readFileSync } from "node:fs";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

function note(name: string, detail = ""): void {
  console.log(`NOTE  ${name}${detail ? `\n      ${detail}` : ""}`);
}

async function main(): Promise<void> {
  console.log("The backup alarm.");

  // --- 1. the threshold, in both directions ---------------------------------
  const now = new Date("2026-09-27T21:00:00Z");
  check(
    "1a. a snapshot from 20 hours ago is fine",
    backupIsStale("2026-09-27T01:00:00Z", now, 30) === false
  );
  check(
    "1b. a snapshot from 31 hours ago is NOT fine (yesterday's and today's run both failed)",
    backupIsStale("2026-09-26T14:00:00.000Z", now, 30) === true
  );
  check(
    "1c. no snapshot at all is not fine",
    backupIsStale(null, now, 30) === true && backupIsStale("", now, 30) === true
  );
  check(
    "1d. an unparseable timestamp is treated as missing, not as fresh",
    backupIsStale("not-a-date", now, 30) === true,
    "the cautious direction: an unknown age must never read as 'just ran'"
  );

  // --- 2. reading the timestamp out of the object name ----------------------
  const name = "2026-09-26T20-00-04-123Z.json.gz";
  check(
    "2a. the object name carries the time the snapshot was taken",
    stampFromName(name) === "2026-09-26T20:00:04.000Z",
    `${name} → ${stampFromName(name) ?? "(unparsed)"}`
  );
  check(
    "2b. a foreign object is not mistaken for a snapshot",
    stampFromName("README.txt") === null && stampFromName("daily-notes") === null
  );

  // --- 3. the cron exists, and runs AFTER the backup ------------------------
  try {
    const raw = readFileSync(new URL("../vercel.json", import.meta.url), "utf8");
    const crons = (JSON.parse(raw) as { crons?: { path: string; schedule: string }[] }).crons ?? [];
    const backup = crons.find((c) => c.path === "/api/backup");
    const alarm = crons.find((c) => c.path === "/api/notifications/send/backup-check");
    check(
      "3. the alarm is scheduled an hour after the backup it watches",
      backup?.schedule === "0 3 * * *" && alarm?.schedule === "0 4 * * *",
      `backup=${backup?.schedule ?? "(missing)"}, alarm=${alarm?.schedule ?? "(missing)"}`
    );
  } catch (err) {
    check("3. vercel.json", false, err instanceof Error ? err.message : String(err));
  }

  // --- 4. the live read, reported rather than asserted ----------------------
  const health = await checkBackupHealth(30);
  check(
    "4. the check ANSWERS (ok true or false, with a reason whenever it is not ok)",
    typeof health.ok === "boolean" &&
      typeof health.count === "number" &&
      (health.ok || !!health.reason),
    health.ok
      ? `healthy: ${health.count} snapshot(s), newest ${health.ageHours}h old`
      : `NOT healthy — ${health.reason}`
  );
  if (!health.ok) {
    note(
      "4b. the backup looks stale right now — this is what the 21:00 cron will push about",
      health.reason ?? "(no reason given)"
    );
  }

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL BACKUP-ALARM CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  // exitCode, not exit(): this test has just made a network call, and process.exit() while a socket
  // handle is closing aborts the process on Windows ("Assertion failed: !(handle->flags &
  // UV_HANDLE_CLOSING)") — which the runner correctly reads as a failure even though every check
  // passed. Letting Node drain and exit on its own reports the same thing without the race.
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("backup alarm test crashed:", err);
  process.exitCode = 1;
});
