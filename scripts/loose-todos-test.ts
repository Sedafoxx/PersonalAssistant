// THE SOMEDAY LIST IS IN THE CONTEXT NOW (2026-12-23) — pinned.
//
// Run: node --env-file=.env.local --import tsx scripts/loose-todos-test.ts
//
// WHY: his words — "i feel like there are so many artefacts that nova is not actively cleaning up". Measured
// that day: 37 active todos, 30 of them with NO day and NO week bucket — the oldest 179 days, two of them eval
// leftovers ("WEEK-TEST todo"), months of "someday" items. None of them reached the model at all: today's
// plan, this week, leftovers (yesterday's plan) and due were the only todo lanes buildAssistantContext read.
// So they were invisible to Nova and immortal in the database.
//
// AND THE SECOND MEASUREMENT, ONE HOUR LATER: of those 30, EIGHT had a due_date or a reminder time — a
// dentist's appointment in January is not neglect, it is a date. So "Ohne Tag" means UNDATED now, and a
// dated-but-not-planned todo gets its own block with the date it already has.
//
// WHAT IS ASSERTED:
//   1. An undated dayless todo is listed in "## Ohne Tag", with its age, oldest first.
//   2. A todo ON today is NOT in that list (it is in Today's plan) — the block is the someday list, nothing else.
//   3. The list is capped at 12 and says how many more there are (the context has a budget).
//   4. A todo WITH a due date is not called "someday": it is in "## Mit Datum, aber auf keinem Tag", with the date.
//   5. No test artefact (WEEK-TEST / Eval-) sits active in the someday list — the leak the week-test had.
//   6. The list stays under LOOSE_CEILING — the ratchet that makes the conversation happen.
//
// The test plants its own rows and deletes them afterwards.

import { createServiceClient } from "../src/lib/supabase";
import { buildAssistantContext } from "../src/lib/coach";
import { logicalDay, dueDay } from "../src/lib/dates";

const db = createServiceClient();
const unique = `loose-${Date.now()}`;
const OLD_TITLE = `Eval-Loose ${unique} alte Sache ohne Tag`;
const TODAY_TITLE = `Eval-Loose ${unique} heute`;
const DATED_TITLE = `Eval-Loose ${unique} mit Termin`;
const LATER_TITLE = `Eval-Loose ${unique} im naechsten Monat`;

/**
 * The ceiling on the undated someday list (2026-12-23). Counted WITHOUT the items that belong to an open
 * commitment (their ledger has its own lifeline — 7 of the 21 were exactly that). Measured that day: 14.
 * Like PINNED_CEILING in memory-hygiene-test: the number is not the goal, the failure is — a list that grows
 * past this without a decision being made is the mess coming back.
 */
const LOOSE_CEILING = 20;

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
  } catch {
    // best-effort
  }
}

function blockOf(ctx: string, heading: string): string {
  const start = ctx.indexOf(heading);
  if (start === -1) return "";
  const next = ctx.indexOf("\n## ", start + 3);
  return ctx.slice(start, next === -1 ? undefined : next);
}

