import { createServiceClient } from "./supabase";
import { activeFactsIncludingExpired, isStandingInstruction, type FactKind, type MemoryFact } from "./memory";

// ── COMPACTION ───────────────────────────────────────────────────────────────
//
// HIS WORDS (2026-09-30), which are the specification:
//   "so was wie Kühlschrank ist einfach ein dynamischer Eintrag, der überschrieben werden muss. Und
//    auch quasi meine Hobbys oder meine Beziehung oder so, das kann ja nicht laufend wachsen. Das
//    wird ja irgendwann mal auch vom Kontext viel zu viel. Das heißt, wir müssen hin und wieder mal
//    den Kontext compacten. Wir müssen hin und wieder mal alles neu umstrukturieren."
//
// WHY IT IS URGENT, measured the same day: 688 active facts against a 2,600-character retrieval
// block. The block fills before everything relevant fits, and a fact written a minute ago can lose its
// slot to old filler. Growth is not a tidiness problem here; it is a correctness problem.
//
// WHAT IT MAY DO — the janitor's terms, the same ones memory-consolidate.ts already works by:
//   * MERGE a slot that exists twice under different names, keeping the newer value.
//   * RETIRE a value that is no longer true: a `state` fact past its re-check date for long enough
//     that asserting it would be a guess.
// WHAT IT MAY NEVER DO:
//   * touch a REGISTER. A register IS the current value (registers.ts); there is no history in it to
//     compact, and "the fridge" is not a fact that ages.
//   * touch a PINNED fact or a STANDING INSTRUCTION. A rule about how the assistant works is not a
//     fact that goes stale; isStandingInstruction decides that by key shape, here as everywhere.
//   * delete anything. "Retired" means status=superseded: the row stays readable forever and is
//     recorded with the reason it stopped being active. Compaction decides what is CURRENT, never what
//     exists.
//   * invent a value. Every retirement points at a row that existed and a rule that fired.
//
// Every run writes ONE row into memory_compaction_runs — what it read, kept, merged and retired, with
// the reasons — so "nothing was lost" stays an auditable claim rather than a slogan.

/** How long a `state` fact may sit past its re-check date before it stops being assertable. */
export const DEFAULT_STALE_GRACE_DAYS = 21;

export interface Retire {
  id: string;
  key: string;
  value: string;
  kind: FactKind;
  reason: string;
}

/** A retired row that has a survivor: the same slot under another name. */
export interface Merge extends Retire {
  intoId: string;
  intoKey: string;
}

export interface Skipped {
  id: string;
  key: string;
  why: string;
}

export interface CompactionPlan {
  read: number;
  kept: number;
  merge: Merge[];
  retire: Retire[];
  /** Rows it deliberately left alone, so what is kept is visible and not merely silent. */
  skipped: Skipped[];
}

export interface PlanOptions {
  now?: number;
  staleGraceDays?: number;
}

function days(ms: number): number {
  return Math.round(ms / 864e5);
}

function isProtected(f: MemoryFact): string | null {
  if (f.kind === "register") return "a register is the current value, not a fact that ages";
  if (f.pinned) return "pinned: it was pinned on purpose";
  if (isStandingInstruction(f.key)) return "a standing instruction: a rule is not a snapshot";
  return null;
}

/**
 * What a compaction would do, decided on facts alone — no database, so the rules can be tested and so
 * a dry run is the same code path as the real thing.
 */
export function planCompaction(facts: MemoryFact[], opts: PlanOptions = {}): CompactionPlan {
  const now = opts.now ?? Date.now();
  const graceMs = (opts.staleGraceDays ?? DEFAULT_STALE_GRACE_DAYS) * 864e5;

  const merge: Merge[] = [];
  const retire: Retire[] = [];
  const skipped: Skipped[] = [];
  const retired = new Set<string>();

  // 1. ONE SLOT, ONE NAME. Two active rows with the same key in different topics are the same thing
  //    stored twice — the two-notebook problem, which is why the older one goes.
  const byKey = new Map<string, MemoryFact[]>();
  for (const f of facts) {
    const k = f.key.trim().toLowerCase();
    const list = byKey.get(k) ?? [];
    list.push(f);
    byKey.set(k, list);
  }
  for (const [, list] of byKey) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) =>
      (b.updated_at ?? "").localeCompare(a.updated_at ?? "")
    );
    const [winner, ...losers] = sorted;
    if (isProtected(winner)) {
      // The newest copy is protected; the others still have to go, or the slot stays doubled.
      for (const l of losers) {
        retire.push({
          id: l.id,
          key: l.key,
          value: l.value,
          kind: l.kind,
          reason: `the same slot is kept elsewhere (${winner.key}, pinned): ${l.key}`,
        });
        retired.add(l.id);
      }
      continue;
    }
    for (const l of losers) {
      const why = isProtected(l);
      if (why) {
        skipped.push({ id: l.id, key: l.key, why });
        continue;
      }
      merge.push({
        id: l.id,
        key: l.key,
        value: l.value,
        kind: l.kind,
        intoId: winner.id,
        intoKey: winner.key,
        reason: `the same slot under another name — kept the newer value (${winner.updated_at?.slice(0, 10) ?? "unknown"} vs ${l.updated_at?.slice(0, 10) ?? "unknown"})`,
      });
      retired.add(l.id);
    }
  }

  // 2. A SNAPSHOT THAT NO LONGER HOLDS. A `state` fact is true until reality moves; once it is long
  //    past its re-check date, asserting it is a guess, and keeping it active makes it compete with
  //    what he actually just said.
  for (const f of facts) {
    if (retired.has(f.id)) continue;
    const why = isProtected(f);
    if (why) {
      skipped.push({ id: f.id, key: f.key, why });
      continue;
    }
    // A SHORT-LIVED FACT GOES THE MOMENT IT EXPIRED — no grace (2026-12-23). The 21 days below exist for a
    // snapshot that may still be true; a fact written with "only until …" said when it ends itself.
    if (f.expires_at && Date.parse(f.expires_at) <= now) {
      retire.push({
        id: f.id,
        key: f.key,
        value: f.value,
        kind: f.kind,
        reason: `a short-lived fact, expired ${f.expires_at.slice(0, 16).replace("T", " ")}`,
      });
      retired.add(f.id);
      continue;
    }
    if (f.kind !== "state" || !f.verify_after) continue;
    const due = Date.parse(f.verify_after);
    if (!Number.isFinite(due) || due > now - graceMs) continue;
    retire.push({
      id: f.id,
      key: f.key,
      value: f.value,
      kind: f.kind,
      reason: `a snapshot of one moment, unconfirmed for ${days(now - due)} days (re-check was due ${f.verify_after.slice(0, 10)})`,
    });
    retired.add(f.id);
  }

  return {
    read: facts.length,
    kept: facts.length - retired.size,
    merge,
    retire,
    skipped,
  };
}

