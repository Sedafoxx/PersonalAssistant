// THE ECHO AS A SPEAKER (2026-12-25) — Weg B, his choice.
//
// His ask: "wenn ich die morning routine starte, dann fängt meine wake up playlist auf spotify an über alexa zu
// laufen … ich will die playlist evtl ändern können über die personal assistant website."
//
// WHY THIS WAY AND NOT A SKILL: a CUSTOM skill (the one in /api/alexa, which takes his grocery list) can only
// play its own audio — it cannot start Spotify, and it cannot start an Alexa Routine. What CAN is the same
// channel the Alexa app on his phone uses: a TEXT COMMAND, i.e. exactly what he would type into the app ("spiele
// <Playlist> auf Spotify"). It is what Home Assistant's alexa_media does, and it is unofficial — Amazon can break
// it — which is the trade he accepted for getting it today instead of building a Smart-Home skill with account
// linking and a routine on his side.
//
// THE LOGIN IS HIS, ONCE: `npm run alexa:login` opens a local proxy on 127.0.0.1, he signs in with the 2FA code
// on his phone, and the resulting registration data is written into app_settings (key alexa_auth). Nothing is
// pasted into a chat and no password is stored — only the cookie/refresh token that the library already keeps,
// which is why alexa-remote2 can refresh it after 14 days.
//
// EVERYTHING HERE IS BEST-EFFORT AND NEVER THROWS INTO A PAGE: a routine must start even when Amazon's API is
// down, and the answer says which of the two happened.

import { getSetting, setSetting, SETTING_KEYS } from "./settings";

export interface EchoDevice {
  serial: string;
  name: string;
}

export interface AlexaSendResult {
  sent: boolean;
  device: string | null;
  command: string;
  error?: string;
}

/** Is there an Alexa login in the store? (Unvalidated — the send is what finds out.) */
export async function alexaConnected(): Promise<boolean> {
  return !!(await getSetting(SETTING_KEYS.auth));
}

/** The Spotify playlist name behind a link, or null. Public endpoint, no auth: it is how the website shows what
 *  he linked instead of an opaque URL. */
