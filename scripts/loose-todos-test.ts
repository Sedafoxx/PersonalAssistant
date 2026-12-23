// THE SOMEDAY LIST IS IN THE CONTEXT NOW (2026-12-23) — pinned.
//
// Run: node --env-file=.env.local --import tsx scripts/loose-todos-test.ts
//
// WHY: his words — "i feel like there are so many artefacts that nova is not actively cleaning up".
// Measured that day: 37 active todos, 30 of them with NO day and NO week bucket — the oldest 179 days, two of
// them eval leftovers ("WEEK-TEST todo"), months of "someday" items. None of them reached the model at all:
// today's plan, this week, leftovers (yesterday's plan) and due were the only todo lanes buildAssistantContext
// read. So they were invisible to Nova and immortal in the database.
//
// WHAT IS ASSERTED:
//   1. A dayless todo is listed in "## Ohne Tag", with its age, oldest first.
//   2. A todo ON today is NOT in that list (it is in Today's plan) — the block is the someday list, nothing else.
//   3. The list is capped at 12 and says how many more there are (the context has a budget).
//
// The test plants its own rows and deletes them afterwards.

import { createServiceClient } from "../src/lib/supabase";
import { buildAssistantContext } from "../src/lib/coach";
import { logicalDay } from "../src/lib/dates";

const db = createServiceClient();
const unique = `loose-${Date.now()}`;
const OLD_TITLE = `Eval-Loose ${unique} alte Sache ohne Tag`;
const TODAY_TITLE = `Eval-Loose ${unique} heute`;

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

function looseBlock(ctx: string): string {
  const start = ctx.indexOf("## Ohne Tag");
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

  const ctx = await buildAssistantContext({ intent: "was liegt bei meinen todos noch so rum" });
  const block = looseBlock(ctx);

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
  check(
    "2. a todo planned for TODAY is not in the someday list",
    !block.includes(TODAY_TITLE) && ctx.includes(TODAY_TITLE),
    ctx.includes(TODAY_TITLE) ? "in Today's plan only" : "not in the context at all"
  );
  check(
    "3. the list is capped at 12 lines and says how many more there are",
    block.split("\n").filter((l) => l.startsWith("- ")).length <= 12 && /\(\+?\d+ weitere — list_items\)/.test(block),
    (block.match(/\(\+?\d+ weitere/) ?? ["no overflow line"])[0]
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
