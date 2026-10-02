// Does the shop work on the DEPLOYED app? Run: node --env-file=.env.local scripts/_probe-rewards.mjs
//
// It mints a session cookie with the same NEXTAUTH_SECRET the app uses, so it can talk to the live
// endpoint the way his browser does — which is the only way to check that the route is reachable
// WITH a session and 401 WITHOUT one. It buys nothing: the only write it can cause is the payout
// itself, which is idempotent and is exactly what opening the tab does.

import { encode } from "next-auth/jwt";

const BASE = "https://personal-assistant-two-pi.vercel.app";
const secret = process.env.NEXTAUTH_SECRET;
if (!secret) throw new Error("NEXTAUTH_SECRET is not set");

const jwt = await encode({ token: { sub: "owner", email: "owner@example.test" }, secret });
// BOTH NAMES, and that is not belt-and-braces: over HTTPS NextAuth prefixes its cookies with
// `__Secure-`, so a probe that only sends the plain name gets a 401 from a perfectly working gate.
// (The first version of this did exactly that and I briefly mistook it for a broken route.)
const cookie = `__Secure-next-auth.session-token=${jwt}; next-auth.session-token=${jwt}`;

const noSession = await fetch(`${BASE}/api/rewards`, { redirect: "manual" });
console.log(`no session            ${noSession.status} (must be 401)`);

const res = await fetch(`${BASE}/api/rewards`, { headers: { cookie } });
console.log(`with a session        ${res.status}`);
if (!res.ok) {
  console.log(await res.text());
  process.exit(1);
}

const s = await res.json();
console.log(`\nbalance               ${s.balance}`);
console.log(`earned / spent        ${s.earned} / ${s.spent}`);
console.log(`just paid             ${s.justPaid?.coins} coins from ${s.justPaid?.scanned} achievements`);
console.log(`coins by kind         ${Object.entries(s.byKind).map(([k, v]) => `${k}:${v.coins}`).join("  ")}`);
console.log(`things in the room    ${s.room.length} of ${s.shop.length} slots`);
for (const piece of s.room) console.log(`   ${piece.slot.label.padEnd(10)} tier ${piece.tier}`);
console.log(`ledger rows           ${s.ledger.length}`);
for (const row of s.ledger.slice(0, 5)) console.log(`   ${String(row.amount).padStart(7)}  ${row.note ?? row.kind}`);

const next = s.shop
  .flatMap((slot) => slot.items)
  .filter((i) => i.unlocked)
  .sort((a, b) => a.price - b.price)[0];
console.log(`\nnext thing to buy     ${next ? `${next.tierName} ${next.slotLabel} for ${next.price} (${next.affordable ? "affordable" : "too dear"})` : "nothing unlocked"}`);

// And the tab itself: the shell is server-rendered, so a session should show it in the HTML.
const page = await fetch(`${BASE}/`, { headers: { cookie } });
const html = await page.text();
console.log(`\nthe tab in the shell  ${html.includes("rewards") ? "yes" : "NO"}`);
console.log(`the others too        ${["chat", "today", "feed", "lists", "stats"].every((t) => html.includes(t)) ? "yes" : "NO"}`);
