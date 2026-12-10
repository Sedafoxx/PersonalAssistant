// THE COMPOSER: type-ahead while she works, and a box that shrinks again.
//
// His report (2026-10-26), two bugs in one breath:
//   "when NOVA replied and is still working, i cannot type into the message box field. like it is locked.
//    but NOVA can work in the background and queue the messages, right? also when i send a message, the
//    message box needs to resize as soon as the field becomes empty"
//
// Both were real and both were ONE line:
//   · <textarea disabled={loading}> — the box was literally disabled, and `send()` also dropped the message
//     (`if (... || loading) return`), so there was nothing to type into and nowhere for a message to go.
//   · the auto-grow lived in `onInput`, which fires on a HUMAN keystroke only — so the programmatic
//     `setInput("")` after sending never shrank the box, leaving it empty and tall.
//
// This test reads the component and asserts the shape of the fix, because none of it is reachable by tsc and the
// composer has already been repaired twice before (2026-10-02, both times "expand on typing"). It cannot prove the
// pixels; it can prove the lock and the keystroke-only resize are gone and cannot come back unnoticed.
//
// Run: node --import tsx scripts/composer-test.ts

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MAX_UPLOAD_BYTES,
  shrinkImage,
  tooBigMessage,
  uploadFailureMessage,
} from "../src/lib/image-shrink";
import { mediaForModel } from "../src/lib/media";

const path = fileURLToPath(new URL("../src/components/chat/ChatPanel.tsx", import.meta.url));
const src = readFileSync(path, "utf8");
/** The bubble, and the media helper — a picture is only really a picture if these agree with the composer. */
const bubbleSrc = readFileSync(
  fileURLToPath(new URL("../src/components/chat/MessageBubble.tsx", import.meta.url)),
  "utf8"
);
const mediaSrc = readFileSync(
  fileURLToPath(new URL("../src/lib/media.ts", import.meta.url)),
  "utf8"
);

let passed = 0;
const failures: string[] = [];

function check(group: string, name: string, ok: boolean, detail: string): void {
  if (ok) {
    passed++;
    console.log(`PASS  [${group}] ${name}  (${detail})`);
  } else {
    failures.push(name);
    console.log(`FAIL  [${group}] ${name}  (${detail})`);
  }
}

/** Comments are prose, not behaviour — a comment that says "no disabled={loading} any more" must not fail a check
 *  that looks for `disabled={loading}`. This bit the test on its first run, which is a good reason to strip. */
function stripComments(code: string): string {
  return code.replace(/\/\/[^\n]*/g, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
}

/** The textarea element, from its opening tag to its closing "/>", comments removed. */
const textareaStart = src.indexOf("<textarea");
const textareaEnd = textareaStart === -1 ? -1 : src.indexOf("/>", textareaStart);
const textarea = textareaStart === -1 ? "" : stripComments(src.slice(textareaStart, textareaEnd));

/** The send() function body, up to the drain effect that follows it. */
const sendStart = src.indexOf("function send()");
const sendEnd = sendStart === -1 ? -1 : src.indexOf("DRAIN THE QUEUE", sendStart);
const sendBody = sendStart === -1 ? "" : src.slice(sendStart, sendEnd);

console.log("\n-- 1. the box is not locked --");

const textareaDisabled = /disabled=/.test(textarea);
check(
  "behavioural",
  "1a. the textarea is not disabled while a turn runs",
  textarea.length > 0 && !textareaDisabled,
  textarea.length === 0 ? "textarea not found" : `disabled attribute present: ${textareaDisabled}`
);

check(
  "behavioural",
  "1b. send() no longer drops the message when she is busy",
  sendBody.length > 0 && !/\|\|\s*loading\s*\)\s*return/.test(sendBody) && !/if\s*\(\s*loading\s*\)\s*return/.test(sendBody),
  "no early `return` gated on loading"
);

