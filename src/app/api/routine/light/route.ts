import { NextRequest, NextResponse } from "next/server";
import { enqueueCommand, lastOutcome, pendingCount } from "@/lib/device-commands";
import { getSetting, setSetting } from "@/lib/settings";

// THE LAMP, FROM THE WEBSITE (2026-12-26).
//
// His ask: "smart glühbirnen von eglo zigbee rgb … ich will die ein und ausmachen mit wlan bzw dann letztendlich
// über die routine ansteuern." The bulbs are Zigbee/BLE — the Raspberry Pi in his flat switches them over BLE,
// and this route is the button: it does not talk to a lamp, it leaves a command the Pi picks up (device_commands).
//
// GET  → { action (what the morning routine sends), last (what ran last), pending }
// POST → { action: "on" | "off" }  leaves a command now
//        { morning: "on" | "off" | "" }  what the morning routine should send
//
// Behind the session (not under /api/widget/, which is the machine door) — a lamp is his, not the internet's.
export const dynamic = "force-dynamic";

const MORNING_KEY = "morning_light_action";

export async function GET() {
  const [action, last, pending] = await Promise.all([
    getSetting(MORNING_KEY),
    lastOutcome("light"),
    pendingCount("light"),
  ]);
  return NextResponse.json({ morning: action ?? "", last, pending });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { action?: string; morning?: string };
    if (typeof body.morning === "string") {
      const value = body.morning.trim().toLowerCase();
      if (!["", "on", "off"].includes(value)) {
        return NextResponse.json({ error: "morning must be on, off or empty" }, { status: 400 });
      }
      await setSetting(MORNING_KEY, value);
      return NextResponse.json({ morning: value });
    }
    const action = (body.action ?? "").trim().toLowerCase();
    if (action !== "on" && action !== "off") {
      return NextResponse.json({ error: "action must be on or off" }, { status: 400 });
    }
    const command = await enqueueCommand("light", action);
    return NextResponse.json({ command, pending: await pendingCount("light") });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
