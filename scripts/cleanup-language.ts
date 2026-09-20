// One-off language cleanup: MERGE the duplicated slots, rename the few English
// labels that have no German twin, and plan the goal renames.
//
// The decision behind it (2026-09-20), after measuring every store:
//   - VALUES are never translated. They are the user's own words, and translating
//     them is lossy editing ("Unkraut jäten" is not quite "weeding"). Both the
//     extractor and the consolidation pass are told the same thing.
//   - SLOTS (topic titles, keys) go to ONE language — German, because that is what
//     his data mostly already is — because slots are labels, and labels are the
//     only thing that duplicates. The measured cost: one vegan constraint as five
//     rows under three keys, two topics for one kitchen, two goals for one
//     intention.
//   - UI LABELS stay English (feed interests): they are copy, not data.
//
// Merging is by MOVING facts to the surviving topic and deleting the emptied row.
// No value is rewritten.
//
// THE FIRST VERSION OF THIS FILE DESTROYED DATA (2026-09-20), and this header is
// the record of it, because the code below only makes sense as the answer to it:
//   `memory_facts_active_key` is a UNIQUE PARTIAL index on (topic_id, key_norm)
//   WHERE status = 'active'. A move INTO a topic that already holds a live fact
//   under the same key is therefore rejected by the database — and a rejected
//   UPDATE is atomic, so it moves NOTHING while looking like it worked. This
//   script ignored the error, deleted the "emptied" topic, and `on delete cascade`
//   removed every fact in it: 14 rows, 8 keys that then existed nowhere else (the
//   whole "Küche" topic, including its superseded history).
// The damage assessment and what replaced it are in plans/data-loss-2026-09-20.md.
//
// The merge now obeys four rules, none of them optional:
//   1. every write's error is READ;
//   2. only the rows the index will accept are moved — a colliding ACTIVE key
//      stays where it is, with BOTH values printed for a human to judge;
//   3. a topic is deleted ONLY after a re-read proves it holds zero rows;
//   4. the store-wide fact count is compared before and after the pass, and a
//      mismatch is a loud failure rather than a footnote.
//
// Run: npm run cleanup:language              (dry run — prints the plan)
//      npm run cleanup:language -- --apply
//      npm run cleanup:language -- --apply --goals    (also rename goal titles)
import { createServiceClient } from "../src/lib/supabase";
import { slugifyTopic } from "../src/lib/memory";

const APPLY = process.argv.includes("--apply");
const GOALS = process.argv.includes("--goals");

/** Topic pairs that are the same area under two names. `from` is emptied, `into` survives. */
const TOPIC_MERGES: { from: string; into: string; why: string }[] = [
  { from: "Küche", into: "Küche & Vorräte", why: "one kitchen, two topics" },
  { from: "Essen & Ernährung", into: "Ernährung", why: "one diet, two topics" },
  { from: "Planning", into: "Planung", why: "one area, two languages" },
];

/**
 * English topic titles with NO German twin: renamed, because a label is not a
 * thought. Loanwords that German actually uses (Backlog, Coaching, Feedback,
 * Leadership-Case, To-Do-App, Sprint) and mixed product names (App & Feed) are
 * left alone on purpose — translating those would make the map worse, not better.
 */
const TOPIC_RENAMES: { from: string; to: string }[] = [
  { from: "Open Loops", to: "Offene Fäden" },
  { from: "Work & Social", to: "Arbeit & Soziales" },
  { from: "Specs", to: "Spezifikationen" },
];

/**
 * The goal renames, printed always and applied only with --goals: goal titles are
 * what he reads in Stats and Today, and they are quoted in the feed's rubric, so
 * the change is visible and deserves a look before it lands.
 */
const GOAL_RENAMES: { from: string; to: string }[] = [
  { from: "Reflect daily on life categories", to: "Täglich über Lebensbereiche reflektieren" },
  { from: "Invest in my home", to: "In mein Zuhause investieren" },
  { from: "Invest in personal projects", to: "In eigene Projekte investieren" },
  { from: "Eat healthy", to: "Gesund essen" },
  { from: "Play tennis regularly", to: "Regelmäßig Tennis spielen" },
  { from: "Move toward a leadership role", to: "Richtung Führungsrolle entwickeln" },
  { from: "Read more", to: "Mehr lesen" },
  { from: "Have fun with friends", to: "Zeit mit Freunden genießen" },
  { from: "Invest in our relationship", to: "In unsere Beziehung investieren" },
  { from: "Exercise in the morning", to: "Morgens Sport machen" },
];