check(
  "behavioural",
  "1c. a message typed during a turn is QUEUED, not sent as a second turn",
  /if\s*\(\s*loading\s*\)\s*\{[\s\S]{0,200}setQueued\(/.test(sendBody),
  "the loading branch parks the text in `queued`"
);

check(
  "behavioural",
  "1d. the queue drains exactly one turn at a time",
  /useEffect\(\(\) => \{[\s\S]{0,300}if \(loading \|\| drainingRef\.current\) return;[\s\S]{0,400}sendText\(next\)/.test(src),
  "effect guarded by loading + drainingRef, then sendText(next)"
);

check(
  "behavioural",
  "1e. the send button is not blocked by a running turn",
  /onClick=\{send\}[\s\S]{0,200}disabled=\{!input\.trim\(\) && !attachedFile\}/.test(src),
  "only an empty composer disables the button"
);

check(
  "behavioural",
  "1f. what is parked is visible and can be taken back",
  /queued\.length > 0 &&/.test(src) && /Remove queued message/.test(src) && /setQueued\(\(prev\) => prev\.filter/.test(src),
  "the ⏳ strip with its own ✕"
);

console.log("\n-- 2. the box shrinks again --");

check(
  "behavioural",
  "2a. the height follows the VALUE, not a keystroke",
  /useEffect\(\(\) => \{[\s\S]{0,240}el\.style\.height = "auto";[\s\S]{0,120}el\.style\.height = `\$\{el\.scrollHeight\}px`;[\s\S]{0,40}\}, \[input\]\)/.test(src),
  "an effect on [input] resets and re-measures"
);

check(
  "behavioural",
  "2b. the old keystroke-only grower is gone, so there is one source of truth",
  !/onInput=/.test(textarea),
  "no onInput handler left on the textarea"
);

check(
  "structural",
  "2c. the resize runs BEFORE the growth measurement",
  src.indexOf('el.style.height = `${el.scrollHeight}px`') < src.indexOf("const composerHeight = useRef(0)"),
  "the measuring effect sees the settled height"
);

console.log("\n-- 3. a picture can get IN --");

const cameraInput = /capture="environment"/.test(src);
const cameraWired = /cameraInputRef\.current\?\.click\(\)/.test(src);
check(
  "behavioural",
  "3a. there is a camera input that opens the rear camera, and a button that opens it",
  cameraInput && cameraWired,
  `capture="environment": ${cameraInput}, opened by a button: ${cameraWired}`
);

check(
  "behavioural",
  "3b. and the file picker OFFERS pictures instead of a bare file browser",
  /accept="application\/pdf[^"]*image\/\*"/.test(src),
  "accept lists documents and image/*"
);

// HIS ASK OF 2026-11-23, verbatim: "when i send an image it is converted to text i think. i want this to happen in
// the background while the user sees the image as an image in the chat." Three properties make that true, and the
// first version of this feature broke all three: the text was the message, the picture was never stored, and the
// bubble had nothing to render.
check(
  "behavioural",
  "3c. a photo is STORED through /api/media and referenced — not pasted into the message as text",
  /fetch\("\/api\/media"/.test(src) && /path,\s*\n\s*url:/.test(src) && !/Picture: \$\{attach\.name\}/.test(src),
  "the bytes go to the bucket; the message carries a path"
);

check(
  "behavioural",
  "3d. the bubble renders the picture itself, and the vision reading never appears as message text",
  /<img[\s\S]{0,240}src=\{media\.url\}/.test(bubbleSrc) && !/\[Picture:/.test(stripComments(bubbleSrc)),
  "media.url in an <img>, no transcript in the bubble"
);

check(
  "behavioural",
  "3e. the MODEL still receives the reading — the same block the prompt always got",
  mediaForModel({
    path: "chat/2026-11-23/x.jpg",
    mime: "image/jpeg",
    name: "poster.jpg",
    description: "TITEL: Impro-Theater",
  }).includes("TITEL: Impro-Theater") &&
    mediaForModel({ path: "chat/x.jpg", mime: "image/jpeg", name: "p.jpg" }) === "",
  "a description is passed through; a missing one is NOT turned into a claim"
);

check(
  "structural",
  "3f. the page asks the login for the bytes — never a public or signed URL",
  mediaSrc.includes("return `/api/media/${path}`") &&
    !/getPublicUrl|createSignedUrl/.test(stripComments(mediaSrc)),
  "/api/media/<path>, behind the same gate as everything else"
);

console.log("\n-- 4. the wait is visible, and it heals itself --");

check(
  "behavioural",
  "4a. a thread that ends on HIS message starts watching the queue on load",
  /restored\[restored\.length - 1\]\.role === "user"\) setJobWatch\(true\)/.test(src),
  "reload → the answer arrives on its own instead of after a manual refresh"
);

check(
  "behavioural",
  "4b. the working bubble also shows while the QUEUE finishes a turn",
  /jobWatch && messages\[messages\.length - 1\]\?\.role === "user"/.test(src),
  "not only while a stream is live"
);

check(
  "behavioural",
  "4c. and it counts the seconds, so silence is distinguishable from a frozen page",
  /busySeconds/.test(src) && /setInterval\(\(\) => setBusySeconds/.test(src),
  "a 1 s ticker behind 'Nova arbeitet… N s'"
);

console.log("\n-- 5. a failed upload SAYS SOMETHING (2026-11-22) --");

// His report: "i sent an image to nova and it said the string did not match the expected pattern...."
// That string is a platform's, not ours: the photo exceeded the function's request-body cap, the platform
// answered with its own page, and `res.json()` on it threw. Two properties must hold from now on.
// Scoped to the upload path itself: `handleFile`, up to the function that follows it.
const fileStart = src.indexOf("async function handleFile");
const fileEnd = fileStart === -1 ? -1 : src.indexOf("async function sendText", fileStart);
const uploadBlock = fileStart === -1 ? "" : stripComments(src.slice(fileStart, fileEnd));

check(
  "behavioural",
  "5a. the upload response is read as TEXT, never parsed blindly as JSON",
  uploadBlock.length > 0 &&
    /await res\.text\(\)/.test(uploadBlock) &&
    !/res\.json\(\)/.test(uploadBlock),
  uploadBlock.length === 0 ? "handleFile not found" : "res.text() + a guarded JSON.parse"
);

check(
  "behavioural",
  "5b. a photo is SHRUNK before it is sent (the cap is on the request, not on the reading)",
  /const prepared = await shrinkImage\(file\)/.test(src) &&
    src.indexOf("shrinkImage(file)") < src.indexOf('fd.append("file", prepared)'),
  "shrink → size check → upload"
);

check(
  "behavioural",
  "5c. a platform 413 becomes a sentence about size, not a parse error",
  uploadFailureMessage(413, "<html>Request Entity Too Large</html>", 6_000_000).includes("too big") &&
    !/pattern/i.test(uploadFailureMessage(413, "<html>nope</html>", 6_000_000)),
  uploadFailureMessage(413, "", 6_000_000)
);

check(
  "behavioural",
  "5d. our OWN route's words win when there are any",
  uploadFailureMessage(413, '{"error":"File too large (5.2 MB) — the limit is 4 MB."}') ===
    "File too large (5.2 MB) — the limit is 4 MB.",
  "the specific message is not replaced by a generic one"
);

check(
  "behavioural",
  "5e. and an HTML error page from a proxy is reported by STATUS, not quoted",
  uploadFailureMessage(502, "<html>Bad Gateway</html>").includes("502"),
  uploadFailureMessage(502, "<html>Bad Gateway</html>")
);

check(
  "unit",
  "5f. the cap sits under the platform's ~4.5 MB request limit",
  MAX_UPLOAD_BYTES < 4.5 * 1024 * 1024 && MAX_UPLOAD_BYTES === 4 * 1024 * 1024,
  `${MAX_UPLOAD_BYTES} bytes`
);

// --- 6. THE STATUS LINE FOLLOWS THE WORK (2026-11-30) ---------------------------------
//
// His complaint was "the current user experience is quite slow", and the timelines showed why it FEELS frozen: the
// loop knows exactly what it is doing at each step and the screen said one thing — "Nova arbeitet…" — for the whole
// turn, up to 136 seconds. The loop now reports every step and the panel shows the newest.
//
// The risk the change introduced is pinned here: with SEVERAL markers in one stream, the old parsing (indexOf) would
// keep the earlier status lines INSIDE her reply, i.e. put the app's own progress notes into her mouth.
const panelSrc = stripComments(src);
check(
  "behavioural",
  "6a. the panel reads EVERY status line, not only the first",
  /matchAll\(/.test(panelSrc) && !/indexOf\(WORK_MARKER\)/.test(panelSrc),
  /matchAll\(/.test(panelSrc) ? "matchAll over the marker" : "NO matchAll — the first status would stick"
);

// The same two patterns the panel uses, exercised on a stream with two statuses and an answer.
const WORK_LINE = /\u200b\[\[WORK\]\] ([^\n]*)\n?/g;
const WORK_ANY = /\u200b\[\[WORK\]\] [^\n]*\n?/g;
const sample = "\u200b[[WORK]] Nova arbeitet…\n\u200b[[WORK]] arbeite: plan_day…\nHier ist dein Tag mit vier Blöcken.";
const statuses = [...sample.matchAll(WORK_LINE)].map((m) => m[1]);
check(
  "behavioural",
  "6b. the NEWEST status is the one shown",
  statuses.at(-1) === "arbeite: plan_day…",
  statuses.join(" → ")
);
check(
  "behavioural",
  "6c. and no status line survives into the answer",
  sample.replace(WORK_ANY, "") === "Hier ist dein Tag mit vier Blöcken.",
  JSON.stringify(sample.replace(WORK_ANY, ""))
);

const routeSrc = readFileSync(
  fileURLToPath(new URL("../src/app/api/chat/route.ts", import.meta.url)),
  "utf8"
);
const chatSrc = readFileSync(fileURLToPath(new URL("../src/lib/chat.ts", import.meta.url)), "utf8");
check(
  "behavioural",
  "6d. the route hands the loop a progress channel (strip this and the screen goes static again)",
  /onProgress: \(label\)/.test(routeSrc) && /\[\[WORK\]\]/.test(routeSrc),
  /onProgress/.test(routeSrc) ? "wired" : "NOT WIRED"
);
const steps = (chatSrc.match(/onProgress\?\.\(/g) ?? []).length;
check(
  "behavioural",
  "6e. and the loop actually reports its steps (thinking, tools, checking)",
  steps >= 3,
  `${steps} reporting point(s)`
);

// --- 7. THE ANSWER ARRIVES AS IT IS WRITTEN (2026-11-30) ------------------------------
//
// The real complaint was the WAIT, and the wait was the generation: 38-136 seconds inside one non-streamed call,
// with a counter on screen and nothing else. These checks pin the four pieces that make streaming real — and the
// two ways it can silently rot: a stream nobody forwards, or a final block that repeats what was already shown.
const llmSrc = readFileSync(fileURLToPath(new URL("../src/lib/llm.ts", import.meta.url)), "utf8");

check(
  "behavioural",
  "7a. the chat call is STREAMED, and asks for the usage the ledger needs",
  /stream: true/.test(chatSrc) && /stream_options: \{ include_usage: true \}/.test(chatSrc),
  /stream: true/.test(chatSrc) ? "stream: true + include_usage" : "NOT STREAMED"
);
check(
  "behavioural",
  "7b. tool calls are reassembled from deltas, keyed by index and sorted back into order",
  /delta\.tool_calls/.test(chatSrc) && /\.sort\(\(a, b\) => a\[0\] - b\[0\]\)/.test(chatSrc),
  "index-keyed fragments → one ordered list"
);
check(
  "behavioural",
  "7c. the route forwards each delta as it arrives",
  /onText: \(delta\)/.test(routeSrc) && /sent \+= delta/.test(routeSrc),
  /onText: \(delta\)/.test(routeSrc) ? "wired" : "NOT WIRED"
);
check(
  "behavioural",
  "7d. …and sends only the REMAINDER afterwards, so the answer is never shown twice",
  /text\.startsWith\(sent\)/.test(routeSrc) && /if \(!sent\)/.test(routeSrc),
  "remainder-only"
);
check(
  "behavioural",
  "7e. the status line disappears once words arrive (it would contradict the text beside it)",
  /setWorkStatus\(content\.trim\(\) \? null : newestStatus\)/.test(stripComments(src)),
  "cleared when content is non-empty"
);
check(
  "structural",
  "7f. a streamed call is still ONE ledger row, at its end, with its real duration",
  /function wrapStream/.test(llmSrc) && /streamed: true/.test(llmSrc),
  "wrapStream + streamed flag"
);

// --- 8. THE CEILING AND THE FALLBACK ARE COUPLED (2026-11-30) --------------------------
//
// Measured: a single model call today took 38.5-136.4 seconds. With `maxDuration = 60` a turn needing two such
// calls COULD NOT finish — it was killed by construction and the queue re-ran it, which is the "20 minutes for one
// message" turn in his log. The ceiling is now 300.
//
// The trap is the other half: the turn job's `not_before` existed to stop the queue from answering while the stream
// is still alive (he once got two contradictory replies 11 seconds apart). If someone lowers the `not_before` back
// to a round 90s while the ceiling is 300, the guard fires mid-turn and the same turn runs twice. So the coupling
// is asserted, not remembered.
const ceiling = Number((routeSrc.match(/export const maxDuration = (\d+)/) ?? [])[1] ?? 0);
check(
  "structural",
  "8a. the chat route may run long enough to finish a real turn (measured calls: 38–136 s)",
  ceiling >= 300,
  `maxDuration = ${ceiling || "MISSING"}`
);
check(
  "structural",
  "8b. …and the turn job's delay is DERIVED from that ceiling, never a round number",
  /notBefore: new Date\(Date\.now\(\) \+ \(maxDuration \+ \d+\) \* 1_000\)/.test(routeSrc) &&
    !/\+ 90_000\)/.test(routeSrc),
  /\(maxDuration \+/.test(routeSrc) ? "derived from maxDuration" : "HARDCODED — the queue would double-answer"
);

// --- 9. A STREAM THAT DIES BEFORE SPEAKING IS RETRIED (2026-12-04) --------------------
//
// 02:32 he wrote "mach das optional" and the provider dropped the connection (`read ECONNRESET`). The turn died with
// no answer and he sent the same sentence again a minute later. The connection is not ours; the reaction is. The
// retry must re-issue the REQUEST (a dead stream cannot be re-read) and must never fire after words were shown —
// that would print the answer twice.
check(
  "behavioural",
  "9a. the request is built once and re-issued by the retry (a dead stream cannot be re-read)",
  /const request = \{/.test(chatSrc) && /completions\.create\(request\)/.test(chatSrc),
  /completions\.create\(request\)/.test(chatSrc) ? "re-issued from the request" : "the retry would read a dead stream"
);
check(
  "behavioural",
  "9b. …and only while NOTHING has been shown, at most once",
  /attempt < 2/.test(chatSrc) && /if \(shown \|\| attempt > 0\) throw err/.test(chatSrc),
  /if \(shown \|\| attempt > 0\) throw err/.test(chatSrc) ? "guarded" : "UNGUARDED — a retry could duplicate the answer"
);

// In Node there is no canvas, so the honest answer is "unchanged" — which is exactly the fallback that keeps
// a non-decodable format (HEIC outside Safari) from being destroyed. Async, so wrapped: this file runs as CJS.
void (async () => {
  const small = new File([new Uint8Array(1024)], "receipt.jpg", { type: "image/jpeg" });
  const untouched = await shrinkImage(small);
  check(
    "unit",
    "5g. a file that shrinks to nothing useful is returned UNCHANGED",
    untouched === small,
    "same object back — no lossy surprise"
  );

  const doc = new File([new Uint8Array(1024)], "notes.pdf", { type: "application/pdf" });
  check(
    "unit",
    "5h. documents are never re-encoded",
    (await shrinkImage(doc)) === doc,
    "a PDF is not a picture"
  );

  console.log(
    failures.length === 0
      ? `\n${passed} passed, 0 failed`
      : `\n${passed} passed, ${failures.length} failed (FAILURES ABOVE)`
  );
  process.exit(failures.length === 0 ? 0 : 1);
})();
