// DOES SHE RUN IT AS A RITUAL, or read it out as a form?
//
// His note (2026-10-05) is explicit: "als eigener kleiner Schritt (wie die Abend-Reflexion) ... damit nur
// EINE Frage kommt". The four questions are easy to put in a tool description and easy to then deliver as a
// questionnaire — which is exactly what the note is trying to avoid. So this asks her to start the ritual
// and shows what she does FIRST.
//
// It must not write: with no answers from him there is nothing to save, and a probe that quietly records an
// intention he never gave would be worse than no probe. A save would show up in the printed reply.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-intention-flow.ts

import { buildAssistantContext } from "../src/lib/coach";
import { runAssistant } from "../src/lib/chat";

async function main(): Promise<void> {
  const context = await buildAssistantContext();

  const question = "Lass uns meine Morgen-Intention machen.";
  console.log(`HIM: ${question}\n`);

  const reply = await runAssistant([{ role: "user", content: question }], { userContext: context });
  console.log(`NOVA:\n${reply}\n`);

  const questionMarks = (reply.match(/\?/g) ?? []).length;
  console.log(
    questionMarks <= 2
      ? `Looks like a ritual: ${questionMarks} question mark(s), so she asked rather than listed.`
      : `Careful: ${questionMarks} question marks — that reads like the form the note warns against.`
  );
  if (/angelegt|gespeichert|notiert|gesichert/i.test(reply)) {
    console.log("NOTE: her reply mentions saving — check whether an intention was recorded without his answer.");
  }
}

main().catch((err) => {
  console.error("probe failed:", err);
  process.exitCode = 1;
});
