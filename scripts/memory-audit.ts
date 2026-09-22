// Two audits over the live memory, one of which can fix what it finds.
//
// 1. THE KIND FLOOR, APPLIED TO WHAT IS ALREADY STORED. inferKind() now decides a fact's kind at
//    the write path (src/lib/memory.ts), but it cannot reach backwards: every plan that was typed
//    `durable` before today is still sitting there with NO verify date, so it can never be labelled
//    stale and is read as current truth — the garlic failure. This re-classifies exactly those
//    facts, and it anchors the new re-check date at the fact's LAST CONFIRMATION rather than at
//    now, so a plan confirmed five days ago is stale ALREADY instead of five days from today. That
//    is the whole point: it should be labelled "may be stale — ask" the moment it is wrong.
//
//    Non-destructive by construction: it changes `kind` and `verify_after` only. The value, the
//    status and `updated_at` are all left exactly as they were (`updated_at` especially — moving it
//    would make the fact look freshly confirmed, which is the lie this is undoing).
//
// 2. THE "SECOND COPY" REPORT, read-only. Some facts restate what another table already owns: the
//    milestones of a goal, the rows of a list, the backlog. Those are not duplicates to merge, they
//    are mirrors to retire, and unlike a duplicate they come back every time the other table
//    changes. This is a heuristic report with its reasons printed, not a fixer.
//
// Run: npm run memory:audit              (dry run — report only)
//      npm run memory:audit -- --apply   (re-classify; the mirror report never writes)
import { createServiceClient } from "../src/lib/supabase";
import { defaultVerifyAfter, inferKind, transientEvidence } from "../src/lib/memory";

const APPLY = process.argv.includes("--apply");

interface Fact {
  id: string;
  topic_id: string;
  key: string;
  value: string;
  kind: string;
  status: string;
  verify_after: string | null;
  verified_at: string | null;
  updated_at: string;
}

const line = (s = "") => console.log(`  ${s}`);

function ageDays(iso: string | null): string {
  if (!iso) return "?";
  const days = Math.round((Date.now() - Date.parse(iso)) / 864e5);
  return days <= 0 ? "today" : `${days}d ago`;
}

/** Lowercase, non-alphanumerics to spaces — enough to compare a key with a title. */
function fold(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();
}

async function applyFloor(
  db: ReturnType<typeof createServiceClient>,
  facts: Fact[],
  titleOf: Map<string, string>
): Promise<void> {
  const candidates = facts.filter((f) => inferKind(f.key, f.value, f.kind as "durable") === "state" && f.kind === "durable");
  console.log(`1. kind floor: durable fact(s) that are really about now (${candidates.length})`);

  let fixed = 0;
  let problems = 0;
  for (const f of candidates) {
    const topic = titleOf.get(f.topic_id) ?? "?";
    const anchor = f.verified_at ?? f.updated_at;
    // Anchored at the last confirmation, not at now — an old plan must come out stale, not fresh.
    const verify = defaultVerifyAfter(topic, "state", new Date(anchor));
    const alreadyPast = verify !== null && Date.parse(verify) < Date.now();
    const ev = transientEvidence(f.key, f.value);
    line(`"${topic}" › ${f.key} = "${f.value.slice(0, 60)}" (confirmed ${ageDays(anchor)})`);
    line(`  evidence: ${ev?.why ?? "?"} — "${ev?.match ?? "?"}"`);
    line(
      `  → state, re-check ${verify?.slice(0, 10) ?? "?"}${alreadyPast ? "  ← ALREADY PAST: it will be labelled stale and asked about, not asserted" : ""}`
    );

    if (!APPLY) continue;
    if (!verify) {
      line("  FAILED: no verify date could be derived");
      problems++;
      continue;
    }
    const { error } = await db
      .from("memory_facts")
      .update({ kind: "state", verify_after: verify })
      .eq("id", f.id);
    if (error) {
      line(`  FAILED: ${error.message}`);
      problems++;
      continue;
    }
    // Re-read and verify that ONLY the two intended columns moved.
    const { data } = await db
      .from("memory_facts")
      .select("kind,verify_after,value,status,updated_at")
      .eq("id", f.id)
      .maybeSingle();
    const after = data as Partial<Fact> | null;
    // Timestamps are compared as INSTANTS, not as strings: Postgres returns microsecond precision
    // ("…T18:17:36.123456+00:00") while the value written came from toISOString() ("…T18:17:36.123Z"),
    // so a string comparison fails on every single row while the write is perfectly correct. The
    // first version of this check did exactly that and reported all 80 rows as failures.
    const sameInstant = (a?: string | null, b?: string | null): boolean =>
      typeof a === "string" && typeof b === "string" && Date.parse(a) === Date.parse(b);
    const drifted = [
      after?.kind !== "state" ? `kind=${after?.kind}` : "",
      !sameInstant(after?.verify_after, verify) ? `verify_after=${after?.verify_after}` : "",
      after?.value !== f.value ? "value" : "",
      after?.status !== f.status ? `status=${after?.status}` : "",
      // `updated_at` is a real invariant here: it drives both the retrieval floor and the age label,
      // so moving it would make an old plan look freshly confirmed — the lie this audit exists to undo.
      after?.updated_at !== f.updated_at ? "updated_at" : "",
    ].filter(Boolean);
    const ok = drifted.length === 0;
    line(
      ok
        ? "  reclassified: kind=state, verify_after set, value/status/updated_at untouched (verified)"
        : `  UNEXPECTED — moved: ${drifted.join(", ")}`
    );
    if (!ok) problems++;
    else fixed++;
  }

  if (candidates.length === 0) line("none — every stored fact is honestly typed");
  console.log(
    APPLY
      ? `\n   ${fixed} fact(s) re-classified, ${problems} problem(s). Nothing was deleted or rewritten.`
      : `\n   ${candidates.length} fact(s) would gain a re-check date. Values are never touched.`
  );
}

