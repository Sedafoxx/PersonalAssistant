// PICTURES GO TO OPENAI — the one place a photo becomes text.
//
// WHY OPENAI AND NOT THE LLM_* SWITCH: the app's chat model is swappable (LLM_BASE_URL / LLM_API_KEY /
// LLM_MODEL, currently DeepSeek), and DeepSeek has no vision endpoint. Routing an image through
// llmClient() would send a request the provider cannot answer, and it would fail at runtime rather than
// at the seam. This is the SAME exception llm.ts already documents for embeddings and transcription
// ("still used for embeddings + transcription"), for the same reason — and it is written down here so a
// later refactor does not "fix" it into the shared client.
//
// WHY THIS EXISTS AT ALL — his note, 2026-10-10: "Ich sehe ein cooles Poster von einem Event und schicke
// es dem Assistenten. Der Assistent analysiert die Inhalte (Datum, Ort, Uhrzeit, Art des Events)." Until
// now /api/upload handled pdf/docx/text and let everything else fall through to `file.text()`, so a
// poster arrived as mojibake in the prompt. A picture is read here and comes back as TEXT, which means
// the rest of the pipeline (the conversation, and then add_event_option) needs no special case.

import OpenAI from "openai";
import { decodeQrCodes, qrBlockForModel } from "./qr";

let _vision: OpenAI | null = null;

/** OPENAI-only, no baseURL — see the header. Lazy for the same reason llmClient() is. */
export function visionClient(): OpenAI {
  if (!_vision) {
    _vision = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return _vision;
}

/** The vision model. Separate from LLM_MODEL on purpose: the chat model may be a non-vision provider. */
export const VISION_MODEL = process.env.OPENAI_VISION_MODEL ?? "gpt-4o";

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".heif": "image/heif",
};

export const IMAGE_EXTENSIONS = Object.keys(MIME_BY_EXT);

/** Is this an upload a vision model should look at? */
export function isImageName(name: string): boolean {
  const n = name.toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => n.endsWith(ext));
}

/** The mime type for a data URL. Unknown extensions are treated as JPEG, which vision accepts. */
export function imageMime(name: string): string {
  const n = name.toLowerCase();
  const ext = IMAGE_EXTENSIONS.find((e) => n.endsWith(e));
  return (ext && MIME_BY_EXT[ext]) || "image/jpeg";
}

/**
 * What we ask for. Tuned for his case (a poster) but written to work on ANY picture, because a photo of
 * a flyer, a screenshot of a mail and a picture of a whiteboard all come through the same button.
 *
 * The "never guess, write UNLESBAR" rule is the important half. A vision model asked for a date will
 * happily invent a plausible one, and an invented date would then be stored as a real option in his
 * calendar — the one thing his note is trying to avoid ("So verstopfen unverbindliche Ideen nicht den
 * Kalender" is about the calendar telling the truth).
 */
export const IMAGE_PROMPT = `Read this picture and report what is on it, so an assistant can act on it.
Any picture is fine and expected: an event poster, a flyer, a receipt, a screenshot, a whiteboard, a photo
of a page, an app icon. Describe only what is visible.

If it is a POSTER or flyer for an EVENT, answer with exactly these lines:
TITEL: …
DATUM: … (YYYY-MM-DD when the year is printed; otherwise day and month as written)
ZEIT: … (HH:MM, or "keine Zeit angegeben")
ORT: …
ART: Konzert / Markt / Vortrag / Ausstellung / Sport / Essen / Treffen / anderes
PREIS: … (or "kein Preis angegeben")
DETAILS: one or two short lines (line-up, motto, organiser)

Then a final section:
TEXT AUF DEM BILD:
<the readable text, line by line>

Rules: report ONLY what you can actually read. Never guess a date, a time or a place — write "UNLESBAR"
instead. If the picture is not an event poster (a receipt, a screenshot, a whiteboard, a person, a
screenshot of a chat), skip the fields and simply say in one line what it is, then transcribe its text.

A QR CODE CANNOT BE READ BY YOU. Never guess, paraphrase or transcribe what is behind one — an invented link
is worse than none. Where you see a QR code, write "QR-CODE" and go on; it is decoded separately and exactly
(see lib/qr.ts), and the decoded payload arrives in this same text under its own heading.`;

/**
 * A picture → text. Throws with a plain reason when it cannot be done, because the upload route shows
 * that reason to the user verbatim.
 */
export async function describeImage(bytes: Buffer | Uint8Array, name: string): Promise<string> {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is not set, so pictures cannot be read.");
  }
  const b64 = Buffer.from(bytes).toString("base64");
  const res = await visionClient().chat.completions.create({
    model: VISION_MODEL,
    max_tokens: 1200,
    messages: [
      // The framing is a real part of the call, not politeness: with the instruction alone as a user
      // message, gpt-4o answered the app icon with "I'm sorry, I can't assist with that." (36 characters,
      // measured 2026-10-10) — a refusal, not a description, and the poster would have failed with it.
      {
        role: "system",
        content:
          "You read pictures for a personal assistant. Report what is really visible, and never invent a " +
          "detail that is not there. Any subject is acceptable — posters, receipts, screenshots, logos, " +
          "whiteboards, pages of text.",
      },
      {
        role: "user",
        content: [
          { type: "text", text: IMAGE_PROMPT },
          { type: "image_url", image_url: { url: `data:${imageMime(name)};base64,${b64}` } },
        ],
      },
    ],
  });
  const text = (res.choices?.[0]?.message?.content ?? "").trim();
  if (!text) throw new Error("The picture could not be read (the model returned nothing).");

  // THE CODE IS DECODED, NOT DESCRIBED (2026-12-26). A vision model cannot read a QR grid; it would answer with
  // a plausible URL, and that URL would be quoted back to him as the machine's address. One real decode, kept
  // as its own block, so the model can tell the reading from the payload.
  const qr = qrBlockForModel(await decodeQrCodes(bytes));
  return qr ? `${text}\n\n${qr}` : text;
}
