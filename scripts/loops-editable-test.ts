// PROMISES AND THREADS CAN CHANGE — pinned, because "it cannot be done" is what he said twice.
//
// His note (2026-10-03, "Open Loops & Commitments editierbar machen"): "Heute ließ sich die Zusage
// '5-10 COMOS-Use-Cases aufschreiben' trotz mehrerer Anläufe nicht schließen; der Eintrag blieb als offenes
// Versprechen stehen … Ein Memory/Board, das nur wachsen kann, verliert irgendwann seine Aussagekraft."
//
// This exercises the TOOL HANDLERS, not the library — executeTool is what the model actually calls, so a
// test that bypasses it would pass while the chat still could not close anything.
//
// SAFETY: every row is created here and carries a unique marker, and cleanup removes only rows with that
// marker. It never reads or writes a pre-existing row of his. (This is a test hitting the live database,
// which is exactly the problem REFACTOR-REVIEW.md step 4 is about; until then, the marker is the wall.)
//
// Note: these calls are recorded in the tool log, so a few verification rows appear under Stats for one
// run. That is the same trade-off backlog-test.ts makes.
//
// Run: npm run loops:test   (= node --env-file=.env.local --import tsx scripts/loops-editable-test.ts)

import { createServiceClient } from "../src/lib/supabase";
import { executeTool } from "../src/lib/claude-tools";
import { namesPromise } from "../src/lib/commitments";
import { namesThread } from "../src/lib/loops";

const MARK = `ZZEDIT-${Date.now()}`;
const db = createServiceClient();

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

async function commitmentByText(needle: string) {
  const { data } = await db
    .from("commitments")
    .select("id,text,status,item_id")
    .ilike("text", `%${needle}%`);
  return data ?? [];
}

async function loopByThread(needle: string) {
  const { data } = await db
    .from("open_loops")
    .select("id,subject,thread,state")
    .ilike("subject", `%${MARK}%`)
    .ilike("thread", `%${needle}%`);
  return data ?? [];
}