async function reportMirrors(
  db: ReturnType<typeof createServiceClient>,
  facts: Fact[],
  titleOf: Map<string, string>
): Promise<void> {
  console.log("\n2. second copies: facts restating what another table owns (report only)");

  const goals = ((
    await db.from("goals").select("title,status").then((r) => r.data ?? [])
  ) as { title: string | null; status: string }[]).filter((g) => g.title);
  const lists = ((await db.from("lists").select("name").then((r) => r.data ?? [])) as {
    name: string | null;
  }[]).filter((l) => l.name);

  const goalTitles = goals.map((g) => ({ title: g.title as string, folded: fold(g.title as string) }));
  const listNames = lists.map((l) => ({ name: l.name as string, folded: fold(l.name as string) }));

  const found: { fact: Fact; why: string }[] = [];
  for (const f of facts) {
    const key = fold(f.key);
    const value = fold(f.value);
    const reasons: string[] = [];

    // (a) the value counts milestones, or says the word — the milestone table's own truth.
    //     A bare "5/5" is NOT this: it needs the word goal/Ziel in sight, or the mood reading
    //     ("Stimmung = 5/5") gets filed as a goal mirror.
    if (/milestone|meilenstein/.test(value)) reasons.push("names milestones, which goal_milestones owns");
    else if (/\b\d\s*\/\s*\d\b/.test(f.value) && /\b(ziel|goal)/.test(key + " " + value))
      reasons.push("a goal progress counter (n/m), which the goal owns");

    // (b) it echoes a list that exists in the lists table
    for (const l of listNames) {
      if (l.folded.length >= 4 && (key === l.folded || value.includes(l.folded)))
        reasons.push(`restates the list "${l.name}"`);
    }

    // (c) the backlog is a table too
    if (value.includes("backlog")) reasons.push("restates a backlog item");

    // (d) the KEY names a goal, or a SHORT value just restates one. Length matters: an insight
    //     ABOUT a goal ("Too Good To Go statt kochen ist ein legitimer Weg, gesund zu essen") is
    //     not a copy of the goal, while "ziel = morgens Sport machen" is.
    for (const g of goalTitles) {
      if (g.folded.length < 5) continue;
      if (key.includes(g.folded)) reasons.push(`its key names the goal "${g.title}"`);
      else if (f.value.length <= 60 && value.includes(g.folded))
        reasons.push(`a short value restating the goal "${g.title}"`);
    }

    if (reasons.length) found.push({ fact: f, why: reasons.join("; ") });
  }

  if (found.length === 0) {
    line("none — nothing in the store is copying another table");
    return;
  }
  for (const hit of found) {
    line(`"${titleOf.get(hit.fact.topic_id) ?? "?"}" › ${hit.fact.key} [${hit.fact.kind}] = "${hit.fact.value.slice(0, 55)}"`);
    line(`  ${hit.why}`);
  }
  console.log(
    `\n   ${found.length} mirror candidate(s). A mirror is retired, not merged: it comes back every\n` +
      "   time the other table changes, so merging one only resets the clock."
  );
}

async function main(): Promise<void> {
  const db = createServiceClient();
  console.log(APPLY ? "memory audit — APPLYING\n" : "memory audit — DRY RUN (add --apply)\n");

  const count = async (status?: string): Promise<number> => {
    let q = db.from("memory_facts").select("id", { count: "exact", head: true });
    if (status) q = q.eq("status", status);
    const { count: c } = await q;
    return c ?? 0;
  };
  const activeBefore = await count("active");
  const totalBefore = await count();

  const { data: topicRows, error: tErr } = await db.from("memory_topics").select("id,title");
  if (tErr) throw new Error(tErr.message);
  const titleOf = new Map(
    ((topicRows ?? []) as { id: string; title: string }[]).map((t) => [t.id, t.title])
  );

  const { data, error } = await db
    .from("memory_facts")
    .select("id,topic_id,key,value,kind,status,verify_after,verified_at,updated_at")
    .eq("status", "active");
  if (error) throw new Error(error.message);
  const facts = (data ?? []) as Fact[];

  console.log(
    `   ${facts.length} active: ` +
      ["durable", "state", "derived"]
        .map((k) => `${facts.filter((f) => f.kind === k).length} ${k}`)
        .join(", ") +
      "\n"
  );

  await applyFloor(db, facts, titleOf);
  await reportMirrors(db, facts, titleOf);

  if (!APPLY) {
    console.log("\nNothing was written.");
    return;
  }
  const activeAfter = await count("active");
  const totalAfter = await count();
  const ok = activeAfter === activeBefore && totalAfter === totalBefore;
  console.log(
    `\nactive ${activeBefore} → ${activeAfter}, all facts ${totalBefore} → ${totalAfter} — ` +
      (ok ? "a re-classification cannot change either. verified" : "UNEXPECTED")
  );
  if (!ok) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
