// WHAT DID EACH MESSAGE COST? — per-turn timing, from the ledger (2026-11-30).
//
// WHY THIS EXISTS. He asked two things: "fast responses for easy things, longer for difficult things — is that the
// case?" and "are you measuring the time each message takes?". The honest answer to the second was NO, not per
// message: every model call was timed in `tool_events` (`llm_call`: duration, prompt tokens, reasoning tokens), and
// a turn's duration existed implicitly as the gap between his row and the reply row — but nothing tied a call to a
// message. During the seven-day review that gap forced me to attribute calls by TIME WINDOW over the whole ledger,
// and my first two attempts produced nonsense (0-call turns on a day with 63 one-call turns).
//
// Since today `runAssistant` opens a turn (`withTurn` in llm.ts) and every call of that turn carries
// `conversation_id` + `turn_id`. Rows written BEFORE that change have neither, so they are attributed the only way
// they can be — to the nearest preceding user message — and are counted separately and LABELLED. A number that
// mixes measured attribution with guessed attribution is how a report starts lying.
//
// Run: npm run chat:timing                 (last 7 days, 15 slowest turns)
//      npm run chat:timing -- --days=1 --top=30
//
// It reads only. No model calls.

import { createServiceClient } from "../src/lib/supabase";

const argv = process.argv.slice(2);
const num = (name: string, fallback: number): number => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  const value = hit ? Number(hit.split("=")[1]) : NaN;
  return Number.isFinite(value) ? value : fallback;
};
const days = num("days", 7);
const top = num("top", 15);
const since = new Date(Date.now() - days * 86_400_000).toISOString();

interface LlmRow {
  id: string;
  conversation_id: string | null;
  turn_id: string | null;
  created_at: string;
  duration_ms: number | null;
  args: Record<string, unknown> | null;
}

interface MsgRow {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  created_at: string;
}

interface Turn {
  /** How this turn was found: measured (its own ids) or legacy (nearest preceding message). */
  how: "measured" | "legacy";
  lane: string | null;
  question: string;
  /** A background writer or a script made this call with no message in front of it. */
  noQuestion: boolean;
  askedAt: string;
  waitMs: number | null;
  answerChars: number | null;
  calls: number;
  modelMs: number;
  /**
   * Model time cannot exceed the wait it happened in. When it does, this group contains a call that belongs to a
   * later turn — the price of legacy attribution (nearest preceding message), and the reason the ids exist. Kept
   * and flagged rather than hidden: a report that silently averages misattributed rows is a report that lies in
   * the third decimal place.
   */
  suspect: boolean;
  reasoning: number;
  promptTokens: number;
  cached: number;
}

const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const pct = (xs: number[], p: number): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const secs = (ms: number | null): string => (ms === null ? "  ?  " : `${(ms / 1000).toFixed(1)}s`.padStart(6));
const clip = (s: string, n: number): string => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > n ? `${flat.slice(0, n)}…` : flat;
};

