// THE STATS WINDOW (2026-12-06) — the bug he reported, the rework he asked for, and the correction he made to it.
//
// His words, in two rounds:
//   "the On Track and Quiet rectangles are out of bound. and also there are so many random stats. i think a rework is
//    long overdue. look at the current state of this app and rework a more suitable stat window."
//   "look at gesundheit 5/7 days etc like the stats of this week. this is obviously wrong... and maybe just do
//    qualitative instead of quantitative because not everything can be measured in x/7. it is more of a feeling and
//    how i report."
//
// So this file guards three failures, in the order they bit:
//   1. THE MEASURE WAS WRONG. "Gesundheit 5/7" counted one goal out of eight because the department map matched exact
//      goal titles from an older set — the gym week (3/3) was not in it. The department figure is gone; the goal that
//      went quiet is still named, because that one is actionable.
//   2. THE TAB WAS FOSSILS. `journal_entries` (the five XP bars) last written 2026-09-06; `app_usage` (the phone
//      card) written by a discontinued app and not even resolvable here; three cards about the same day.
//   3. THE WORDS MUST BE HIS. The week is described by his reflections, quoted, with a guard against the duplicate
//      text that the evening form carried across days on 2026-12-02 and 2026-12-04.

import { readFileSync } from "node:fs";
import { recentReflectionWords } from "../src/lib/week-words";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const read = (p: string): string => readFileSync(p, "utf8");

/**
 * The CODE, not the prose. Several of these checks forbid a string ("Life stats", `w-40`) that the comments of the
 * rework legitimately NAME while explaining why it went — so a check against the raw file would fail on its own
 * documentation. Comments are stripped first; what remains is what renders.
 */
function code(src: string): string {
  return src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

async function main(): Promise<void> {
  console.log("The Stats window: the week in his words, and no number that cannot move.");
  const verdict = code(read("src/components/stats/LifeVerdict.tsx"));
  const panel = code(read("src/components/stats/StatsPanel.tsx"));
  const route = code(read("src/app/api/stats/overview/route.ts"));
  const notes = code(read("src/lib/stats-notes.ts"));

  // --- 1. THE MEASURE HE REJECTED IS GONE, AND HIS WORDS ARE THE SECTION ---------------------------
  check(
    "1a. no department carries an 'x/7 days' figure any more (the number that was obviously wrong)",
    !/\/7 days/.test(verdict) && !/kpis\.dimensions\.map/.test(verdict),
    (verdict.match(/\/7 days/g) ?? []).length ? "STILL THERE" : "gone"
  );
  check(
    "1b. the week is QUOTED from his reflections, newest first",
    /weekWords/.test(verdict) && /w\.wentWell/.test(verdict) && /quotes\.map/.test(verdict),
    "his sentences, not an average"
  );
  check(
    "1c. the promise he made is named as a VORSATZ, not folded into a score",
    /uppercase text-\[10px\] tracking-wide mr-1\.5">Vorsatz</.test(verdict) && /intention\?\.improve/.test(verdict),
    "the improve line stays his"
  );
  check(
    "1d. the ONE number that survived names a GOAL and is actionable",
    /worst\.title/.test(verdict) && /still geblieben/.test(verdict),
    "quiet goal, named"
  );
  check(
    "1e. no fixed pixel widths anywhere in the card (the original overflow, as a ratchet)",
    !/w-(?:40|44|20)\b/.test(verdict),
    "labels size themselves"
  );

  // --- 2. THE FOSSILS ARE GONE --------------------------------------------------------------------
  check(
    "2a. the five XP 'Life stats' bars are gone (their source, journal_entries, last moved on 2026-09-06)",
    !/Life stats/.test(panel) && !/STAT_KEYS/.test(panel) && !/statTotals/.test(panel),
    "no dead category chart"
  );
  check(
    "2b. the phone card is gone, and its dead query with it",
    !/Phone/.test(panel) && !/usage/.test(panel) && !/getUsageSummary/.test(route),
    "app_usage is written by the discontinued Android app"
  );
  check(
    "2c. the three cards about the SAME day are gone (Today at a glance / Today's wins / Moved forward today)",
    !/Today at a glance/.test(panel) && !/Today's wins/.test(panel) && !/Moved forward today/.test(panel),
    "one day, one card"
  );
  check(
    "2d. the XP/level/coin strip is gone from this tab (coins have their own tab; XP came from the dead journal)",
    !/xpForNextLevel/.test(panel) && !/Lv \{/.test(panel),
    "the scoreboard is not a life readout"
  );

  // --- 3. WHAT ANSWERS HIS THREE QUESTIONS ----------------------------------------------------------
  check(
    "3a. every streak is on the tab now, with the week it is in",
    /title="Streaks"/.test(panel) && /diese Woche \$\{Math\.min\(periodDone, target\)\}\/\$\{target\}/.test(panel),
    "the eight habits used to be one tap deep inside the editor"
  );
  check(
    "3b. a streak says its UNIT (Tage / Wochen / Monate), not a bare number",
    /function streakWords/.test(panel) && /streak === 1 \? "Woche" : "Wochen"/.test(panel),
    "3 Wochen ≠ 3 Tage"
  );
  check(
    "3c. what he ACTUALLY DID is on the tab: the ledger's notes, day by day",
    /title="Notiert"/.test(panel) && /data\.ledgerNotes\.map/.test(panel) && /recentLedgerNotes/.test(route),
    "the gym session with its sets — the card the tab was missing"
  );
  check(
    "3d. the ledger read is bounded (window + cap) and keyed by (day, goal), so one day is not one thing",
    /limit = 8, days = 45/.test(notes) && /`\$\{r\.day\}\|\$\{r\.goal_id\}`/.test(notes),
    "no 1000-row cap surprise, no duplicate day"
  );
  check(
    "3e. the tab still scrolls on a phone (the container owns its overflow)",
    /h-full overflow-y-auto overscroll-contain/.test(panel),
    "same rule as the Routine fix"
  );
  check(
    "3f. the week's words are read from the reflections and wired into the payload",
    /recentReflectionWords/.test(route) && /weekWords/.test(route) && /weekWords=\{data\.weekWords\}/.test(panel),
    "route → panel → card"
  );

  // --- 4. THE WORDS, FROM HIS REAL DATA ---------------------------------------------------------
  // Not a fixture: this reads what he actually wrote. Two things have to hold or the card would lie.
  const words = await recentReflectionWords().catch(() => []);
  check(
    "4a. his reflections from the last 7 days come back (with the day they belong to)",
    words.length > 0 && words.every((w) => /^\d{4}-\d{2}-\d{2}$/.test(w.day)),
    words.map((w) => w.day).join(", ") || "NOTHING (no completed reflection in the window)"
  );
  const dupe = words.some((w, i) => i > 0 && w.wentWell != null && w.wentWell === words[i - 1].wentWell);
  check(
    "4b. a sentence carried over from the previous day is NOT quoted twice",
    !dupe,
    dupe ? "a duplicate slipped through" : "the 12-02/12-04 carry-over is suppressed"
  );
  check(
    "4c. it is his words, not a template: at least one quote is longer than a label",
    words.some((w) => (w.wentWell ?? "").length > 40),
    words[0]?.wentWell?.slice(0, 60) ?? "none"
  );

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL STATS-WINDOW CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  // exitCode, NOT process.exit(): this file opens a database connection, and hard-exiting while the socket is still
  // open made Windows kill the process with STATUS_STACK_BUFFER_OVERRUN (-1073740791) — a green test reported as a
  // red one by the cheap tier. Letting the loop drain gives the real status.
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
