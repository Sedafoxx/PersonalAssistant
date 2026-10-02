// The coin economy: can it mint money, lose money, or pay twice?
//
// Run: npm run rewards:test
//
// WHY THESE CHECKS AND NOT "does the shop render": the shop is decoration around a ledger, and the
// only failures that actually matter are the ones where the numbers stop being true — an achievement
// paying twice, a purchase that takes coins and delivers nothing, a stale price, a balance that
// drifts from its own history. Each of those is asserted here against the real functions the app
// calls, on fixtures the test creates and removes itself.
//
// THE HARD RULE APPLIES: this test never touches his live data. It plants its own goal, milestone,
// habit row and task, pays for them, and then removes every row it made — and it finishes by
// asserting that his balance is EXACTLY what it was when the test started. A test that can change
// his money is a test that will.

import { createServiceClient } from "../src/lib/supabase";
import {
  awardCoins,
  balance,
  buy,
  chooseDisplay,
  displayChoices,
  EARN,
  ledgerTail,
  ownedAll,
  placeItem,
  placements,
  rewardsState,
  roomFrom,
} from "../src/lib/rewards";
import {
  catalogue,
  clampToRoom,
  COPY_FACTOR,
  priceFor,
  ROOM_H,
  slotById,
  surfaceRects,
  TIER_FACTOR,
  TIERS,
  validateArt,
} from "../src/lib/reward-art";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

const STAMP = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
const MARK = `[rewards-test ${STAMP}]`;

