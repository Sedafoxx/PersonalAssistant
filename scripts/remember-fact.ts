// Write one durable fact by hand, from the command line.
//
// WHY THIS EXISTS: facts are written by the conversation's extractor, which is the right path for
// things said in passing — but some truths are decided by the user ABOUT the assistant, not said to
// it, and they have to be recorded the same way (a superseding value, one live row per slot, an
// embedding so retrieval can find it). The first one, on 2026-09-24, is his consumption profile:
//
//   "tennis is generally not a topic that i am too much into in terms of consuming content on this
//    ... i am more into self development and improvement and expanding my domain knowledge on
//    technical matter"
//
// That is not a passing remark — it is the premise the whole feed runs on, and it belongs in living
// memory where the interest deriver reads it, instead of being re-learned from his corrections every
// few weeks. It goes through upsertFact, so writing it again updates the value rather than adding a
// second row, and the value it replaces is kept, superseded.
//
// Run: npm run memory:fact -- "Feed & Interessen" konsumprofil "the value"
//      npm run memory:fact -- --pinned "Nova & Kommunikation" stil "the value"
//
// `--pinned` marks the fact as one that must never fall out of context. Use it for the things that
// are conditions rather than preferences — a diet, a constraint, and how he wants to be talked to.
import { upsertFact } from "../src/lib/memory";

const argv = process.argv.slice(2);
const pinned = argv.includes("--pinned");
const [topic, key, ...rest] = argv.filter((a) => !a.startsWith("--"));
const value = rest.join(" ").trim();

async function main(): Promise<void> {
  if (!topic || !key || !value) {
    console.error('usage: npm run memory:fact -- "Topic" key "value"');
    process.exitCode = 1;
    return;
  }
  const result = await upsertFact({ topic, key, value, kind: "durable", source: "cli", pinned });
  if (!result.fact) {
    console.error("nothing was written (empty key or value)");
    process.exitCode = 1;
    return;
  }
  console.log(`"${topic}" › ${result.fact.key} = ${result.fact.value.slice(0, 120)}`);
  console.log(
    result.changed
      ? `written${result.supersededId ? " (the previous value was superseded, not deleted)" : ""}`
      : "unchanged — that slot already said exactly this"
  );
  console.log(`topic ${result.fact.topic_id} · kind ${result.fact.kind} · pinned ${result.fact.pinned}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
