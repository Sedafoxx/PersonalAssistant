// ONE CLIENT, ONE MODEL — pinned so the duplication cannot come back.
//
// The 2026-10-03 refactor review found the same four-line OpenAI construction copied into nine modules,
// and one of them (suggestions.ts) had DRIFTED: OPENAI_API_KEY alone, no baseURL, and a hardcoded
// "gpt-4o" — so switching provider left that feature on OpenAI and on a different model from everything
// else. A test that only checked "the chat still answers" would have passed the whole time.
//
// So these assertions are about the WIRING, including the source-level ones: a re-copy of the
// constructor in a tenth module fails here rather than being discovered a year later.
//
// Run: npm run llm:test   (= node --import tsx scripts/llm-test.ts)

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { llmClient, LLM_MODEL, withTurn, currentTurn } from "../src/lib/llm";

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ""): void {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}${detail ? `  (${detail})` : ""}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ""}`);
  }
}

// --- the wiring, in this process -------------------------------------------------
// Set BEFORE the first llmClient() call: llm.ts reads the environment inside the function, not at import,
// which is what makes the client lazy and testable.
process.env.LLM_BASE_URL = "https://probe.invalid/v1";
process.env.LLM_API_KEY = "probe-key";
process.env.LLM_MODEL = "probe-model";

const first = llmClient();
const second = llmClient();

check(
  "1. llmClient() is a singleton — nine modules get one client, not nine",
  first === second,
  first === second ? "same instance" : "DIFFERENT instances"
);

const baseURL = String((first as unknown as { baseURL?: string }).baseURL ?? "");
check(
  "2. LLM_BASE_URL reaches the client (this is the switch that had a hole)",
  baseURL.includes("probe.invalid"),
  baseURL || "(no baseURL on the client)"
);

const apiKey = String((first as unknown as { apiKey?: string }).apiKey ?? "");
check(
  "3. LLM_API_KEY wins over OPENAI_API_KEY, and the key is not echoed here",
  apiKey === "probe-key",
  apiKey === "probe-key" ? "probe key in place" : "SOMETHING ELSE"
);

// LLM_MODEL is a const read at module load, so setting process.env here is too late to change it — the
// first version of this check asserted exactly that and failed, which was the test being wrong rather
// than the code. A fresh process is the only honest way to prove the value comes from the environment.
const probe = spawnSync(
  process.execPath,
  ["--import", "tsx", "-e", 'import("./src/lib/llm.ts").then((m) => console.log(m.LLM_MODEL))'],
  { env: { ...process.env, LLM_MODEL: "probe-model" }, encoding: "utf8" }
);
const probeModel = (probe.stdout ?? "").trim().split("\n").filter(Boolean).pop() ?? "";
check(
  "4. LLM_MODEL is read from the environment (proved in a fresh process)",
  probeModel === "probe-model",
  probeModel || (probe.stderr ?? "").slice(0, 120) || "(no output)"
);
check(
  "4b. and the value this process sees is a usable string",
  typeof LLM_MODEL === "string" && LLM_MODEL.length > 0,
  LLM_MODEL
);

// --- the source, so a tenth copy fails the suite ---------------------------------
const SRC = "src";

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

const files = walk(SRC).map((f) => f.replace(/\\/g, "/"));

const constructs = files.filter((f) => readFileSync(f, "utf8").includes("new OpenAI("));
// images.ts is the FOURTH and it is deliberate: the chat model is swappable (currently DeepSeek) and
// cannot see, so reading a poster needs an OPENAI-only client. Same exception as embeddings and
// transcription, for the same reason — and its own test (images-test) pins that it does NOT import the
// shared client and does NOT read LLM_MODEL, so a "tidy-up" onto llmClient() fails there first.
const ALLOWED = [
  "src/lib/llm.ts",
  "src/lib/embeddings.ts",
  "src/app/api/transcribe/route.ts",
  "src/lib/images.ts",
];
const unexpected = constructs.filter((f) => !ALLOWED.includes(f));

check(
  "5. only the known files construct a client: the shared one, embeddings, transcription, vision",
  unexpected.length === 0,
  unexpected.length ? `NEW COPIES IN: ${unexpected.join(", ")}` : constructs.join(", ")
);

// embeddings.ts and transcribe use OpenAI-only endpoints and must keep OPENAI_API_KEY — if either starts
// honouring LLM_BASE_URL it is a sign someone "unified" them and broke them.
// `process.env.` and not the bare name: the first version of this check FAILED on the explanatory
// comments in chat.ts and journal.ts, which mention LLM_BASE_URL in prose. Grepping source for a word is
// not the same as grepping for a read of it — the same mistake as `\bSYSTEM\b` in the code-shape probe.
const readsSwitch = files.filter((f) => {
  const text = readFileSync(f, "utf8");
  return f !== "src/lib/llm.ts" && /process\.env\.LLM_/.test(text);
});
check(
  "6. the LLM_* switch is READ in exactly one place (comments excluded)",
  readsSwitch.length === 0,
  readsSwitch.length ? `ALSO IN: ${readsSwitch.join(", ")}` : "only src/lib/llm.ts"
);

const suggestions = readFileSync("src/lib/suggestions.ts", "utf8");
check(
  "7. suggestions.ts no longer hardcodes its model (the drifting one)",
  !/model:\s*"gpt-4o"/.test(suggestions) && /model: LLM_MODEL/.test(suggestions),
  /model:\s*"gpt-4o"/.test(suggestions) ? 'still says model: "gpt-4o"' : "uses LLM_MODEL"
);

// --- a model call can be FOUND from the message it answered (2026-11-30) ---------
//
// He asked: "are you measuring the time that each message is taking?". The answer was NO: the ledger timed every
// CALL but recorded neither `conversation_id` nor `turn_id`, so attributing a call to a message needed a
// time-window guess over the whole ledger — which produced 0-call turns for a day that had 63 one-call turns when
// I tried it during the seven-day review. These checks pin the mechanism that closes the gap, with no model call.

check(
  "8a. outside a turn there is no context (a script's call is not attributed to one of his messages)",
  currentTurn() === undefined,
  currentTurn() ? "LEAKED CONTEXT" : "undefined"
);

// The async half, because this script compiles as CJS and has no top-level await.
void (async () => {
  const seen = await withTurn(
    { conversationId: "probe-conversation", turnId: "probe-turn", lane: "chat" },
    async () => {
      await new Promise((r) => setTimeout(r, 1));
      return currentTurn();
    }
  );
  check(
    "8b. inside a turn every await sees the same ids (AsyncLocalStorage, not a global)",
    seen?.conversationId === "probe-conversation" && seen?.turnId === "probe-turn" && seen?.lane === "chat",
    JSON.stringify(seen ?? null)
  );
  check(
    "8c. …and after the turn the context is gone again",
    currentTurn() === undefined,
    currentTurn() === undefined ? "cleared" : "STILL SET"
  );

  const chatSrc = readFileSync("src/lib/chat.ts", "utf8");
  check(
    "8d. runAssistant OPENS the turn — without it every message silently loses its measurement",
    /withTurn\(\{\s*conversationId: opts\.conversationId \?\? null, turnId/.test(chatSrc),
    /withTurn\(/.test(chatSrc) ? "withTurn present in chat.ts" : "NO withTurn IN chat.ts"
  );

  const llmSrc = readFileSync("src/lib/llm.ts", "utf8");
  check(
    "8e. and the llm_call row carries the ids (otherwise the turn is a label with nothing under it)",
    /name: "llm_call"/.test(llmSrc) && /turnId: turn\?\.turnId \?\? null/.test(llmSrc),
    /turnId: turn\?\.turnId/.test(llmSrc) ? "ids written on llm_call" : "ids MISSING on llm_call"
  );

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
