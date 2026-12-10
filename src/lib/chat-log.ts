import { createServiceClient } from "./supabase";
import { logicalDay } from "./dates";
import type { ChatMedia } from "./media";

// Columns every reader returns. `media` is the picture a turn carried (migration 0053): the screen renders it,
// the model gets its reading (lib/media.ts contentForModel), and a transcript without it would show a photo as
// an empty message.
const MESSAGE_COLS = "role,content,created_at,media";

// Persist chat turns so the suggestion engine can learn from how the user
// actually talks to the assistant (where it fails, what they repeat, what they
// reach for), and so a conversation can be resumed — on ANY device.
//
// Addressing is `conversation_id` (see lib/conversations.ts). `client_id` is still written
// as provenance, and still read by the two legacy readers that want "the newest turns
// overall" (the suggestion engine and the commitment capture check). It is no longer how a
// thread is found — that was the bug that left 946 rows in 14 unreachable threads, because
// a browser is not a user.
//
// Best-effort — never let a logging error break the chat reply.
export interface LogChatOptions {
  conversationId?: string | null;
  clientId?: string | null;
  /**
   * When the user actually sent the message (epoch ms), 2026-10-14.
   *
   * This function is called ONCE PER TURN, AT THE END, with both rows — so until now the user row carried
   * the time the answer was written, and the transcript claimed he had asked at the moment the reply
   * arrived. The consequence was not cosmetic: the wait was recorded NOWHERE, so "it feels slow" could
   * never be checked, and the thread showed him his own message minutes late. Passing the request's start
   * makes the two rows bracket the turn — the gap between them IS the latency.
   */
  startedAt?: number | null;
}

/**
 * Persist chat turns.
 *
 * Returns the ids of the rows it writes, in order, so a memory extracted from a
 * turn can point back at the exact exchange it came from (M2 provenance). An
 * empty array means nothing was written — a logging failure is never fatal.
 */
export async function logChatMessages(
  msgs: { role: "user" | "assistant"; content: string; media?: ChatMedia | null }[],
  opts: LogChatOptions = {}
): Promise<string[]> {
  // EXPLICIT, INCREASING created_at (2026-10-04). Both rows used to be written in one insert with the
  // column default, so they shared a timestamp — Postgres now() is the transaction time — and every reader
  // orders by created_at alone. For a tie the order is unspecified, and it came back wrong: on 2026-10-04
  // all 300 user+assistant pairs in the table were tied and PostgREST returned the USER row first in every
  // one of them, so after the readers' `.reverse()` the reply rendered ABOVE the question and the bottom of
  // the conversation was his own message. His report: "when i refresh the tab, i often dont see the last
  // message of Nova." One millisecond per row makes the order a fact instead of a coin flip.
  const base = Date.now();
  // The user row carries when he ASKED; the assistant row carries when it ANSWERED (2026-10-14).
  // Still explicit and still strictly increasing, so the ordering fix of 2026-10-04 above is untouched —
  // the gap simply became meaningful instead of one millisecond.
  //
  // STRICTLY INCREASING FOR ANY BATCH, not just the two-row turn (2026-12-10). `asked + index` on top of the
  // per-role choice COLLIDED as soon as one call carried more than one turn: with four rows (question, answer,
  // question, answer) both the first answer and the second question landed on `asked + 2`, so every reader that
  // takes "the newest n" by `created_at` had a tie to break — and `conversations-test` caught it returning the
  // OLDEST pair as the model's window. A stamp that must be comparable may never depend on the role.
  const asked = typeof opts.startedAt === "number" ? opts.startedAt : base;
  let stamp = Math.min(asked, base) - 1;
  const rows = msgs
    .map((m) => {
      const wanted = m.role === "user" ? Math.min(asked, base) : Math.max(base, asked + 1);
      stamp = Math.max(stamp + 1, wanted);
      return {
        role: m.role,
        content: m.content.trim(),
        media: m.media ?? null,
        client_id: opts.clientId ?? null,
        conversation_id: opts.conversationId ?? null,
        created_at: new Date(stamp).toISOString(),
      };
    })
    // A PICTURE WITHOUT WORDS IS STILL A TURN (2026-11-23): "sending only a photo" is the common case now that
    // the photo is the message, and a row with no text must not be dropped on the floor.
    .filter((m) => m.content.length > 0 || m.media !== null);
  if (rows.length === 0) return [];
  try {
    const db = createServiceClient();
    const { data, error } = await db.from("chat_messages").insert(rows).select("id");
    if (error) throw new Error(error.message);
    return ((data ?? []) as { id: string }[]).map((r) => r.id);
  } catch {
    return [];
  }
}

/** One message by id — what a background retry needs to know what it is answering (2026-10-18). */
export async function getChatMessage(
  id: string
): Promise<{
  id: string;
  role: string;
  content: string;
  created_at: string;
  conversation_id: string | null;
  media: ChatMedia | null;
} | null> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("chat_messages")
    .select("id,role,content,created_at,conversation_id,media")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (
    (data as {
      id: string;
      role: string;
      content: string;
      created_at: string;
      conversation_id: string | null;
      media: ChatMedia | null;
    } | null) ?? null
  );
}

export interface ChatMessageRow {
  role: string;
  content: string;
  created_at: string;
  /** The picture/file this turn carried, if any (migration 0053). */
  media?: ChatMedia | null;
}

