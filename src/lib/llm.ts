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
import { AsyncLocalStorage } from "node:async_hooks";
import { recordToolEvent } from "./tool-events";
import { classifyOutput } from "./anomaly";

// WHICH TURN A MODEL CALL BELONGS TO — RECORDED WITH IT (2026-11-30).
//
// Why this exists, in one sentence: the ledger could not answer his question. Reviewing seven days for him I had to
// reconstruct "what did this message cost" from `llm_call` rows — and those rows carried the duration, the prompt
// tokens and the reasoning tokens but NEITHER `conversation_id` NOR `turn_id`, because this file is a wrapper that
// does not know who called it. The only way to attribute a call to a turn was a TIME WINDOW over the whole ledger,
// which is a guess: two turns in different conversations a second apart, a background job's call, a streamed
// reply — all land in the same bucket. My first two probes built on that guess produced nonsense (0-call turns for
// a day that had 63 one-call turns), and the numbers he now asks about ("what does a message take") were only
// obtainable by hand.
//
// AsyncLocalStorage instead: `runAssistant` OPENS a turn (`withTurn`), every completion awaited inside it inherits
// the ids, and `record()` writes them onto the row. No call site changes, and nothing about the request or the
// response is touched — this is attribution, not behaviour.
export interface TurnContext {
  conversationId: string | null;
  turnId: string;
  /** Which door the turn came through: "chat" (the stream) or "job" (the queue). */
  lane?: string;
}

const turnBox = new AsyncLocalStorage<TurnContext>();

/** Open a turn: everything awaited inside `fn` is attributed to it. */
export function withTurn<T>(ctx: TurnContext, fn: () => Promise<T>): Promise<T> {
  return turnBox.run(ctx, fn);
}

/** The turn being executed on this async path, if any. */
export function currentTurn(): TurnContext | undefined {
  return turnBox.getStore();
}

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
  /**
   * WHO CALLED (2026-12-22): the first characters of the first system message. The ledger could say how much a call
   * cost but not WHICH job spent it — 643 calls without any reasoning effort burned 63 % of all reasoning tokens and
   * there was no way to name the caller. Every prompt in this app opens with its own identifying sentence
   * ("Du schreibst den Wochenrückblick …", "You maintain the LONG-TERM MEMORY …"), so 48 characters of it are enough.
   */
  systemHead?: string;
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
  const systemText = head && head.role === "system" && typeof head.content === "string" ? head.content : "";
  const systemChars = systemText.length;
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
    systemHead: systemText ? systemText.replace(/\s+/g, " ").trim().slice(0, 48) : undefined,
  };
}

