// THE LAMP COMMAND QUEUE, PINNED (2026-12-26) — cheap tier, no Pi needed.
//
// Run: node --env-file=.env.local --import tsx scripts/light-command-test.ts
//
// His ask: the EGLO Connect.z lamps on/off, eventually from the morning routine. The app cannot reach a bulb —
// it leaves a command in device_commands and the Raspberry Pi picks it up while polling. WHAT IS ASSERTED:
//   1. a command is handed out EXACTLY ONCE (a retrying Pi must not switch the lamp twice).
//   2. the same action twice while one is open makes ONE row (pressing the button twice, or routine + button).
//   3. a command older than 5 minutes is never handed out (the Pi was off — the morning's "on" must not fire at
//      nine o'clock).
//   4. the Pi's report lands: lastOutcome says what ran and whether it worked, pendingCount drops to 0.
//   5. the morning switch exists and only takes on / off / empty.
//
// The test cleans up after itself: every row it creates carries its own marker in `result`… so instead it
// remembers the ids it created and deletes those.

import { createServiceClient } from "../src/lib/supabase";
import {
  claimCommand,
  enqueueCommand,
  finishCommand,
  lastOutcome,
  pendingCount,
} from "../src/lib/device-commands";
import { getSetting, setSetting } from "../src/lib/settings";

let passed = 0;
let failed = 0;
const created: number[] = [];

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

async function cleanup(): Promise<void> {
  try {
    const db = createServiceClient();
    if (created.length) await db.from("device_commands").delete().in("id", created);
    // anything left open from this test's window
    await db.from("device_commands").delete().eq("device", "light").is("done_at", null);
  } catch {
    // best-effort
  }
}

async function main(): Promise<void> {
  await cleanup();
  const db = createServiceClient();

  // Drain whatever a real button press may have left open, so the test starts from a quiet queue.
  for (let i = 0; i < 5; i++) {
    const leftover = await claimCommand("light");
    if (!leftover) break;
    await finishCommand(leftover.id, true, "test drain");
  }

  // --- 1 + 2. enqueue, dedupe, exactly-once ---------------------------------
  const first = await enqueueCommand("light", "on");
  created.push(first.id);
  const second = await enqueueCommand("light", "on");
  created.push(second.id);
  check(
    "2. the same action twice while one is open makes ONE command",
    second.id === first.id,
    `ids ${first.id} / ${second.id}`
  );

  const claimed = await claimCommand("light");
  const again = await claimCommand("light");
  check(
    "1. a command is handed out exactly once",
    claimed?.id === first.id && again === null,
    `first=${claimed?.id ?? "null"} second=${again?.id ?? "null"}`
  );

  // --- 4. the report lands ---------------------------------------------------
  await finishCommand(first.id, true, "HA turn_on ok");
  const last = await lastOutcome("light");
  const pending = await pendingCount("light");
  check(
    "4. the Pi's report lands: what ran, whether it worked, nothing pending",
    last?.id === first.id && last?.ok === true && /turn_on/.test(last?.result ?? "") && pending === 0,
    `last=${last?.id ?? "null"} ok=${String(last?.ok)} pending=${pending}`
  );

  // --- 3. nothing stale ------------------------------------------------------
  const { data: stale } = await db
    .from("device_commands")
    .insert({
      device: "light",
      action: "on",
      created_at: new Date(Date.now() - 20 * 60_000).toISOString(),
      expires_at: new Date(Date.now() - 15 * 60_000).toISOString(),
    })
    .select("id")
    .single();
  if (stale) created.push((stale as { id: number }).id);
  const staleClaim = await claimCommand("light");
  check(
    "3. a command older than 5 minutes is never handed out",
    staleClaim === null,
    staleClaim ? `got #${staleClaim.id}` : "nothing claimed"
  );

  // --- 5. the morning switch -------------------------------------------------
  const morning = await getSetting("morning_light_action");
  const before = morning ?? "";
  await setSetting("morning_light_action", "off");
  const off = await getSetting("morning_light_action");
  await setSetting("morning_light_action", "");
  const empty = await getSetting("morning_light_action");
  await setSetting("morning_light_action", before || "on");
  check(
    "5. morning_light_action is a setting that takes on / off / empty",
    off === "off" && empty === "" && ["on", "off", ""].includes(before),
    `default=${JSON.stringify(before)} off=${JSON.stringify(off)} empty=${JSON.stringify(empty)}`
  );

  await cleanup();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await cleanup();
  process.exit(1);
});
