// Checks for the TOOL LOG and the honesty rules around it (2026-09-26).
//
// Run: npm run tools:test
//   (= node --env-file=.env.local --import tsx scripts/tool-events-test.ts)
//
// THE COMPLAINT THIS ANSWERS, verbatim:
//   "Und wieder behauptest du irgendwas, was nicht passiert ist. Idee für die nächste Coding Session,
//    dass diese Events, die da getriggert werden, dass die geloggt werden irgendwo, damit man besser
//    debuggen kann. Weil es kann ja nicht sein, dass du irgendwelche Tools vorgibst zu callen und die
//    dann nicht gecallt werden."
//
// Everything here is about ONE property: a claim can be checked against a record.
//   1. every call is recorded — including a call refused before the database and a call that threw;
//   2. a refused id never reaches the database, and the model gets a message it can ACT on instead of
//      a raw Postgres error (that text reached the chat on 25.09. and again on 26.09.);
//   3. a list write reports what a read-back confirmed, not what it intended;
//   4. every tool the model can see has a handler (the ratchet).
//
// It writes only: one marker list item (removed again) and its own tool_events rows (deleted again,
// so his log stays readable).

import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createServiceClient } from "../src/lib/supabase";
import { TOOL_DEFINITIONS, executeTool } from "../src/lib/claude-tools";

const db = createServiceClient();
const marker = `tooltest-${Date.now()}`;
const turns: string[] = [];

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

interface EventRow {
  name: string;
  ok: boolean;
  error: string | null;
  args: Record<string, unknown> | null;
}

async function eventsFor(turnId: string): Promise<EventRow[]> {
  const { data, error } = await db
    .from("tool_events")
    .select("name,ok,error,args")
    .eq("turn_id", turnId)
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as EventRow[];
}

async function newTurn(): Promise<string> {
  const id = randomUUID();
  turns.push(id);
  return id;
}

