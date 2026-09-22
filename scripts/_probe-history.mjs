import fs from "node:fs";

// _probe-history.mjs <api_conversation_history.json> [idToFind] [tailCount]
const file = process.argv[2];
const id = process.argv[3] ?? "";
const tail = Number(process.argv[4] ?? 40);

const h = JSON.parse(fs.readFileSync(file, "utf8"));
console.log("messages:", h.length);

if (id) {
  console.log(`\n===== occurrences of ${id} =====`);
  h.forEach((m, i) => {
    const s = JSON.stringify(m);
    if (!s.includes(id)) return;
    const types = (Array.isArray(m.content) ? m.content : []).map((b) => b?.type).join(",");
    console.log(`\n--- msg #${i} role=${m.role} blocks=[${types}]`);
    console.log(s.slice(0, 1500));
  });
}

const start = Math.max(0, h.length - tail);
console.log(`\n===== last ${h.length - start} messages (from #${start}) =====`);
for (let i = start; i < h.length; i++) {
  const m = h[i];
  const blocks = Array.isArray(m.content)
    ? m.content
    : [{ type: "<string>", text: String(m.content) }];
  const parts = blocks.map((b) => {
    if (b?.type === "text") return `text:"${(b.text ?? "").replace(/\s+/g, " ").slice(0, 110)}"`;
    if (b?.type === "reasoning") return `reasoning:${(b.text ?? b.reasoning ?? "").length}ch`;
    if (b?.type === "tool_use") return `tool_use(${b.name},${b.id})`;
    if (b?.type === "tool_result") return `tool_result(${b.tool_use_id})`;
    return String(b?.type ?? "?");
  });
  console.log(`#${i} ${m.role}: ${parts.join(" | ")}`);
}
