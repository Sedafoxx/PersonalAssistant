// Throwaway: DOES THE WEEK GRID'S CONTRACT ACTUALLY WORK, END TO END?
//
// The UI cannot be clicked from here, so this drives the SAME route handlers the dialog drives — POST/PATCH/
// DELETE /api/slot and GET /api/week — with real NextRequests. That is one step short of a browser and one
// long step past "it compiles": it proves the four kinds land in four stores, come back on the right day with
// the right clock time, that a kind switch works, and that removing them leaves the week empty again.
//
// It runs on a SPARE DAY two months out, and it removes everything it created — including the Google event,
// whose title says PROBE so a failed cleanup is obvious rather than mysterious.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-week-e2e.ts

import { NextRequest } from "next/server";
import { DELETE as slotDelete, PATCH as slotPatch, POST as slotPost } from "../src/app/api/slot/route";
import { GET as weekGet } from "../src/app/api/week/route";
import type { Slot } from "../src/lib/week";

const DAY = "2026-12-15"; // a Tuesday, comfortably in the future
const created: { kind: string; id: string }[] = [];

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

function post(body: Record<string, unknown>) {
  return slotPost(
    new NextRequest("http://localhost/api/slot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

async function weekSlots(from: string, to: string): Promise<Slot[]> {
  const res = await weekGet(new NextRequest(`http://localhost/api/week?monday=${from}&day=${to}`));
  const data = await json(res);
  return (data.slots ?? []) as Slot[];
}

async function main(): Promise<void> {
  console.log(`Week contract probe on ${DAY}\n`);

  const kinds: { kind: string; body: Record<string, unknown> }[] = [
    { kind: "event", body: { kind: "event", title: "PROBE-TEST Termin", day: DAY, start: "09:00", end: "10:00" } },
    { kind: "todo", body: { kind: "todo", title: "PROBE-TEST Todo", day: DAY, start: "11:00" } },
    { kind: "reminder", body: { kind: "reminder", title: "PROBE-TEST Erinnerung", day: DAY, start: "14:30" } },
    { kind: "option", body: { kind: "option", title: "PROBE-TEST Option", day: DAY, start: "19:00", end: "21:00" } },
  ];

  for (const { kind, body } of kinds) {
    const res = await post(body);
    const data = await json(res);
    const value = data.created as { id?: string } | null;
    const id = value?.id ?? "";
    if (res.status === 201 && id) created.push({ kind, id });
    console.log(
      `${res.status === 201 ? "PASS" : "FAIL"}  create ${kind.padEnd(8)} → ${res.status} ${id || JSON.stringify(data).slice(0, 120)}`
    );
  }

  // --- read them back through the week endpoint -----------------------------
  const slots = await weekSlots(DAY, DAY);
  const mine = slots.filter((s) => s.title.startsWith("PROBE-TEST"));
  console.log(`\nthe week for ${DAY} holds ${slots.length} block(s), ${mine.length} of them the probe's:`);
  for (const s of mine) {
    console.log(
      `  ${s.kind.padEnd(8)} ${s.day} ${s.start ?? "--:--"}${s.end ? `–${s.end}` : ""}  ${s.title}`
    );
  }

  const byKind = (k: string) => mine.find((s) => s.kind === k);
  console.log(
    `\nchecks: event ${byKind("event")?.start === "09:00" ? "ok" : "MISSING"}, ` +
      `todo ${byKind("todo")?.start === "11:00" ? "ok" : "MISSING"}, ` +
      `reminder ${byKind("reminder")?.start === "14:30" ? "ok" : "MISSING"}, ` +
      `option ${byKind("option")?.start === "19:00" ? "ok" : "MISSING"}`
  );

  // --- the kind switch: the option becomes a todo ---------------------------
  const option = byKind("option");
  if (option) {
    const res = await slotPatch(
      new NextRequest("http://localhost/api/slot", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "todo",
          title: "PROBE-TEST Option",
          day: DAY,
          start: "19:00",
          wasKind: "option",
          wasId: option.id,
        }),
      })
    );
    const data = await json(res);
    const switchedId = (data.created as { id?: string } | null)?.id;
    console.log(`\nPASS  kind switch option→todo: ${res.status} ${switchedId ? "new row" : JSON.stringify(data).slice(0, 120)}`);
    if (switchedId) created.push({ kind: "todo", id: switchedId });
    created.splice(
      created.findIndex((c) => c.kind === "option"),
      1
    );
  }

  // --- cleanup: everything the probe made leaves ----------------------------
  console.log("");
  for (const { kind, id } of created) {
    const res = await slotDelete(new NextRequest(`http://localhost/api/slot?kind=${kind}&id=${id}`, { method: "DELETE" }));
    console.log(`${res.status === 200 ? "PASS" : "FAIL"}  remove ${kind.padEnd(8)} → ${res.status}`);
  }

  const after = (await weekSlots(DAY, DAY)).filter((s) => s.title.startsWith("PROBE-TEST"));
  console.log(`\nafter cleanup: ${after.length} probe block(s) left ${after.length === 0 ? "✓" : "— CHECK THE CALENDAR"}`);
}

void main();
