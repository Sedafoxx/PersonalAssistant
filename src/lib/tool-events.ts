import { createServiceClient } from "./supabase";

// The record of what the assistant ACTUALLY did.
//
// THE COMPLAINT THIS ANSWERS, in the user's words (2026-09-26):
//   "Und wieder behauptest du irgendwas, was nicht passiert ist. Idee für die nächste Coding
//    Session, dass diese Events, die da getriggert werden, dass die geloggt werden irgendwo,
//    damit man besser debuggen kann. Weil es kann ja nicht sein, dass du irgendwelche Tools
//    vorgibst zu callen und die dann nicht gecallt werden."
//
// He was right, and the question was unfalsifiable: a call that failed, a call that was never
// made, and a call that worked all left the same trace — none. This is that trace.

export interface ToolEvent {
  id: string;
  conversation_id: string | null;
  turn_id: string | null;
  name: string;
  args: Record<string, unknown> | null;
  ok: boolean;
  error: string | null;
  result_chars: number | null;
  duration_ms: number | null;
  created_at: string;
}

export interface ToolEventInput {
  conversationId?: string | null;
  turnId?: string | null;
  name: string;
  args: Record<string, unknown> | null;
  ok: boolean;
  error?: string | null;
  resultChars?: number | null;
  durationMs?: number | null;
}

/**
 * Record one tool call. Never throws.
 *
 * A failed insert is PRINTED rather than swallowed: the log exists to make silent failure visible,
 * so a logging path that fails silently would hide exactly the thing it was built for. It is still
 * never fatal — a diagnostic must not break the request it is describing.
 */
export async function recordToolEvent(e: ToolEventInput): Promise<void> {
  try {
    const db = createServiceClient();
    const { error } = await db.from("tool_events").insert({
      conversation_id: e.conversationId ?? null,
      turn_id: e.turnId ?? null,
      name: e.name,
      args: e.args ?? null,
      ok: e.ok,
      error: e.error ? e.error.slice(0, 2000) : null,
      result_chars: e.resultChars ?? null,
      duration_ms: e.durationMs ?? null,
    });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.log(
      `  [tools] could not record the ${e.name} call: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

/** The newest calls first, for the app's own view of them. */
export async function listToolEvents(limit = 60): Promise<ToolEvent[]> {
  const capped = Math.max(1, Math.min(500, Math.trunc(limit) || 60));
  const db = createServiceClient();
  const { data, error } = await db
    .from("tool_events")
    .select("id,conversation_id,turn_id,name,args,ok,error,result_chars,duration_ms,created_at")
    .order("created_at", { ascending: false })
    .limit(capped);
  if (error) throw new Error(error.message);
  return (data ?? []) as ToolEvent[];
}

/**
 * THE WRITES THIS CONVERSATION ALREADY MADE, RECENTLY (2026-12-03 16:36).
 *
 * The honesty check (claims.ts) only ever saw the calls of the turn being written. So when he repeated himself and
 * she answered "das Bedanken ist als offenes Versprechen notiert" — true: `log_commitment` had run forty seconds
 * earlier, in the previous turn, and she did not call it again because the row already existed — the reply was
 * labelled "not backed by a tool call". A true sentence wearing a warning teaches him to ignore the warning.
 *
 * Ten minutes, same conversation, successful writes only: a claim about work done a moment ago in this very thread is
 * not a lie, while "I deleted it" five minutes later still has to make its own call.
 */
export async function recentSuccessfulTools(conversationId: string, minutes = 10): Promise<string[]> {
  const since = new Date(Date.now() - minutes * 60_000).toISOString();
  const db = createServiceClient();
  const { data, error } = await db
    .from("tool_events")
    .select("name")
    .eq("conversation_id", conversationId)
    .eq("ok", true)
    .gte("created_at", since);
  // Best-effort: a diagnostic must never break the turn it describes.
  if (error) return [];
  const NOT_A_WRITE = new Set(["llm_call", "verification", "retry", "(turn)"]);
  return [...new Set(((data ?? []) as { name: string }[]).map((r) => r.name))].filter((n) => !NOT_A_WRITE.has(n));
}

export interface ToolEventSummary {
  total: number;
  failed: number;
}

/**
 * How many calls, and how many of them did not work, since a moment ago.
 *
 * Separate from the list because the two questions are different: "what did it do" needs the rows,
 * "is something broken right now" needs only the counts — and a count that needs to load 500 rows
 * to answer is a count nobody will put on a screen.
 */
export async function toolEventSummary(hours = 24): Promise<ToolEventSummary> {
  const db = createServiceClient();
  const since = new Date(Date.now() - Math.max(1, hours) * 3600_000).toISOString();
  try {
    const [all, bad] = await Promise.all([
      db.from("tool_events").select("id", { count: "exact", head: true }).gte("created_at", since),
      db
        .from("tool_events")
        .select("id", { count: "exact", head: true })
        .gte("created_at", since)
        .eq("ok", false),
    ]);
    return { total: all.count ?? 0, failed: bad.count ?? 0 };
  } catch {
    return { total: 0, failed: 0 };
  }
}
