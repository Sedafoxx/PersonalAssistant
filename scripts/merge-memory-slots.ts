// Merge the memory slots that are one truth under two spellings, and retire the facts that only
// mirror what another table already owns.
//
// WHY THIS FILE EXISTS: `key_norm` is lower(btrim(key)) — it folds case and surrounding whitespace
// and nothing else — so "frozen mixed vegetables" and "frozen_mixed_vegetables" are two LIVE slots
// for one truth and the unique partial index cannot see it. `npm run memory:duplicates` finds them
// (cosine for the semantic cases, `--norm` for the stricter-norm collisions). This file merges the
// ones whose two values agree about the truth, and RETIRES the ones that are a transient plan or a
// mirror of goal_milestones, because those must not be merged into the slot at all — forcing a
// durable truth and a transient state into one slot is how a stale value wins.
//
// THE DISCIPLINE, learned the hard way on 2026-09-20 when an unchecked merge destroyed 14 rows:
//   - the survivor is NAMED in the table below, never chosen by a heuristic;
//   - the loser is SUPERSEDED, never deleted: the value stays in history, linked through
//     `superseded_by` to the slot that replaced it;
//   - the survivor is then RENAMED to the canonical spelling where it had one, and the rename is
//     REFUSED if that name is already live in the topic (the same rule the index itself enforces);
//   - a PINNED fact is never the loser — that entry is refused and reported;
//   - every write is re-read and verified (status moved, value unchanged);
//   - count invariants: the total number of facts must not change at all, and the active count
//     must drop by exactly the number of losers. A violation exits 1;
//   - DRY RUN by default. Nothing is written without --apply.
//
// Run: npm run memory:merge            (dry run — report only)
//      npm run memory:merge -- --apply
import { createServiceClient } from "../src/lib/supabase";
import { setFactStatus } from "../src/lib/memory";

const APPLY = process.argv.includes("--apply");

interface Row {
  id: string;
  key: string;
  value: string;
  kind: string;
  pinned: boolean;
  updated_at: string;
}

/** The survivor keeps its slot and its value; every key in `drop` is superseded. */
interface Merge {
  topic: string;
  keep: string;
  drop: string[];
  why: string;
}

/** No survivor: the fact is not true any more, or another table owns it. */
interface Retire {
  topic: string;
  key: string;
  why: string;
}

/**
 * The canonical spelling for a surviving slot. `strictNorm` is what a stricter key_norm WOULD
 * collapse to, so a slot that survives with the spaced or hyphenated spelling is still a collision
 * waiting to happen: give it the underscored form now.
 */
interface Rename {
  topic: string;
  from: string;
  to: string;
  why: string;
}

