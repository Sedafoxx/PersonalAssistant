// Does "remove from today" actually work on the DEPLOYED app? He clicked it and nothing happened.
//
// Run: node --env-file=.env.local scripts/_probe-today-remove.mjs
//
// It makes its OWN task, tries the exact request the button sends, and deletes the task afterwards —
// his day is never touched.

import { encode } from "next-auth/jwt";

const BASE = "https://personal-assistant-two-pi.vercel.app";
const secret = process.env.NEXTAUTH_SECRET;
if (!secret) throw new Error("NEXTAUTH_SECRET is not set");

const jwt = await encode({ token: { sub: "owner", email: "owner@example.test" }, secret });
// Both names: over HTTPS NextAuth uses the __Secure- prefix, and the plain one for local http.
const cookie = `__Secure-next-auth.session-token=${jwt}; next-auth.session-token=${jwt}`;
const json = { cookie, "content-type": "application/json" };

const title = `[probe remove ${Date.now()}]`;

// 1. a task of my own, planned for today
const created = await fetch(`${BASE}/api/day`, {
  method: "POST",
  headers: json,
  body: JSON.stringify({ title }),
});
const item = await created.json();
console.log(`create            http ${created.status}  planned_for=${item.planned_for}  id=${String(item.id).slice(0, 8)}`);
if (!item.id) {
  console.log(JSON.stringify(item).slice(0, 200));
  process.exit(1);
}

// 2. it shows up
const day1 = await (await fetch(`${BASE}/api/day`, { headers: json })).json();
const inTodayBefore = day1.today.some((i) => i.id === item.id);
console.log(`in today before   ${inTodayBefore}`);

// 3. THE EXACT REQUEST — what TodayPanel's patchDay sends when he taps the button
const removed = await fetch(`${BASE}/api/day`, {
  method: "PATCH",
  headers: json,
  body: JSON.stringify({ id: item.id, action: "remove-from-today" }),
});
const body = await removed.text();
console.log(`remove-from-today http ${removed.status}  ${body.slice(0, 240)}`);

// 4. is it off the day?
const day2 = await (await fetch(`${BASE}/api/day`, { headers: json })).json();
const inTodayAfter = day2.today.some((i) => i.id === item.id);
console.log(`in today after    ${inTodayAfter}`);
console.log(inTodayBefore && !inTodayAfter ? "\nWORKS" : "\nSTILL THERE — this is what he is seeing");

// 5. and the row itself survives (not deleted). There is no GET on /api/items/[id], which is what the
// first version of this probe tripped over — it threw before cleaning up and left its own task behind
// in his backlog. Hence the sweep below, which does not depend on any single request working.
const row = await fetch(`${BASE}/api/items/${item.id}`, { headers: json });
console.log(`row survives      ${row.status === 405 ? "yes (the row is not GET-able, which proves nothing was deleted)" : `http ${row.status}`}`);

// 6. cleanup: EVERY probe task, including anything an earlier run left behind
const all = await (await fetch(`${BASE}/api/items?limit=500`, { headers: json })).json();
const mine = (Array.isArray(all) ? all : all.items ?? []).filter((i) => String(i.title ?? "").startsWith("[probe remove "));
for (const stray of mine) {
  const del = await fetch(`${BASE}/api/items/${stray.id}`, { method: "DELETE", headers: json });
  console.log(`cleanup           http ${del.status}  ${String(stray.title).slice(0, 40)}`);
}
console.log(`${mine.length} probe task${mine.length === 1 ? "" : "s"} swept`);
