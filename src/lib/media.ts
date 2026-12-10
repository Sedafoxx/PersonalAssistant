// A PICTURE IS A PICTURE — and its READING is a separate thing that only the model sees.
//
// His report, 2026-11-23: "when i send an image it is converted to text i think. i want this to happen in the
// background while the user sees the image as an image in the chat."
//
// That was literally true: /api/upload returned TEXT, the composer pasted it into the message, and the picture
// itself was never stored — so his own bubble showed a transcript, and a reload left nothing but the transcript.
//
// THE SPLIT:
//   · the BYTES live in a private Supabase Storage bucket (`chat-media`), addressed by a short path;
//   · the row carries `media = {path, mime, name, description}`, so the screen can show the image and the model
//     can still be handed the words (see mediaForModel below — the SAME block the prompt got before);
//   · nothing reads the image again to answer a question about it, which is why the description is stored.
//
// This file knows no HTTP: the two routes (upload, stream) and the chat plumbing sit on top of it.

import { randomUUID } from "node:crypto";
import { createServiceClient } from "./supabase";
import { isImageName } from "./images";

/** Private bucket (migration 0053). Reads go through /api/media/<path>, which is behind the login. */
export const CHAT_MEDIA_BUCKET = "chat-media";

/** What a message row stores about its attachment. `description` is the vision model's reading, if any. */
export interface ChatMedia {
  /** Object path inside the bucket, e.g. "chat/2026-11-23/0f3a….jpg". */
  path: string;
  mime: string;
  name: string;
  /** Empty/absent when the reading failed — the picture is still there and still shown. */
  description?: string;
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
  txt: "text/plain",
};

function extFor(mime: string, name: string): string {
  const fromName = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (fromName && MIME_BY_EXT[fromName]) return fromName;
  const found = Object.entries(MIME_BY_EXT).find(([, m]) => m === mime.toLowerCase());
  return found?.[0] ?? "jpg";
}

/** Mime from a path's extension, for the streaming route. Unknown → octet-stream (the browser downloads). */
export function mimeForPath(path: string): string {
  const ext = path.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

/** A path we are willing to look up: no traversal, no scheme, only our own folder. */
export function isSafeMediaPath(path: string): boolean {
  return (
    path.startsWith("chat/") &&
    !path.includes("..") &&
    !path.includes("//") &&
    !path.includes("\\") &&
    /^[A-Za-z0-9/_.-]+$/.test(path)
  );
}

/**
 * Validate what a client claims it uploaded. The client may only REFERENCE an object it already stored through
 * POST /api/media; it can never hand the server an arbitrary path (the bucket is private, but a path is still
 * the key to somebody else's picture).
 */
export function parseMedia(value: unknown): ChatMedia | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const path = typeof raw.path === "string" ? raw.path : "";
  if (!isSafeMediaPath(path)) return null;
  const mime = typeof raw.mime === "string" && raw.mime ? raw.mime : mimeForPath(path);
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 160) : "Bild";
  const description =
    typeof raw.description === "string" && raw.description.trim() ? raw.description.trim() : undefined;
  return { path, mime, name, ...(description ? { description } : {}) };
}

/** Store the bytes. The path is random, so two photos with the same name never collide. */
export async function storeChatMedia(
  bytes: Buffer,
  name: string,
  mime: string
): Promise<{ path: string; mime: string }> {
  const db = createServiceClient();
  const day = new Date().toISOString().slice(0, 10);
  const path = `chat/${day}/${randomUUID()}.${extFor(mime, name)}`;
  const contentType = MIME_BY_EXT[extFor(mime, name)] ?? mime;
  const { error } = await db.storage
    .from(CHAT_MEDIA_BUCKET)
    .upload(path, bytes, { contentType, upsert: false });
  if (error) throw new Error(error.message);
  return { path, mime: contentType };
}

/** The bytes, for the authenticated streaming route. Null when the object is gone. */
export async function loadChatMedia(
  path: string
): Promise<{ bytes: Buffer; mime: string } | null> {
  if (!isSafeMediaPath(path)) return null;
  const db = createServiceClient();
  const { data, error } = await db.storage.from(CHAT_MEDIA_BUCKET).download(path);
  if (error || !data) return null;
  const bytes = Buffer.from(await data.arrayBuffer());
  return { bytes, mime: mimeForPath(path) };
}

export function hasImageExt(name: string): boolean {
  return isImageName(name);
}

/**
 * THE BLOCK THE MODEL SEES — byte-identical in shape to what the prompt received before this change, so the
 * assistant's behaviour does not move: it is told a picture was read by the vision model and what it saw.
 *
 * Empty string when there is no reading: a picture whose description failed must not become the literal text
 * "[Picture: …]" with nothing after it, because then the model invents the contents.
 */
export function mediaForModel(media: ChatMedia | null | undefined): string {
  if (!media) return "";
  const description = (media.description ?? "").trim();
  if (!description) return "";
  return `[Picture: ${media.name} — already read by the vision model; this is what it saw]\n\`\`\`\n${description}\n\`\`\``;
}

/**
 * What the MODEL's history should contain for a stored row: his words, preceded by the picture's reading.
 * Used for every history row, so a photo sent yesterday is still understood today.
 */
export function contentForModel(content: string, media: unknown): string {
  const block = mediaForModel(parseMedia(media));
  const text = content.trim();
  if (!block) return text;
  return text ? `${block}\n\n${text}` : `${block}\n\nPlease read the picture and help me with it.`;
}

/** The URL the screen renders. Same origin, behind the login — no signed URL to expire. */
export function mediaUrl(path: string): string {
  return `/api/media/${path}`;
}
