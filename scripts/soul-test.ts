// HER SOUL: bounded, logged, and NOT on GitHub (2026-12-05).
//
// His ask: "does nova have a soul.md like you do? if not, create soul.md but do not upload it to github. and have
// nova work on her persona."
//
// Three things can go wrong here and only one of them is obvious:
//   1. the file ends up in git (so the check on .gitignore is a test, not a comment);
//   2. the soul never reaches her, i.e. it is decoration (so the context builder is checked);
//   3. "working on her persona" turns into an unbounded self-rewrite (so the bounds are checked, and the DB round
//      trip proves a revision is visible and that the PREVIOUS text comes back for the log).

import { readFileSync } from "node:fs";
import {
  SOUL_BLOCK_MAX,
  SOUL_KEYS,
  SOUL_MAX,
  SOUL_MIN,
  SOUL_SEED,
  formatSoul,
  getSoul,
  isSoulKey,
  reviseSoul,
  soulMarkdown,
  type SoulSection,
} from "../src/lib/soul";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const longText = (n: number): string => "x".repeat(n);

async function main(): Promise<void> {
  console.log("Her soul: four sections, bounded, reachable, and out of git.");

  // --- 1. the shape ---------------------------------------------------------------
  check(
    "1a. four sections, in one order, each named and explained",
    SOUL_KEYS.join(",") === "who,voice,law,growing" &&
      SOUL_KEYS.every((k) => formatSoul([{ key: k, body: SOUL_SEED[k], author: "seed", updated_at: "" }]).includes(
        SOUL_SEED[k].slice(0, 20)
      )),
    SOUL_KEYS.join(", ")
  );
  check(
    "1b. the seed texts are inside their own bounds (a fresh database cannot start out illegal)",
    SOUL_KEYS.every((k) => SOUL_SEED[k].length >= SOUL_MIN && SOUL_SEED[k].length <= SOUL_MAX),
    SOUL_KEYS.map((k) => `${k}=${SOUL_SEED[k].length}`).join(" ")
  );
  check("1c. an unknown section is not a section", !isSoulKey("persona") && !isSoulKey("") && isSoulKey("law"));

  // --- 2. the block she reads -----------------------------------------------------
  const sections: SoulSection[] = SOUL_KEYS.map((key) => ({
    key,
    body: longText(SOUL_MAX),
    author: "session",
    updated_at: new Date().toISOString(),
  }));
  const big = formatSoul(sections);
  const invitation = big.slice(big.lastIndexOf("You may rewrite"));
  check(
    "2a. four sections AT THE CEILING are clipped to the block budget (not silently dropped one by one)",
    big.length <= SOUL_BLOCK_MAX + invitation.length + 1 && big.includes("…"),
    `${big.length} chars for the block, budget ${SOUL_BLOCK_MAX}`
  );
  const small = formatSoul(SOUL_KEYS.map((key) => ({ key, body: SOUL_SEED[key], author: "seed", updated_at: "" })));
  check(
    "2b. the normal case is NOT clipped, and it says who is speaking",
    small.includes("## Soul") && !small.includes("…") && small.length < SOUL_BLOCK_MAX,
    `${small.length} chars`
  );
  check(
    "2c. the block itself carries the permission to revise (so the persona pays nothing for it)",
    /may rewrite ONE of these with the soul tool/.test(small),
    "the invitation travels with the block it is about"
  );

  // --- 3. the bounds on a revision (pure: these all refuse before touching the database) -----
  const tooShort = await reviseSoul("who", "zu kurz");
  check("3a. an almost-empty text is refused — it would erase her character", !tooShort.ok, tooShort.error ?? "");
  const tooLong = await reviseSoul("who", longText(SOUL_MAX + 1));
  check("3b. a rambling text is refused at the ceiling", !tooLong.ok, tooLong.error ?? "");
  const badKey = await reviseSoul("ego", SOUL_SEED.who);
  check("3c. a fifth section is refused — a soul is not a growing table", !badKey.ok, badKey.error ?? "");
  const heading = await reviseSoul("who", `# Titel\n${SOUL_SEED.who}`);
  check("3d. a markdown heading inside a section is refused", !heading.ok, heading.error ?? "");

  // --- 4. the round trip: her words are stored, and the OLD text comes back for the log ----
  const before = await getSoul();
  const original = before.find((s) => s.key === "growing")!.body;
  const marker = ` Ich arbeite gerade daran, Prüfungen ehrlich zu bestehen statt sie zu umschreiben (${Date.now()}).`;
  const candidate = original.replace(/\s+$/, "") + marker;
  const saved = await reviseSoul("growing", candidate, "nova");
  try {
    check("4a. a revision is accepted", saved.ok, saved.error ?? "");
    const after = await getSoul();
    const now = after.find((s) => s.key === "growing")!;
    check(
      "4b. it is what she reads back, with her as the author",
      now.body.includes("Prüfungen ehrlich zu bestehen") && now.author === "nova",
      `${now.body.length} chars, by ${now.author}`
    );
    check(
      "4c. the PREVIOUS text is returned, so the tool log holds the diff",
      (saved.previous ?? "").trim() === original.trim(),
      `${(saved.previous ?? "").length} chars returned`
    );
    check(
      "4d. and the soul that reaches a conversation contains it",
      formatSoul(after).includes("Prüfungen ehrlich zu bestehen")
    );
  } finally {
    // Never leave the marker behind: this is her text, not a fixture.
    const restored = await reviseSoul("growing", original, "nova");
    check("4e. the test puts her text back exactly", restored.ok, restored.error ?? "");
  }

  // --- 5. it reaches her, and it does not reach GitHub -----------------------------
  const coach = readFileSync("src/lib/coach.ts", "utf8");
  check(
    "5a. the context builder puts the soul in front of her (not decoration)",
    /await soulBlock\(\)/.test(coach) && /parts\.push\(await soulBlock/.test(coach),
    "buildAssistantContext"
  );
  const tools = readFileSync("src/lib/claude-tools.ts", "utf8");
  check(
    "5b. she has ONE tool to read and revise it, and it is dispatched",
    /name: "soul"/.test(tools) && /case "soul":/.test(tools) && /\.\.\.SOUL_TOOLS/.test(tools),
    "read + revise"
  );
  const ignore = readFileSync(".gitignore", "utf8");
  check(
    "5c. soul.md is GITIGNORED — his instruction, not a preference",
    /^soul\.md$/m.test(ignore),
    "create soul.md but do not upload it to github"
  );
  const md = soulMarkdown(before);
  check(
    "5d. the mirror is a readable document with all four titles and the reason it is not committed",
    SOUL_KEYS.every((k) => md.includes(k === "who" ? "## Who I am" : k === "voice" ? "## How I sound" : k === "law" ? "## What I hold myself to" : "## What I am working on")) &&
      /deliberately gitignored/.test(md),
    `${md.length} chars`
  );

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL SOUL CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
