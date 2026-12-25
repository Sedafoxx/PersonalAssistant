"use client";

import { useCallback, useEffect, useState } from "react";

// THE WAKE-UP PLAYLIST (2026-12-25) — the field, not the trigger.
//
// His ask: "wenn ich die morning routine starte, dann fängt meine wake up playlist auf spotify an über alexa zu
// laufen … ich will die playlist evtl ändern können über die personal assistant website."
//
// So: start the morning routine → music (the trigger is in the Start button / /api/routine/start), and HERE is
// where the playlist changes. Paste a Spotify link, the server reads the real name off Spotify (oEmbed) because
// the name is what Alexa is told; pick which Echo answers; press "Jetzt abspielen" to prove the chain before a
// morning depends on it. Nothing on this card is a record: no checkpoint, no streak, no history.

interface Device {
  serial: string;
  name: string;
}

interface PlaylistState {
  url: string | null;
  name: string | null;
  device: string | null;
  connected: boolean;
  devices: Device[];
}

export function WakePlaylist() {
  const [state, setState] = useState<PlaylistState | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/routine/playlist");
      const data = (await res.json()) as Partial<PlaylistState>;
      setState({
        url: data.url ?? null,
        name: data.name ?? null,
        device: data.device ?? null,
        connected: !!data.connected,
        devices: data.devices ?? [],
      });
      setUrl(data.url ?? "");
    } catch {
      setState({ url: null, name: null, device: null, connected: false, devices: [] });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function post(body: Record<string, unknown>, ok: string) {
    if (busy) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/routine/playlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { error?: string; result?: { sent?: boolean; error?: string; device?: string } };
      if (!res.ok || data.error) throw new Error(data.error ?? `Fehler ${res.status}`);
      if (data.result) {
        setErr(data.result.sent ? null : (data.result.error ?? "Alexa hat nicht geantwortet"));
        if (data.result.sent) setMsg(`Läuft auf ${data.result.device ?? "dem Echo"}.`);
      } else {
        setMsg(ok);
      }
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="dg-panel p-3 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel">Weck-Playlist</h3>
        <button
          onClick={() => void post({ play: true }, "")}
          disabled={busy || !state?.name || !state?.connected}
          className="h-9 px-3 bg-dg-well text-xs text-dg-cyan hover:text-white disabled:opacity-40 transition-colors"
        >
          Jetzt abspielen
        </button>
      </div>

      <p className="text-xs text-dg-bevel">
        Startet, sobald du die <span className="text-white">Morgenroutine</span> startest — über den Echo.
      </p>

      {state && !state.connected && (
        <p className="bg-dg-red/10 border border-red-500/30 p-2 text-[11px] text-red-300">
          Alexa ist noch nicht verbunden. Einmal lokal im Projekt: <code>npm run alexa:login</code>
        </p>
      )}

      <div className="flex gap-2">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void post({ url }, "Playlist gespeichert.")}
          placeholder="https://open.spotify.com/playlist/…"
          className="flex-1 min-w-0 h-10 bg-transparent text-xs text-white placeholder-gray-500 outline-none border border-dg-bevel-dark px-3 focus:border-dg-cyan transition-colors"
        />
        <button
          onClick={() => void post({ url }, "Playlist gespeichert.")}
          disabled={busy || !url.trim()}
          className="h-10 px-3 bg-dg-green hover:bg-dg-lime disabled:opacity-40 text-xs text-white transition-colors"
        >
          Speichern
        </button>
      </div>

      {state?.name && (
        <p className="text-xs text-white">
          Läuft als: <span className="text-dg-cyan">{state.name}</span>
        </p>
      )}

      {/* THE LIMIT THAT COST HIM A MORNING (2026-12-25): a Spotify MIX is not addressable by name. Alexa
          answered "I can't find that playlist" and fell back to an Amazon Music station of the same name. */}
      <p className="text-[11px] text-dg-bevel">
        Alexa findet nur Playlists, die in <span className="text-white">deiner</span> Spotify-Bibliothek liegen
        (eigene oder gefolgte). Ein Spotify-Mix wie &bdquo;Energy Wake Up Mix&ldquo; wird nicht gefunden — dann
        spielt Alexa notfalls eine Amazon-Music-Station gleichen Namens. Der Test-Knopf zeigt es sofort.
      </p>

      {state && state.devices.length > 0 && (
        <label className="flex items-center gap-2 text-xs text-dg-muted">
          Echo
          <select
            value={state.device ?? ""}
            onChange={(e) => void post({ device: e.target.value }, "Echo gewählt.")}
            className="flex-1 min-w-0 h-10 bg-dg-well text-xs text-white outline-none px-2"
            aria-label="Echo"
          >
            <option value="">der erste Echo</option>
            {state.devices.map((d) => (
              <option key={d.serial} value={d.name} className="bg-dg-panel text-white">
                {d.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {state && state.connected && state.devices.length === 0 && (
        <button
          onClick={() => void post({ refreshDevices: true }, "Echos gelesen.")}
          disabled={busy}
          className="h-9 px-3 bg-dg-well text-xs text-dg-cyan hover:text-white disabled:opacity-40 transition-colors"
        >
          Echos laden
        </button>
      )}

      {msg && <p className="text-[11px] text-dg-cyan">{msg}</p>}
      {err && <p className="text-[11px] text-red-300">{err}</p>}
    </section>
  );
}
