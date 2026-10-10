// zz-inspect-extension.mjs <needle> [--max=4] [--before=800] [--after=600]
//
// Prints context around a string inside the installed Zoo Code extension bundle, so its payload
// builder can be READ rather than guessed at. Minified code is still readable where it matters:
// property names like `tool_call_id` and `tool_use_id` survive minification, and the function
// that bridges them is exactly the thing every repair so far has only modelled.
//
//   node scripts/zz-inspect-extension.mjs tool_call_id:
//   node scripts/zz-inspect-extension.mjs convertToOpenAiMessages
import fs from "node:fs";
import path from "node:path";

const EXT_ROOT = path.join(process.env.USERPROFILE ?? "", ".vscode", "extensions");
const needle = process.argv[2];
const num = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? Number(hit.split("=")[1]) : def;
};

if (!needle) {
  console.error("usage: node scripts/zz-inspect-extension.mjs <needle> [--max=4] [--before=800] [--after=600]");
  process.exit(1);
}

let dirs;
try {
  dirs = fs.readdirSync(EXT_ROOT).filter((d) => d.startsWith("zoocodeorganization.zoo-code")).sort();
} catch (e) {
  console.error(`cannot read ${EXT_ROOT}: ${e.message}`);
  process.exit(1);
}
if (!dirs.length) {
  console.error(`no zoo-code extension installed under ${EXT_ROOT}`);
  console.error(`found: ${fs.readdirSync(EXT_ROOT).slice(0, 20).join(", ")}`);
  process.exit(1);
}

const version = dirs[dirs.length - 1];
const file = path.join(EXT_ROOT, version, "dist", "extension.js");
if (!fs.existsSync(file)) {
  console.error(`no bundle at ${file}`);
  process.exit(1);
}
const text = fs.readFileSync(file, "utf8");
console.log(`${version}  bundle ${(text.length / 1048576).toFixed(1)} MB  searching for ${JSON.stringify(needle)}`);

const max = num("max", 4);
const before = num("before", 800);
const after = num("after", 600);
let i = -1;
let n = 0;
while ((i = text.indexOf(needle, i + 1)) >= 0 && n < max) {
  n++;
  console.log(`\n===== occurrence ${n} at byte ${i} =====`);
  console.log(text.slice(Math.max(0, i - before), i + after).replace(/\s+/g, " "));
}
console.log(`\n(${n} occurrence${n === 1 ? "" : "s"} shown${n === max ? ", capped by --max" : ""})`);
