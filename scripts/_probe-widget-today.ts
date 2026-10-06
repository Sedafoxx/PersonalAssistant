// DOES THE WIDGET SHOW THE TODAY TAB'S LIST — the same rows, in the same order?
//
// (2026-10-06) He said: "it says Nova 20 open in my widget. actually i want the todos of my today tab..."
// The fix was to make the endpoint read getDay(), the function the tab itself renders — but "it calls the
// same function" is a claim, and claims about data are exactly what this app keeps catching. So this fetches
// the DEPLOYED endpoint and compares it, row by row and in order, with getDay() called locally.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-widget-today.ts

import { getDay } from "../src/lib/day";

const BASE = "https://personal-assistant-two-pi.vercel.app";
const token = process.env.WIDGET_TOKEN ?? "";

interface Payload {
  scope?: string;
  date?: string | null;
  count?: number;
  items?: { id: string; title: string; planned_time?: string | null; due_date?: string | null }[];
}

async function fetchJson(url: string): Promise<Payload> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → http ${res.status}`);
  return (await res.json()) as Payload;
}

async function main(): Promise<void> {
  const view = await getDay();
  const openToday = view.today.filter((i) => i.status !== "done");

  const scoped = await fetchJson(`${BASE}/api/widget/todos?format=json&token=${token}`);
  const all = await fetchJson(`${BASE}/api/widget/todos?format=json&scope=all&token=${token}`);

  console.log(`the Today tab's day:        ${view.date}`);
  console.log(`its open items:             ${openToday.length}  (of ${view.today.length} including done)`);
  console.log(`the widget (default scope): ${scoped.scope} / ${scoped.date} / ${scoped.count} item(s)`);
  console.log(`the widget (?scope=all):    ${all.scope} / ${all.count} item(s)  <- the behaviour that was wrong\n`);

  const endpointIds = (scoped.items ?? []).map((i) => i.id);
  const tabIds = openToday.slice(0, 20).map((i) => i.id);

  console.log("widget rows:");
  for (const i of scoped.items ?? []) console.log(`  ${i.planned_time ?? "--:--"}  ${i.title}`);

  const sameRows = JSON.stringify(endpointIds) === JSON.stringify(tabIds);
  console.log(`\nSAME ROWS IN THE SAME ORDER: ${sameRows ? "YES" : "NO"}`);
  if (!sameRows) {
    console.log(`  widget: ${endpointIds.join(", ")}`);
    console.log(`  tab:    ${tabIds.join(", ")}`);
  }
  console.log(`\nstill 20+ backlog items available: ${(all.count ?? 0) > (scoped.count ?? 0)}`);

  // Text format, because that is what a KWGT widget would show and it must say the same thing.
  const text = await (await fetch(`${BASE}/api/widget/todos?token=${token}`)).text();
  console.log(`\ntext format, as a KWGT widget would get it:\n${text.split("\n").slice(0, 6).join("\n")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
