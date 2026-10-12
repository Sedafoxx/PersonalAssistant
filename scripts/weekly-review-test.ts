// THE WEEKLY REVIEW, pinned — the pillar that was missing (his ask of 2026-10-12: organise me, my thoughts,
// and "help me develop as a human being … also serve as a therapist sometimes").
//
// The properties that must not drift, each one a thing that would ruin it:
//   * it is assembled from HIS words, so his sentences must arrive verbatim in the material;
//   * an empty week is NOT invented — no model call, an honest sentence instead;
//   * it never becomes a task list, and it never diagnoses.
//
// Read-only: it writes nothing. The one model call is behind --live.
//
// Run: npm run weekly:test            # material + rules, no model call
//      npm run weekly:test -- --live  # also generates a real review

import { gatherWeek, hasMaterial, REVIEW_SYSTEM, weekPrompt, weeklyReview } from "../src/lib/weekly-review";
import { logicalDay } from "../src/lib/dates";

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

async function main(): Promise<void> {
  console.log("Weekly review: his own week, his own words.\n");

  // --- 1. the window --------------------------------------------------------
  const week = await gatherWeek(7);
  check(
    "1. the window is well formed (from ≤ to, at least two days)",
    week.from <= week.to && week.days >= 2 && week.from.length === 10,
    `${week.from} → ${week.to} (${week.days} days)`
  );
  console.log(
    `  material: ${week.intentions.length} intention(s), ${week.reflections.length} reflection(s), ` +
      `${week.habits.length} streak(s), ${week.done.length} done, ${week.dropped.length} let go`
  );

  // --- 2. HIS SENTENCES ARRIVE VERBATIM -------------------------------------
  const prompt = weekPrompt(week);
  const spoken = [
    ...week.intentions.map((i) => i.impact),
    ...week.intentions.map((i) => i.focus),
    ...week.reflections.map((r) => r.went_well),
    ...week.reflections.map((r) => r.impact_check),
  ].filter((x): x is string => !!x && x.trim().length > 0);
  check(
    "2. his own sentences reach the material, word for word",
    spoken.every((sentence) => prompt.includes(sentence.trim())),
    spoken.length === 0 ? "nothing recorded this week — nothing to assert" : `${spoken.length} sentence(s)`
  );

  // --- 3. AN EMPTY WEEK IS NOT INVENTED -------------------------------------
  const empty = await gatherWeek(7, "2001-01-01");
  check(
    "3. a week with nothing recorded reports NO material",
    !hasMaterial(empty) && empty.intentions.length === 0 && empty.habits.length === 0,
    `${empty.from} → ${empty.to}: ${empty.intentions.length} intention(s), ${empty.habits.length} streak(s)`
  );
  check(
    "4. and its material says so, instead of inviting invented patterns",
    /NICHTS aufgezeichnet/.test(weekPrompt(empty))
  );
  const emptyReview = await weeklyReview(7, "2001-01-01");
  check(
    "5. the review for an empty week is honest AND makes no model call",
    emptyReview.hadMaterial === false && /nichts aufgezeichnet/.test(emptyReview.text),
    emptyReview.text.slice(0, 90)
  );

  // --- 6. the two failure modes are forbidden, not merely unwritten ---------
  check(
    "6. the rules forbid a task list and a diagnosis",
    /KEINE Aufgabenliste/.test(REVIEW_SYSTEM) &&
      /KEINE Diagnose/.test(REVIEW_SYSTEM) &&
      /stop summarising me/.test(REVIEW_SYSTEM),
    "task list, diagnosis, and 'not a summary' are all stated"
  );
  check(
    "7. and the review is bounded (it is not a report)",
    /h[öo]chstens 250 W[öo]rter/.test(REVIEW_SYSTEM) && /H[ÖO]CHSTENS eine Frage/.test(REVIEW_SYSTEM)
  );

  // --- 8. the real thing (opt-in) -------------------------------------------
  if (!process.argv.includes("--live")) {
    console.log("SKIP  8. live review (pass --live to generate one)");
  } else if (!hasMaterial(week)) {
    console.log("SKIP  8. live review — nothing recorded in the last 7 days");
  } else {
    const started = Date.now();
    const review = await weeklyReview(7);
    const words = review.text.split(/\s+/).length;
    check(
      "8. live: a review comes back, short and without a task list",
      review.text.length > 80 && words <= 400 && !/^\s*-\s*\[ \]/m.test(review.text),
      `${words} words in ${Date.now() - started}ms`
    );
    console.log(`\n----- the review -----\n${review.text}\n----------------------`);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

void main();
