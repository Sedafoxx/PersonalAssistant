// PICTURES → TEXT, pinned.
//
// Three properties, and the third is the one a later refactor would break:
//   1. an image upload is recognised as an image and gets the right mime type;
//   2. the vision client is built on OPENAI_API_KEY ALONE and does NOT import the swappable chat client,
//      because the chat provider (DeepSeek) cannot see. If someone "tidies" images.ts onto llmClient(), a
//      poster stops working in production and nothing else notices — so it is asserted against the source;
//   3. the model never invents a date for a picture that has none — the rule his calendar note depends on
//      ("So verstopfen unverbindliche Ideen nicht den Kalender": an invented date would land in it).
//
// The real vision call is behind --live (it costs a model call and needs the network), so this stays in
// the cheap tier and the gate stays deterministic:
//   npm run images:test            # pure + structural
//   npm run images:test -- --live  # also sends a real picture to the model
//
// Run: npm run images:test

import { readFileSync } from "node:fs";
import { describeImage, imageMime, isImageName, VISION_MODEL } from "../src/lib/images";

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

async function main(): Promise<void> {
  console.log("Pictures: read by OpenAI vision, then handled like any other text.\n");

  // --- 1. recognising an image ---------------------------------------------
  check(
    "1. posters are recognised whatever the case/extension",
    isImageName("poster.JPG") && isImageName("flyer.jpeg") && isImageName("wochenmarkt.png") &&
      isImageName("plakat.HEIC") && isImageName("scan.webp"),
    "jpg/jpeg/png/heic/webp"
  );
  check(
    "2. a pdf, a text file and a zip are NOT images",
    !isImageName("rechnung.pdf") && !isImageName("notes.txt") && !isImageName("backup.zip")
  );
  check(
    "3. the mime type follows the extension (unknown → jpeg, which vision accepts)",
    imageMime("a.PNG") === "image/png" && imageMime("b.heic") === "image/heic" &&
      imageMime("c.unknown") === "image/jpeg",
    imageMime("c.unknown")
  );

  // --- 2. the seam that must not be "tidied" --------------------------------
  // These read the CODE, not the comments: the file's own header explains the decision in prose, which
  // means a naive substring check finds the very words it is testing for (found on 2026-10-10).
  const src = readFileSync(new URL("../src/lib/images.ts", import.meta.url), "utf8");
  check(
    "4. the vision client is OPENAI_API_KEY alone, and configures no baseURL",
    /apiKey:\s*process\.env\.OPENAI_API_KEY/.test(src) && !/baseURL\s*:/.test(src),
    "see the header of src/lib/images.ts for why"
  );
  // COMMENT lines are dropped (`//` AND JSDoc `*` lines): the file discusses llmClient()/LLM_MODEL by name,
  // so a bare substring test finds its own explanation — which is exactly how this check failed twice.
  const code = src
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join("\n");
  check(
    "5. it does not reach for the swappable chat client or its model",
    !/from\s+"\.\/llm"/.test(code) && !/llmClient/.test(code) && !/LLM_MODEL/.test(code) && !/LLM_BASE_URL/.test(code),
    "DeepSeek cannot see — a poster routed through llmClient() would fail in production"
  );
  check(
    "6. the model can be overridden without touching code",
    typeof VISION_MODEL === "string" && VISION_MODEL.length > 0,
    VISION_MODEL
  );

  const uploadSrc = readFileSync(new URL("../src/app/api/upload/route.ts", import.meta.url), "utf8");
  check(
    "7. the upload route really sends images to vision (and not to file.text())",
    /isImageName\(name\)/.test(uploadSrc) && /await describeImage\(/.test(uploadSrc),
    "the branch exists"
  );

  // --- 3. the live call (opt-in) -------------------------------------------
  if (!process.argv.includes("--live")) {
    console.log("SKIP  8/9. live vision call (pass --live to include it)");
  } else if (!process.env.OPENAI_API_KEY) {
    check("8. live: a real picture comes back as text", false, "OPENAI_API_KEY is not set");
  } else {
    // A REAL image from the repo (an app icon — not a poster, and that is the point of check 9).
    const icon = readFileSync(new URL("../public/icon-192.png", import.meta.url));
    try {
      const text = await describeImage(icon, "icon-192.png");
      check(
        "8. live: a real picture comes back as text",
        text.length > 10,
        `${text.length} chars: ${text.replace(/\s+/g, " ").slice(0, 80)}`
      );
      check(
        "9. live: it does NOT invent an event for a picture that has none (no made-up date or venue)",
        !/\b20\d\d-\d\d-\d\d\b/.test(text) && !/^ORT:\s*\S/m.test(text),
        text.includes("UNLESBAR") ? "said UNLESBAR" : "no ISO date, no ORT line"
      );
    } catch (err) {
      check("8. live: a real picture comes back as text", false, (err as Error).message);
    }
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

void main();
