import { NextRequest, NextResponse } from "next/server";
import { isSafeMediaPath, loadChatMedia } from "@/lib/media";

// THE PICTURE, BACK OUT (2026-11-23). The screen renders a stored image with <img src="/api/media/chat/…">.
//
// WHY A ROUTE AND NOT A SIGNED URL: a signed URL expires, so a thread read tomorrow would show broken pictures
// unless every render mints a new one. This path is behind the same login as everything else (middleware), and
// the object itself is in a private bucket — a photo he sent can never be fetched by knowing its URL alone.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await ctx.params;
  const path = (segments ?? []).join("/");
  if (!path || !isSafeMediaPath(path)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const media = await loadChatMedia(path);
  if (!media) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(media.bytes), {
    headers: {
      "content-type": media.mime,
      "content-length": String(media.bytes.length),
      // Private: only this browser may keep it, and a picture never changes (the path is random per upload).
      "cache-control": "private, max-age=86400, immutable",
    },
  });
}
