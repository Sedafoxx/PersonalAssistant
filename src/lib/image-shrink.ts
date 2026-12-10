// A PHOTO GOES UP SMALL, AND A FAILED UPLOAD SAYS SOMETHING USEFUL.
//
// HIS REPORT (2026-11-22): "just now i sent an image to nova and it said the string did not match the
// expected pattern...." That string is not written anywhere in this codebase — it was a platform talking
// over us, and the composer passed it straight to his screen. Two causes, both real:
//
//  1. THE PHOTO WAS TOO BIG. A picture from the phone is 3–8 MB, and a serverless function accepts about
//     4.5 MB of request body. Over that, the request never reaches /api/upload — the platform answers with
//     its own error page, and `await res.json()` on that page THROWS (Safari words it as above) instead of
//     reporting "too large". Nothing in the app was wrong about the picture; the picture never arrived.
//     A 1600 px JPEG is 200–600 kB and lands on the same vision model with the same result.
//
//  2. THE CLIENT ASSUMED JSON. Every non-JSON answer (413, 502, a platform page, a proxy timeout) turned
//     into a bare parse exception with no context — the user could not tell a big file from a dead server.
//
// So: shrink first, and MAP every failure to a sentence that names the actual problem. Nothing here talks
// to the server; it is small enough to be checked in a cheap test (composer-test) instead of by hand.

/** Vercel's function body cap is 4.5 MB; below that with room for the multipart wrapper. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Long edge of the picture we send. A poster or a receipt is readable well under this; a 48 MP photo is not. */
export const TARGET_IMAGE_EDGE = 1600;

/** JPEG quality for the re-encode. 0.82 was measured on a photographed flyer: small print still crisp. */
export const SHRINK_QUALITY = 0.82;

const IMAGE_BY_EXT = /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i;

/** Would shrinking this help? Documents are left exactly as they are. */
export function isPhoto(name: string, type: string): boolean {
  return type.startsWith("image/") || IMAGE_BY_EXT.test(name);
}

/** "3.4 MB" — for a message that means something to a person. */
export function mb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The picture, re-encoded to fit through the door. Returns the ORIGINAL file whenever that is the honest
 * answer: already small, not an image, an animated GIF (a canvas keeps one frame), or a format this browser
 * cannot decode (HEIC outside Safari) — in which case the size check below reports the truth.
 */
export async function shrinkImage(file: File): Promise<File> {
  if (!isPhoto(file.name, file.type) || file.size <= MAX_UPLOAD_BYTES) return file;
  if (/\.gif$/i.test(file.name)) return file; // re-encoding would silently drop the animation
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") return file;

  let bitmap: ImageBitmap | null = null;
  try {
    // EXIF MATTERS: a phone stores a portrait photo as landscape + a rotation flag, and a canvas that
    // ignores it hands the vision model a sideways poster. "from-image" honours the flag; the plain call
    // is the fallback for browsers that reject the option.
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      bitmap = await createImageBitmap(file);
    }
    const longEdge = Math.max(bitmap.width, bitmap.height);
    const scale = longEdge > TARGET_IMAGE_EDGE ? TARGET_IMAGE_EDGE / longEdge : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", SHRINK_QUALITY)
    );
    if (!blob || blob.size >= file.size) return file;
    // The name carries the extension the SERVER routes on (lib/images.ts reads .jpg → image/jpeg).
    const name = `${file.name.replace(/\.[^.]+$/, "")}.jpg`;
    return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    // Decoding can fail for a format the browser does not know. Fall through to the size check.
    return file;
  } finally {
    bitmap?.close?.();
  }
}

/** Our own route's words, when there are any: they are always more specific than a status code. */
function serverWords(bodyText: string): string | null {
  const trimmed = bodyText.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(trimmed) as { error?: unknown };
    return typeof parsed.error === "string" && parsed.error.trim() ? parsed.error.trim() : null;
  } catch {
    return null;
  }
}

/**
 * What to show him when the upload did not produce text. Never returns a raw platform message: an HTTP
 * status is a fact, "The string did not match the expected pattern" is not.
 */
export function uploadFailureMessage(status: number, bodyText: string, bytes?: number): string {
  const ours = serverWords(bodyText);
  if (ours) return ours;
  if (status === 413) {
    return `That file is too big to send${bytes ? ` (${mb(bytes)})` : ""} — the limit is about 4 MB. ` +
      "A screenshot, or the same photo taken again, is usually small enough.";
  }
  if (status === 401) return "Your session has expired — reload the page and sign in again.";
  if (status >= 500) return `The server could not read that file (HTTP ${status}). Try once more.`;
  return `Upload failed (HTTP ${status}).`;
}

/** Too big even after shrinking — said before the request is wasted. */
export function tooBigMessage(bytes: number): string {
  return `That file is ${mb(bytes)} and the upload limit is about 4 MB.`;
}
