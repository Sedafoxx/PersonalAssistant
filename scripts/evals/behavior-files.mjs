// WHICH FILES DECIDE NOVA'S BEHAVIOUR — and a hash of their exact content.
//
// An eval is only valid for the CODE IT RAN AGAINST. Change the persona, the agent loop, a tool
// result or a write path, and the previous eval says nothing about the new behaviour — which is
// exactly how the 2026-10-09 failure happened: two behaviour changes shipped, the eval was not run,
// and the failure he felt ("leg die sachen an" → a day with duplicates) was ALREADY a red eval case.
//
// So the eval runner stamps this hash into scripts/evals/last-run.json, and eval-guard.mjs compares
// it to the current content. The list is deliberately SHORT and hand-picked: the files whose content
// decides what Nova says or writes. Adding a file here is a claim that changing it can change
// behaviour, so it must be re-evaluated.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const BEHAVIOR_FILES = [
  "src/lib/chat.ts", // the persona + the tool-calling loop (retry, verification)
  "src/app/api/chat/route.ts", // how much history the model sees, and what the model is called with
  "src/lib/claude-tools.ts", // every tool result the model reads
  "src/lib/coach.ts", // the live context it reasons over
  "src/lib/memory.ts", // the retrieved block that context carries (lanes, budget, floor — 2026-12-18)
  "src/lib/day.ts", // how a plan is written and read back
  "src/lib/habits.ts", // what a streak number means
  "src/lib/registers.ts", // the register it edits in code
  "src/lib/lists.ts", // list writes and their read-back
  "src/lib/claims.ts", // the honesty checks on the reply
];

/** A short, stable hash of the current content of every behaviour file. */
export function behaviorHash(root = process.cwd()) {
  const h = createHash("sha256");
  for (const f of BEHAVIOR_FILES) {
    h.update(f);
    h.update("\n");
    try {
      h.update(readFileSync(join(root, f)));
    } catch {
      h.update("(missing)");
    }
    h.update("\n");
  }
  return h.digest("hex").slice(0, 16);
}
