import { NextRequest, NextResponse } from "next/server";
import {
  addBlock,
  createRoutine,
  deleteBlock,
  deleteRoutine,
  listRoutines,
  moveBlock,
  renameRoutine,
  updateBlock,
} from "@/lib/routines";
import { getGoals } from "@/lib/goals";
import { kindHasStreak } from "@/lib/goal-kind";

// THE ROUTINE TAB'S DOOR — one endpoint for the sequences, one for pressing Done (see ./done/route.ts).
//
// GET also returns the STREAKS, because a block may name one (his decision: Done on such a block counts that
// streak, one tap instead of two). Sending them with the routines means the editor needs no second request.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [routines, goals] = await Promise.all([
      listRoutines(),
      getGoals("active").catch(() => []),
    ]);
    return NextResponse.json({
      routines,
      streaks: goals
        .filter((g) => kindHasStreak(g.kind))
        .map((g) => ({ id: g.id, title: g.title }))
        .sort((a, b) => a.title.localeCompare(b.title)),
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

// POST { title }                        → a new routine
//      { routineId, block: {...} }      → a new block at the end
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      title?: string;
      routineId?: string;
      block?: { title?: string; minutes?: number; goal_id?: string | null };
    };
    if (body.routineId && body.block) {
      const block = await addBlock(body.routineId, {
        title: String(body.block.title ?? ""),
        minutes: body.block.minutes,
        goal_id: body.block.goal_id ?? null,
      });
      return NextResponse.json(block, { status: 201 });
    }
    if (!body.title || !body.title.trim()) {
      return NextResponse.json({ error: "A routine needs a name." }, { status: 400 });
    }
    return NextResponse.json(await createRoutine(body.title), { status: 201 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

// PATCH { id, title }                     → rename a routine
//       { blockId, patch: {...} }         → retitle / change minutes / link a streak
//       { blockId, move: 1 | -1 }         → swap with its neighbour
export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      id?: string;
      title?: string;
      blockId?: string;
      patch?: { title?: string; minutes?: number; goal_id?: string | null };
      move?: number;
    };
    if (body.blockId && typeof body.move === "number") {
      await moveBlock(body.blockId, body.move > 0 ? 1 : -1);
      return NextResponse.json({ success: true });
    }
    if (body.blockId) {
      await updateBlock(body.blockId, body.patch ?? {});
      return NextResponse.json({ success: true });
    }
    if (!body.id) return NextResponse.json({ error: "id is required" }, { status: 400 });
    await renameRoutine(body.id, String(body.title ?? ""));
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

// DELETE ?id=<routine>   or   ?blockId=<block>
export async function DELETE(req: NextRequest) {
  try {
    const params = new URL(req.url).searchParams;
    const blockId = params.get("blockId");
    if (blockId) {
      await deleteBlock(blockId);
      return NextResponse.json({ success: true });
    }
    const id = params.get("id");
    if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
    await deleteRoutine(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
