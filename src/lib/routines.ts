// ROUTINES — a SEQUENCE for the morning, not another list (2026-11-29).
//
// His ask: "i can create a routine and i can build routine blocks. when i then start the timer, the routine starts
// with the first routine block e.g. stretching … when i press Done, it moves on to the next routine block …
// basically what i am hoping is that this will help me streamline my morning."
//
// What this file is NOT: another todo store. Nothing here appears in Today, nothing is planned for a day, and the
// order+length of the blocks is the whole product — which is exactly what a list cannot express.
//
// The ONE connection to the rest of the app is `goal_id` on a block: a block that names a streak ("Stretching")
// advances that streak when he presses Done (his decision). The evidence is written with the SAME identity the
// flame's tap uses — source 'manual', source_ref = the day — so the database's once-per-day rule still holds and a
// routine tap plus a sentence in the chat can never count one day twice (the bug fixed on 2026-11-28).

import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";
import { evidenceForDay, getHabitSummaries, recordEvidence, syncHabitProgress } from "./habits";

export interface RoutineBlock {
  id: string;
  routine_id: string;
  title: string;
  minutes: number;
  position: number;
  /** The streak this block advances, if any. NULL = neutral block. */
  goal_id: string | null;
  goal_title: string | null;
}

export interface Routine {
  id: string;
  title: string;
  position: number;
  blocks: RoutineBlock[];
}

/** A block is 1–180 minutes; anything else is a typo, not an intention. */
export function clampMinutes(value: unknown, fallback = 5): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(180, Math.max(1, Math.round(n)));
}

/**
 * WHICH ROUTINE THE TAB OPENS ON (2026-12-16, his ask: "kannst du so den default tab ändern, der aufgeht um
 * 16 uhr. und dann auf morning routine umsteigen um 4 uhr?"). He has two: "morgen routine" and "abend routine".
 * The evening one from 16:00, the morning one from 04:00 — the two hours he named. Matched on the title, because
 * that is the only thing a routine carries; a title that says neither falls back to the first routine, so a new
 * routine never leaves the tab empty. Pure: takes the time as an argument.
 */
export function defaultRoutineFor(
  routines: { id: string; title: string }[],
  at: Date = new Date()
): string | null {
  if (routines.length === 0) return null;
  const hour = at.getHours();
  const evening = hour >= 16 || hour < 4;
  const wanted = evening ? /abend/i : /morgen/i;
  return (routines.find((r) => wanted.test(r.title)) ?? routines[0]).id;
}

export async function listRoutines(): Promise<Routine[]> {
  const db = createServiceClient();
  const [routinesRes, blocksRes, goalsRes] = await Promise.all([
    db.from("routines").select("id,title,position").order("position", { ascending: true }),
    db
      .from("routine_blocks")
      .select("id,routine_id,title,minutes,position,goal_id")
      .order("position", { ascending: true }),
    db.from("goals").select("id,title"),
  ]);
  if (routinesRes.error) throw new Error(routinesRes.error.message);
  if (blocksRes.error) throw new Error(blocksRes.error.message);

  const goalTitles = new Map(
    ((goalsRes.data ?? []) as { id: string; title: string }[]).map((g) => [g.id, g.title])
  );
  const blocks = ((blocksRes.data ?? []) as Omit<RoutineBlock, "goal_title">[]).map((b) => ({
    ...b,
    minutes: clampMinutes(b.minutes),
    goal_title: b.goal_id ? goalTitles.get(b.goal_id) ?? null : null,
  }));

  return ((routinesRes.data ?? []) as { id: string; title: string; position: number }[]).map((r) => ({
    ...r,
    blocks: blocks.filter((b) => b.routine_id === r.id),
  }));
}

export async function createRoutine(title: string): Promise<Routine> {
  const clean = title.trim();
  if (!clean) throw new Error("A routine needs a name.");
  const db = createServiceClient();
  const { data: last } = await db
    .from("routines")
    .select("position")
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const position = ((last as { position?: number } | null)?.position ?? -1) + 1;
  const { data, error } = await db
    .from("routines")
    .insert({ title: clean.slice(0, 80), position })
    .select("id,title,position")
    .single();
  if (error) throw new Error(error.message);
  return { ...(data as { id: string; title: string; position: number }), blocks: [] };
}

