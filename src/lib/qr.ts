// THE QR CODE ON THE MACHINE (2026-12-26). His ask: "es gibt auch den qr code zur technogym app wo das gerät halt
// steht und alle möglichen metriken. kann man vielleicht nova auch den code einscannen lassen können?"
//
// A vision model CANNOT read a QR code — it sees a pixel grid and invents a plausible URL. That is the one thing
// worse than not reading it: an invented link would be quoted back to him as the machine's address. So the code
// is decoded here, with a decoder, and the exact payload travels with the picture's text as its own block.
//
// It stays a READER. We do not follow the payload: a gym machine's QR is a link of the manufacturer's app
// (Technogym/MyWellness), and whether anything sits behind it for an anonymous caller is a question for the
// first real photo — not for a speculative fetch from a serverless function.

import jsQR from "jsqr";
import sharp from "sharp";

/**
 * The scales a photo is tried at, in this order. A QR needs ~3 px per module to decode reliably; a phone photo
 * of a machine's sticker is either huge (the code is small in a 4000 px frame) or already cropped. Trying a few
 * sizes costs milliseconds and turns "the photo was too big / too small" into a non-problem.
 */
const SCALES = [1400, 800, 2200];

/** jsQR on one RGBA buffer. Null when there is no code in it. */
function read(data: Uint8ClampedArray, width: number, height: number): string | null {
  const found = jsQR(data, width, height, { inversionAttempts: "attemptBoth" });
  const text = found?.data?.trim();
  return text || null;
}

/**
 * The same buffer with every channel flipped. jsQR's own `attemptBoth` did NOT fire on a negated PNG in the
 * test of 2026-12-26 (5/6 — that one failed), so the inverted try is done here where it is visible.
 */
function invert(data: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    out[i] = 255 - data[i];
    out[i + 1] = 255 - data[i + 1];
    out[i + 2] = 255 - data[i + 2];
    out[i + 3] = data[i + 3];
  }
  return out;
}

/** One image → the payloads of the QR codes in it. Empty when there is none (or the image cannot be decoded). */
export async function decodeQrCodes(bytes: Buffer | Uint8Array): Promise<string[]> {
  const payloads: string[] = [];
  for (const size of SCALES) {
    try {
      const { data, info } = await sharp(Buffer.from(bytes), { failOn: "none" })
        .rotate() // EXIF orientation — a sideways photo is still a photo of the same sticker
        .resize({ width: size, height: size, fit: "inside", withoutEnlargement: false })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const pixels = new Uint8ClampedArray(data);
      const text = read(pixels, info.width, info.height) ?? read(invert(pixels), info.width, info.height);
      if (text && !payloads.includes(text)) payloads.push(text);
      if (payloads.length) break;
    } catch {
      // an undecodable image is not an error — it is a picture without a QR
    }
  }
  return payloads;
}

/** The block the MODEL reads. Empty string when there is no QR code, so nothing changes for normal photos. */
export function qrBlockForModel(payloads: string[]): string {
  const list = payloads.filter((p) => p.trim());
  if (!list.length) return "";
  return `[QR-Code auf dem Bild — exakt dekodiert, nicht geraten]\n\`\`\`\n${list.join("\n")}\n\`\`\``;
}
