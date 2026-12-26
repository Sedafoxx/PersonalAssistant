// THE MOTIVATION PICTURE GOES UP (2026-12-26).
//
// Run: node --env-file=.env.local --import tsx scripts/training-image.ts <path-to-image>
//
// His ask: "ich will einen trainingstab mit zielen usw und tracking und auch diesem bild zur motivation."
// The render (style_I.png from the ImageGen folder) does NOT go into the repo: it lives in the private
// chat-media bucket like every other picture, and the Training tab reads its path from app_settings
// (training_motivation_image). Changing the picture later is either this script or the "Bild ändern" button.

import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { storeChatMedia } from "../src/lib/media";
import { setSetting, SETTING_KEYS } from "../src/lib/settings";

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: node --env-file=.env.local --import tsx scripts/training-image.ts <path-to-image>");
    process.exit(1);
  }
  const size = statSync(file).size;
  if (size > 4 * 1024 * 1024) {
    console.error(`Too large: ${(size / (1024 * 1024)).toFixed(1)} MB (limit 4 MB).`);
    process.exit(1);
  }
  const bytes = readFileSync(file);
  const name = basename(file);
  const stored = await storeChatMedia(bytes, name, "image/png");
  await setSetting(SETTING_KEYS.motivationImage, stored.path);
  console.log(`stored ${name} (${(size / 1024).toFixed(0)} kB) → ${stored.path}`);
  console.log(`the Training tab now shows /api/media/${stored.path}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
