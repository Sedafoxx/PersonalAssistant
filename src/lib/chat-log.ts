import { createServiceClient } from "./supabase";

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
}

/**
 * Persist chat turns.
 *
 * Returns the ids of the rows it writes, in order, so a memory extracted from a
 * turn can point back at the exact exchange it came from (M2 provenance). An
 * empty array means nothing was written — a logging failure is never fatal.
 */
export async function logChatMessages(
  msgs: { role: "user" | "assistant"; content: string }[],
  opts: LogChatOptions = {}
): Promise<string[]> {
  const rows = msgs
    .map((m) => ({
      role: m.role,
      content: m.content.trim(),
      client_id: opts.clientId ?? null,
      conversation_id: opts.conversationId ?? null,
    }))
    .filter((m) => m.content.length > 0);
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

export interface ChatMessageRow {
  role: string;
  content: string;
  created_at: string;
}

export async function getRecentChat(limit = 40): Promise<ChatMessageRow[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("chat_messages")
    .select("role,content,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  // Return chronological (oldest first) for readable digests.
  return ((data ?? []) as ChatMessageRow[]).reverse();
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
    .select("role,content,created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as ChatMessageRow[]).reverse();
}

// What the UI renders: a wider window than the model gets (200 vs 40), because the screen
// should show the whole conversation even though the model only reads the tail of it.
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
    .select("role,content,created_at")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as ChatMessageRow[]).reverse();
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
    .select("role,content,created_at")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as ChatMessageRow[]).reverse();
}
