import fs from "node:fs";
import path from "node:path";

// export-roo-task.mjs <taskIdPrefix | taskDir> [--tail=N] [--out=file] [--stdout]
//
// Writes a compact Markdown handoff of a Zoo/Roo-Code task, so an oversized thread can be
// retired without losing what it was doing: paste the file into a fresh task.
//
//   npm run zoo:export -- 019fd824
//
// Skips reasoning blocks and tool results (noise), keeps user messages, assistant prose and
// a one-line summary of each tool call.
const DEFAULT_DIR = path.join(
  process.env.APPDATA ?? path.join(process.env.HOME ?? "", "AppData", "Roaming"),
  "Code",
  "User",
  "globalStorage",
  "zoocodeorganization.zoo-code",
  "tasks"
);

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith("--"));
const num = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split("=")[1]) : def;
};
const outArg = args.find((a) => a.startsWith("--out="))?.split("=")[1];
const toStdout = args.includes("--stdout");
const tail = num("tail", 120);

if (!target) {
  console.error("usage: node export-roo-task.mjs <taskIdPrefix|taskDir> [--tail=N] [--out=file] [--stdout]");
  process.exit(1);
}

// Accept a full path, or an id / id-prefix inside the default task store.
let taskDir = target;
if (!fs.existsSync(taskDir)) {
  const hit = fs.readdirSync(DEFAULT_DIR).find((d) => d.startsWith(target));
  if (!hit) {
    console.error(`no task matching "${target}" under ${DEFAULT_DIR}`);
    process.exit(1);
  }
  taskDir = path.join(DEFAULT_DIR, hit);
}
const id = path.basename(taskDir);
const historyFile = path.join(taskDir, "api_conversation_history.json");
const h = JSON.parse(fs.readFileSync(historyFile, "utf8"));
const slice = h.slice(Math.max(0, h.length - tail));

const excerpt = (s, n) => {
  const t = String(s ?? "").trim();
  return t.length > n ? `${t.slice(0, n)}\n…` : t;
};

const lines = [
  `# Handoff from task \`${id.slice(0, 8)}\``,
  ``,
  `Exported ${new Date().toISOString()} — last ${slice.length} of ${h.length} messages.`,
  `Source history was ${(fs.statSync(historyFile).size / 1048576).toFixed(1)} MB.`,
  ``,
  `> This is a transcript for context. Continue the work in a NEW task.`,
  ``,
];

let kept = 0;
for (const m of slice) {
  const blocks = Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content ?? "") }];

  const userText = blocks
    .filter((b) => b?.type === "text")
    .map((b) => b.text)
    .join("\n")
    .match(/<user_message>\s*([\s\S]*?)\s*<\/user_message>/);
  if (userText) {
    lines.push(`## 👤 User`, ``, excerpt(userText[1], 3000), ``);
    kept++;
    continue;
  }

  for (const b of blocks) {
    if (b?.type === "text") {
      const t = String(b.text ?? "");
      if (!t.trim() || t.startsWith("<environment_details>")) continue;
      if (m.role === "assistant") {
        lines.push(`## 🤖 Assistant`, ``, excerpt(t, 3000), ``);
        kept++;
      }
    } else if (b?.type === "tool_use") {
      const input = JSON.stringify(b.input ?? {});
      lines.push(`- 🔧 \`${b.name}\` ${excerpt(input, 160).replace(/\n…$/, "")}`);
    }
  }
}

const md = lines.join("\n");
if (toStdout) {
  process.stdout.write(md);
} else {
  const out = outArg ?? `handoff-${id.slice(0, 8)}.md`;
  fs.writeFileSync(out, md, "utf8");
  console.log(`wrote ${out}`);
  console.log(`  ${slice.length} messages scanned, ${kept} user/assistant turns kept`);
  console.log(`  ${(md.length / 1024).toFixed(0)} KB of markdown`);
}
