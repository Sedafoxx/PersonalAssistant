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

let _client: OpenAI | null = null;

/** The one client every chat-completion call in the app goes through. */
export function llmClient(): OpenAI {
  if (!_client) {
    _client = new OpenAI({
      apiKey: process.env.LLM_API_KEY ?? process.env.OPENAI_API_KEY,
      baseURL: process.env.LLM_BASE_URL || undefined,
    });
  }
  return _client;
}

/** The one model name. This line was repeated verbatim in seven modules. */
export const LLM_MODEL = process.env.LLM_MODEL ?? "gpt-4o";
