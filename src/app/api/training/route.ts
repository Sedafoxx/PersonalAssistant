import { NextRequest, NextResponse } from "next/server";
import {
  deleteTrainingRow,
  getTrainingOverview,
  isExerciseKey,
  logLift,
  logWeight,
} from "@/lib/training";
import { setSetting, SETTING_KEYS } from "@/lib/settings";
import { mediaUrl, storeChatMedia } from "@/lib/media";
import { isImageName } from "@/lib/images";

// THE TRAINING TAB'S DOOR (2026-12-26). Three verbs, three jobs:
//   GET    — the whole overview the tab draws (lifts, weigh-ins, goal progress, projection)
//   POST   — an entry (JSON) or the motivation picture (multipart)
//   DELETE — one entry, when he typed the wrong weight
//
// The validation is here and not in the panel on purpose: Nova's tools and a curl call reach the same door,
// and "weightKg: 0" or "exercise: 'Brustpresse bitte'" must fail the same way for all of them.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 4 * 1024 * 1024;

function failed(err: unknown, status = 500): NextResponse {
  return NextResponse.json(
    { error: err instanceof Error ? err.message : "Unbekannter Fehler" },
    { status }
  );
}

export async function GET() {
  try {
    return NextResponse.json(await getTrainingOverview());
  } catch (err) {
    return failed(err);
  }
}

/** A number from a form field: "" and null become null, everything else must be the number it claims to be. */
function numOrNull(value: unknown): number | null {
  if (value === "" || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function storePicture(req: NextRequest): Promise<NextResponse> {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Kein Bild dabei" }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: `Das Bild ist zu groß (${(file.size / (1024 * 1024)).toFixed(1)} MB) — erlaubt sind 4 MB.` },
      { status: 413 }
    );
  }
  if (!isImageName(file.name)) {
    return NextResponse.json({ error: "Nur Bilder." }, { status: 415 });
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const stored = await storeChatMedia(bytes, file.name, file.type || "image/png");
  await setSetting(SETTING_KEYS.motivationImage, stored.path);
  return NextResponse.json({ ok: true, path: stored.path, url: mediaUrl(stored.path) });
}

export async function POST(req: NextRequest) {
  try {
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("multipart/form-data")) return await storePicture(req);

    const body = (await req.json()) as Record<string, unknown>;
    const kind = body.kind === "weight" ? "weight" : "lift";
    const day = typeof body.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? body.day : undefined;
    const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : null;

    const weightKg = numOrNull(body.weightKg);
    if (weightKg === null || weightKg <= 0 || weightKg > 500) {
      return NextResponse.json({ error: "Gewicht fehlt oder ist unplausibel (0–500 kg)." }, { status: 400 });
    }

    if (kind === "weight") {
      const row = await logWeight({ day, weightKg, note });
      return NextResponse.json({ ok: true, row });
    }

    const exercise = body.exercise;
    if (!isExerciseKey(exercise)) {
      return NextResponse.json(
        { error: "Unbekannte Übung — bitte eine aus der Liste wählen." },
        { status: 400 }
      );
    }
    const reps = numOrNull(body.reps);
    if (reps !== null && (!Number.isInteger(reps) || reps < 1 || reps > 100)) {
      return NextResponse.json({ error: "Wiederholungen: 1–100." }, { status: 400 });
    }
    const sets = numOrNull(body.sets);
    if (sets !== null && (!Number.isInteger(sets) || sets < 1 || sets > 20)) {
      return NextResponse.json({ error: "Sätze: 1–20." }, { status: 400 });
    }

    const row = await logLift({ day, exercise, weightKg, reps, sets, note });
    return NextResponse.json({ ok: true, row });
  } catch (err) {
    return failed(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = Number(new URL(req.url).searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Kein Eintrag angegeben." }, { status: 400 });
    }
    const removed = await deleteTrainingRow(id);
    return NextResponse.json({ ok: removed });
  } catch (err) {
    return failed(err);
  }
}