const MERGES: Merge[] = [
  {
    topic: "Küche & Vorräte",
    keep: "frozen_mixed_vegetables",
    drop: ["frozen mixed vegetables"],
    why: "one slot, one value: both say 'in stock', only the separator differs.",
  },
  {
    topic: "Küche & Vorräte",
    keep: "peanut_butter",
    drop: ["peanut butter"],
    why: "one truth in two languages: 'nicht gewünscht' = 'not wanted'.",
  },
  {
    topic: "Küche & Vorräte",
    keep: "kochstil",
    drop: ["cooking_style"],
    why: "the language cleanup's leftover pair; the German slot is also the more precise one ('asiatisch-orientiert').",
  },
  {
    topic: "Küche & Vorräte",
    keep: "oliven",
    drop: ["olives"],
    why: "one truth in two languages: 'vorhanden' = 'in stock'.",
  },
  {
    topic: "Küche & Vorräte",
    keep: "beeren",
    drop: ["gefrorene beeren"],
    why: "the survivor carries the detail ('gefroren vorhanden') that the loser's 'in stock' does not.",
  },
  {
    topic: "Küche & Vorräte",
    keep: "frisches_gemüse",
    drop: ["frisches gemüse"],
    why: "same uncertainty in both ('unklar'); the survivor also says what was on the shopping list.",
  },
  {
    topic: "Küche & Vorräte",
    keep: "reste",
    drop: ["gekochtes Gericht"],
    why: "same leftovers, same date (Tofu-Curry + Basmati vom 15.09.); 'reste' is the slot that says what it is.",
  },
  {
    topic: "Routinen",
    keep: "essen_mitnehmen",
    drop: ["essen mitnehmen"],
    why: "the loser is a transient plan ('heute geplant') typed durable; the survivor is the lasting habit.",
  },
  {
    topic: "Arbeit",
    keep: "pharmagruppe_mittagessen",
    drop: ["pharmagruppe-mittagessen"],
    why: "the loser ('regelmäßig') is a subset of the survivor, which also says who they are.",
  },
  {
    topic: "Arbeit",
    keep: "vienna-pharma-meeting",
    drop: ["vienna_pharma_meeting"],
    why: "the loser is a dated plan for 2026-09-19 that has passed (and carries the practice detail, kept in history); the survivor is the lasting fact about the meeting.",
  },
  {
    topic: "Arbeit",
    keep: "viktoria_gespräch",
    drop: ["viktoria_gespraech"],
    why: "the loser is the pre-talk state ('nach ganz hinten verschoben'); the survivor records that the talk happened.",
  },
  {
    topic: "Backlog",
    keep: "feed_kuratierung",
    drop: ["feed-kuratierung"],
    why: "the loser is a plan from 19.09. wearing durable clothes; the survivor is the live backlog state with a verify date.",
  },
  {
    topic: "Einkauf",
    keep: "einkaufsliste",
    drop: ["liste"],
    why: "one list, two slots; 'liste' is the vaguer name for the same snapshot.",
  },
  {
    topic: "Termine",
    keep: "ki-plan-slot",
    drop: ["ki-slot"],
    why: "both say 17:00; the survivor's name says it is a plan slot.",
  },
  {
    topic: "Reflexion",
    keep: "abendreflexion",
    drop: ["abendroutine", "evening_reflection"],
    why: "three slots for one ritual. The survivor is the one that matches the mechanism (21:30); the losers carry 22:00 and an English duplicate.",
  },
  {
    topic: "Lesen",
    keep: "aktuelles_buch",
    drop: ["aktuelles Buch"],
    why: "same book (\"Secure\"); the survivor adds the pace.",
  },
  {
    topic: "Ziele",
    keep: "read more",
    drop: ["read_more"],
    why: "the loser is a bare mirror of the milestone count ('0/2'), which goal_milestones already owns; the survivor names the two steps AND the pace, so the content-rich value is the one to keep.",
  },
  {
    topic: "Ziele",
    keep: "leadership role",
    drop: ["leadership_role"],
    why: "the loser lists which milestones are open, which is the milestone table's own truth (and its 'heute 11:00' is past); the survivor is the durable summary of the plan.",
  },
];

const RETIRE: Retire[] = [
  {
    topic: "Routinen",
    key: "morning workout",
    why: "a transient plan ('täglich geplant, heute offen') typed durable; the habit goal 'Morgens Sport machen' is where that state lives now.",
  },
  {
    topic: "Küche & Vorräte",
    key: "soja-joghurt",
    why: "the same claim as Einkauf › soja-joghurt — that is the topic that owns the shopping list.",
  },
  {
    topic: "Kochen",
    key: "nächstes_gericht",
    why: "the same plan-as-state defect as next_dish: 'Linsen-Dal' was eaten on 19.09.",
  },
];

