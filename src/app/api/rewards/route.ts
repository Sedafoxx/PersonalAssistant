import { NextRequest, NextResponse } from "next/server";
import { buy, chooseDisplay, placeItem, rewardsState } from "@/lib/rewards";

// THE SHOP'S DOOR. Behind the session gate like every other route (see src/middleware.ts) — there is
// no widget or cron caller here, so nothing needs an exception.
//
// GET  /api/rewards            state, and PAY OUT anything newly achieved (the normal tab open)
// GET  /api/rewards?award=false state without paying out (used after a purchase, so the panel does
//                              not rescan his whole history just to refresh a price)
// POST { action: "buy", slot, tier }        buy one
// POST { action: "display", slot, item }    put one of his own back in the room
//
// The price is NEVER taken from the request: both actions carry only names, and buy() looks the
// price up from the catalogue and the copies he owns. So a stale tab, a replayed request or a
// hand-written one cannot buy at yesterday's price or a price of zero.

export async function GET(req: NextRequest) {
  const award = new URL(req.url).searchParams.get("award") !== "false";
  try {
    const state = await rewardsState({ award });
    return NextResponse.json(state);
  } catch (err) {
    const message = err instanceof Error ? err.message : "the shop failed";
    console.log(`  [rewards] GET failed: ${message}`);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, reason: "no request body" }, { status: 400 });
  }

  try {
    if (body.action === "buy") {
      if (typeof body.slot !== "string" || typeof body.tier !== "number") {
        return NextResponse.json({ ok: false, reason: "buy needs a slot and a tier" }, { status: 400 });
      }
      const result = await buy(body.slot, body.tier);
      return NextResponse.json(result, { status: result.ok ? 200 : 400 });
    }

    if (body.action === "place") {
      // Where he dragged something. The SERVER clamps (clampToRoom) and returns where it actually
      // ended up, so the client never has to guess and an item cannot be parked off the wall.
      if (typeof body.slot !== "string" || typeof body.x !== "number" || typeof body.y !== "number") {
        return NextResponse.json({ ok: false, reason: "place needs a slot, x and y" }, { status: 400 });
      }
      const placed = await placeItem(body.slot, body.x, body.y);
      return NextResponse.json(placed, { status: placed.ok ? 200 : 400 });
    }

    if (body.action === "display") {
      if (typeof body.slot !== "string" || typeof body.item !== "string") {
        return NextResponse.json({ ok: false, reason: "display needs a slot and an item" }, { status: 400 });
      }
      const result = await chooseDisplay(body.slot, body.item);
      return NextResponse.json(result, { status: result.ok ? 200 : 400 });
    }

    return NextResponse.json({ ok: false, reason: `unknown action: ${String(body.action)}` }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "that did not work";
    console.log(`  [rewards] POST ${String(body.action)} failed: ${message}`);
    return NextResponse.json({ ok: false, reason: message }, { status: 500 });
  }
}
