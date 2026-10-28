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

const path = fileURLToPath(new URL("../src/components/chat/ChatPanel.tsx", import.meta.url));
const src = readFileSync(path, "utf8");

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

check(
  "behavioural",
  "3c. a photo is introduced as something already read, not as a file",
  /Picture: \$\{attach\.name\} — already read by the vision model/.test(src),
  "the message header names the vision model"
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

console.log(
  failures.length === 0
    ? `\n${passed} passed, 0 failed`
    : `\n${passed} passed, ${failures.length} failed (FAILURES ABOVE)`
);
process.exit(failures.length === 0 ? 0 : 1);