export interface CompactionRun {
  id: string;
  started_at: string;
  finished_at: string | null;
  scope: string;
  read_count: number;
  kept: number;
  merged: number;
  retired: number;
  details: unknown;
  error: string | null;
}

/**
 * Do it. The plan is applied row by row — each retirement is its own update, so a failure half way
 * leaves a readable ledger row and rows that are either retired or not, never in between.
 */
export async function applyCompaction(plan: CompactionPlan, scope = "all"): Promise<string> {
  const db = createServiceClient();
  const now = new Date().toISOString();

  const { data: run, error: runErr } = await db
    .from("memory_compaction_runs")
    .insert({
      scope,
      read_count: plan.read,
      kept: plan.kept,
      merged: plan.merge.length,
      retired: plan.retire.length,
      details: {
        merge: plan.merge.map((m) => ({ key: m.key, value: m.value, reason: m.reason })),
        retire: plan.retire.map((r) => ({ key: r.key, value: r.value, reason: r.reason })),
        skipped: plan.skipped.map((s) => ({ key: s.key, why: s.why })),
      },
    })
    .select("id")
    .maybeSingle();
  if (runErr) throw new Error(runErr.message);
  const runId = (run as { id: string } | null)?.id;

  try {
    for (const m of plan.merge) {
      const { error } = await db
        .from("memory_facts")
        .update({ status: "superseded", superseded_by: m.intoId, source_ref: m.reason, updated_at: now })
        .eq("id", m.id);
      if (error) throw new Error(error.message);
    }
    for (const r of plan.retire) {
      const { error } = await db
        .from("memory_facts")
        .update({ status: "superseded", source_ref: r.reason, updated_at: now })
        .eq("id", r.id);
      if (error) throw new Error(error.message);
    }
    if (runId) {
      await db.from("memory_compaction_runs").update({ finished_at: now }).eq("id", runId);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (runId) {
      await db
        .from("memory_compaction_runs")
        .update({ finished_at: now, error: message })
        .eq("id", runId);
    }
    throw err;
  }

  return runId ?? "(no run row)";
}

/** The last few runs, for the report he can read. */
export async function recentCompactionRuns(limit = 5): Promise<CompactionRun[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("memory_compaction_runs")
    .select("id,started_at,finished_at,scope,read_count,kept,merged,retired,details,error")
    .order("started_at", { ascending: false })
    .limit(Math.max(1, Math.min(20, limit)));
  if (error) throw new Error(error.message);
  return (data ?? []) as CompactionRun[];
}

/** How many facts are active right now — the number compaction exists to keep in hand. */
export interface CompactionSummary {
  read: number;
  kept: number;
  merged: number;
  retired: number;
  skipped: number;
  runId: string;
}

/**
 * The nightly shape of compaction: read the store, plan, apply, report. One function so the cron and
 * the CLI cannot drift into doing two different things — and so a night that failed says so in its
 * own ledger row instead of looking like a night with nothing to do.
 */
export async function compactMemory(scope = "nightly"): Promise<CompactionSummary> {
  // WITH the expired ones (2026-12-23): getActiveFacts() already hides an expired short-lived fact from
  // every reader, so a planner fed from it could never see the row it is supposed to bury.
  const facts = await activeFactsIncludingExpired();
  const plan = planCompaction(facts);
  const runId = await applyCompaction(plan, scope);
  return {
    read: plan.read,
    kept: plan.kept,
    merged: plan.merge.length,
    retired: plan.retire.length,
    skipped: plan.skipped.length,
    runId,
  };
}

export async function activeFactCount(): Promise<number> {
  const db = createServiceClient();
  const { count, error } = await db
    .from("memory_facts")
    .select("id", { count: "exact", head: true })
    .eq("status", "active");
  if (error) throw new Error(error.message);
  return count ?? 0;
}