const RENAME: Rename[] = [
  {
    topic: "Ziele",
    from: "read more",
    to: "read_more",
    why: "the survivor of the merge above; the underscored form is what strictNorm picks.",
  },
  {
    topic: "Ziele",
    from: "leadership role",
    to: "leadership_role",
    why: "same reason: one canonical spelling per slot.",
  },
  {
    topic: "Arbeit",
    from: "vienna-pharma-meeting",
    to: "vienna_pharma_meeting",
    why: "the durable survivor of the merge above; the underscored form is canonical, and the twin that was just superseded already used it, so the history reads continuously.",
  },
];

/** Read-only: pairs left alone on purpose, so the next session does not re-litigate them. */
const WATCH: { topic: string; keys: string[]; why: string }[] = [
  {
    topic: "Projekte",
    keys: ["jakob-app", "jakob_app"],
    why: "an UNDATED appointment against a durable identity. If it is real it belongs in the calendar, not in memory — left for a human who knows whether it happened.",
  },
  {
    topic: "Küche & Vorräte",
    keys: ["curry_gewürzmischung", "curry_gewuerzmischung"],
    why: "the values contradict ('kein Curry zuhause' vs a list of the mix) and neither carries a date — merge only after the pantry is checked again.",
  },
  {
    topic: "Küche & Vorräte",
    keys: ["zwiebeln", "zwiebeln_knoblauch"],
    why: "NOT the same slot: the second also claims garlic, so merging would silently drop that claim.",
  },
  {
    topic: "Küche & Vorräte",
    keys: ["vanillejoghurt", "mangojoghurt"],
    why: "a cosine near-miss, not a duplicate — two different yoghurts.",
  },
  {
    topic: "Einkauf",
    keys: ["einkaufsliste"],
    why: "a snapshot of the shopping list, which the LISTS table already owns — the same 'second copy' class as the goal mirrors. The merge above keeps one slot; both are candidates for retirement once the list is the single truth.",
  },
];

const line = (s = "") => console.log(`  ${s}`);

function ageDays(iso: string): string {
  const days = Math.round((Date.now() - Date.parse(iso)) / 864e5);
  return days <= 0 ? "today" : `${days}d ago`;
}

/** Words of length ≥ 5, to notice when the loser carries detail the survivor does not. */
function words(text: string): Set<string> {
  return new Set(text.toLowerCase().split(/[^a-zäöüß0-9]+/).filter((w) => w.length >= 5));
}

async function activeRow(
  db: ReturnType<typeof createServiceClient>,
  topicId: string,
  key: string
): Promise<Row | null> {
  const { data, error } = await db
    .from("memory_facts")
    .select("id,key,value,kind,pinned,updated_at")
    .eq("topic_id", topicId)
    .eq("key", key)
    .eq("status", "active")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Row) ?? null;
}