interface FactRow {
  id: string;
  key: string;
  key_norm: string;
  value: string;
  status: string;
}

const line = (s: string) => console.log(`  ${s}`);

async function factTotal(): Promise<number> {
  const db = createServiceClient();
  const { count, error } = await db.from("memory_facts").select("id", { count: "exact", head: true });
  if (error) throw new Error(`counting facts: ${error.message}`);
  return count ?? 0;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  console.log(APPLY ? (GOALS ? "APPLYING (including goal titles)\n" : "APPLYING (slot renames only; goals need --goals)\n") : "DRY RUN (add --apply)\n");

  const { data: topicRows, error: tErr } = await db
    .from("memory_topics")
    .select("id,title,slug");
  if (tErr) throw new Error(tErr.message);
  const topics = (topicRows ?? []) as { id: string; title: string; slug: string }[];
  const byTitle = new Map(topics.map((t) => [t.title.toLowerCase(), t]));

  const factsBefore = await factTotal();
  const written: string[] = [];
  let failed = 0;

  // --- 1. merge duplicate topics -------------------------------------------
  // Rule 2 in code: split the source's rows into what the unique partial index
  // will accept and what it will reject, and never try to move the latter.
  console.log("1. duplicate topics");
  const done = new Set<string>();
  for (const m of TOPIC_MERGES) {
    const key = `${m.from}->${m.into}`;
    if (done.has(key)) continue;
    done.add(key);
    const from = byTitle.get(m.from.toLowerCase());
    const into = byTitle.get(m.into.toLowerCase());
    if (!from || !into) {
      line(`skip: ${m.from} → ${m.into} (missing — already merged?)`);
      continue;
    }

    const { data: srcData, error: srcErr } = await db
      .from("memory_facts")
      .select("id,key,key_norm,value,status")
      .eq("topic_id", from.id);
    if (srcErr) {
      console.log(`  FAILED to read "${m.from}": ${srcErr.message} — skipped`);
      failed++;
      continue;
    }
    const src = (srcData ?? []) as FactRow[];
    const { data: dstData, error: dstErr } = await db
      .from("memory_facts")
      .select("id,key,key_norm,value,status")
      .eq("topic_id", into.id)
      .eq("status", "active");
    if (dstErr) {
      console.log(`  FAILED to read "${m.into}": ${dstErr.message} — skipped`);
      failed++;
      continue;
    }
    const dst = (dstData ?? []) as FactRow[];
    const taken = new Map(dst.map((f) => [f.key_norm, f]));

    const movable = src.filter((f) => f.status !== "active" || !taken.has(f.key_norm));
    const blocked = src.filter((f) => f.status === "active" && taken.has(f.key_norm));

    line(
      `merge "${m.from}" (${src.length} fact row(s), ${movable.length} movable)` +
        ` → "${m.into}" — ${m.why}`
    );
    for (const b of blocked) {
      line(`  HELD BACK  "${b.key}" = ${b.value.slice(0, 80)}`);
      line(`             "${m.into}" › "${b.key}" already says: ${String(taken.get(b.key_norm)?.value ?? "").slice(0, 80)}`);
      line(`             both values above are live — a human picks the survivor`);
    }

    if (!APPLY) {
      if (blocked.length > 0) {
        line(`  (dry run) those ${blocked.length} row(s) would stay, so the topic would NOT be deleted`);
      }
      continue;
    }

    if (movable.length > 0) {
      const { error: moveErr } = await db
        .from("memory_facts")
        .update({ topic_id: into.id })
        .in("id", movable.map((f) => f.id));
      if (moveErr) {
        line(`  MOVE FAILED: ${moveErr.message}`);
        line(`  nothing was deleted — "${m.from}" is untouched and still holds its ${src.length} row(s)`);
        failed++;
        continue;
      }
      written.push(`moved ${movable.length} fact row(s) ${m.from} → ${m.into}`);
      line(`  moved ${movable.length} row(s)`);
    }

    // Rule 3: prove the topic is empty before deleting it. This re-read is the
    // whole fix — the old code deleted on the strength of an unchecked UPDATE.
    const { data: leftData, error: leftErr } = await db
      .from("memory_facts")
      .select("id,key")
      .eq("topic_id", from.id);
    if (leftErr) {
      line(`  cannot verify "${m.from}" is empty (${leftErr.message}) — NOT deleting`);
      failed++;
      continue;
    }
    const left = (leftData ?? []) as { id: string; key: string }[];
    if (left.length > 0) {
      line(`  NOT DELETED: "${m.from}" still holds ${left.length} row(s) (${left.map((l) => l.key).join(", ")})`);
      line(`  resolve the clashing values above, then re-run`);
      continue;
    }
    const { error: delErr } = await db.from("memory_topics").delete().eq("id", from.id);
    if (delErr) {
      line(`  delete failed (${delErr.message}) — the topic row stays, no fact was touched`);
      failed++;
      continue;
    }
    written.push(`deleted the then-empty topic "${m.from}"`);
    line(`  deleted the now-empty topic "${m.from}"`);
  }

  // --- 2. rename English labels that have no German twin -------------------
  console.log("\n2. topic titles");
  for (const r of TOPIC_RENAMES) {
    const t = byTitle.get(r.from.toLowerCase());
    if (!t) {
      line(`skip: "${r.from}" (missing)`);
      continue;
    }
    line(`rename "${r.from}" → "${r.to}"`);
    if (APPLY) {
      const { error } = await db
        .from("memory_topics")
        .update({ title: r.to, slug: slugifyTopic(r.to), updated_at: new Date().toISOString() })
        .eq("id", t.id);
      if (error) {
        line(`  FAILED: ${error.message}`);
        failed++;
      } else {
        written.push(`renamed topic "${r.from}" → "${r.to}"`);
      }
    }
  }

  // --- 3. report what is left, so the state is visible rather than assumed --
  const { data: after } = await db.from("memory_topics").select("id,title");
  const afterRows = (after ?? []) as { id: string; title: string }[];
  const germanish = afterRows.filter((t) => /[äöüß]/i.test(t.title)).length;
  console.log(`\n3. state after this pass: ${afterRows.length} topic(s), ${await factTotal()} fact row(s)`);
  console.log(`   titles with umlauts: ${germanish} (a rough German marker; single nouns without umlauts are invisible to it, which is why this is not a metric)`);

  // --- 4. the goals, which are the visible half ---------------------------
  console.log(`\n4. goal titles ${GOALS ? "(APPLYING)" : "(printed only — pass --goals to apply)"}`);
  const { data: goalRows } = await db.from("goals").select("id,title,status");
  for (const g of (goalRows ?? []) as { id: string; title: string; status: string }[]) {
    const r = GOAL_RENAMES.find((x) => x.from.toLowerCase() === g.title.toLowerCase());
    if (!r) {
      line(`keep  [${g.status}] ${g.title}`);
      continue;
    }
    line(`rename [${g.status}] ${g.title}  →  ${r.to}`);
    if (APPLY && GOALS) {
      const { error } = await db
        .from("goals")
        .update({ title: r.to, updated_at: new Date().toISOString() })
        .eq("id", g.id);
      if (error) {
        line(`  FAILED: ${error.message}`);
        failed++;
      } else {
        written.push(`renamed goal "${g.title}" → "${r.to}"`);
      }
    }
  }
  const missed = GOAL_RENAMES.filter(
    (r) => !((goalRows ?? []) as { title: string }[]).some((g) => g.title.toLowerCase() === r.from.toLowerCase())
  );
  // The renames were applied on 2026-09-20, so this branch is now the normal case:
  // the list doubles as the record of what was renamed, which is what lets the
  // pass be re-run safely. An entry matching nothing is APPLIED, not stale.
  if (missed.length) {
    console.log(`   ${missed.length} rename(s) already applied (this list is the record):`);
    for (const m of missed) line(`applied: "${m.from}" → "${m.to}"`);
  }

  // --- 5. the receipt ------------------------------------------------------
  const factsAfter = await factTotal();
  if (APPLY) {
    console.log("\n5. what this pass actually wrote");
    if (written.length === 0) line("nothing");
    for (const w of written) line(w);
  }
  // Rule 4: a MOVE cannot change the number of rows. A merge that lowers it
  // deleted something, and that must be a failure, not a log line.
  if (factsAfter !== factsBefore) {
    console.error(
      `\nFACT COUNT CHANGED: ${factsBefore} before → ${factsAfter} after. ` +
        `A move never changes this number, so rows were DELETED (cascade?) — investigate before trusting this pass.`
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    APPLY
      ? failed > 0
        ? `\nDone with ${failed} failure(s) — see the lines above. Fact rows ${factsBefore} → ${factsAfter} (unchanged), no value rewritten.`
        : `\nDone. Fact rows ${factsBefore} → ${factsAfter} (unchanged — a move cannot change this): only topic rows moved/renamed, and goal titles only with --goals.`
      : "\nNothing was written."
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
