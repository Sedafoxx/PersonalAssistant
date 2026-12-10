import { NextRequest, NextResponse } from "next/server";
import { describeImage, isImageName } from "@/lib/images";
import { mediaUrl, storeChatMedia } from "@/lib/media";

// THE PICTURE GOES UP (2026-11-23). His ask: "i want this to happen in the background while the user sees the
// image as an image in the chat."
//
// Two things happen here, in this order, and the ORDER is the feature:
//   1. the bytes are stored, so the picture exists as a picture;
//   2. the vision model reads it (lib/images.ts) and the reading comes back as TEXT.
//
// The composer already shows the photo locally the moment it is picked, so step 2 is waiting the user never has
// to watch — and it can fail without costing him the image: `text` is then empty and `warning` says why, and the
// turn goes ahead with the picture alone.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60; // a vision call on a big photo can take a while

const MAX_BYTES = 4 * 1024 * 1024; // the platform caps a function's body at ~4.5 MB

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file" }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: `File too large (${(file.size / (1024 * 1024)).toFixed(1)} MB) — the limit is 4 MB.` },
        { status: 413 }
      );
    }
    if (!isImageName(file.name)) {
      return NextResponse.json(
        { error: "Only pictures go here. Documents are still attached as text." },
        { status: 415 }
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const stored = await storeChatMedia(bytes, file.name, file.type || "image/jpeg");

    let text = "";
    let warning: string | null = null;
    try {
      text = await describeImage(bytes, file.name);
    } catch (err) {
      // A failed reading is not a failed upload: the picture is safe, and saying so is better than pretending.
      warning = err instanceof Error ? err.message : "the picture could not be read";
      console.log(`  [media] stored ${stored.path} but could not read it: ${warning}`);
    }

    return NextResponse.json({
      path: stored.path,
      url: mediaUrl(stored.path),
      name: file.name,
      mime: stored.mime,
      text,
      ...(warning ? { warning } : {}),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Upload failed" },
      { status: 500 }
    );
  }
}
