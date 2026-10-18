// Throwaway: DOES THE REASONING CAP SURVIVE THE REAL PROMPT?
//
// Production at 11:20 ran a real turn: 49 seconds, 4,992 completion tokens, 4,755 of them reasoning — with the
// cap supposedly on. But the cap was measured on a BARE prompt (no history, no context), where it gave 65
// tokens. His turns carry ~24,000 tokens of context.
//
// So this drives `runAssistant` — the real loop, real tools, real system prompt — twice: once with the real
// context attached (the production shape) and once bare, and reads back what each model call cost.
//
// If both are cheap, production is running something else. If only the bare one is cheap, the parameter is a
// HINT the provider stops honouring once the prompt is large and tool-laden — and the lever has to change.

import { buildAssistantContext } from "../src/lib/coach";
import { runAssistant } from "../src/lib/chat";
import { createServiceClient } from "../src/lib/supabase";

const QUESTION = "Okay, wie geht's dir jetzt? Kannst du mir antworten?";

async function measure(label: string, userContext: string | undefined) {
  const started = Date.now();
  const since = new Date(started - 2000).toISOString();
  const reply = await runAssistant([{ role: "user", content: QUESTION }], {
    userContext,
    conversationId: undefined,
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);

  await new Promise((r) => setTimeout(r, 1500));
  const db = createServiceClient();
  const { data } = await db
    .from("tool_events")
    .select("id,duration_ms,args")
    .eq("name", "llm_call")
    .gte("created_at", since)
    .order("created_at", { ascending: true });

  const rows = (data ?? []) as { id: string; duration_ms: number | null; args: Record<string, unknown> | null }[];
  const reasoning = rows.reduce((n, r) => n + Number(r.args?.reasoningTokens ?? 0), 0);
  const out = rows.reduce((n, r) => n + Number(r.args?.completionTokens ?? 0), 0);
  console.log(
    `${label.padEnd(18)} context=${String(userContext?.length ?? 0).padStart(6)}c  ` +
      `${seconds.padStart(5)}s  calls=${rows.length}  out=${out}  reasoning=${reasoning}  reply=${reply.length}c`
  );

  if (rows.length > 0) await db.from("tool_events").delete().in("id", rows.map((r) => r.id));
}

async function main() {
  console.log(`\n=== WHERE DO THE 4,755 REASONING TOKENS COME FROM? ===`);
  const context = await buildAssistantContext({ intent: QUESTION }).catch(() => undefined);
  console.log(`the context the route would attach: ${context?.length ?? 0} chars\n`);

  await measure("bare", undefined);
  await measure("real context", context);
  console.log(`\nIf "bare" is cheap and "real context" is not, the cap is being ignored on the real prompt.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
