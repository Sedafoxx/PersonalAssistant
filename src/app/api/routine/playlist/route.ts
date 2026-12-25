import { NextRequest, NextResponse } from "next/server";
import { setSetting, SETTING_KEYS } from "@/lib/settings";
import {
  alexaConnected,
  alexaDevices,
  playWakePlaylist,
  refreshAlexaDevices,
  resolvePlaylistName,
  wakePlaylist,
} from "@/lib/alexa-remote";

// THE WAKE-UP PLAYLIST, EDITABLE FROM THE WEBSITE (2026-12-25).
//
// His ask: "wenn ich die morning routine starte, dann fängt meine wake up playlist auf spotify an über alexa zu
// laufen … ich will die playlist evtl ändern können über die personal assistant website."
//
// So this route is the field, not the trigger: GET shows the link, the resolved name, the chosen Echo and whether
// there is an Alexa login at all; POST replaces the link (and resolves the name), picks the Echo, or plays now as
// a test. The trigger lives in /api/routine/start — one place decides what "starting the morning routine" means.
//
// It is NOT under /api/alexa on purpose: the middleware treats that prefix as a MACHINE that authenticates
// itself (Amazon cannot carry a session cookie). This one is a browser, and it must be behind his session.
export const dynamic = "force-dynamic";

export async function GET() {
  const [playlist, connected, devices] = await Promise.all([
    wakePlaylist(),
    alexaConnected(),
    alexaDevices(),
  ]);
  return NextResponse.json({
    url: playlist.url,
    name: playlist.name,
    device: playlist.device,
    connected,
    devices,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      url?: string;
      name?: string;
      device?: string;
      play?: boolean;
      refreshDevices?: boolean;
    };

    // A TEST PLAY, on demand — the button that proves the whole chain before a morning depends on it.
    if (body.play) {
      const result = await playWakePlaylist(body.device ?? null);
      return NextResponse.json({ result });
    }

    if (body.refreshDevices) {
      const devices = await refreshAlexaDevices().catch(() => []);
      return NextResponse.json({ devices });
    }

    if (typeof body.device === "string") {
      await setSetting(SETTING_KEYS.device, body.device.trim());
      return NextResponse.json({ device: body.device.trim() });
    }

    if (typeof body.url === "string") {
      const url = body.url.trim();
      if (!url) return NextResponse.json({ error: "Kein Link angegeben." }, { status: 400 });
      if (!/^https?:\/\/(open\.)?spotify\.com\//i.test(url)) {
        return NextResponse.json(
          { error: "Das ist kein Spotify-Link (open.spotify.com/playlist/…)." },
          { status: 400 }
        );
      }
      // The NAME is what Alexa hears, and Spotify knows it: no reason for him to type it twice.
      const resolved = await resolvePlaylistName(url);
      const name = resolved ?? (typeof body.name === "string" ? body.name.trim() : "");
      if (!name) {
        return NextResponse.json(
          { error: "Den Namen konnte ich nicht lesen — bitte den Playlist-Namen mitgeben." },
          { status: 400 }
        );
      }
      await setSetting(SETTING_KEYS.playlistUrl, url);
      await setSetting(SETTING_KEYS.playlistName, name);
      return NextResponse.json({ url, name });
    }

    return NextResponse.json({ error: "Nichts zu tun." }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