async function main(): Promise<void> {
  await cleanup();
  const old = new Date(Date.now() - 400 * 864e5).toISOString();
  const { error: e1 } = await db.from("items").insert({
    type: "todo",
    title: OLD_TITLE,
    status: "active",
    priority: 3,
    required: true,
    created_at: old,
    updated_at: old,
  });
  if (e1) throw new Error(e1.message);
  const { error: e2 } = await db.from("items").insert({
    type: "todo",
    title: TODAY_TITLE,
    status: "active",
    priority: 2,
    required: true,
    planned_for: logicalDay(),
  });
  if (e2) throw new Error(e2.message);
  const dueAt = new Date(Date.now() + 20 * 864e5).toISOString();
  const { error: e3 } = await db.from("items").insert({
    type: "todo",
    title: DATED_TITLE,
    status: "active",
    priority: 3,
    required: true,
    due_date: dueAt,
  });
  if (e3) throw new Error(e3.message);
  // A bucket in the FUTURE is not "someday" either (2026-12-25). readUnscheduled only knew day and week, so a
  // todo filed under planned_month "2027-01" (Nova, from his 2027 goals) fell into the someday list AND counted
  // against the ceiling below.
  const nextMonth = (() => {
    const [y, m] = logicalDay().slice(0, 7).split("-").map(Number);
    const d = new Date(Date.UTC(y, m, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  })();
  const { error: e4 } = await db.from("items").insert({
    type: "todo",
    title: LATER_TITLE,
    status: "active",
    priority: 3,
    required: true,
    planned_month: nextMonth,
  });
  if (e4) throw new Error(e4.message);

  const ctx = await buildAssistantContext({ intent: "was liegt bei meinen todos noch so rum" });
  const block = blockOf(ctx, "## Ohne Tag");

  check("1a. the block exists and opens with the count", /^## Ohne Tag [^\n]*insgesamt/.test(block), block.split("\n")[0] ?? "(missing)");
  check(
    "1b. the 400-day-old dayless todo is in it — oldest first",
    block.includes(OLD_TITLE) && /seit 40[01] Tagen ohne Tag/.test(block),
    (block.split("\n").find((l) => l.includes(unique)) ?? "(not listed)").slice(0, 120)
  );
  check(
    "1c. the first line of the list is that todo (it is the oldest there is)",
    (block.split("\n")[1] ?? "").includes(OLD_TITLE),
    (block.split("\n")[1] ?? "").slice(0, 120)
  );
  // The positive half used to require the row to be visible in the context, which made the check depend on HOW
  // FULL today is: "## On the day" is capped at 10, so on a busy morning the planted todo was cut out of the
  // day's list and the check read that as "not in the context at all" (red on 2026-12-24, a day with 11 blocks).
  // What this check is really about is the someday list not claiming a planned todo.
  check(
    "2. a todo planned for TODAY is not in the someday list",
    !block.includes(TODAY_TITLE),
    block.includes(TODAY_TITLE) ? "FALSE POSITIVE: a planned todo was listed as someday" : "absent from Ohne Tag"
  );
  check(
    "3. the list is capped at 12 lines and says how many more there are",
    block.split("\n").filter((l) => l.startsWith("- ")).length <= 12 && /\(\+?\d+ weitere — list_items\)/.test(block),
    (block.match(/\(\+?\d+ weitere/) ?? ["no overflow line"])[0]
  );

  // 4. A DATE IS NOT A MISSING PLAN. The planter has a due date 20 days out: it must be OUT of the someday
  //    list and IN the dated block, with that date spelled out.
  const datedBlock = blockOf(ctx, "## Mit Datum, aber auf keinem Tag");
  const dueLabel = dueDay(dueAt) ?? "?";
  check(
    "4a. the todo with a due date is NOT in the someday list",
    !block.includes(DATED_TITLE),
    block.includes(DATED_TITLE) ? "FALSE POSITIVE: a dated todo was called someday" : "absent from Ohne Tag"
  );
  check(
    "4b. …it is listed with its date in \"Mit Datum, aber auf keinem Tag\"",
    datedBlock.includes(DATED_TITLE) && datedBlock.includes(`fällig ${dueLabel}`),
    (datedBlock.split("\n").find((l) => l.includes(unique)) ?? "(not listed)").slice(0, 140)
  );

  // 4c. THE FUTURE BUCKET. A todo for next month is a plan, not a someday: it is out of "Ohne Tag" and in the
  //     new "## Later" block with the month spelled out.
  const laterBlock = blockOf(ctx, "## Later");
  check(
    "4c. a todo bucketed for a FUTURE month is not someday — it is in \"## Later\" with its date",
    !block.includes(LATER_TITLE) && laterBlock.includes(LATER_TITLE),
    laterBlock.includes(LATER_TITLE)
      ? (laterBlock.split("\n").find((l) => l.includes(LATER_TITLE)) ?? "").slice(0, 140)
      : block.includes(LATER_TITLE)
      ? "FALSE POSITIVE: a bucketed todo was listed as someday"
      : "not in Later either"
  );

  // 5 + 6. THE RATCHETS — counted on the real rows, WITHOUT the ones this test just planted.
  const { data: active } = await db
    .from("items")
    .select("id,title")
    .eq("type", "todo")
    .eq("status", "active")
    .is("planned_for", null)
    .is("planned_week", null)
    .is("due_date", null)
    .is("planned_month", null)
    .is("planned_year", null);
  const real = ((active ?? []) as { id: string; title: string }[]).filter((r) => !r.title.includes(unique));

  const { data: commitments } = await db.from("commitments").select("item_id").eq("status", "open");
  const promised = new Set(
    ((commitments ?? []) as { item_id: string | null }[]).map((c) => c.item_id).filter((id): id is string => !!id)
  );
  const free = real.filter((r) => !promised.has(r.id));

  const artefacts = real.filter((r) => /^(WEEK-TEST|Eval-)/i.test(r.title));
  check(
    "5. no test artefact sits active in the someday list (WEEK-TEST / Eval-)",
    artefacts.length === 0,
    artefacts.length ? artefacts.map((a) => a.title).join(" | ") : "clean"
  );
  check(
    `6. the undated someday list stays under LOOSE_CEILING (${LOOSE_CEILING}), open commitments not counted`,
    free.length <= LOOSE_CEILING,
    `${free.length} loose (${real.length} including ${real.length - free.length} commitment items)`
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
