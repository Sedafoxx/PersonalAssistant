// What the board WILL SAY, in his real data — printed before it ships, because a passing test suite is not
// a working page and a build that compiles says nothing about whether the numbers are right.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-life-board.ts

import { getLifeKpis } from "../src/lib/kpis";

// tsx compiles to CJS in this repo (no "type": "module"), so top-level await is not available — hence the
// wrapper rather than a bare await.
async function main() {
const board = await getLifeKpis();

console.log(`LIFE BOARD — window ${board.window.from} → ${board.window.to}\n`);

console.log("DEPARTMENTS");
for (const d of board.dimensions) {
  const trend = d.trend == null ? "" : ` trend ${d.trend >= 0 ? "+" : ""}${(d.trend * 100).toFixed(0)}pp`;
  console.log(`   ${d.label.padEnd(22)} ${String(d.lead).padEnd(10)} ${d.state.padEnd(10)}${trend}`);
  for (const g of d.goals) {
    console.log(`        ${g.days7}/${g.days28} d  ${g.title.slice(0, 40).padEnd(42)}${g.state}${g.nextDate ? `  next ${g.nextDate}` : ""}`);
  }
  if (d.note) console.log(`        note: ${d.note}`);
}

console.log(
  `\nTHE CALL-OUT: ${
    board.worst
      ? `${board.worst.title} (${board.worst.dimension}) — ${board.worst.days7}/7 after ${board.worst.days28}/28`
      : "nothing is slipping"
  }`
);

console.log(
  `\nPLANNED VS DONE (28d)\n` +
    `   by him:    ${board.execution.byYou.done}/${board.execution.byYou.planned} = ` +
    `${board.execution.byYou.rate == null ? "—" : `${Math.round(board.execution.byYou.rate * 100)}%`}\n` +
    `   generated: ${board.execution.generated.done}/${board.execution.generated.planned} (excluded)`
);

console.log(
  `\nSTATE INSTRUMENT: ${board.state.readings28}/28 days with a mood reading — ` +
    `${board.state.usable ? "usable" : "NOT an instrument"}`
);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
