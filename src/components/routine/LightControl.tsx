"use client";

import { useCallback, useEffect, useState } from "react";

// THE LAMP IN THE ROUTINE TAB (2026-12-26).
//
// His ask: "smart glühbirnen von eglo zigbee rgb … ich will die ein und ausmachen mit wlan bzw dann letztendlich
// über die routine ansteuern." The bulbs are Zigbee/BLE: this card does not reach them — it leaves a COMMAND
// (device_commands) and the Raspberry Pi in his flat picks it up within seconds while polling.
//
// So the status line is honest about the two halves: "wartet auf den Pi" (a command is open) vs "zuletzt: an ·
// vor 2 Min" (the Pi reported back). He can see at a glance whether the Pi is doing its job.

interface Outcome {
  id: number;
  action: string;
  ok: boolean | null;
  result: string | null;
  done_at: string | null;
  created_at: string;
}

interface State {
  morning: string;
  last: Outcome | null;
  pending: number;
}

function ago(iso: string | null): string {
  if (!iso) return "";
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return "gerade eben";
  if (min < 60) return `vor ${min} Min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `vor ${h} h` : `vor ${Math.floor(h / 24)} d`;
}

export function LightControl() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/routine/light");
      const data = (await res.json()) as Partial<State>;
      setState({ morning: data.morning ?? "", last: data.last ?? null, pending: data.pending ?? 0 });
      setErr(null);
    } catch {
      setErr("Die Lampe ist gerade nicht erreichbar.");
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  }, [load]);

  async function post(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/routine/light", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok || data.error) throw new Error(data.error ?? `Fehler ${res.status}`);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const order = state?.last?.action === "on" ? "an" : state?.last?.action === "off" ? "aus" : null;
  const ok = state?.last?.ok;

  return (
    <section className="dg-panel p-3 space-y-2">
      <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel">Licht</h3>

      <div className="flex gap-2">
        <button
          onClick={() => void post({ action: "on" })}
          disabled={busy}
          className="flex-1 h-11 bg-dg-green hover:bg-dg-lime disabled:opacity-40 text-sm text-white transition-colors"
        >
          Licht an
        </button>
        <button
          onClick={() => void post({ action: "off" })}
          disabled={busy}
          className="flex-1 h-11 bg-dg-well text-dg-muted hover:text-white disabled:opacity-40 text-sm transition-colors"
        >
          Licht aus
        </button>
      </div>

      <div className="flex items-center gap-2 text-xs text-dg-muted">
        <span>Morgenroutine:</span>
        <select
          value={state?.morning ?? ""}
          onChange={(e) => void post({ morning: e.target.value })}
          className="h-9 bg-dg-well text-xs text-white outline-none px-2"
          aria-label="Licht bei Morgenroutine"
        >
          <option value="on">Licht an</option>
          <option value="off">Licht aus</option>
          <option value="">nichts</option>
        </select>
      </div>

      {state && state.pending > 0 && (
        <p className="text-[11px] text-dg-cyan">Wartet auf den Pi … ({state.pending} offen)</p>
      )}
      {state?.last && (
        <p className="text-[11px] text-dg-bevel">
          Zuletzt: {order ?? state.last.action} · {ago(state.last.done_at)}
          {ok === false ? " · der Pi meldet einen Fehler" : ""}
        </p>
      )}
      {state?.last?.result && ok === false && (
        <p className="text-[11px] text-red-300">{state.last.result.slice(0, 160)}</p>
      )}
      {err && <p className="text-[11px] text-red-300">{err}</p>}

      <p className="text-[11px] text-dg-bevel">
        Der Raspberry Pi bei dir schaltet die Lampe über Bluetooth; diese Karte legt nur den Befehl ab.
      </p>
    </section>
  );
}
