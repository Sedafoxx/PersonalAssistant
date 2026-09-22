import { createServiceClient } from "./supabase";

// CONVERSATIONS: an object the server owns, so a chat follows you between devices.
//
// Why this exists (measured, 2026-09-20): history was stored but ADDRESSED per browser —
// `chat_messages.client_id` came from localStorage, so 946 rows sat in 14 threads that no
// device but their own could find. Address must come from the server; identity must never
// come from the browser.
//
// `client_id` is still written on every row as PROVENANCE ("this thread started on that
// browser"), and the legacy readers (suggestions, commitment capture) still read across it.
// It is not an address any more.

export interface Conversation {
  id: string;
  title: string | null;
  updated_at: string;
  created_at: string;
  /** How many turns it holds, when the count came back with the row. */
  turns?: number;
}

const COLS = "id,title,created_at,updated_at";

/**
 * Newest activity first — the order the sidebar shows. Never throws: an empty list is a
 * usable answer, an error page is not.
 *
 * The turn count comes from PostgREST embedding the FK (`chat_messages(count)`). If that
 * shape is unavailable the list still works, just without counts — which is why the
 * fallback is a plain select rather than a failure.
 */
export async function listConversations(limit = 50): Promise<Conversation[]> {
  const db = createServiceClient();
  const withCounts = await db
    .from("conversations")
    .select(`${COLS},chat_messages(count)`)
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (!withCounts.error) {
    return ((withCounts.data ?? []) as unknown[]).map((row) => {
      const r = row as Record<string, unknown> & { chat_messages?: { count: number }[] };
      return {
        id: String(r.id),
        title: (r.title as string | null) ?? null,
        created_at: String(r.created_at),
        updated_at: String(r.updated_at),
        turns: r.chat_messages?.[0]?.count ?? undefined,
      };
    });
  }

  const plain = await db
    .from("conversations")
    .select(COLS)
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (plain.error) return [];
  return (plain.data ?? []) as Conversation[];
}

/** One conversation's metadata, or null when the id does not exist (a stale link, a
 *  conversation from a deleted install — a null is an answer, not an error). */
export async function getConversation(id: string): Promise<Conversation | null> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("conversations")
      .select(COLS)
      .eq("id", id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return (data as Conversation | null) ?? null;
  } catch {
    return null;
  }
}

export async function createConversation(opts: { originClientId?: string | null } = {}): Promise<Conversation> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("conversations")
    .insert({ origin_client_id: opts.originClientId ?? null })
    .select(COLS)
    .maybeSingle();
  if (error || !data) throw new Error(error?.message ?? "could not create a conversation");
  return data as Conversation;
}

/**
 * Mark the conversation as active. This is what keeps the sidebar ordered by "what I was
 * doing last" instead of by when the thread was born.
 */
export async function touchConversation(id: string): Promise<void> {
  try {
    const db = createServiceClient();
    await db.from("conversations").update({ updated_at: new Date().toISOString() }).eq("id", id);
  } catch {
    // never fatal: an untitled, unsorted conversation is better than a failed turn
  }
}

/**
 * WHICH conversation is current — the one fact every device must agree on.
 *
 * This is the piece that was missing until 2026-09-22: the address of a conversation lived on the
 * server but the CHOICE of which one to open lived in `localStorage`, per browser. A device that
 * had last opened yesterday's thread therefore kept opening yesterday's thread forever, while the
 * other device talked in today's. A server-owned pointer is what makes "the same conversation on
 * every device" true rather than merely well-addressed (migration 0035).
 */
const ACTIVE_KEY = "active_conversation";

/**
 * The active conversation, or null when there is none.
 *
 * Null is a real answer and the caller must handle it (the client then falls back to its own
 * pointer): a fresh install has no pointer yet, and a pointer can outlive the conversation it
 * names. So the id is verified against the table before it is returned — pointing a device at a
 * conversation that no longer exists would be worse than admitting there is no answer.
 */
export async function getActiveConversationId(): Promise<string | null> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("app_state")
      .select("value")
      .eq("key", ACTIVE_KEY)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const id = (data as { value?: string } | null)?.value ?? null;
    if (!id) return null;
    return (await getConversation(id)) ? id : null;
  } catch {
    // A read failure must not be the reason a device opens nothing: the caller falls back.
    return null;
  }
}

/** Claim the pointer for this conversation. Best-effort: a failed claim must never cost a turn. */
export async function setActiveConversation(id: string): Promise<void> {
  try {
    const db = createServiceClient();
    const { error } = await db
      .from("app_state")
      .upsert(
        { key: ACTIVE_KEY, value: id, updated_at: new Date().toISOString() },
        { onConflict: "key" }
      );
    if (error) throw new Error(error.message);
  } catch {
    // non-fatal
  }
}

/**
 * Title it from the first thing the USER said — once.
 *
 * Only the first turn titles a conversation, and only if the title is still empty: a
 * conversation that renames itself every message is not a label, it is noise. The
 * assistant's greeting is deliberately not used, because then every row in the sidebar
 * would read "Guten Morgen".
 */
export async function setTitleIfEmpty(id: string, candidate: string): Promise<void> {
  const title = candidate.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!title) return;
  try {
    const db = createServiceClient();
    const { data } = await db.from("conversations").select("title").eq("id", id).maybeSingle();
    if ((data as { title: string | null } | null)?.title) return;
    await db.from("conversations").update({ title }).eq("id", id).is("title", null);
  } catch {
    // best-effort
  }
}

/** A usable label in the UI when a conversation has not been titled yet. */
export function conversationLabel(c: Pick<Conversation, "title" | "created_at">): string {
  if (c.title) return c.title;
  const day = new Date(c.created_at);
  return `New conversation · ${day.toISOString().slice(0, 10)}`;
}