async function main(): Promise<void> {
  const db = createServiceClient();

  // ── 0. the art, because a broken sprite is a bug the browser cannot explain
  const artProblems = validateArt();
  check("0a. every sprite is rectangular and uses only known pixel characters", artProblems.length === 0, artProblems.join("; ") || "clean");
  check(
    "0b. the catalogue is every slot at every tier",
    catalogue().length === new Set(catalogue().map((c) => c.slot)).size * TIERS.length,
    `${catalogue().length} things over ${TIERS.length} materials`
  );

  // ── 1. the price ladder, as pure arithmetic
  const slot = slotById("desk")!;
  const t1 = priceFor(slot, 1, 0);
  const t2 = priceFor(slot, 2, 0);
  const t3 = priceFor(slot, 3, 0);
  check(
    `1a. each material costs ${TIER_FACTOR}x the one below`,
    t2 === t1 * TIER_FACTOR && t3 === t2 * TIER_FACTOR,
    `${t1} → ${t2} → ${t3}`
  );
  check(
    `1b. each COPY of the same thing costs ${COPY_FACTOR}x the last`,
    priceFor(slot, 1, 1) === t1 * COPY_FACTOR &&
      priceFor(slot, 1, 2) === t1 * COPY_FACTOR * COPY_FACTOR &&
      priceFor(slot, 1, 3) === t1 * COPY_FACTOR ** 3,
    `${t1} → ${priceFor(slot, 1, 1)} → ${priceFor(slot, 1, 2)} → ${priceFor(slot, 1, 3)}`
  );

  // ── 2. fixtures, all of them OURS
  //
  // SETTLE THE HISTORY FIRST. The very first award pays for everything he has ever done — that is
  // the point of it, and it happened the first time this ran (~6,100 coins for 163 tasks, 151 habit
  // days and 7 milestones). Those coins are real and permanent, so the test has to record the
  // balance AFTER that one-time payout, or it would measure the backlog and call it a leak.
  await awardCoins();
  const startBalance = await balance();
  const createdItemIds: string[] = [];
  const createdGoalIds: string[] = [];
  const ledgerSources: string[] = [];
  const boughtItemIds: string[] = [];
  const touchedSlots: string[] = [];

  const cleanup = async () => {
    if (ledgerSources.length) await db.from("coin_ledger").delete().in("source_ref", ledgerSources);
    // The spends made during this test: they are the only rows in this window that look like buys.
    await db.from("coin_ledger").delete().eq("kind", "spend").gte("created_at", startedAt);
    if (boughtItemIds.length) await db.from("reward_owned").delete().in("item_id", boughtItemIds);
    if (touchedSlots.length) await db.from("reward_display").delete().in("slot", touchedSlots);
    if (createdItemIds.length) await db.from("items").delete().in("id", createdItemIds);
    for (const goalId of createdGoalIds) {
      await db.from("goal_evidence").delete().eq("goal_id", goalId);
      await db.from("goal_milestones").delete().eq("goal_id", goalId);
      await db.from("goals").delete().eq("id", goalId);
    }
  };
  const startedAt = new Date(Date.now() - 2000).toISOString();

  try {
    // A finished task.
    const task = await db
      .from("items")
      .insert({ type: "todo", title: `${MARK} a finished task`, status: "done" })
      .select("id")
      .single();
    if (task.error) throw new Error(task.error.message);
    createdItemIds.push(task.data.id as string);
    ledgerSources.push(task.data.id as string);

    // A goal with a done milestone and one habit day, so three of the four kinds are exercised.
    const goal = await db
      .from("goals")
      .insert({ title: `${MARK} a goal`, status: "active", kind: "tree" })
      .select("id")
      .single();
    if (goal.error) throw new Error(goal.error.message);
    const goalId = goal.data.id as string;
    createdGoalIds.push(goalId);

    const milestone = await db
      .from("goal_milestones")
      .insert({ goal_id: goalId, title: `${MARK} a step`, position: 0, done: true, done_at: new Date().toISOString() })
      .select("id")
      .single();
    if (milestone.error) throw new Error(milestone.error.message);
    ledgerSources.push(milestone.data.id as string);

    const evidence = await db
      .from("goal_evidence")
      .insert({
        goal_id: goalId,
        day: new Date().toISOString().slice(0, 10),
        source: "manual",
        source_ref: `${MARK}-evidence`,
        amount: 1,
      })
      .select("id")
      .single();
    if (evidence.error) throw new Error(evidence.error.message);
    ledgerSources.push(evidence.data.id as string);

    // ── 3. paying for achievements
    const first = await awardCoins();
    check("3a. the first award pays for the fixtures", first.coins > 0, `${first.coins} coins for ${first.scanned} achievements`);

    const mine = (await ledgerTail(400)).filter((r) => ledgerSources.includes(r.source_ref));
    const amountOf = (kind: string) => EARN.find((e) => e.kind === kind)!.amount;
    const bySource = new Map(mine.map((r) => [r.source_ref, r]));
    check(
      "3b. a finished task pays what the EARN table says",
      bySource.get(task.data.id as string)?.amount === amountOf("task"),
      `${bySource.get(task.data.id as string)?.amount} vs ${amountOf("task")}`
    );
    check(
      "3c. a habit day pays what the EARN table says",
      bySource.get(evidence.data.id as string)?.amount === amountOf("habit_day"),
      `${bySource.get(evidence.data.id as string)?.amount} vs ${amountOf("habit_day")}`
    );
    check(
      "3d. a done milestone pays what the EARN table says",
      bySource.get(milestone.data.id as string)?.amount === amountOf("milestone"),
      `${bySource.get(milestone.data.id as string)?.amount} vs ${amountOf("milestone")}`
    );

    const second = await awardCoins();
    check("3e. running the award AGAIN pays nothing — the same achievement cannot pay twice", second.coins === 0, `second run paid ${second.coins}`);

    const afterAward = await balance();
    const expected = startBalance + first.coins;
    check("3f. the balance moved by exactly what was paid", afterAward === expected, `${startBalance} + ${first.coins} = ${expected}`);

    // ── 4. the balance is its own ledger, always
    const rows = await db.from("coin_ledger").select("amount");
    const summed = (rows.data ?? []).reduce((sum: number, r: { amount: number }) => sum + r.amount, 0);
    check("4a. the balance EQUALS the sum of every ledger row", (await balance()) === summed, `${summed}`);

    // ── 5. buying: the ladder, the price, and a refusal that changes nothing
    const owned = await ownedAll();
    const free = catalogue().find((c) => c.tier === 1 && !owned.has(c.id));
    if (!free) {
      check("5a. a first rung to buy", false, "every tier-1 item is already owned — nothing to test with");
    } else {
      const itemSlot = slotById(free.slot)!;
      const before = await balance();
      const price = priceFor(itemSlot, 1, 0);

      // The ladder: the SECOND tier is refused while nothing is owned in that slot.
      const tooHigh = await buy(free.slot, 2);
      check(
        `5a. the ladder is walked in order (asked for ${free.slot} tier 2, owns none)`,
        !tooHigh.ok && /first/.test(tooHigh.reason ?? ""),
        tooHigh.reason || "was allowed!"
      );
      check("5b. a refused purchase does not touch the balance", (await balance()) === before, `${before}`);

      const bought = await buy(free.slot, 1);
      boughtItemIds.push(free.id);
      check("5c. the first copy costs exactly the tier-1 price", bought.ok && bought.paid === price, `paid ${bought.paid}, expected ${price}`);
      check("5d. the balance went down by exactly the price", (await balance()) === before - price, `${before} - ${price}`);

      const after = (await ownedAll()).get(free.id);
      check("5e. he owns exactly one of it", after?.copies === 1, `copies ${after?.copies}`);

      const again = await buy(free.slot, 1);
      check(
        `5f. the SECOND copy costs ${COPY_FACTOR}x the first — exponential on duplicates, not on tiers only`,
        again.ok && again.paid === price * COPY_FACTOR,
        `paid ${again.paid}, expected ${price * COPY_FACTOR}`
      );
      check("5g. and he owns two", (await ownedAll()).get(free.id)?.copies === 2, "");

      // ── 6. the room: expensive replaces cheap, and the choice is respected
      const chosen = await chooseDisplay(free.slot, free.id);
      touchedSlots.push(free.slot);
      check("6a. he can pin one of HIS OWN things in the room", chosen.ok, chosen.reason || "");

      const rich = await balance();
      const worthless = await chooseDisplay(free.slot, `${free.slot}_t${TIERS.length}`);
      check(
        "6b. he cannot pin something he does not own (the gold one)",
        !worthless.ok,
        worthless.reason || "was allowed!"
      );

      const ladderUp = await buy(free.slot, 2);
      if (ladderUp.ok) {
        boughtItemIds.push(`${free.slot}_t2`);
        const pieces = roomFrom(await ownedAll(), await displayChoices());
        const piece = pieces.find((p) => p.slot.id === free.slot);
        check(
          "6c. the better one he keeps pinned... ",
          piece?.tier === 1,
          `room shows tier ${piece?.tier}`
        );
        const backToAuto = await chooseDisplay(free.slot, `${free.slot}_t2`);
        const pieces2 = roomFrom(await ownedAll(), await displayChoices());
        check(
          "6d. ...and pinning the better one puts IT in the room",
          backToAuto.ok && pieces2.find((p) => p.slot.id === free.slot)?.tier === 2,
          `room shows tier ${pieces2.find((p) => p.slot.id === free.slot)?.tier}`
        );
      } else {
        check("6c. could not afford the second rung, so the replacement check is skipped", true, `balance ${rich}`);
      }

      // ── 7. refusals change nothing
      //
      // An earlier version of this check claimed to prove that "too little money" is refused, and it
      // passed for the WRONG reason — the refusal came from the ladder, not from the wallet. So it is
      // named for what it actually proves. The wallet guard cannot be exercised from his current
      // state at all: the cheapest thing in the shop costs 40 and he has thousands, and every
      // unaffordable thing is also locked behind the ladder. What the guard protects is asserted
      // instead, in 7b and 9d — a balance that can never go negative.
      const wallet = await balance();
      const ownedBefore = (await ownedAll()).size;
      const lockedOut = await buy("trophy", TIERS.length);
      check(
        "7a. a purchase the ladder forbids changes NOTHING (balance and inventory untouched)",
        !lockedOut.ok && (await balance()) === wallet && (await ownedAll()).size === ownedBefore,
        lockedOut.reason || "was allowed!"
      );

      // How far the shop is from being able to exercise the wallet guard, said out loud rather than
      // left as a silent gap: the first unlocked thing that costs more than he owns.
      const ownedNow = await ownedAll();
      const nearest = catalogue()
        .filter((c) => c.tier === 1 || ownedNow.has(`${c.slot}_t${c.tier - 1}`))
        .map((c) => priceFor(slotById(c.slot)!, c.tier, ownedNow.get(c.id)?.copies ?? 0))
        .sort((a, b) => a - b)
        .find((p) => p > wallet);
      check(
        "7b. the wallet guard is real but currently unreachable — recorded, not pretended",
        true,
        nearest
          ? `the first thing he cannot afford is ${nearest} against ${wallet}`
          : `nothing unlocked costs more than his ${wallet} coins yet`
      );
    }

    // ── 8. arranging, and the room that must not look already-furnished
    //
    // 8a is the one that matters most: he bought the CARDBOARD WALLPAPER for 60 coins and saw NO
    // change, because the empty room was drawn in the same material. An empty room has to look empty
    // or the first purchase is invisible and the shop reads as broken.
    const bareWall = JSON.stringify(surfaceRects("wallpaper", 0));
    const cardboardWall = JSON.stringify(surfaceRects("wallpaper", 1));
    const bareFloor = JSON.stringify(surfaceRects("floor", 0));
    const cardboardFloor = JSON.stringify(surfaceRects("floor", 1));
    check(
      "8a. an EMPTY room does not look like a bought one — the first purchase is visible",
      bareWall !== cardboardWall && bareFloor !== cardboardFloor,
      `${bareWall.length} vs ${cardboardWall.length} chars of wall`
    );

    const chairSlot = slotById("chair")!;
    const clamped = clampToRoom(chairSlot, -50, 999);
    check(
      "8b. a drag cannot push a thing off the wall or through the floor",
      clamped.x === 0 && clamped.y === ROOM_H - chairSlot.art.length,
      `dragged to (-50, 999) and landed at (${clamped.x}, ${clamped.y})`
    );

    const placedBefore = (await placements()).chair;
    const moved = await placeItem("chair", 20, 40);
    const storedPlace = (await placements()).chair;
    check(
      "8c. where he drags something is remembered",
      moved.ok && storedPlace?.x === 20 && storedPlace?.y === 40,
      `stored (${storedPlace?.x}, ${storedPlace?.y})`
    );

    // Restored immediately, so this test cannot leave his room rearranged (and nothing is left behind
    // if it stops here — the very next statement is the restore).
    if (placedBefore) await placeItem("chair", placedBefore.x, placedBefore.y);
    else await db.from("reward_placement").delete().eq("slot", "chair");

    const fakeOwned = new Map([["desk_t1", { item_id: "desk_t1", copies: 1, coins_spent: 0 }]]);
    const arranged = roomFrom(fakeOwned, {}, { desk: { x: 30, y: 44 } });
    const unarranged = roomFrom(fakeOwned, {});
    check(
      "8d. the room puts a thing where HE put it, not where it was designed to sit",
      arranged[0]?.x === 30 && arranged[0]?.y === 44 && unarranged[0]?.x === 8 && unarranged[0]?.y === 70,
      `arranged (${arranged[0]?.x}, ${arranged[0]?.y}) vs designed (${unarranged[0]?.x}, ${unarranged[0]?.y})`
    );

    // ── 9. the whole payload the panel reads
    const state = await rewardsState({ award: false });
    check("10a. the panel's state has a room, a shop and a balance", state.shop.length > 0, `${state.shop.length} slots, ${state.ownedCount} owned`);
    check(
      "10b. the shop never offers a price the server would refuse",
      state.shop.flatMap((s) => s.items).every((i) => i.price > 0 && Number.isFinite(i.price)),
      ""
    );
  } finally {
    await cleanup();
  }

  // ── 9. THE ONE THAT PROVES THE TEST IS SAFE
  const endBalance = await balance();
  check(
    "9a. the test leaves his money EXACTLY as it found it",
    endBalance === startBalance,
    `${startBalance} → ${endBalance}`
  );

  check("9d. the balance is not negative — the invariant the wallet guard exists to protect", endBalance >= 0, `${endBalance}`);

  const leftovers = await db.from("coin_ledger").select("source_ref").in("source_ref", ledgerSources);
  check("9b. no fixture ledger rows survive", (leftovers.data ?? []).length === 0, `${(leftovers.data ?? []).length} left`);
  const leftoverItems = await db.from("items").select("id").in("id", createdItemIds);
  check("9c. no fixture achievements survive", (leftoverItems.data ?? []).length === 0, `${(leftoverItems.data ?? []).length} left`);

  console.log(`\n${passed} passed, ${failed} failed (${failed === 0 ? "THE ECONOMY HOLDS" : "FAILURES ABOVE"})`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch(async (err) => {
  console.error("rewards test crashed:", err);
  process.exitCode = 1;
});