export async function resolvePlaylistName(url: string): Promise<string | null> {
  const clean = url.trim();
  if (!/^https?:\/\/(open\.)?spotify\.com\//i.test(clean)) return null;
  try {
    const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(clean)}`, {
      headers: { "User-Agent": "PersonalAssistant/1.0" },
      // A hung Spotify must not hang the Routine tab (or a test tier with 70 processes in it).
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string };
    const title = (data.title ?? "").trim();
    return title || null;
  } catch {
    return null;
  }
}

interface AlexaLike {
  init(opts: Record<string, unknown>, cb: (err: Error | null) => void): void;
  on(event: string, listener: (payload: unknown) => void): void;
  serialNumbers?: Record<
    string,
    { deviceName?: string; accountName?: string; _name?: string; friendlyName?: string; name?: string }
  >;
  cookieData?: unknown;
  sendSequenceCommand(
    serialOrName: string,
    command: string,
    value: unknown,
    cb: (err: Error | null, body?: unknown) => void
  ): void;
}

/**
 * Log in with the stored registration data and hand back the client. The refreshed cookie is written back to
 * app_settings — a Lambda is not a server: what is not written down is gone on the next cold start, and a
 * 14-day cookie would otherwise mean a re-login every 14 days.
 */
async function client(): Promise<AlexaLike> {
  const raw = await getSetting(SETTING_KEYS.auth);
  if (!raw) throw new Error("Alexa ist nicht verbunden — npm run alexa:login");
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("alexa_auth ist kein gültiges JSON — npm run alexa:login neu ausführen");
  }
  const mod = await import("alexa-remote2");
  const AlexaRemote = (mod.default ?? mod) as unknown as new () => AlexaLike;
  const alexa = new AlexaRemote();
  await new Promise<void>((resolve, reject) => {
    alexa.init(
      {
        cookie: data,
        bluetooth: false,
        useWsMqtt: false,
        cookieRefreshInterval: 0,
        logger: () => {
          // the library is chatty; a serverless log is for the one line that matters
        },
      },
      (err) => (err ? reject(err) : resolve())
    );
  });
  alexa.on("cookie", (fresh) => {
    // A refreshed cookie must survive this invocation.
    if (fresh && fresh !== data) {
      void setSetting(SETTING_KEYS.auth, JSON.stringify(alexa.cookieData ?? fresh)).catch(() => {});
    }
  });
  return alexa;
}

/**
 * THE PICKER'S DATA, CACHED. Opening the Routine tab must not log in to Amazon: an init is 5-10 s and Amazon is
 * not our database. The login script writes the devices into app_settings; a device he has never changed is
 * therefore one read. `refreshAlexaDevices` (the script, and the manual refresh in the tab) is the live one.
 */
export async function alexaDevices(): Promise<EchoDevice[]> {
  const raw = await getSetting(SETTING_KEYS.devices);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as EchoDevice[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * THE READABLE NAME IS `accountName` (2026-12-25, after his first login): `deviceName` does not exist on these
 * objects, so the first version fell back to the serial — the picker in the Routine tab showed four hashes.
 * "This Device" is the app device the login registered (the phantom the library creates), not a speaker in his
 * flat: it is filtered out, and the two case variants of one name collapse to one row.
 */
export function devicesOf(alexa: AlexaLike): EchoDevice[] {
  const bySerial = new Map<string, EchoDevice>();
  for (const [serial, d] of Object.entries(alexa.serialNumbers ?? {})) {
    const name = String(d.accountName ?? d._name ?? d.deviceName ?? d.friendlyName ?? d.name ?? serial);
    if (/^this device$/i.test(name.trim())) continue;
    bySerial.set(serial, { serial, name: name.trim() });
  }
  return [...bySerial.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function refreshAlexaDevices(): Promise<EchoDevice[]> {
  const alexa = await client();
  const devices = devicesOf(alexa);
  await setSetting(SETTING_KEYS.devices, JSON.stringify(devices));
  return devices;
}

/**
 * SAY IT THE WAY HE WOULD TYPE IT. This is the whole mechanism: the command text goes to Amazon's own API for
 * the device, so Spotify, playlists, "auf dem Echo" and everything else behave exactly as they do in the app.
 */
export async function alexaText(text: string, deviceName?: string | null): Promise<AlexaSendResult> {
  const command = text.trim();
  if (!command) return { sent: false, device: null, command, error: "leerer Befehl" };
  let device = (deviceName ?? (await getSetting(SETTING_KEYS.device)) ?? "").trim();
  try {
    const alexa = await client();
    if (!device) {
      const first = Object.entries(alexa.serialNumbers ?? {})[0];
      device = first ? String(first[1].deviceName ?? first[0]) : "";
    }
    if (!device) return { sent: false, device: null, command, error: "kein Echo gefunden" };
    await new Promise<void>((resolve, reject) => {
      alexa.sendSequenceCommand(device, "textCommand", command, (err) => (err ? reject(err) : resolve()));
    });
    return { sent: true, device, command };
  } catch (err) {
    return { sent: false, device: device || null, command, error: (err as Error).message };
  }
}

/**
 * THE WAKE-UP PLAYLIST. The name is what Alexa hears ("spiele <Name> auf Spotify"); the URL is what the website
 * shows and what he edits. Both live in app_settings, so changing the playlist is a field, not a deploy.
 */
export async function wakePlaylist(): Promise<{ url: string | null; name: string | null; device: string | null }> {
  const [url, name, device] = await Promise.all([
    getSetting(SETTING_KEYS.playlistUrl),
    getSetting(SETTING_KEYS.playlistName),
    getSetting(SETTING_KEYS.device),
  ]);
  return { url, name, device };
}

export async function playWakePlaylist(device?: string | null): Promise<AlexaSendResult> {
  const { name, url } = await wakePlaylist();
  let playlist = name?.trim() ?? "";
  // SELF-HEALING: a link without a name is not a failure — Spotify knows the name, so ask it once and keep it.
  if (!playlist && url) {
    const resolved = await resolvePlaylistName(url);
    if (resolved) {
      playlist = resolved;
      await setSetting(SETTING_KEYS.playlistName, resolved).catch(() => {});
    }
  }
  if (!playlist) {
    return {
      sent: false,
      device: device ?? null,
      command: "",
      error: url
        ? "Die Playlist hat keinen Namen — Link im Routine-Tab neu speichern"
        : "Keine Weck-Playlist gesetzt (Routine-Tab)",
    };
  }
  return alexaText(wakeCommand(playlist), device ?? null);
}

/**
 * The message a routine start sends. Kept in one place so the test and the route cannot drift.
 *
 * "MEINE PLAYLIST", not "die Playlist" (2026-12-25, measured): a Spotify MIX (the "Energy Wake Up Mix" he linked
 * is a 37i9dQZF1E… editorial mix) is not something Alexa can call by name — she answered "I can't find that
 * playlist" and fell back to an AMAZON MUSIC station of the same name ("Wake-Up Mix-Sender" in the device's
 * player state). What works is a playlist in HIS OWN Spotify library, and "meine Playlist" is the wording that
 * sends Alexa there first instead of into Amazon Music's catalogue.
 */
export function wakeCommand(name: string): string {
  return `spiele meine Playlist ${name} auf Spotify`;
}

/**
 * WHICH ROUTINE EARNS MUSIC: the one whose title says "morgen" — the same word the Routine tab uses to pick its
 * default routine (lib/routines.ts defaultRoutineFor). The evening routine must not start a wake-up playlist at
 * 22:00, and a routine he invents later stays silent until he says otherwise. Pure.
 */
export function isMorningRoutine(title: string): boolean {
  return /morgen/i.test(title ?? "");
}
