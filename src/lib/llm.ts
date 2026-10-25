// ONE MODEL CLIENT, ONE MODEL NAME — the single place the provider is decided.
//
// WHY THIS FILE EXISTS (2026-10-03, from the refactor review): the same four-line client was written out
// in nine modules — chat, coach, commitments, feed, journal, memory, memory-consolidate, review,
// suggestions — and the ninth had drifted. suggestions.ts used OPENAI_API_KEY only, with no baseURL, and
// asked for a hardcoded "gpt-4o"; its eight siblings honoured LLM_BASE_URL / LLM_API_KEY / LLM_MODEL.
//
// .env.local.example documents switching provider as a supported move ("LLM provider (OpenAI-compatible).
// For DeepSeek"), so that drift was not cosmetic: one feature silently stayed on OpenAI and on a
// different model from everything else, and nothing said so.
//
// THE CONSTRUCTION IS LAZY ON PURPOSE. Building the client at module load is the footgun that once
// white-screened the app; suggestions.ts has carried that warning in a comment for months, and it is the
// reason this is a function and not a `const client = new OpenAI(...)`.
//
// NOT EVERY MODEL CALL BELONGS HERE, and that is deliberate, not an oversight: embeddings.ts and
// app/api/transcribe/route.ts call OpenAI-ONLY endpoints (embeddings, gpt-4o-transcribe) and must keep
// using OPENAI_API_KEY — .env.local.example says so in the same words ("still used for embeddings +
// transcription"). A DeepSeek switch cannot carry them, so routing them through here would be a lie that
// breaks at runtime.

import OpenAI from "openai";
import { recordToolEvent } from "./tool-events";

// EVERY MODEL CALL IS TIMED HERE (2026-10-15).
//
// WHY: on 2026-10-15 his day measured a median wait of 10.2s across ten turns — but a 5-character message with
// NO tool call still cost 7.7-9.1s, and a 43.7s turn used exactly one tool that took 0.5s. So the waiting is
// mostly the MODEL, and there was no record of it anywhere: the transcript had only the total and the tools'
// own durations. "Make the chat faster" was unarguable, because nobody could say whether a turn was one model
// call of 40s or six of 7s, or whether the cost is the prompt.
//
// This is the one place every chat completion in the app goes through (the point of this file, see above), so
// timing it here records every call — chat, coach, memory, review — without touching a single call site.
// A row lands in `tool_events` (name `llm_call`), where the panels already read the trace of a turn: the
// duration, how large the prompt was, and whether the model asked for tools.
//
// It must never change behaviour: the wrapper returns the untouched result, and a failed insert is swallowed
// (a diagnostic may not break the request it describes — the same rule tool-events.ts states for itself).

let _client: OpenAI | null = null;
let _timed: OpenAI | null = null;

/** Only the numbers this file reports; declared locally so it works on any OpenAI-compatible provider. */
interface CompletionUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  reasoning_tokens?: number;
  completion_tokens_details?: { reasoning_tokens?: number };
  /**
   * THE CACHE SPLIT (2026-10-25). DeepSeek prices a repeated prefix at a fraction of a fresh one and reports the
   * split explicitly; OpenAI folds the same idea into `prompt_tokens_details.cached_tokens`. Neither was recorded,
   * so the ledger could say "9.3M prompt tokens this week" but not "how much of that was already discounted" —
   * which is the one number that decides whether prompt caching is a lever or a story.
   */
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
}

/**
 * Read the shapes without importing the SDK's types twice: everything here is best-effort reporting.
 *
 * THE SPLIT MATTERS (2026-10-25). A tool-loop turn makes several model calls, and every one of them re-sends the
 * PERSONA (a system message) and the TOOL SCHEMAS — the fixed prefix — on top of the conversation. Measured over
 * seven days the average call carried 18,484 prompt tokens while the persona alone is ~5,500, so the prefix is
 * where the bill is. Recording the two character counts separately is what lets that be checked instead of assumed.
 */
function describe(args: unknown[]): {
  model?: string;
  messages?: number;
  promptChars: number;
  systemChars: number;
  toolsChars: number;
  maxTokens?: number;
  reasoningEffort?: string;
  stream: boolean;
} {
  const request = (args[0] ?? {}) as {
    model?: string;
    messages?: { role?: string; content?: unknown }[];
    tools?: unknown;
    max_tokens?: number;
    max_completion_tokens?: number;
    stream?: boolean;
    /** Recorded so the NEXT week's report can say whether the cheaper setting actually held. */
    reasoning_effort?: string;
  };
  const messages = Array.isArray(request.messages) ? request.messages : [];
  let promptChars = 0;
  for (const m of messages) {
    const content = m?.content;
    if (typeof content === "string") promptChars += content.length;
    else if (Array.isArray(content)) promptChars += JSON.stringify(content).length;
  }
  const head = messages[0];
  const systemChars = head && head.role === "system" && typeof head.content === "string" ? head.content.length : 0;
  const toolsChars = Array.isArray(request.tools) ? JSON.stringify(request.tools).length : 0;
  return {
    model: request.model,
    messages: messages.length,
    promptChars,
    systemChars,
    toolsChars,
    maxTokens: request.max_tokens ?? request.max_completion_tokens,
    reasoningEffort: request.reasoning_effort,
    stream: request.stream === true,
  };
}