export async function renameRoutine(id: string, title: string): Promise<void> {
  const clean = title.trim();
  if (!clean) throw new Error("A routine needs a name.");
  const db = createServiceClient();
  const { error } = await db
    .from("routines")
    .update({ title: clean.slice(0, 80), updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteRoutine(id: string): Promise<void> {
  const db = createServiceClient();
  const { error } = await db.from("routines").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export interface BlockInput {
  title: string;
  minutes?: number;
  goal_id?: string | null;
}

/** Appended at the end: building a routine is laying blocks in a row, so the new one goes last. */
export async function addBlock(routineId: string, input: BlockInput): Promise<RoutineBlock> {
  const title = input.title.trim();
  if (!title) throw new Error("A block needs a title.");
  const db = createServiceClient();
  const { data: last } = await db
    .from("routine_blocks")
    .select("position")
    .eq("routine_id", routineId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const position = ((last as { position?: number } | null)?.position ?? -1) + 1;
  const { data, error } = await db
    .from("routine_blocks")
    .insert({
      routine_id: routineId,
      title: title.slice(0, 80),
      minutes: clampMinutes(input.minutes),
      position,
      goal_id: input.goal_id ?? null,
    })
    .select("id,routine_id,title,minutes,position,goal_id")
    .single();
  if (error) throw new Error(error.message);
  return { ...(data as Omit<RoutineBlock, "goal_title">), goal_title: null };
}

export async function updateBlock(
  id: string,
  patch: { title?: string; minutes?: number; goal_id?: string | null; position?: number }
): Promise<void> {
  const clean: Record<string, unknown> = {};
  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (!title) throw new Error("A block needs a title.");
    clean.title = title.slice(0, 80);
  }
  if (patch.minutes !== undefined) clean.minutes = clampMinutes(patch.minutes);
  if (patch.goal_id !== undefined) clean.goal_id = patch.goal_id || null;
  if (patch.position !== undefined) clean.position = patch.position;
  if (Object.keys(clean).length === 0) return;
  const db = createServiceClient();
  const { error } = await db.from("routine_blocks").update(clean).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteBlock(id: string): Promise<void> {
  const db = createServiceClient();
  const { error } = await db.from("routine_blocks").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

/** Swap a block with its neighbour — the one edit a sequence needs and a list does not. */
export async function moveBlock(id: string, delta: number): Promise<void> {
  const db = createServiceClient();
  const { data: block } = await db
    .from("routine_blocks")
    .select("id,routine_id,position")
    .eq("id", id)
    .maybeSingle();
  const row = block as { id: string; routine_id: string; position: number } | null;
  if (!row) return;
  const { data: siblings } = await db
    .from("routine_blocks")
    .select("id,position")
    .eq("routine_id", row.routine_id)
    .order("position", { ascending: true });
  const list = (siblings ?? []) as { id: string; position: number }[];
  const at = list.findIndex((b) => b.id === id);
  const to = at + delta;
  if (at === -1 || to < 0 || to >= list.length) return;
  const order = [...list];
  const [moved] = order.splice(at, 1);
  order.splice(to, 0, moved);
  // Rewrite the whole run: dense positions, so a gap can never make two blocks look equal.
  await Promise.all(
    order.map((b, index) => db.from("routine_blocks").update({ position: index }).eq("id", b.id))
  );
}

export interface BlockDone {
  ok: boolean;
  /** True when this call actually wrote a new streak day. */
  recorded: boolean;
  /** True when the day was already in the ledger (a tap, a task, or an earlier Done). */
  alreadyRecorded: boolean;
  goalTitle: string | null;
  streak: number | null;
  day: string;
  error?: string;
}

/**
 * "Done" on a block. Neutral blocks do nothing; a block that names a streak records TODAY for it — once, whatever
 * door wrote the day first.
 */
export async function completeBlock(blockId: string): Promise<BlockDone> {
  const day = logicalDay();
  const db = createServiceClient();
  const { data, error } = await db
    .from("routine_blocks")
    .select("id,title,goal_id")
    .eq("id", blockId)
    .maybeSingle();
  if (error) return { ok: false, recorded: false, alreadyRecorded: false, goalTitle: null, streak: null, day, error: error.message };
  const block = data as { id: string; title: string; goal_id: string | null } | null;
  if (!block) {
    return { ok: false, recorded: false, alreadyRecorded: false, goalTitle: null, streak: null, day, error: "That block no longer exists." };
  }
  if (!block.goal_id) {
    // A neutral block: the timer is the whole point, nothing is counted.
    return { ok: true, recorded: false, alreadyRecorded: false, goalTitle: null, streak: null, day };
  }

  const { data: goal } = await db.from("goals").select("id,title").eq("id", block.goal_id).maybeSingle();
  const goalTitle = (goal as { title?: string } | null)?.title ?? null;

  const existing = await evidenceForDay(block.goal_id, day);
  if (existing.length > 0) {
    const summary = (await getHabitSummaries([block.goal_id]).catch(() => null))?.get(block.goal_id);
    return {
      ok: true,
      recorded: false,
      alreadyRecorded: true,
      goalTitle,
      streak: summary?.streak ?? null,
      day,
    };
  }

  await recordEvidence({ goalId: block.goal_id, source: "manual", sourceRef: day, day });
  await syncHabitProgress(block.goal_id);
  const summary = (await getHabitSummaries([block.goal_id]).catch(() => null))?.get(block.goal_id);
  return { ok: true, recorded: true, alreadyRecorded: false, goalTitle, streak: summary?.streak ?? null, day };
}