/** Supersede one row, link it to its survivor, then re-read and verify. Returns false on surprise. */
async function supersede(
  db: ReturnType<typeof createServiceClient>,
  row: Row,
  survivor: Row | null
): Promise<boolean> {
  if (!APPLY) return true;
  await setFactStatus(row.id, "superseded");
  if (survivor) {
    try {
      await db
        .from("memory_facts")
        .update({ superseded_by: survivor.id, updated_at: new Date().toISOString() })
        .eq("id", row.id);
    } catch {
      // best effort: the status already carries the supersede
    }
  }
  const { data } = await db
    .from("memory_facts")
    .select("status,value")
    .eq("id", row.id)
    .maybeSingle();
  const after = data as { status?: string; value?: string } | null;
  const ok = after?.status === "superseded" && after?.value === row.value;
  line(
    `retired: status=${after?.status}, value ${
      after?.value === row.value ? "kept (verified)" : `CHANGED to "${after?.value ?? "?"}"`
    }`
  );
  return ok;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  console.log(APPLY ? "APPLYING\n" : "DRY RUN (add --apply to write)\n");

  const activeCount = async (): Promise<number> => {
    const { count } = await db
      .from("memory_facts")
      .select("id", { count: "exact", head: true })
      .eq("status", "active");
    return count ?? 0;
  };
  const totalCount = async (): Promise<number> => {
    const { count } = await db
      .from("memory_facts")
      .select("id", { count: "exact", head: true });
    return count ?? 0;
  };

  const activeBefore = await activeCount();
  const totalBefore = await totalCount();

  const { data: topicRows, error: tErr } = await db.from("memory_topics").select("id,title");
  if (tErr) throw new Error(tErr.message);
  const byTitle = new Map(
    ((topicRows ?? []) as { id: string; title: string }[]).map((t) => [t.title.toLowerCase(), t])
  );

  let losers = 0;
  let problems = 0;
  // Rows this run has already decided to supersede. The dry run has to PREDICT the apply: in the
  // apply, step 1 frees the name that step 3 wants to rename onto, so a rename target that is
  // still live only because nothing has been written yet must not be reported as REFUSED.
  const pendingLoserIds = new Set<string>();

  // --- 1. merges: a survivor is named, the rest are superseded ---------------
  console.log(`1. merges (${MERGES.length} slot group(s))`);
  for (const m of MERGES) {
    const topic = byTitle.get(m.topic.toLowerCase());
    if (!topic) {
      line(`SKIP "${m.topic}" — no topic with that title`);
      problems++;
      continue;
    }
    line(`"${m.topic}" › ${m.keep}`);
    const survivor = await activeRow(db, topic.id, m.keep);
    if (!survivor) {
      line(`SKIP — the survivor "${m.keep}" is not active (already merged, or never existed)`);
      problems++;
      continue;
    }
    line(
      `${m.keep} [${survivor.kind}] = "${survivor.value.slice(0, 70)}" (${ageDays(survivor.updated_at)})`
    );
    line(`why: ${m.why}`);

    for (const dropKey of m.drop) {
      const loser = await activeRow(db, topic.id, dropKey);
      if (!loser) {
        line(`  "${dropKey}": already gone — nothing to do`);
        continue;
      }
      if (loser.pinned) {
        line(`  "${dropKey}": REFUSED — it is pinned, and a pinned fact is never the loser`);
        problems++;
        continue;
      }
      line(
        `  "${dropKey}" [${loser.kind}] = "${loser.value.slice(0, 70)}" (${ageDays(loser.updated_at)})`
      );
      const extra = [...words(loser.value)].filter((w) => !words(survivor.value).has(w));
      line(
        extra.length
          ? `  note: the loser's wording has ${extra.length} word(s) not in the survivor (${extra
              .slice(0, 6)
              .join(", ")}) — check nothing is lost`
          : "  note: the loser adds no detail the survivor lacks"
      );
      pendingLoserIds.add(loser.id);
      if (await supersede(db, loser, survivor)) losers++;
      else problems++;
    }
  }

  // --- 2. retires: nothing survives, and the reason is the record -----------
  console.log(`\n2. retires (${RETIRE.length})`);
  for (const r of RETIRE) {
    const topic = byTitle.get(r.topic.toLowerCase());
    if (!topic) {
      line(`SKIP "${r.topic}" › ${r.key} — no topic with that title`);
      problems++;
      continue;
    }
    const row = await activeRow(db, topic.id, r.key);
    if (!row) {
      line(`"${r.topic}" › ${r.key}: already retired`);
      continue;
    }
    if (row.pinned) {
      line(`"${r.topic}" › ${r.key}: REFUSED — it is pinned`);
      problems++;
      continue;
    }
    line(
      `"${r.topic}" › ${r.key} [${row.kind}] = "${row.value.slice(0, 70)}" (${ageDays(row.updated_at)})`
    );
    line(`why: ${r.why}`);
    pendingLoserIds.add(row.id);
    if (await supersede(db, row, null)) losers++;
    else problems++;
  }

  // --- 3. renames: one canonical spelling per surviving slot ----------------
  console.log(`\n3. renames (${RENAME.length})`);
  for (const r of RENAME) {
    const topic = byTitle.get(r.topic.toLowerCase());
    if (!topic) {
      line(`SKIP "${r.topic}" — no topic with that title`);
      problems++;
      continue;
    }
    const row = await activeRow(db, topic.id, r.from);
    if (!row) {
      line(`"${r.topic}" › ${r.from}: not active — nothing to rename`);
      continue;
    }
    // The same rule the index enforces: never rename onto a live slot — except one this run is
    // already superseding, which is exactly the point of the merge above.
    const taken = await activeRow(db, topic.id, r.to);
    if (taken && taken.id !== row.id && !pendingLoserIds.has(taken.id)) {
      line(
        `"${r.topic}" › ${r.from} → ${r.to}: REFUSED — "${r.to}" is already live ("${taken.value.slice(0, 40)}")`
      );
      problems++;
      continue;
    }
    line(
      `"${r.topic}" › ${r.from} → ${r.to} [${row.kind}]` +
        (taken && taken.id !== row.id ? "  (the name is freed by this run's merge)" : "")
    );
    line(`why: ${r.why}`);
    if (!APPLY) continue;
    const { error } = await db
      .from("memory_facts")
      .update({ key: r.to, updated_at: new Date().toISOString() })
      .eq("id", row.id);
    if (error) {
      line(`  FAILED: ${error.message}`);
      problems++;
      continue;
    }
    const { data } = await db
      .from("memory_facts")
      .select("key,key_norm,value")
      .eq("id", row.id)
      .maybeSingle();
    const after = data as { key?: string; key_norm?: string; value?: string } | null;
    const ok =
      after?.key === r.to && after?.key_norm === r.to.toLowerCase() && after?.value === row.value;
    line(
      ok
        ? `  renamed: key=${after?.key}, key_norm=${after?.key_norm}, value kept (verified)`
        : `  UNEXPECTED: ${JSON.stringify(after)}`
    );
    if (!ok) problems++;
  }

  // --- 4. what is deliberately NOT touched ----------------------------------
  console.log("\n4. left alone on purpose (report only):");
  for (const w of WATCH) {
    const topic = byTitle.get(w.topic.toLowerCase());
    console.log(`  "${w.topic}"`);
    for (const key of w.keys) {
      const row = topic ? await activeRow(db, topic.id, key) : null;
      line(
        row
          ? `${key} [${row.kind}] = "${row.value.slice(0, 60)}" (${ageDays(row.updated_at)})`
          : `${key}: not active`
      );
    }
    line(`why: ${w.why}`);
  }
  console.log(
    "\n  topic typo: `Sotsiales` sits next to `Soziales` (clemens, tischtennis live under the typo).\n" +
      "  A topic rename/merge is the one operation here with a data-loss history, so it gets its own\n" +
      "  pass with the cleanup-language machinery — not a footnote in a slot merge."
  );

  // --- invariants -----------------------------------------------------------
  if (!APPLY) {
    console.log(`\nNothing was written. ${losers + RENAME.length} change(s) pending (never a delete).`);
    if (problems) console.log(`${problems} entr(ies) need attention — see SKIP/REFUSED above.`);
    process.exitCode = 0;
    return;
  }

  const activeAfter = await activeCount();
  const totalAfter = await totalCount();
  console.log(`\nactive ${activeBefore} → ${activeAfter}, all facts ${totalBefore} → ${totalAfter}`);
  const activeOk = activeAfter === activeBefore - losers;
  const totalOk = totalAfter === totalBefore;
  console.log(
    activeOk
      ? `active count dropped by exactly the ${losers} loser(s) — verified`
      : `UNEXPECTED: expected ${activeBefore - losers} active, found ${activeAfter}`
  );
  console.log(
    totalOk ? "no fact was deleted — verified" : `UNEXPECTED: total moved by ${totalAfter - totalBefore}`
  );
  if (!activeOk || !totalOk || problems) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
