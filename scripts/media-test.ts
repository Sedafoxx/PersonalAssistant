// A PICTURE IN THE CHAT: stored once, shown to him, and read by the model — three properties, one test.
//
// His ask, 2026-11-23: "when i send an image it is converted to text i think. i want this to happen in the
// background while the user sees the image as an image in the chat."
//
// The failure this pins: before this change the UPLOAD's text WAS the message, so the picture lived nowhere. The
// checks below are the ones that would have caught it:
//   1. the bytes really are in the private bucket and come back byte-identical;
//   2. the row carries {path, mime, name, description} and every reader returns it;
//   3. the MODEL still receives the reading, in the same block the prompt always got;
//   4. a picture with no words is still a turn (it must not be dropped for having an empty message);
//   5. a path from anywhere else is refused — the client may only reference what it stored.
//
// Run: node --env-file=.env.local --import tsx scripts/media-test.ts

import { createServiceClient } from "../src/lib/supabase";
import { getChatMessage, getThread, logChatMessages } from "../src/lib/chat-log";
import {
  CHAT_MEDIA_BUCKET,
  contentForModel,
  isSafeMediaPath,
  loadChatMedia,
  mediaForModel,
  parseMedia,
  storeChatMedia,
} from "../src/lib/media";

const db = createServiceClient();
const marker = `media-${Date.now()}`;
const clientId = `${marker}-client`;
const stored: string[] = [];

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

async function main(): Promise<void> {
  console.log("Chat media: stored, shown, and still readable by the model.\n");

  // --- 1. the path is the client's to reference, not to choose -----------------
  check(
    "1a. a path from our own folder is accepted",
    isSafeMediaPath("chat/2026-11-23/abc.jpg") && !!parseMedia({ path: "chat/2026-11-23/abc.jpg" }),
    "chat/<day>/<uuid>.jpg"
  );
  const refused = [
    "../../etc/passwd",
    "/chat/x.jpg",
    "chat//x.jpg",
    "other/x.jpg",
    "chat/../../x.jpg",
    "",
  ];
  check(
    "1b. anything that is not one of our paths is refused",
    refused.every((p) => !isSafeMediaPath(p) && parseMedia({ path: p }) === null),
    `${refused.length} shapes refused`
  );
  check(
    "1c. media that is not an object (or is what an old transcript left) is refused",
    parseMedia(null) === null && parseMedia("chat/x.jpg") === null && parseMedia({}) === null,
    "null/string/empty"
  );

  // --- 2. the bytes really are stored ------------------------------------------
  // A 1×1 PNG: enough for the bucket and for "byte-identical", and no vision call is needed to check storage.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
    "base64"
  );
  const put = await storeChatMedia(png, `${marker}.png`, "image/png");
  stored.push(put.path);
  check(
    "2a. storeChatMedia writes under chat/<day>/ with a random name",
    /^chat\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.png$/.test(put.path),
    put.path
  );
  const back = await loadChatMedia(put.path);
  check(
    "2b. and it comes back byte-identical",
    !!back && back.bytes.equals(png) && back.mime === "image/png",
    back ? `${back.bytes.length} bytes, ${back.mime}` : "not found"
  );
  check(
    "2c. a path outside the bucket is not even looked up",
    (await loadChatMedia("../../etc/passwd")) === null,
    "traversal refused"
  );

  // --- 3. the row carries the picture AND the reading --------------------------
  const media = {
    path: put.path,
    mime: "image/png",
    name: `${marker}.png`,
    description: "TITEL: Testplakat\nDATUM: 2026-12-01",
  };
  const ids = await logChatMessages([{ role: "user", content: "", media }], {
    clientId,
    conversationId: null,
  });
  check(
    "3a. a picture with NO words is still a turn (it is not dropped for being empty)",
    ids.length === 1,
    `${ids.length} row(s) written`
  );
  const row = ids[0] ? await getChatMessage(ids[0]) : null;
  check(
    "3b. the row comes back with the path and the reading — what the queue needs to answer it",
    row?.media?.path === put.path && row?.media?.description === media.description,
    row?.media ? `path ok, ${row.media.description?.length ?? 0} chars of reading` : "no media on the row"
  );
  const thread = await getThread(clientId, 5);
  const stored2 = thread.find((m) => m.media?.path === put.path);
  check(
    "3c. and every reader returns it (the thread the screen restores)",
    !!stored2 && stored2.media?.description === media.description,
    stored2 ? "media on the thread row" : "thread row without media"
  );

  // --- 4. the MODEL still gets the reading ------------------------------------
  const block = mediaForModel(media);
  check(
    "4a. the model's block is the one the prompt always got, with the reading inside",
    block.startsWith(`[Picture: ${media.name} — already read by the vision model; this is what it saw]`) &&
      block.includes("TITEL: Testplakat"),
    block.split("\n")[0].slice(0, 60)
  );
  const withWords = contentForModel("was ist das?", media);
  const withoutWords = contentForModel("", media);
  check(
    "4b. his words come after the reading — and a photo-only turn gets a sentence instead of nothing",
    withWords.endsWith("was ist das?") &&
      withoutWords.includes("TITEL: Testplakat") &&
      withoutWords.includes("read the picture"),
    "both directions"
  );
  check(
    "4c. a picture whose reading failed makes NO claim (an empty block, not an empty bracket)",
    mediaForModel({ path: put.path, mime: "image/png", name: "x.png" }) === "",
    "no description → no block"
  );

  // --- cleanup ----------------------------------------------------------------
  const del = await db.from("chat_messages").delete().eq("client_id", clientId);
  if (del.error) console.log("  cleanup rows:", del.error.message);
  const rm = await db.storage.from(CHAT_MEDIA_BUCKET).remove(stored);
  if (rm.error) console.log("  cleanup objects:", rm.error.message);
  const left = await db.from("chat_messages").select("id").eq("client_id", clientId);
  check("5. every fixture is removed (row and object)", (left.data ?? []).length === 0, `${(left.data ?? []).length} row(s) left`);

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "ALL MEDIA CHECKS PASSED" : "FAILURES ABOVE"})`
  );
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error("media test crashed:", err);
  try {
    await db.from("chat_messages").delete().eq("client_id", clientId);
    await db.storage.from(CHAT_MEDIA_BUCKET).remove(stored);
  } catch {
    // best effort
  }
  process.exit(1);
});