async function main(): Promise<void> {
  console.log(`\nmarker: ${MARK}\n`);

  // ---- 1. close by the words he used --------------------------------------------
  // The phrase that identifies the row must be unique to this test. The first version used
  // "COMOS-Use-Cases" — which turned out to match one of HIS open promises too (the very one from his
  // note), so the tool correctly refused to guess and the assertion failed. That was the test's
  // assumption being wrong, not the code; the row now carries words his data cannot contain.
  const first = `${MARK} Kettenkarussell-Report umschreiben`;
  await executeTool("log_commitment", { text: first });
  const closeByText = await executeTool("close_commitment", {
    text: "Kettenkarussell-Report",
    status: "done",
  });
  let rows = await commitmentByText(MARK);
  const firstRow = rows.find((r) => r.text === first);
  check(
    "1. close_commitment finds the promise by its WORDS (no id dug out of a log)",
    /Marked done/.test(closeByText) && firstRow?.status === "done",
    `reply="${closeByText.slice(0, 60)}" status=${firstRow?.status ?? "?"}`
  );

  // ---- 2. dropping is its own answer --------------------------------------------
  const second = `${MARK} Wackelpudding-Rezept suchen`;
  await executeTool("log_commitment", { text: second });
  const dropped = await executeTool("close_commitment", {
    text: "Wackelpudding-Rezept",
    status: "dropped",
  });
  rows = await commitmentByText(MARK);
  check(
    "2. a promise that dissolved can be DROPPED (kept in the record, not 'open' forever)",
    /Dropped/.test(dropped) && rows.find((r) => r.text === second)?.status === "dropped",
    `reply="${dropped.slice(0, 50)}"`
  );

  // ---- 3. ambiguity is a question, never a guess --------------------------------
  const third = `${MARK} alpha Zebrastreifen-Inventar zaehlen`;
  const fourth = `${MARK} beta Zebrastreifen-Inventar zaehlen`;
  await executeTool("log_commitment", { text: third });
  await executeTool("log_commitment", { text: fourth });
  const ambiguous = await executeTool("close_commitment", {
    text: "Zebrastreifen-Inventar",
    status: "done",
  });
  rows = await commitmentByText(MARK);
  const bothStillOpen =
    rows.find((r) => r.text === third)?.status === "open" &&
    rows.find((r) => r.text === fourth)?.status === "open";
  check(
    "3. two matches → it asks which one, and changes NOTHING",
    /More than one promise matches/.test(ambiguous) && bothStillOpen,
    `${ambiguous.split("\n")[0].slice(0, 60)} | both open=${bothStillOpen}`
  );

  // ---- 4. editing the wording moves the linked todo with it ---------------------
  const corrected = `${MARK} corrected wording`;
  const edit = await executeTool("update_commitment", {
    text: "beta Zebrastreifen-Inventar",
    new_text: corrected,
  });
  rows = await commitmentByText(MARK);
  const edited = rows.find((r) => r.text === corrected);
  let itemTitle: string | null = null;
  if (edited?.item_id) {
    const { data } = await db.from("items").select("title").eq("id", edited.item_id).maybeSingle();
    itemTitle = (data as { title?: string } | null)?.title ?? null;
  }
  check(
    "4. update_commitment rewords it, and the linked todo does not drift from it",
    /Updated:/.test(edit) && !!edited && itemTitle === corrected,
    `edited=${!!edited} item="${itemTitle?.slice(0, 40) ?? "-"}"`
  );

  // ---- 5. delete exists, and is not the default path ---------------------------
  const del = await executeTool("delete_commitment", { text: corrected });
  rows = await commitmentByText(MARK);
  check(
    "5. delete_commitment removes the row for good (for one that never belonged)",
    /Deleted for good/.test(del) && !rows.some((r) => r.text === corrected),
    `remaining marker rows=${rows.length}`
  );

  // ---- 6. a thread can be closed by words too ----------------------------------
  await executeTool("open_loop", {
    subject: `${MARK} Vienna Pharma`,
    thread: "waiting for the venue answer",
    kind: "project",
  });
  const closed = await executeTool("update_loop", { query: "venue answer", state: "done" });
  const { data: loops } = await db
    .from("open_loops")
    .select("id,subject,thread,state")
    .ilike("subject", `%${MARK}%`);
  const loopDone = (loops ?? []).every((l) => l.state === "done");
  check(
    "6. update_loop closes a thread by words (state done), so it stops going stale",
    /done/.test(closed) && (loops ?? []).length > 0 && loopDone,
    `reply="${closed.slice(0, 60)}" states=${(loops ?? []).map((l) => l.state).join(",")}`
  );

  // ---- 7. the NAME, not the resemblance (2026-12-18, from the Luna replay) ------
  // In the replay Luna closed "Ins Gym gehen" while he was talking about a different thing, and `samePromise`
  // alone would have let a ONE-WORD query close any title containing that word ("lesen" → "Mehr lesen").
  check(
    "7a. namesPromise: the words he used name the title",
    namesPromise("Kettenkarussell-Report", `${MARK} Kettenkarussell-Report umschreiben`) === true
  );
  check(
    "7b. namesPromise: one shared word does not (§ samePromise would say yes)",
    namesPromise("lesen", "Mehr lesen") === false && namesPromise("machen", "Sport im Keller machen") === false
  );
  check(
    "7c. namesPromise: two of three words do",
    namesPromise("gym gehen", "Ins Gym gehen") === true
  );
  const vagueTitle = `${MARK} Sport im Keller machen`;
  await executeTool("log_commitment", { text: vagueTitle });
  const refused = await executeTool("close_commitment", { text: "machen", status: "done" });
  rows = await commitmentByText(MARK);
  check(
    "7d. close_commitment refuses a vague word and leaves the promise open",
    !/Marked done/.test(refused) && rows.find((r) => r.text === vagueTitle)?.status === "open",
    refused.slice(0, 90)
  );

  // ---- 8. closing a thread needs the THREAD, not the person (2026-12-18) --------
  // His Denise briefing: on 13.12 "denise schreiben ist erledigt" made Nova call update_loop
  // {query:"Denise", state:"done"}; findOpenLoops matched the SUBJECT and shut "Nachfragen, wie ihre
  // Nachhilfe-Weihnachtsfeier im 22. war" — the question he had said he wanted to ask her. Four days later
  // the briefing for her had no question left in it. A close must touch the thread itself.
  check(
    "8a. namesThread: the person alone does not name the thread",
    namesThread("Denise", "Nachfragen, wie ihre Nachhilfe-Weihnachtsfeier im 22. war") === false,
    "query 'Denise' vs the Weihnachtsfeier thread"
  );
  check(
    "8b. namesThread: a phrase, a long word or a thread word + the person does",
    namesThread("venue answer", "waiting for the venue answer") === true &&
      namesThread("Nachhilfe-Weihnachtsfeier", "Nachfragen, wie ihre Nachhilfe-Weihnachtsfeier im 22. war") === true &&
      namesThread("denise weihnachtsfeier", "Nachfragen, wie ihre Nachhilfe-Weihnachtsfeier im 22. war") === true
  );
  await executeTool("open_loop", {
    subject: `${MARK} Denise`,
    // "Pinguinballett" is the unique handle so findOpenLoops cannot pick HIS reopened Denise thread too.
    thread: "Pinguinballett: Nachfragen, wie ihre Weihnachtsfeier im 22. war",
    kind: "person",
  });
  const refusedClose = await executeTool("update_loop", { query: `${MARK} Denise`, state: "done" });
  const stillOpen = await loopByThread("Weihnachtsfeier");
  check(
    "8c. update_loop refuses to close on the name alone, and the thread stays open",
    /does not name the thread/.test(refusedClose) &&
      stillOpen.length === 1 &&
      stillOpen[0].state !== "done",
    `reply="${refusedClose.slice(0, 70)}" state=${stillOpen.map((l) => l.state).join(",") || "-"}`
  );
  const closedByThread = await executeTool("update_loop", { query: "Pinguinballett", state: "done" });
  const nowDone = await loopByThread("Weihnachtsfeier");
  check(
    "8d. …and the same close works when the words name the thread",
    /-> done/.test(closedByThread) && nowDone.length === 1 && nowDone[0].state === "done",
    `reply="${closedByThread.slice(0, 70)}" state=${nowDone.map((l) => l.state).join(",") || "-"}`
  );

  // ---- cleanup ------------------------------------------------------------------
  const { error: e1 } = await db.from("commitments").delete().ilike("text", `%${MARK}%`);
  const { error: e2 } = await db.from("open_loops").delete().ilike("subject", `%${MARK}%`);
  const { error: e3 } = await db.from("items").delete().ilike("title", `%${MARK}%`);
  const leftover = await commitmentByText(MARK);
  check(
    "7. cleanup: nothing with the marker is left behind",
    !e1 && !e2 && !e3 && leftover.length === 0,
    leftover.length ? `${leftover.length} row(s) remain: ${e1?.message ?? e2?.message ?? e3?.message ?? ""}` : "clean"
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error("loops-editable-test crashed:", err);
  process.exit(1);
});