async function main(): Promise<void> {
  console.log("Tool log + honest tool results.");

  // --- 1. a made-up id is refused before the database ------------------------
  const t1 = await newTurn();
  const bad = JSON.parse(
    await executeTool("update_goal", { goal_id: "leadership_case_id", title: "x" }, { turnId: t1 })
  ) as { success?: boolean; error?: string };
  const badEvents = await eventsFor(t1);
  check(
    "1a. an id that is not a UUID is refused",
    bad.success === false && /not a valid id/i.test(bad.error ?? ""),
    bad.error?.slice(0, 90) ?? "(no error text)"
  );
  check(
    "1b. the model is told where ids come from, so it can act on it",
    /search_items/.test(bad.error ?? "") && /Nothing was written/i.test(bad.error ?? "")
  );
  check(
    "1c. the raw Postgres text never reaches the model",
    !/invalid input syntax/i.test(bad.error ?? ""),
    "this is the exact sentence that reached the chat on 25.09. and 26.09."
  );
  check(
    "1d. the refusal was RECORDED, with the wrong value in the args",
    badEvents.length === 1 &&
      badEvents[0].ok === false &&
      /refused before the database/.test(badEvents[0].error ?? "") &&
      JSON.stringify(badEvents[0].args ?? {}).includes("leadership_case_id"),
    `${badEvents.length} row(s)`
  );

  // --- 2. an unknown tool is a recorded failure, not a silent nothing --------
  const t2 = await newTurn();
  const unknown = JSON.parse(await executeTool("this_tool_does_not_exist", {}, { turnId: t2 })) as {
    error?: string;
  };
  const unknownEvents = await eventsFor(t2);
  check(
    "2. an unknown tool comes back as an error AND is logged as a failure",
    /Unknown tool/.test(unknown.error ?? "") &&
      unknownEvents.length === 1 &&
      unknownEvents[0].ok === false,
    unknownEvents[0]?.error?.slice(0, 60) ?? "(nothing logged)"
  );

  // --- 3. a list write reports what a READ-BACK confirmed --------------------
  const t3 = await newTurn();
  const added = JSON.parse(
    await executeTool("add_to_list", { list: "grocery", name: marker }, { turnId: t3 })
  ) as { success?: boolean; verified?: boolean; added?: boolean; already_present?: boolean };
  const listed = await db
    .from("list_items")
    .select("id,name")
    .eq("list", "grocery")
    .eq("name_norm", marker);
  check(
    "3a. adding an item reports verified:true, and the row is really there",
    added.verified === true &&
      added.added === true &&
      added.success === true &&
      (listed.data ?? []).length === 1,
    `verified=${added.verified}, rows in the table=${(listed.data ?? []).length}`
  );

  const again = JSON.parse(
    await executeTool("add_to_list", { list: "grocery", name: marker }, { turnId: t3 })
  ) as { verified?: boolean; added?: boolean; already_present?: boolean };
  check(
    "3b. adding it twice says already-present, still verified by a read-back",
    again.verified === true && again.added === false && again.already_present === true,
    `verified=${again.verified}, already_present=${again.already_present}`
  );

  const removed = JSON.parse(
    await executeTool("remove_from_list", { list: "grocery", name: marker }, { turnId: t3 })
  ) as { success?: boolean; verified?: boolean; removed?: boolean };
  const gone = await db
    .from("list_items")
    .select("id")
    .eq("list", "grocery")
    .eq("name_norm", marker);
  check(
    "3c. removing it reports verified:true, and it is really gone",
    removed.verified === true && removed.removed === true && (gone.data ?? []).length === 0,
    `verified=${removed.verified}, rows left=${(gone.data ?? []).length}`
  );

  const t3Events = await eventsFor(t3);
  check(
    "3d. all three list calls were recorded as successes",
    t3Events.length === 3 && t3Events.every((e) => e.ok),
    `${t3Events.length} row(s): ${t3Events.map((e) => e.name).join(", ")}`
  );

  // --- 4. the log is readable the way the app reads it -----------------------
  const { data: recent, error: readErr } = await db
    .from("tool_events")
    .select("id,name,created_at")
    .order("created_at", { ascending: false })
    .limit(5);
  check(
    "4. the newest rows are readable (what /api/tool-events and the Stats panel use)",
    !readErr && (recent ?? []).length > 0,
    readErr ? readErr.message : `${(recent ?? []).length} row(s), newest ${recent?.[0]?.name ?? "-"}`
  );

  // --- 5. the ratchet: every declared tool has a handler ---------------------
  //
  // The log makes a MISSING handler visible, but only after the user has already asked for
  // something the assistant cannot do. This is the cheapest possible guard against that.
  const source = readFileSync(new URL("../src/lib/claude-tools.ts", import.meta.url), "utf8");
  const declared = TOOL_DEFINITIONS.map((t) => {
    const def = t as unknown as { function?: { name?: string }; name?: string };
    return def.function?.name ?? def.name ?? "";
  }).filter(Boolean);
  const missing = declared.filter((name) => !source.includes(`case "${name}":`));
  check(
    "5a. every tool the model can see has a case in executeTool",
    missing.length === 0,
    missing.length ? `no handler for: ${missing.join(", ")}` : `${declared.length} tool(s)`
  );

  const cases = [...source.matchAll(/case "([a-z_]+)":/g)].map((m) => m[1]);
  const orphans = cases.filter((name) => !declared.includes(name));
  check(
    "5b. every handler belongs to a declared tool (no dead cases)",
    orphans.length === 0,
    orphans.length ? `not declared: ${orphans.join(", ")}` : `${cases.length} case(s)`
  );

  // --- cleanup ---------------------------------------------------------------
  await db.from("list_items").delete().eq("name_norm", marker);
  if (turns.length) await db.from("tool_events").delete().in("turn_id", turns);
  console.log("\ncleanup: the marker list item and this run's log rows were removed");

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL TOOL-LOG CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error("tool-events test crashed:", err);
  try {
    await db.from("list_items").delete().eq("name_norm", marker);
    if (turns.length) await db.from("tool_events").delete().in("turn_id", turns);
  } catch {
    // best effort
  }
  process.exit(1);
});
