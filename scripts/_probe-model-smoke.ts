// Throwaway: does gpt-5 do the four things Nova needs, and at what cost? (his call, 2026-12-10: switch the model,
// test locally first, DeepSeek stays the fallback.)
//
//   1. a STREAMING chat turn with the exact shape chat.ts sends (reasoning_effort + stream_options.include_usage)
//   2. a TOOL CALL (function calling) — the whole app is tools
//   3. JSON mode — every extractor and every plan uses it
//   4. the one-sentence shape whose EMPTY answer cost him a morning of affirmations
import { llmClient, LLM_MODEL, LIGHT_REASONING, outputLimit, sampling } from "../src/lib/llm";

const line = (s = ""): void => console.log(s);

async function timed<T>(label: string, run: () => Promise<T>): Promise<T | null> {
  const started = Date.now();
  try {
    const out = await run();
    line(`  ${label}: OK in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    return out;
  } catch (err) {
    const e = err as { status?: number; code?: number; message?: string };
    line(`  ${label}: FAIL after ${((Date.now() - started) / 1000).toFixed(1)}s → ${e.status ?? e.code ?? "?"} ${e.message?.slice(0, 300)}`);
    return null;
  }
}

async function main(): Promise<void> {
  line(`model: ${LLM_MODEL}`);
  line(`baseURL: ${process.env.LLM_BASE_URL ?? "(default OpenAI)"}`);
  line(`key: ${process.env.LLM_API_KEY ? "LLM_API_KEY" : "OPENAI_API_KEY"}`);
  line();

  // 1. streaming, exactly as chat.ts does it
  const streamed = await timed("1) streaming chat turn (reasoning_effort medium + include_usage)", async () => {
    const stream = await llmClient().chat.completions.create({
      model: LLM_MODEL,
      stream: true,
      messages: [
        { role: "system", content: "Du bist Nova. Antworte kurz und auf Deutsch." },
        { role: "user", content: "Nenn mir in einem Satz, was heute für Dimi ansteht, wenn er sagt: 'heute ist Donnerstag'." },
      ],
      ...{ reasoning_effort: "medium" },
      stream_options: { include_usage: true },
    } as never);
    let text = "";
    for await (const chunk of stream as unknown as AsyncIterable<{ choices: { delta?: { content?: string } }[]; usage?: unknown }>) {
      text += chunk.choices?.[0]?.delta?.content ?? "";
    }
    return text;
  });
  if (streamed) line(`     → "${streamed.slice(0, 140)}"`);

  // 2. a tool call
  const tooled = await timed("2) tool call (function calling)", async () => {
    const res = await llmClient().chat.completions.create({
      model: LLM_MODEL,
      messages: [
        { role: "system", content: "Du bist Nova. Nutze das Werkzeug, wenn es passt." },
        { role: "user", content: "Trag mir für morgen 15:00 einen Zahnarzttermin ein." },
      ],
      tools: [
        {
          type: "function",
          function: {
            name: "create_calendar_event",
            description: "Create a real appointment in his Google Calendar.",
            parameters: {
              type: "object",
              properties: {
                title: { type: "string" },
                start: { type: "string", description: "ISO start" },
                end: { type: "string", description: "ISO end" },
                all_day: { type: "boolean" },
              },
              required: ["title", "start"],
            },
          },
        },
      ],
      ...LIGHT_REASONING,
    });
    return JSON.stringify(res.choices[0]?.message?.tool_calls?.map((c) => ({ name: c.function.name, args: c.function.arguments })) ?? res.choices[0]?.message?.content);
  });
  if (tooled) line(`     → ${tooled.slice(0, 220)}`);

  // 3. JSON mode
  const json = await timed("3) JSON mode", async () => {
    const res = await llmClient().chat.completions.create({
      model: LLM_MODEL,
      messages: [
        { role: "system", content: 'Antworte NUR mit JSON: {"day":"YYYY-MM-DD","title":"..."}.' },
        { role: "user", content: "morgen 15:00 Zahnarzt" },
      ],
      response_format: { type: "json_object" },
    });
    return String(res.choices[0]?.message?.content ?? "");
  });
  if (json) line(`     → ${json.slice(0, 160)}`);

  // 4. the one-sentence shape that came back EMPTY twice on the other model
  const sentence = await timed("4) one short sentence (the affirmation shape)", async () => {
    const res = await llmClient().chat.completions.create({
      model: LLM_MODEL,
      ...sampling(0.6),
      ...outputLimit(3000),
      messages: [
        {
          role: "system",
          content:
            "Du bist Nova. Aus DIMIs Intention von heute schreibst du EINE Affirmation: ein Satz, erste Person, Präsens, " +
            "höchstens 120 Zeichen, Deutsch. Form: 'Ich …'. Antworte NUR mit dem Satz — keine Anführungszeichen, keine Erklärung.",
        },
        { role: "user", content: "Intention heute: im Moment sein, lustig sein und mit Josie lachen" },
      ],
    });
    return JSON.stringify({ content: res.choices[0]?.message?.content, finish: res.choices[0]?.finish_reason, usage: res.usage });
  });
  if (sentence) line(`     → ${sentence.slice(0, 300)}`);

  line("\ndone — nothing was written to his data.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
