import { NextRequest, NextResponse } from "next/server";
import { listRoutines } from "@/lib/routines";
import { isMorningRoutine, playWakePlaylist } from "@/lib/alexa-remote";
import { enqueueCommand } from "@/lib/device-commands";
import { getSetting } from "@/lib/settings";

// THE MORNING ROUTINE START — AND THE MUSIC (2026-12-25).
//
// His ask: "wenn ich die morning routine starte, dann fängt meine wake up playlist auf spotify an über alexa zu
// laufen."
//
// Until now starting a routine was PURELY client state (localStorage `pa:routineRun` in RoutinePanel) — the
// server never heard about it, so there was nothing to hang music on. This route is that one missing beat: the
// Start button tells the server, and the server decides whether this routine earns a wake-up playlist.
//
// WHICH ROUTINE: the one whose title says "morgen" — the same word the tab uses to pick its default routine
// (lib/routines.ts defaultRoutineFor). The EVENING routine must not start a wake-up playlist at 22:00, and a
// third routine he invents later is silent until he says otherwise.
//
// NEVER BLOCKS THE TIMER: the answer says what happened, but the UI fires this and moves on — a routine whose
// first block is a 5-minute stretch cannot wait for Amazon's API.
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { routineId?: string; routineTitle?: string };
    let title = (body.routineTitle ?? "").trim();
    if (!title && body.routineId) {
      const routines = await listRoutines();
      title = routines.find((r) => r.id === body.routineId)?.title ?? "";
    }
    if (!isMorningRoutine(title)) {
      return NextResponse.json({ ok: true, alexa: null, light: null, why: "keine Morgenroutine" });
    }
    // THE LAMP (2026-12-26): the morning routine also switches the light — the action is a SETTING
    // (morning_light_action: on | off | empty), because a second lamp or "don't touch it" is his decision, not
    // a deploy. The Pi picks the command up within seconds; nothing here waits for it.
    const lightAction = ((await getSetting("morning_light_action")) ?? "on").trim().toLowerCase();
    const light =
      lightAction === "on" || lightAction === "off" ? await enqueueCommand("light", lightAction) : null;
    const alexa = await playWakePlaylist();
    return NextResponse.json({ ok: true, alexa, light });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}