/** Time one call and record it. Fire-and-forget: the write never sits in the user's way. */
function record(startedAt: number, ok: boolean, args: unknown[], result: unknown, error?: unknown): void {
  const info = describe(args);
  // The ids that make this call findable FROM a message (see TurnContext above). Absent only for a call made
  // outside any turn — a script, a cron — which is itself worth seeing in the ledger rather than papering over.
  const turn = turnBox.getStore();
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
    conversationId: turn?.conversationId ?? null,
    turnId: turn?.turnId ?? null,
    name: "llm_call",
    args: {
      ...info,
      ...(turn?.lane ? { lane: turn.lane } : {}),
      // THE MODEL'S ANSWER SHAPE (2026-12-04, anomaly detection over intermediate steps): a persona or provider change
      // that makes answers arrive as JSON, or as markdown bullets where a bare sentence used to be, is drift no eval
      // case names — and the shape costs nothing to record here, where the text still exists.
      outputForm: classifyOutput(text),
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
 * A STREAMED ANSWER IS NOT A RESPONSE (2026-11-30).
 *
 * The chat is about to answer in chunks instead of in one block, because his complaint is the WAIT and the wait is
 * the generation: today's turns spent 38-136 seconds in a single model call and the screen showed a counter for all
 * of it. Streaming it fixes the wait, but `record()` above expects a finished response — given a stream it would log
 * the setup time (a few hundred milliseconds) and no tokens at all, i.e. the ledger would go quiet exactly on the
 * change it is supposed to judge.
 *
 * So a stream is wrapped: each chunk is passed through untouched, and the SAME call is recorded once, at the end,
 * with the real duration and the usage the provider reports in the final chunk (`stream_options.include_usage`).
 * If the provider reports no usage, the row says null — not zero, the same rule as above.
 */
interface StreamSummary {
  chars: number;
  toolCallDeltas: number;
  usage?: CompletionUsage;
}

function recordStreamed(startedAt: number, args: unknown[], summary: StreamSummary, error?: unknown): void {
  const info = describe(args);
  const turn = turnBox.getStore();
  const usage = summary.usage;
  void recordToolEvent({
    conversationId: turn?.conversationId ?? null,
    turnId: turn?.turnId ?? null,
    name: "llm_call",
    args: {
      ...info,
      ...(turn?.lane ? { lane: turn.lane } : {}),
      // The one field that tells a streamed call apart in the ledger — a duration here covers the WHOLE generation,
      // which is the number that decides whether streaming helped.
      streamed: true,
      toolCallsAsked: summary.toolCallDeltas,
      promptTokens: usage?.prompt_tokens ?? null,
      completionTokens: usage?.completion_tokens ?? null,
      reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens ?? usage?.reasoning_tokens ?? null,
      cachedTokens: usage?.prompt_cache_hit_tokens ?? usage?.prompt_tokens_details?.cached_tokens ?? null,
      cacheMissTokens: usage?.prompt_cache_miss_tokens ?? null,
    },
    ok: !error,
    error: error ? (error instanceof Error ? error.message : String(error)) : null,
    resultChars: summary.chars || null,
    durationMs: Date.now() - startedAt,
  }).catch(() => {});
}

/** Pass every chunk through, counting what the ledger needs, and record exactly once. */
function wrapStream<T>(stream: T, startedAt: number, args: unknown[]): T {
  const summary: StreamSummary = { chars: 0, toolCallDeltas: 0 };
  let recorded = false;
  const finish = (error?: unknown): void => {
    if (recorded) return;
    recorded = true;
    recordStreamed(startedAt, args, summary, error);
  };
  type Chunk = {
    usage?: CompletionUsage;
    choices?: { delta?: { content?: string; tool_calls?: { id?: string }[] } }[];
  };
  const source = stream as unknown as AsyncIterable<Chunk>;
  const iterator = source[Symbol.asyncIterator]();
  const wrapped: AsyncIterable<Chunk> = {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          try {
            const step = await iterator.next();
            if (step.done) {
              finish();
              return step;
            }
            const chunk = step.value ?? {};
            if (chunk.usage) summary.usage = chunk.usage;
            const delta = chunk.choices?.[0]?.delta;
            if (typeof delta?.content === "string") summary.chars += delta.content.length;
            // A new tool call announces itself with an id; later deltas only extend its arguments.
            if (Array.isArray(delta?.tool_calls)) {
              for (const call of delta.tool_calls) if (call?.id) summary.toolCallDeltas++;
            }
            return step;
          } catch (err) {
            // A stream that dies half-way was still a call that cost tokens: record it as failed, then rethrow.
            finish(err);
            throw err;
          }
        },
        async return(value?: unknown) {
          finish();
          return { done: true as const, value: value as Chunk };
        },
      };
    },
  };
  return wrapped as unknown as T;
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
            // A stream comes back as an async iterable, not as a response — see wrapStream above.
            if (result && typeof (result as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function") {
              return wrapStream(result, startedAt, args);
            }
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
 * THE OUTPUT LIMIT IS CALLED SOMETHING ELSE ON SOME MODELS (2026-12-10, measured).
 *
 * Switching Nova from `deepseek-v4-pro` to `gpt-5` was three env vars until the first real call: gpt-5 answers
 * `400 Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.`
 * Everything else in the shape we send — streaming with `stream_options.include_usage`, `reasoning_effort`,
 * function calling, `response_format: json_object` — passed unchanged.
 *
 * So each call site now spreads this instead of naming the parameter, and the decision lives in ONE place. DeepSeek
 * keeps `max_tokens` (it is the documented field there), which is what makes the fallback switch a config change
 * again rather than a sweep through every module.
 */
export function outputLimit(tokens: number): { max_completion_tokens: number } | { max_tokens: number } {
  // The gpt-5/gpt-6 families and the o-series reasoning models; everything else (DeepSeek, gpt-4o, gpt-4.1) takes
  // max_tokens. `gpt-6` was added 2026-12-11 after measuring it: `400 Unsupported parameter: 'max_tokens' is not
  // supported with this model. Use 'max_completion_tokens' instead.` — the same refusal gpt-5 gave, one generation on.
  return /^(gpt-5|gpt-6|o[1-9])/i.test(LLM_MODEL)
    ? { max_completion_tokens: tokens }
    : { max_tokens: tokens };
}

/**
 * AND THE SAMPLING TEMPERATURE IS FIXED THE SAME WAY (2026-12-10, measured).
 *
 * gpt-5: `400 Unsupported value: 'temperature' does not support 0.6 with this model. Only the default (1) value is
 * supported.` Four call sites pass one — the two affirmation writers (0.6 / 0.5, for variety) and the two PARSERS
 * (temperature 0, because extraction must not be creative). On a model that only allows 1, the parameter is left out
 * and the intent is carried by the prompt instead; on DeepSeek nothing changes, which is what keeps the fallback a
 * config change.
 */
export function sampling(temperature: number): { temperature?: number } {
  return /^(gpt-5|gpt-6|o[1-9])/i.test(LLM_MODEL) ? {} : { temperature };
}

/**
 * HOW HARD THE CHAT THINKS — a KNOB, because the model changed (2026-12-10).
 *
 * "medium" was measured against `deepseek-v4-pro`: "low" lost the eval twice, so medium was the floor that still wrote
 * its tools. On a stronger model that ceiling is no longer obviously right — its whole advantage is deliberation — and
 * what actually limits it is the 300 s route ceiling, not taste.
 *
 * Measured on gpt-5, same case, two settings: medium → median 14.3 s per call, and it asked before planning; high →
 * median 58 s (max 75.5 s), planned immediately and read more. High is too close to the ceiling for a turn that needs
 * several calls, so medium stays the default and the dial lives here: `LLM_REASONING_EFFORT=low|medium|high`, empty or
 * "default" leaves the parameter OUT so the model uses its own depth.
 *
 * "low" MEASURED AGAIN ON DEEPSEEK (2026-12-22) — the output is 92 % reasoning and it is the biggest single line of
 * the bill (127k output/day), so the question deserved a fresh answer instead of the October one. Two full evals at
 * `low`: 13/13 both times, and the same work cost 15.8k reasoning / 20.0k output against 46.7k / 52.0k at `medium`
 * (45 calls each) — 62 % less output for the same result. BUT the samples were not clean: three cases came back
 * FLAKY across the two runs (a two-question intention reply, and "labelled unsupported" after a repair round),
 * against none in the medium run. Production has no second sample, and "she says a thing she did not do" is the
 * complaint this eval exists for. So medium stays the default; the knob is one env var away if he wants the 20 %
 * of the bill back — the price of it is a higher rate of that label, measured, not guessed.
 *
 * It lives in THIS file on purpose: llm-test pins "the LLM_* switch is read in exactly one place", and that invariant
 * is what keeps a provider change a one-file change.
 */
/**
 * THE KNOB IS NOT AVAILABLE ON A TOOL CALL ANY MORE (2026-12-11, measured — this is the whole harness question).
 *
 * The chat loop ALWAYS sends tools, and from gpt-5.4 on the provider refuses effort and tools together on
 * /v1/chat/completions:
 *   `400 Function tools with reasoning_effort are not supported for gpt-5.6-luna in /v1/chat/completions.
 *    To use function tools, use /v1/responses or set reasoning_effort to 'none'.`
 *
 * Measured on the same tiny tool call: no parameter → the same 400, `low` → the same 400, `none` → 200 and the
 * tool is called (0 reasoning tokens, 1.2-1.3 s). So on this family the ONLY value the chat may send is "none";
 * everything else is a dead turn. That is not a preference — it is the difference between answering and not.
 *
 * Two doors stay honest:
 *   * the version rule below, so the normal path never pays for a refused call;
 *   * `isToolsEffortRefusal()` + the retry in chat.ts, so the NEXT release that changes the rule costs one 400
 *     per process instead of every turn. The model naming is a moving target: today `gpt-5` itself was retired and
 *     gpt-5.6 / gpt-6 arrived, and only this error message told us what they accept.
 *
 * Deliberating *and* calling tools is what /v1/responses offers. That is a different API shape for every call site
 * and is not done here; until then the choice is "tools, thinking off" or "no tools".
 */
const TOOLS_REFUSE_EFFORT = /^(gpt-5\.[4-9]|gpt-6|o[3-9])/i;

export function chatReasoning(opts: { tools?: boolean } = {}): {
  reasoning_effort?: "none" | "minimal" | "low" | "medium" | "high";
} {
  const raw = (process.env.LLM_REASONING_EFFORT ?? "medium").trim().toLowerCase();
  const knob: "minimal" | "low" | "medium" | "high" =
    raw === "minimal" || raw === "low" || raw === "medium" || raw === "high" ? raw : "medium";
  const off = raw === "" || raw === "off" || raw === "default" || raw === "none";
  if (opts.tools && TOOLS_REFUSE_EFFORT.test(LLM_MODEL)) return { reasoning_effort: "none" };
  if (off) return {};
  return { reasoning_effort: knob }; // a typo must not silently change the model's behaviour
}

/** Was this error the provider refusing `reasoning_effort` together with function tools? See above. */
export function isToolsEffortRefusal(err: unknown): boolean {
  const e = err as { status?: number; message?: string; error?: { message?: string } };
  const text = `${e?.message ?? ""} ${e?.error?.message ?? ""}`;
  return e?.status === 400 && /function tools with reasoning_effort are not supported/i.test(text);
}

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
