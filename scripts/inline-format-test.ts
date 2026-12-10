// HOW HER EMPHASIS IS DRAWN — and only that much of it (2026-12-05).
//
// His observation: "i think Nova wants to use ** to make things bold... can you arrange that? or help nova with
// formatting or structuring output with tools or sth? think about what nova would like. look todays messages".
// The messages said: 3 of her 43 turns that day carried `**Rote Linsen**`, `**Gym**`, `**Kathi-Notiz**` inside
// bullets — and 6 turns used `- ` bullets that already read fine. So the marks she reaches for are exactly two:
// bold for the one key noun of a bullet, and the bullet itself. The bubble now DRAWS those and prints the rest
// literally, and the persona now names the two that are drawn and the three that are not.
//
// This file pins the parser (pure, so no DOM and no database), the two places that consume it, and the persona
// block — because a rule that lives only in the prompt is one edit away from being lost, and a rule that lives
// only in code is one prompt rewrite away from being disobeyed.

import { readFileSync } from "node:fs";
import { formatInline, stripInline, toPlainText } from "../src/lib/inline-format";
import { SYSTEM_PROMPT } from "../src/lib/chat";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const show = (t: string): string => JSON.stringify(formatInline(t));

function main(): void {
  console.log("Her emphasis: two marks drawn, the rest literal, and the persona saying so.");

  // --- 1. the bold she actually writes ------------------------------------------------
  const line = "- **Rote Linsen** (für Mi Linsen-Bolognese und So Dal) — hab ich auf die Einkaufsliste gesetzt";
  const segs = formatInline(line);
  check(
    "1a. her real line: the bullet stays plain, the noun is bold, the rest is untouched",
    segs.length === 3 &&
      segs[0].text === "- " &&
      segs[0].style === undefined &&
      segs[1].text === "Rote Linsen" &&
      segs[1].style === "bold" &&
      segs[2].text === " (für Mi Linsen-Bolognese und So Dal) — hab ich auf die Einkaufsliste gesetzt",
    show(line)
  );
  check(
    "1b. two bolds in one line are two runs",
    formatInline("**Gym** — dann **Kathi**").filter((s) => s.style === "bold").length === 2,
    show("**Gym** — dann **Kathi**")
  );
  check(
    "1c. adjacent bolds merge into one run (no empty element between them)",
    formatInline("**a****b**").length === 1 && formatInline("**a****b**")[0].text === "ab",
    show("**a****b**")
  );

  // --- 2. what must stay LITERAL ------------------------------------------------------
  // Answers stream token by token, so an unpaired marker is on screen for a moment. Hiding it would make the
  // words jump; showing it costs two characters and is what a person typing would see.
  const half = "Gym **heute";
  const halfSegs = formatInline(half);
  check(
    "2a. an unpaired ** stays on screen instead of being swallowed",
    halfSegs.length === 1 && halfSegs[0].text === half && halfSegs[0].style === undefined,
    show(half)
  );
  const spaced = "** x **";
  check(
    "2b. ** with spaces inside is NOT bold — those are stars in prose",
    formatInline(spaced).every((s) => s.style === undefined),
    show(spaced)
  );
  check(
    "2c. an empty ** ** does not become an empty bold element",
    formatInline("****").every((s) => s.style === undefined),
    show("****")
  );

  // --- 3. code wins over everything inside it ----------------------------------------
  const code = "heute `12x40` dann **Gym**";
  const codeSegs = formatInline(code);
  check(
    "3a. inline code is its own run, bold after it still works",
    codeSegs.some((s) => s.style === "code" && s.text === "12x40") &&
      codeSegs.some((s) => s.style === "bold" && s.text === "Gym"),
    show(code)
  );
  check(
    "3b. marks INSIDE code are printed as typed — a literal he copies must stay literal",
    formatInline("`**a**`").length === 1 &&
      formatInline("`**a**`")[0].style === "code" &&
      formatInline("`**a**`")[0].text === "**a**",
    show("`**a**`")
  );

  // --- 4. the invariant that keeps the bubble honest ---------------------------------
  const plainText = "Dein Tag, gelesen aus dem Plan:\n\n- 11:00 Gym\n- 12:30 Einkaufen\n\nViel drin. 💪";
  check(
    "4a. a message with no marks comes back as ONE untouched run (byte-for-byte)",
    formatInline(plainText).length === 1 && formatInline(plainText)[0].text === plainText,
    `${plainText.length} chars`
  );
  const mixed = "- **Gym** — 2/3\n- **Kathi-Notiz** offen\n\nGym oder Ruhetag?";
  check(
    "4b. joining the runs never loses a character (only the marks themselves disappear)",
    formatInline(mixed)
      .map((s) => s.text)
      .join("") === mixed.replace(/\*\*/g, ""),
    "no word eaten by the parser"
  );

  // --- 5. the same text for places with NO styles -----------------------------------
  check(
    "5a. stripInline removes the marks: a notification says 'Gym', not '**Gym**'",
    stripInline("**Gym** — dritte Einheit") === "Gym — dritte Einheit",
    stripInline("**Gym** — dritte Einheit")
  );
  check(
    "5b. stripInline removes an UNPAIRED marker too — a headline ending in ** is a defect",
    stripInline("dauert noch **") === "dauert noch ",
    JSON.stringify(stripInline("dauert noch **"))
  );
  check(
    "5c. toPlainText also drops a leading bullet or heading mark",
    toPlainText("- **Gym** — dritte Einheit") === "Gym — dritte Einheit" &&
      toPlainText("## Tagesplan") === "Tagesplan",
    `${JSON.stringify(toPlainText("- **Gym** — dritte Einheit"))} / ${JSON.stringify(toPlainText("## Tagesplan"))}`
  );

  // --- 6. it is actually WIRED IN ----------------------------------------------------
  const bubble = readFileSync("src/components/chat/MessageBubble.tsx", "utf8");
  check(
    "6a. the bubble renders the runs as <strong>/<code>, not as raw text",
    /formatInline\(message\.content\)/.test(bubble) && /<strong/.test(bubble) && /<code/.test(bubble),
    /whitespace-pre-wrap/.test(bubble) ? "inside the pre-wrap block" : "STYLES LOST the line breaks?"
  );
  const runners = readFileSync("src/lib/job-runners.ts", "utf8");
  check(
    "6b. the push notification body is plain text (it has no styles to draw ** with)",
    /toPlainText\(line\)/.test(runners),
    /headline/.test(runners) ? "headline() strips" : "HEADLINE MISSING"
  );

  // --- 7. the persona states the contract --------------------------------------------
  check(
    "7a. the persona says what IS drawn: **bold** for the key noun, and '- ' for a bullet",
    /\*\*bold\*\* for the ONE key noun/.test(SYSTEM_PROMPT) && /starts a bullet/.test(SYSTEM_PROMPT),
    "the two marks her own messages reached for"
  );
  check(
    "7b. and what is NOT: headings, tables and italics print as raw marks",
    /# headings, \| tables and _italics_ are NOT drawn/.test(SYSTEM_PROMPT),
    "so a new markdown habit is refused at the source instead of looking broken"
  );

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL FORMAT CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main();