async function main(): Promise<void> {
  const db = createServiceClient();

  const [{ data: callData, error: callErr }, { data: msgData, error: msgErr }] = await Promise.all([
    db
      .from("tool_events")
      .select("id,conversation_id,turn_id,created_at,duration_ms,args,name")
      .eq("name", "llm_call")
      .gte("created_at", since)
      .order("created_at", { ascending: true }),
    db
      .from("chat_messages")
      .select("id,conversation_id,role,content,created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: true }),
  ]);
  if (callErr) throw new Error(`llm_call rows: ${callErr.message}`);
  if (msgErr) throw new Error(`chat rows: ${msgErr.message}`);

  const calls = (callData ?? []) as LlmRow[];
  const msgs = (msgData ?? []) as MsgRow[];
  const userMsgs = msgs.filter((m) => m.role === "user");

  // The message a call belongs to. Measured rows carry their turn; legacy rows get the nearest preceding question
  // in the same conversation (any conversation when the row does not even name one).
  const questionFor = (row: LlmRow): MsgRow | null => {
    let best: MsgRow | null = null;
    for (const m of userMsgs) {
      if (row.conversation_id && m.conversation_id !== row.conversation_id) continue;
      if (m.created_at <= row.created_at) best = m;
      else break;
    }
    return best;
  };

  interface Bucket {
    how: "measured" | "legacy";
    question: MsgRow | null;
    rows: LlmRow[];
  }
  const buckets = new Map<string, Bucket>();
  for (const row of calls) {
    const question = questionFor(row);
    const key = row.turn_id ? `turn:${row.turn_id}` : question ? `msg:${question.id}` : `orphan:${row.id}`;
    const bucket = buckets.get(key) ?? {
      how: row.turn_id ? ("measured" as const) : ("legacy" as const),
      question,
      rows: [],
    };
    bucket.rows.push(row);
    buckets.set(key, bucket);
  }

  const turns: Turn[] = [];
  for (const bucket of buckets.values()) {
    const question = bucket.question;
    // The answer: the first assistant row after the question, in the same conversation.
    const answer = question
      ? msgs.find((m) => m.role === "assistant" && m.conversation_id === question.conversation_id && m.created_at > question.created_at)
      : undefined;
    const durations = bucket.rows.map((r) => r.duration_ms ?? 0);
    const args = (r: LlmRow) => r.args ?? {};
    turns.push({
      how: bucket.how,
      lane: (args(bucket.rows[0]).lane as string | undefined) ?? null,
      question: question?.content ?? "(no question row — a call with no message in front of it)",
      noQuestion: !question,
      askedAt: bucket.rows[0].created_at,
      waitMs: question && answer ? new Date(answer.created_at).getTime() - new Date(question.created_at).getTime() : null,
      answerChars: answer ? answer.content.length : null,
      calls: bucket.rows.length,
      modelMs: durations.reduce((a, b) => a + b, 0),
      suspect: false,
      reasoning: bucket.rows.reduce((a, r) => a + (Number(args(r).reasoningTokens) || 0), 0),
      promptTokens: bucket.rows.reduce((a, r) => a + (Number(args(r).promptTokens) || 0), 0),
      cached: bucket.rows.reduce((a, r) => a + (Number(args(r).cachedTokens) || 0), 0),
    });
  }
  for (const t of turns) t.suspect = t.waitMs !== null && t.modelMs > t.waitMs + 2_000;
  turns.sort((a, b) => (b.waitMs ?? 0) - (a.waitMs ?? 0));

  const measured = turns.filter((t) => t.how === "measured").length;
  const withAnswer = turns.filter((t) => t.waitMs !== null);
  console.log(
    `\nlast ${days} day(s): ${calls.length} model call(s) in ${turns.length} turn(s) ` +
      `— ${measured} attributed by their OWN ids, ${turns.length - measured} legacy (nearest preceding message)\n`
  );

  console.log(`the ${top} slowest messages:`);
  for (const t of turns.slice(0, top)) {
    console.log(
      `  wait ${secs(t.waitMs)} | ${String(t.calls).padStart(2)} call(s), model ${secs(t.modelMs)} | ` +
        `${String(t.reasoning).padStart(6)} reasoning | ${String(t.answerChars ?? 0).padStart(4)} chars | ` +
        `${t.how === "legacy" ? "legacy" : t.lane ?? "chat"}${t.suspect ? " (attribution suspect)" : ""} | ` +
        `"${clip(t.question, 52)}"`
    );
  }

  const waits = withAnswer.map((t) => t.waitMs) as number[];
  const answerLens = withAnswer.map((t) => t.answerChars ?? 0);
  console.log(
    `\nmedian wait ${secs(median(waits))}   p90 ${secs(pct(waits, 90))}   ` +
      `median answer ${Math.round(median(answerLens))} chars`
  );

  // THE TABLE THAT DECIDES THE LANE QUESTION: does one model call actually arrive faster, and is its answer
  // shorter? If easy things already take one call and land in ~10s, then a "fast lane" means attacking the
  // PAYLOAD, not adding a router — which is what the seven-day review found. This is that check, on his own data.
  const bands: { label: string; test: (n: number) => boolean }[] = [
    { label: "1 call", test: (n) => n === 1 },
    { label: "2 calls", test: (n) => n === 2 },
    { label: "3-5 calls", test: (n) => n >= 3 && n <= 5 },
    { label: "6+ calls", test: (n) => n >= 6 },
  ];
  console.log(`\n  band        turns   median wait   median model   median answer`);
  for (const band of bands) {
    const set = withAnswer.filter((t) => band.test(t.calls));
    if (!set.length) {
      console.log(`  ${band.label.padEnd(11)} ${String(0).padStart(5)}   —`);
      continue;
    }
    console.log(
      `  ${band.label.padEnd(11)} ${String(set.length).padStart(5)}   ${secs(median(set.map((t) => t.waitMs as number)))}` +
        `      ${secs(median(set.map((t) => t.modelMs)))}          ${String(Math.round(median(set.map((t) => t.answerChars ?? 0)))).padStart(4)} chars`
    );
  }

  const suspects = turns.filter((t) => t.suspect).length;
  if (suspects) {
    console.log(
      `\nsuspect: ${suspects} turn(s) where the summed model time exceeds the wait — a call from a later turn ` +
        `was pulled in by the legacy attribution. Their WAIT is real; their model time is not.`
    );
  }
  const orphans = turns.filter((t) => t.noQuestion).length;
  if (orphans) {
    console.log(
      `${orphans} call-group(s) could not be tied to a message — a background writer or a script, not a chat turn.`
    );
  }
  console.log(
    `\ncache: ${Math.round(
      (turns.reduce((a, t) => a + t.cached, 0) / Math.max(1, turns.reduce((a, t) => a + t.promptTokens, 0))) * 100
    )}% of prompt tokens were discounted (repeated prefix)`
  );
}

main().catch((err) => {
  console.error("chat timing report failed:", err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