/**
 * Puts a thread back in the order a conversation reads: by time, and — when two rows share an instant —
 * with the QUESTION before the ANSWER.
 *
 * This exists because of the 300 historical tie groups written before 2026-10-04 (see logChatMessages).
 * Those rows cannot be re-dated without inventing history, so the readers fix the order at read time: a
 * user row and an assistant row at the same timestamp are, by definition of how this app writes them, a
 * question and its reply. Sorting is stable, so anything genuinely ambiguous keeps its stored order.
 */
export function orderTurns(rows: ChatMessageRow[]): ChatMessageRow[] {
  return [...rows].sort((a, b) => {
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    if (ta !== tb) return ta - tb;
    if (a.role === b.role) return 0;
    return a.role === "user" ? -1 : 1;
  });
}

/**
 * THE CHEAPEST QUESTION IN THE APP: "what is the newest row in this conversation?" (2026-12-09)
 *
 * His report — *"manchmal ist eine Nachricht von Nova schon ready, aber ich muss den browser refreshen"* — is a
 * question about HOW the panel learns that something arrived. It knew of three doors, and only ever watched one: its
 * own stream. An answer can also be written by the queue (a `chat_turn` job that outlived its request), by the phone's
 * poke, or by the morning run — and then the row exists while the screen knows nothing. So the panel asks this
 * instead: one row, one column, no model, no thread. When the timestamp moves, it re-reads.
 */
export async function newestMessageAt(conversationId: string): Promise<string | null> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("chat_messages")
    .select("created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return (data as { created_at: string } | null)?.created_at ?? null;
}

export async function getRecentChat(limit = 40): Promise<ChatMessageRow[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("chat_messages")
    .select(MESSAGE_COLS)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  // Return chronological (oldest first) for readable digests — orderTurns also puts a question before its
  // answer when the two share a timestamp.
  return orderTurns((data ?? []) as ChatMessageRow[]);
}

// Recent turns for ONE conversation, oldest first — the model's context window.
//
// This is the read that makes "continue on my phone" work: it is addressed by
// conversation_id, which the server owns, so any device that opens the same conversation
// gets the same history.
export async function getConversationTurns(
  conversationId: string,
  limit = 40
): Promise<ChatMessageRow[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("chat_messages")
    .select(MESSAGE_COLS)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return orderTurns((data ?? []) as ChatMessageRow[]);
}

/**
 * Where a day-bounded window STARTS, in ISO: the app's day, at its 04:00 boundary.
 *
 * The chat is now divided by day (lib/chat-days.ts), so the history should be bounded by the same unit
 * rather than by a raw turn count. A day starts at 04:00 local — the boundary logicalDay() already uses
 * for todos and reflections — so a 01:30 message belongs to the day that is ending.
 */
function dayWindowStart(days: number, now = new Date()): string {
  const [y, m, d] = logicalDay(now).split("-").map(Number);
  return new Date(y, m - 1, d - (days - 1), 4, 0, 0).toISOString();
}

/**
 * The last `days` app-days of ONE conversation, newest `maxTurns` turns at most.
 *
 * WHY DAYS AND NOT A TURN COUNT (2026-10-09, his ask): "i believe right now you fetched all messages
 * instead of just the 2 days." A fixed 40 turns means "the whole week" when he writes little and "two
 * hours" when he writes a lot; the day is the unit both he and the UI think in, so the model and the
 * screen read the same two days. `maxTurns` stays as a HARD CEILING so one very long day cannot grow the
 * context without limit — days decide the floor, the cap decides the ceiling.
 */
export async function getConversationWindow(
  conversationId: string,
  opts: { days?: number; maxTurns?: number; before?: string } = {}
): Promise<ChatMessageRow[]> {
  const days = opts.days ?? 2;
  const maxTurns = opts.maxTurns ?? 200;
  const db = createServiceClient();
  let query = db
    .from("chat_messages")
    .select(MESSAGE_COLS)
    .eq("conversation_id", conversationId)
    .gte("created_at", dayWindowStart(days));
  // `before` exists because the route now writes his message BEFORE it answers (2026-10-15): the history read
  // would otherwise return that row and the context would contain his sentence twice — once from history,
  // once as the turn that is being answered. "The thread as it was when he asked" is also just the honest
  // thing to hand the model.
  if (opts.before) query = query.lt("created_at", opts.before);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(maxTurns);
  if (error) throw new Error(error.message);
  return orderTurns((data ?? []) as ChatMessageRow[]);
}

// What the UI renders: the same day window as the model, only with a higher turn ceiling — the screen
// shows what the day contains even though the model reads at most a few dozen of those turns.
export async function getThreadTurns(
  conversationId: string,
  limit = 200
): Promise<ChatMessageRow[]> {
  return getConversationTurns(conversationId, limit);
}

// --- the legacy client_id path ----------------------------------------------
// Still here because the suggestion engine and the commitment capture check read "the
// newest turns across everything", and because a tab that is already open keeps sending
// its old client_id until it reloads. Nothing new should address history this way.

export async function getConversation(
  clientId: string,
  limit = 40
): Promise<ChatMessageRow[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("chat_messages")
    .select(MESSAGE_COLS)
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return orderTurns((data ?? []) as ChatMessageRow[]);
}

// Full visible thread for ONE conversation (client_id), oldest first — this is
// what the UI uses to restore history on mount / mode change. A wider window
// than getConversation (which stays at 40 for the model context).
export async function getThread(
  clientId: string,
  limit = 200
): Promise<ChatMessageRow[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("chat_messages")
    .select(MESSAGE_COLS)
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return orderTurns((data ?? []) as ChatMessageRow[]);
}
