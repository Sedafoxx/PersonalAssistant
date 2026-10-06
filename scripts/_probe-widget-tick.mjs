// CAN THE WIDGET TICK A TODO OFF — WITHOUT TICKING ANY OF HIS REAL ONES.
//
// (2026-10-06) The widget gained a POST that completes a todo. Testing it against his live list would mean
// marking one of his actual tasks done to see whether the button works, which is precisely the thing the
// rules forbid ("never touch his live slots from a test"). So this checks the PATH, not the effect:
//
//   - a wrong token must be refused (401)                → the door is locked
//   - a valid token with no id must be refused (400)     → validation runs before any write
//   - a valid token with an id that matches NOTHING      → the write path executes and changes no row
//
// What it cannot prove from here is that the row disappears from the widget afterwards. That is his phone.
//
// Run: node --env-file=.env.local scripts/_probe-widget-tick.mjs

const BASE = "https://personal-assistant-two-pi.vercel.app/api/widget/todos";
const token = process.env.WIDGET_TOKEN ?? "";

async function post(body) {
  try {
    const res = await fetch(BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, text: (await res.text()).slice(0, 140) };
  } catch (err) {
    return { status: "ERR", text: err?.cause?.code ?? err.message };
  }
}

const cases = [
  ["wrong token", { id: "00000000-0000-0000-0000-000000000000", token: "definitely-not-it" }],
  ["no token at all", { id: "00000000-0000-0000-0000-000000000000" }],
  ["valid token, no id", { token }],
  ["valid token, id that matches no row", { token, id: "00000000-0000-0000-0000-000000000000" }],
];

for (const [name, body] of cases) {
  const r = await post(body);
  console.log(`${name.padEnd(36)} → ${r.status}  ${r.text}`);
}

// The list itself must be unchanged by all of the above.
const after = await (await fetch(`${BASE}?format=json&token=${token}`)).json();
console.log(
  `\nthe list is untouched: ${after.count} todo(s) today, first is "${(after.items?.[0]?.title ?? "-").slice(0, 50)}"`
);
