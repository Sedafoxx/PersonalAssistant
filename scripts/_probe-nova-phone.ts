// DOES NOVA ACTUALLY SEE THE PHONE? — asked of her, not of the code.
//
// He asked exactly that ("does nova see this activity?"), and "the tool is in TOOL_DEFINITIONS" is a weaker
// claim than "she used it". This runs one real turn through the same path the app uses — buildAssistantContext
// plus runAssistant, the pattern eval-run.ts established — so the answer is her sentence, not my assertion.
//
// Costs one model call. Run:
//   node --env-file=.env.local --import tsx scripts/_probe-nova-phone.ts

import { buildAssistantContext } from "../src/lib/coach";
import { runAssistant } from "../src/lib/chat";

async function main(): Promise<void> {
  const context = await buildAssistantContext();

  const question =
    "Schau kurz nach: wie schaut mein Handy-Konsum heute aus? Nenn mir die Zahlen, die du dazu hast.";

  console.log(`QUESTION: ${question}\n`);
  const reply = await runAssistant([{ role: "user", content: question }], { userContext: context });
  console.log(`NOVA:\n${reply}\n`);
}

main().catch((err) => {
  console.error("probe failed:", err);
  process.exitCode = 1;
});