/** Time one call and record it. Fire-and-forget: the write never sits in the user's way. */
function record(startedAt: number, ok: boolean, args: unknown[], result: unknown, error?: unknown): void {
  const info = describe(args);
  const completion = ok ? (result as { choices?: { message?: { content?: string } }[] }) : undefined;
  const text = completion?.choices?.[0]?.message?.content ?? "";
  const asked = ok
    ? ((result as { choices?: { message?: { tool_calls?: unknown[] } }[] })?.choices?.[0]?.message?.tool_calls?.length ?? 0)
    : 0;
  // THE REASONING TOKENS ARE THE POINT (measured 2026-10-15). The provider is a reasoning model: a tiny test
  // prompt returned 16 completion tokens and ZERO visible characters, i.e. it spent them all thinking. Those
  // tokens are generated one after another and are invisible in the answer, which is exactly how a turn that
  // looks small costs ten seconds. The prompt is NOT the problem — 21k extra characters cost 448ms — so this
  // is the number to watch before touching anything else.
  const usage = (ok ? (result as { usage?: CompletionUsage } | undefined) : undefined)?.usage;
  void recordToolEvent({
    name: "llm_call",
    args: {
      ...info,
      toolCallsAsked: asked,
      promptTokens: usage?.prompt_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
      reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens ?? usage?.reasoning_tokens ?? null,
      // Null means the provider did not report it — not zero. A measured zero is worth knowing too, but the two
      // must not be confused in the ledger.
      cachedTokens: usage?.prompt_cache_hit_tokens ?? usage?.prompt_tokens_details?.cached_tokens ?? null,
      cacheMissTokens: usage?.prompt_cache_miss_tokens ?? null,
      note: info.stream ? "streaming: only the setup is timed" : undefined,
    },
    ok,
    error: ok ? null : error instanceof Error ? error.message : error ? String(error) : null,
    resultChars: text.length || null,
    durationMs: Date.now() - startedAt,
  }).catch(() => {});
}

/**
 * The client, wrapped so every completion is timed. A Proxy rather than a subclass: the SDK's classes are not
 * built for extension and this has to stay a drop-in.
 */
function timing(client: OpenAI): OpenAI {
  const timeCreate = (completions: object) =>
    new Proxy(completions, {
      get(target, prop, receiver) {
        if (prop !== "create") return Reflect.get(target, prop, receiver);
        const create = Reflect.get(target, prop, target) as (...a: unknown[]) => Promise<unknown>;
        return async (...args: unknown[]) => {
          const startedAt = Date.now();
          try {
            const result = await create.apply(target, args);
            record(startedAt, true, args, result);
            return result;
          } catch (err) {
            record(startedAt, false, args, undefined, err);
            throw err;
          }
        };
      },
    });

  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop !== "chat") return Reflect.get(target, prop, receiver);
      const chat = Reflect.get(target, prop, receiver) as { completions: object };
      return new Proxy(chat, {
        get(innerTarget, innerProp, innerReceiver) {
          if (innerProp !== "completions") return Reflect.get(innerTarget, innerProp, innerReceiver);
          return timeCreate(Reflect.get(innerTarget, innerProp, innerTarget));
        },
      });
    },
  });
}

/** The one client every chat-completion call in the app goes through — and the one place calls are timed. */
export function llmClient(): OpenAI {
  if (!_client) {
    _client = new OpenAI({
      apiKey: process.env.LLM_API_KEY ?? process.env.OPENAI_API_KEY,
      baseURL: process.env.LLM_BASE_URL || undefined,
    });
  }
  if (!_timed) _timed = timing(_client);
  return _timed;
}

/** The one model name. This line was repeated verbatim in seven modules. */
export const LLM_MODEL = process.env.LLM_MODEL ?? "gpt-4o";

/**
 * FOR THE SCHEDULED WRITERS, NOT FOR THE CHAT (2026-10-25).
 *
 * A weekly review, a nightly review, a consolidation: these turn data that was already gathered into prose and
 * judgements. The chat is the opposite — it has to work out WHAT to do, and that is where the thinking earns its
 * keep. So this is an explicit opt-in each caller makes, rather than a default that quietly reaches the chat too.
 *
 * MEASURED, same question with and without it, answer identical:
 *   baseline     243 output tokens, 226 reasoning, 3 054 ms
 *   "low"        162 output tokens, 145 reasoning, 2 871 ms   (-36% thinking, same answer)
 *   thinking off  15 output tokens,   0 reasoning, 1 219 ms   (-94%, same answer — kept in reserve)
 *
 * It also fixes a fragility with a date on it: the weekly review needs 4 577 reasoning of its 6 000-token budget to
 * write a 222-word answer (`weekly-review.ts` records the measurement), so one harder week crosses the cap and
 * produces an EMPTY review — which is exactly the failure of 2026-10-12. Less thinking buys headroom there.
 */
export const LIGHT_REASONING: { reasoning_effort: "low" } = { reasoning_effort: "low" };
