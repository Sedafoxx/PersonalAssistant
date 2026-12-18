import { createServiceClient } from "./supabase";
import { getTopics, getActiveFacts } from "./memory";

// --- open loops -------------------------------------------------------------
//
// One thread per person or project, with a state we can MOVE (open → waiting →
// done) instead of a memory fact that only ever holds a single value. A memory
// topic called "Open Loops" already holds four facts as prose; this module
// turns them into real rows so a thread can be listed, aged and closed.

const COLS =
  "id,subject,thread,state,waiting_on,detail,due_date,kind,next_step,last_touched_at,created_at,updated_at";

export type LoopState = "open" | "waiting" | "done";
export type WaitingOn = "you" | "them" | null;
/**
 * What the thread is ABOUT. A coach plans against people and projects; `topic` is
 * the honest default for a thread that is neither (and for the rows that existed
 * before this was recorded).
 */
export type LoopKind = "person" | "project" | "topic";

export interface OpenLoop {
  id: string;
  subject: string;
  thread: string;
  state: LoopState;
  waiting_on: WaitingOn;
  detail: string | null;
  due_date: string | null;
  kind: LoopKind;
  /** The ONE next concrete move. A thread with a state but no next step is a note. */
  next_step: string | null;
  last_touched_at: string;
  created_at: string;
  updated_at: string;
}

function isDayString(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

export async function listLoops(opts?: {
  subject?: string;
  state?: string;
  limit?: number;
}): Promise<OpenLoop[]> {
  try {
    const db = createServiceClient();
    let q = db.from("open_loops").select(COLS);
    if (opts?.state) q = q.eq("state", opts.state);
    if (opts?.subject) q = q.ilike("subject", `%${opts.subject.trim()}%`);
    q = q
      .order("last_touched_at", { ascending: false })
      .limit(opts?.limit ?? 50);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data ?? []) as OpenLoop[];
  } catch {
    return [];
  }
}

export async function getLoop(id: string): Promise<OpenLoop | null> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("open_loops")
    .select(COLS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as OpenLoop) ?? null;
}

/**
 * The open threads whose words match what he just said — so `update_loop` does not need a UUID either.
 * Same reason and same two-pass shape as findOpenCommitments (2026-10-03): a lookup path that requires an
 * id he has to dig out of a tool log is a path that does not get used.
 *
 * Returns a LIST, and the caller decides what to do when several threads match. A subject alone is often
 * legitimately ambiguous (one person, several threads) — that is not an error, it is a question.
 */
export async function findOpenLoops(query: string): Promise<OpenLoop[]> {
  const needle = (query ?? "").trim().toLowerCase();
  if (!needle) return [];
  const open = (await listLoops({ limit: 100 })).filter((l) => l.state !== "done");
  const direct = open.filter(
    (l) => l.subject.toLowerCase().includes(needle) || l.thread.toLowerCase().includes(needle)
  );
  if (direct.length) return direct;
  const words = needle.split(/\s+/).filter((w) => w.length > 3);
  if (!words.length) return [];
  return open.filter((l) => {
    const hay = `${l.subject} ${l.thread} ${l.detail ?? ""}`.toLowerCase();
    return words.some((w) => hay.includes(w));
  });
}

// Words that say nothing about WHICH thread it is. Same shape as the promise list: an article or a filler
// verb must not be what decides that something is closed.
const THREAD_STOPWORDS = new Set([
  "ich", "du", "der", "die", "das", "und", "mal", "noch", "morgen", "heute",
  "dann", "auch", "mit", "fuer", "für", "ein", "eine", "einen", "mich", "mir",
  "the", "and", "for", "will", "werde", "muss", "soll", "habe", "hat",
  "wie", "was", "wer", "war", "ist", "sind", "sich", "auf", "aus", "bei",
  "ihre", "seine", "sein", "nicht",
]);

function threadWords(text: string): Set<string> {
  return new Set(
    String(text ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9äöüß]+/g, " ")
      .split(" ")
      .filter((w) => w.length >= 3 && !THREAD_STOPWORDS.has(w))
  );
}

/**
 * DOES THE QUERY NAME THE THREAD — or only the person? (2026-12-18, from his Denise briefing)
 *
 * `findOpenLoops` matches the SUBJECT as readily as the thread, and that is right for finding: one person
 * carries several threads. It is not right for CLOSING. On 2026-12-13 he wrote "denise schreiben ist
 * erledigt", `update_loop {query:"Denise", state:"done"}` found the single open Denise loop and shut
 * "Nachfragen, wie ihre Nachhilfe-Weihnachtsfeier im 22. war" — the question he had said he wanted to ask.
 * Four days later the briefing for her had no question left in it, and he noticed.
 *
 * So a close has to touch the THREAD itself: the query is the thread's text (or a phrase / long word out of
 * it), or it carries at least one of the thread's own content words. A subject-only match is a question
 * ("which Denise thread?"), never a close.
 */
