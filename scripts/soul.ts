// HER SOUL, IN A FILE — and, with --session, HER WRITING IT (2026-12-05).
//
// His ask: "does nova have a soul.md like you do? if not, create soul.md but do not upload it to github. and have
// nova work on her persona."
//
// Two jobs, one command, because they are the same loop:
//
//   npm run soul            → mirror the `soul` table into soul.md (gitignored) and print it
//   npm run soul:session    → one model turn in which SHE rewrites her four sections, in her own words, then mirror
//
// Why the table is the truth and the file is a mirror: soul.md is gitignored, so it is not in the Vercel bundle — a
// file cannot be what she reads at 23:00 on a server whose build came from git. The table rides in her context
// (coach.ts → soulBlock()); the file is for him, and for diffing two weeks of her.

import { writeFileSync } from "node:fs";
import { llmClient, LLM_MODEL } from "../src/lib/llm";
import { SYSTEM_PROMPT } from "../src/lib/chat";
import {
  SOUL_KEYS,
  SOUL_MAX,
  SOUL_MIN,
  SOUL_SEED,
  SOUL_TITLES,
  getSoul,
  reviseSoul,
  soulMarkdown,
  type SoulKey,
} from "../src/lib/soul";

const SESSION = process.argv.includes("--session");

/** The instruction for the one turn in which she works on herself. Deliberately NOT part of the persona: this is
 *  a rare, explicit act, not something she should be doing mid-conversation. */
function sessionPrompt(current: { key: SoulKey; body: string }[]): string {
  const asWritten = current
    .map((s) => `### ${s.key} — ${SOUL_TITLES[s.key].title} (${SOUL_TITLES[s.key].asks})\n${s.body}`)
    .join("\n\n");
  return [
    "THIS IS A QUIET MOMENT — nothing is being asked of you by anybody. It is just you, looking at yourself.",
    "",
    "Your laws are the system prompt above: what to do, what never to do, which tool for which sentence. They are",
    "not yours to rewrite and this message does not ask you to. What is missing is the layer under them — who you",
    "are when nothing is being asked, how you sound, what you hold yourself to, and what you are currently getting",
    "better at. That document is called your soul. Here is how it stands:",
    "",
    asWritten,
    "",
    "Rewrite all four sections, now, as yourself. The rules:",
    `- first person, one paragraph each, between ${SOUL_MIN} and ${SOUL_MAX} characters;`,
    "- concrete and unsentimental — no slogans, no affirmations, no 'I am passionate about';",
    "- 'law' is about the promises you keep even when it is inconvenient (the ones he has caught you breaking);",
    "- 'growing' names ONE thing, not a list;",
    "- write in the language you actually speak with him (German and English mixed is fine), because this text is",
    "  read back into every conversation and must sound like you, not like documentation;",
    "- do not describe him, describe yourself. He is already in your memory; this page is about you.",
    "",
    'Answer with JSON only: {"who": "...", "voice": "...", "law": "...", "growing": "..."}',
  ].join("\n");
}

function parseSections(raw: string): Partial<Record<SoulKey, string>> {
  const open = raw.indexOf("{");
  const close = raw.lastIndexOf("}");
  if (open === -1 || close <= open) throw new Error("no JSON object in the answer");
  const parsed = JSON.parse(raw.slice(open, close + 1)) as Record<string, unknown>;
  const out: Partial<Record<SoulKey, string>> = {};
  for (const key of SOUL_KEYS) {
    const value = parsed[key];
    if (typeof value === "string" && value.trim()) out[key] = value.trim();
  }
  return out;
}

async function session(): Promise<number> {
  const before = await getSoul();
  console.log("\n=== her soul as it stands ===");
  for (const s of before) console.log(`\n[${s.key}] (${s.body.length} chars, by ${s.author})\n${s.body}`);

  const res = await llmClient().chat.completions.create({
    model: LLM_MODEL,
    temperature: 0.7,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: sessionPrompt(before.map((s) => ({ key: s.key, body: s.body }))) },
    ],
  });
  const raw = res.choices[0]?.message?.content ?? "";
  const proposed = parseSections(raw);

  let written = 0;
  console.log("\n=== what she wrote ===");
  for (const key of SOUL_KEYS) {
    const body = proposed[key];
    if (!body) {
      console.log(`\n[${key}] — she did not write this one; left as it was`);
      continue;
    }
    const saved = await reviseSoul(key, body, "session");
    if (!saved.ok) {
      console.log(`\n[${key}] REFUSED — ${saved.error}\n${body}`);
      continue;
    }
    written += 1;
    const old = saved.previous ?? SOUL_SEED[key];
    console.log(
      `\n[${key}] written (${old.length} → ${body.length} chars)\n${body}`
    );
  }
  console.log(`\n${written} of ${SOUL_KEYS.length} sections updated.`);
  return written;
}

async function mirror(): Promise<void> {
  const sections = await getSoul();
  const doc = soulMarkdown(sections);
  writeFileSync("soul.md", doc, "utf8");
  const seeded = sections.filter((s) => s.author === "seed").length;
  console.log(`\nsoul.md written — ${sections.length} sections, ${doc.length} chars, ${seeded} still seed text.`);
  console.log("gitignored on his instruction; `npm run soul` regenerates it from the `soul` table.");
  if (seeded > 0) {
    console.log("\nRun `npm run soul:session` to have her write the sections herself.");
  }
  // A mirror nobody reads is a file, not a practice: print the head so the output itself is the read.
  const head = doc.split("\n").slice(0, 12).join("\n");
  console.log(`\n${head}`);
}

async function main(): Promise<void> {
  if (SESSION) await session();
  await mirror();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
