// CAN A TODO ACTUALLY BE TICKED THROUGH THE WIDGET'S ENDPOINT?
//
// (2026-10-06) He tapped a row on his home screen and the todo stayed. The list was still 3 afterwards, so
// nothing was written — but that says nothing about WHERE it failed: the phone may never have sent the
// request, or the server may have refused it.
//
// The only way to tell is to complete a todo, which must never be one of his. So this creates its OWN row
// (clearly marked, for today so it lands in the same list the widget reads), ticks it through exactly the
// public endpoint the widget uses, reads the status back, and DELETES it in a finally block so nothing
// survives a failure of this script either.
//
// Run: node --env-file=.env.local --import tsx scripts/_probe-widget-tick-live.mjs

import { createServiceClient } from "../src/lib/supabase";
import { localDay } from "../src/lib/day";

const BASE = "https://personal-assistant-two-pi.vercel.app/api/widget/todos";
const token = process.env.WIDGET_TOKEN ?? "";
const TITLE = "ZZ probe — widget tick (safe to delete)";

async function main() {
  const db = createServiceClient();
  const day = localDay();
  let id = null;

  try {
    const { data, error } = await db
      .from("items")
      .insert({
        type: "todo",
        title: TITLE,
        status: "active",
        priority: 3,
        required: false,
        planned_for: day,
        day_order: 9999,
      })
      .select("id,title,status,planned_for")
      .single();
    if (error) throw new Error(error.message);
    id = data.id;

    console.log(`scratch row created: ${id}`);
    console.log(`  ${data.title} / status=${data.status} / planned_for=${data.planned_for}\n`);

    // It must be visible in the very list the widget reads — otherwise the test proves nothing about it.
    const before = await (await fetch(`${BASE}?format=json&token=${token}`)).json();
    const listed = (before.items ?? []).some((i) => i.id === id);
    console.log(`visible in the widget's list: ${listed ? "YES" : "NO"} (count ${before.count})`);

    const res = await fetch(BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, token }),
    });
    console.log(`\nPOST → ${res.status} ${(await res.text()).slice(0, 160)}`);

    const { data: after } = await db.from("items").select("id,status").eq("id", id).single();
    console.log(`status in the database afterwards: ${after?.status}`);

    const list = await (await fetch(`${BASE}?format=json&token=${token}`)).json();
    console.log(`still in the widget's list: ${(list.items ?? []).some((i) => i.id === id) ? "YES" : "NO"}`);
    console.log(`\nVERDICT: ${after?.status === "done" ? "the write path WORKS" : "the write path FAILED"}`);
  } finally {
    if (id) {
      const { error } = await db.from("items").delete().eq("id", id);
      console.log(`\nscratch row deleted: ${error ? `FAILED (${error.message}) — delete ${id} by hand!` : "yes"}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
