// THE QR CODE IS DECODED, NOT GUESSED (2026-12-26) — cheap tier, no model call.
//
// Run: node --env-file=.env.local --import tsx scripts/qr-test.ts
//
// His ask: "es gibt auch den qr code zur technogym app wo das gerät halt steht und alle möglichen metriken.
// kann man vielleicht nova auch den code einscannen lassen können?"
// WHAT IS ASSERTED:
//   1. a QR code in a picture is decoded to its EXACT payload (round trip: we generate the code ourselves).
//   2. it still decodes small (the code is a sticker on a machine in a 4000 px photo, so scale matters).
//   3. it still decodes light-on-dark (inversionAttempts).
//   4. a picture with no QR yields nothing — no guesses, no invented URL.
//   5. the block the model reads is a separate, clearly marked section (and absent when there is no code).

import QRCode from "qrcode";
import sharp from "sharp";
import { decodeQrCodes, qrBlockForModel } from "../src/lib/qr";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

// A realistic payload: what a gym machine's sticker actually carries.
const PAYLOAD = "https://www.mywellness.com/equipment/technogym-chest-press?src=qr&id=TM-4821";

async function main(): Promise<void> {
  const png = await QRCode.toBuffer(PAYLOAD, { width: 512, margin: 2 });

  // --- 1. round trip ---------------------------------------------------------
  const big = await decodeQrCodes(png);
  check("1. the exact payload comes back", big.length === 1 && big[0] === PAYLOAD, big[0] ?? "nothing");

  // --- 2. small code in a big frame -----------------------------------------
  const small = await sharp(png).resize({ width: 180 }).png().toBuffer();
  const smallRead = await decodeQrCodes(small);
  check(
    "2. a small code still decodes (the sticker in a big photo)",
    smallRead[0] === PAYLOAD,
    smallRead[0] ?? "nothing"
  );

  // --- 3. light on dark -----------------------------------------------------
  // A real inverted sticker (light modules on a dark plate), not a negated PNG: `sharp.negate()` flips the
  // ALPHA channel too, and a transparent code is not a code. (That was the 5/6 of the first run.)
  const inverted = await QRCode.toBuffer(PAYLOAD, {
    width: 512,
    margin: 2,
    color: { dark: "#ffffffff", light: "#000000ff" },
  });
  const invertedRead = await decodeQrCodes(inverted);
  check(
    "3. a light-on-dark sticker still decodes",
    invertedRead[0] === PAYLOAD,
    invertedRead[0] ?? "nothing"
  );

  // --- 4. no QR, no invention -----------------------------------------------
  const plain = await sharp({
    create: { width: 400, height: 400, channels: 3, background: { r: 240, g: 240, b: 240 } },
  })
    .png()
    .toBuffer();
  const none = await decodeQrCodes(plain);
  check("4. a picture without a QR yields nothing (no invented link)", none.length === 0, JSON.stringify(none));

  // --- 5. the block the model reads ----------------------------------------
  const block = qrBlockForModel([PAYLOAD]);
  check(
    "5. the payload arrives as its own marked block, so the model can tell reading from decode",
    block.includes("QR-Code auf dem Bild") && block.includes(PAYLOAD) && block.includes("```"),
    block.split("\n")[0]
  );
  check("5b. no QR means no block at all", qrBlockForModel([]) === "", JSON.stringify(qrBlockForModel([])));

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
