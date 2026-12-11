// WHICH REQUEST SHAPE DOES EACH MODEL ACTUALLY ACCEPT (2026-12-11).
//
// `gpt-5` was retired today (404 "the model gpt-5 has been deprecated"), and the next generation answers
// differently to the two things every Nova turn sends:
//   * "Function tools with reasoning_effort are not supported for gpt-5.6-luna in /v1/chat/completions.
//     To use function tools, use /v1/responses or set reasoning_effort to 'none'."
//   * gpt-6-luna: "'max_tokens' is not supported with this model. Use 'max_completion_tokens'."
//
// So before touching llm.ts, this prints the matrix: for each candidate model, does a TOOL call work with
// reasoning_effort omitted / "none" / "low", and does the output limit have to be max_completion_tokens.
// Nothing is written to his data.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-model-shapes.ts [model …]
import { llmClient } from "../src/lib/llm";

const MODELS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["gpt-5.6-luna", "gpt-6-luna", "gpt-5.4-mini"];

const TOOLS = [
  {
    type: "function" as const,
    function: {
      name: "create_calendar_event",
      description: "Create a real appointment in his Google Calendar.",
      parameters: {
        type: "object",
        properties: { title: { type: "string" }, start: { type: "string" } },
        required: ["title", "start"],
      },
    },
  },
];

type Verdict = { ok: boolean; ms: number; detail: string; reasoning: number };

function describe(err: unknown): string {
  const e = err as { status?: number; message?: string };
  return `${e.status ?? "?"} ${(e.message ?? String(err)).replace(/\s+/g, " ").slice(0, 160)}`;
}

async function attempt(label: string, run: () => Promise<{ detail: string; reasoning: number }>): Promise<Verdict> {
  const started = Date.now();
  try {
    const out = await run();
    return { ok: true, ms: Date.now() - started, detail: out.detail, reasoning: out.reasoning };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, detail: describe(err), reasoning: 0 };
  }
}

function reasoningOf(usage: unknown): number {
  const u = usage as { completion_tokens_details?: { reasoning_tokens?: number } } | undefined;
  return u?.completion_tokens_details?.reasoning_tokens ?? 0;
}

async function main(): Promise<void> {
  console.log(`baseURL: ${process.env.LLM_BASE_URL ?? "(default OpenAI)"}\n`);
  for (const model of MODELS) {
    console.log(`\n=== ${model}`);

    for (const [label, effort] of [
      ["tools, no reasoning_effort", null],
      ["tools, reasoning_effort=none", { reasoning_effort: "none" }],
      ["tools, reasoning_effort=low", { reasoning_effort: "low" }],
    ] as const) {
      const v = await attempt(label, async () => {
        const res = await llmClient().chat.completions.create({
          model,
          messages: [
            { role: "system", content: "Nutze das Werkzeug, wenn es passt." },
            { role: "user", content: "Trag mir morgen 15:00 einen Zahnarzttermin ein." },
          ],
          tools: TOOLS,
          ...(effort ?? {}),
        } as never);
        const calls = res.choices[0]?.message?.tool_calls;
        return {
          detail: calls?.length ? `tool ${calls[0].function.name}` : `text "${(res.choices[0]?.message?.content ?? "").slice(0, 60)}"`,
          reasoning: reasoningOf(res.usage),
        };
      });
      console.log(
        `  ${v.ok ? "OK  " : "FAIL"} ${label.padEnd(32)} ${String(v.ms).padStart(5)}ms  reasoning=${v.reasoning}  ${v.detail}`
      );
    }

    const limit = await attempt("max_completion_tokens=64", async () => {
      const res = await llmClient().chat.completions.create({
        model,
        max_completion_tokens: 64,
        messages: [{ role: "user", content: "Sag in einem Wort: ja." }],
      });
      return {
        detail: `finish=${res.choices[0]?.finish_reason} "${(res.choices[0]?.message?.content ?? "").slice(0, 40)}"`,
        reasoning: reasoningOf(res.usage),
      };
    });
    console.log(
      `  ${limit.ok ? "OK  " : "FAIL"} ${"max_completion_tokens=64".padEnd(32)} ${String(limit.ms).padStart(5)}ms  reasoning=${limit.reasoning}  ${limit.detail}`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