export function namesThread(query: string, thread: string): boolean {
  const norm = (s: string) =>
    String(s ?? "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9äöüß]+/g, " ")
      .trim();
  const q = norm(query);
  const t = norm(thread);
  if (!q || !t) return false;
  if (q === t) return true;
  const raw = q.split(" ").filter(Boolean);
  // A phrase, or one long word, that appears in the thread's own text.
  if ((raw.length >= 2 || q.length >= 10) && t.includes(q)) return true;
  const wordsQ = threadWords(q);
  if (wordsQ.size === 0) return false;
  for (const w of threadWords(t)) if (wordsQ.has(w)) return true;
  return false;
}

// Create or update the thread identified by (subject, thread). The unique
// partial index on the normalized pair is what makes this an upsert rather than
// a way to pile up duplicate threads: writing the same subject+thread again
// UPDATES the live row.
export async function upsertLoop(input: {
  subject: string;
  thread: string;
  state?: LoopState;
  waiting_on?: WaitingOn;
  detail?: string;
  due_date?: string | null;
  kind?: LoopKind;
  next_step?: string | null;
}): Promise<OpenLoop> {
  const subject = input.subject.trim();
  const thread = input.thread.trim();
  if (!subject || !thread) {
    throw new Error("An open loop needs a subject and a thread.");
  }

  const db = createServiceClient();
  const now = new Date().toISOString();

  const { data: existing, error: readErr } = await db
    .from("open_loops")
    .select(COLS)
    .eq("subject_norm", subject.toLowerCase())
    .eq("thread_norm", thread.toLowerCase())
    .neq("state", "done")
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);

  if (existing) {
    const patch: Record<string, unknown> = {
      last_touched_at: now,
      updated_at: now,
    };
    if (input.state !== undefined) patch.state = input.state;
    if (input.waiting_on !== undefined) patch.waiting_on = input.waiting_on;
    if (input.detail !== undefined) patch.detail = input.detail.trim() || null;
    if (input.due_date !== undefined)
      patch.due_date = isDayString(input.due_date) ? input.due_date : null;
    if (input.kind !== undefined) patch.kind = input.kind;
    if (input.next_step !== undefined)
      patch.next_step = input.next_step?.trim() || null;

    const { data, error } = await db
      .from("open_loops")
      .update(patch)
      .eq("id", (existing as OpenLoop).id)
      .select(COLS)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data as OpenLoop;
  }

  const { data, error } = await db
    .from("open_loops")
    .insert({
      subject,
      thread,
      state: input.state ?? "open",
      waiting_on: input.waiting_on ?? null,
      detail: input.detail?.trim() || null,
      due_date: isDayString(input.due_date) ? input.due_date : null,
      kind: input.kind ?? "topic",
      next_step: input.next_step?.trim() || null,
      last_touched_at: now,
    })
    .select(COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as OpenLoop;
}

// Move a thread's state. Used by the coach and by the loop card's one action.
export async function setLoopState(
  id: string,
  state: LoopState,
  waiting_on?: WaitingOn
): Promise<void> {
  const db = createServiceClient();
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = {
    state,
    last_touched_at: now,
    updated_at: now,
  };
  // Waiting only makes sense while the loop is waiting; leaving it set on a
  // done row would misrepresent who owes the next move.
  if (waiting_on !== undefined) patch.waiting_on = waiting_on;
  else if (state === "done") patch.waiting_on = null;

  const { error } = await db.from("open_loops").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

// Loops that have not been touched in `days` (default 14) and are not done —
// the ones quietly going stale.
export async function staleLoops(days = 14): Promise<OpenLoop[]> {
  try {
    const db = createServiceClient();
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await db
      .from("open_loops")
      .select(COLS)
      .neq("state", "done")
      .lt("last_touched_at", cutoff)
      .order("last_touched_at", { ascending: true })
      .limit(50);
    if (error) throw new Error(error.message);
    return (data ?? []) as OpenLoop[];
  } catch {
    return [];
  }
}

// Turn the "Open Loops" memory topic's active facts into real rows. Seeds ONLY
// when the table is empty, so it is a no-op on every later run and can never
// overwrite a thread the user has since moved by hand. Returns how many loops
// were created (0 when it was a no-op).
export async function seedLoopsFromMemory(): Promise<number> {
  try {
    const db = createServiceClient();
    const { count, error: countErr } = await db
      .from("open_loops")
      .select("id", { count: "exact", head: true });
    if (countErr) throw new Error(countErr.message);
    if ((count ?? 0) > 0) return 0;

    // Which topic holds the threads? Matched by SLUG FIRST, because the display title moves and
    // the slug is what survives a rename.
    //
    // This lookup used to know only the English names ("open loops", "loop"), and the 2026-09-20
    // language cleanup renamed the topic to "Offene Fäden" — so the seed silently returned 0 on
    // every run instead of failing. Found by memory-test check 6 on 2026-09-22, long after the
    // rename: a lookup that can only fail quietly needs to be visible, which is why the German
    // names are now listed explicitly and a loose match is the last resort rather than the hope.
    const topics = await getTopics();
    const topic =
      topics.find((t) => t.slug === "offene-faeden") ??
      topics.find((t) => t.slug === "open-loops") ??
      topics.find((t) => t.title.toLowerCase().trim() === "offene fäden") ??
      topics.find((t) => t.title.toLowerCase().trim() === "open loops") ??
      topics.find((t) => /loop|fäden|faeden/.test(t.title.toLowerCase()));
    if (!topic) return 0;

    const facts = await getActiveFacts(topic.id);
    if (!facts.length) return 0;

    let created = 0;
    // One loop per fact. The fact's key is the subject (a person or project)
    // and its value is the thread — the same shape the four existing facts use.
    for (const fact of facts) {
      try {
        const { data: exists } = await db
          .from("open_loops")
          .select("id")
          .eq("subject_norm", fact.key.toLowerCase())
          .eq("thread_norm", fact.value.toLowerCase())
          .neq("state", "done")
          .maybeSingle();
        if (exists) continue;
        await upsertLoop({
          subject: fact.key,
          thread: fact.value,
          state: "open",
          detail: fact.value,
        });
        created++;
      } catch {
        // non-fatal: one bad fact must not stop the seed
      }
    }
    return created;
  } catch {
    return 0;
  }
}
