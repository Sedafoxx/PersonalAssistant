"use client";

import { useCallback, useEffect, useState } from "react";
import { Coin, Room, Sprite } from "./Room";
// TYPE-ONLY import on purpose: a value import would drag the server module (and node:crypto) into
// the browser bundle. The shapes are all this component needs.
import type { RewardsState, ShopItem } from "@/lib/rewards";

// THE REWARDS TAB — the room, the wallet, and the shop.
//
// The economy is explained ON the screen, not hidden: what pays and how much, what he has earned
// from each kind of achievement, and every coin that has come in or gone out. A game's shop can get
// away with magic numbers; this one is spending a record of his actual work, so the maths is visible
// for the same reason the tool log is visible.

const MATERIAL_COLOUR: Record<number, string> = {
  1: "#a9743f",
  2: "#8b5a2b",
  3: "#8d8d99",
  4: "#29c5f6",
  5: "#e8e8ef",
  6: "#ffc21f",
};

function money(n: number): string {
  return n.toLocaleString("en-US");
}

export function RewardsPanel() {
  const [state, setState] = useState<RewardsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [collected, setCollected] = useState<number>(0);

  const load = useCallback(async (award: boolean) => {
    try {
      const res = await fetch(`/api/rewards${award ? "" : "?award=false"}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`the shop did not answer (${res.status})`);
      const data = (await res.json()) as RewardsState;
      setState(data);
      // Tell him when his work just paid, because that is the whole loop: do a thing, get coins.
      if (award && data.justPaid?.coins > 0) setCollected(data.justPaid.coins);
    } catch (err) {
      setError(err instanceof Error ? err.message : "something went wrong");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const act = useCallback(
    async (body: Record<string, unknown>, key: string, ok: (r: { paid?: number; label?: string }) => string) => {
      setBusy(key);
      setError(null);
      setNote(null);
      try {
        const res = await fetch("/api/rewards", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = (await res.json()) as { ok?: boolean; reason?: string; paid?: number };
        if (!res.ok || data.ok === false) throw new Error(data.reason ?? "that did not work");
        setNote(ok(data));
        await load(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : "that did not work");
      } finally {
        setBusy(null);
      }
    },
    [load]
  );

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <span className="dg-title text-[10px] text-dg-bevel">LOADING THE ROOM…</span>
      </div>
    );
  }

  if (!state) {
    return (
      <div className="p-4">
        <div className="dg-well px-3 py-2 text-[12px] text-dg-red-hi">
          {error ?? "the room could not be loaded"}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-3 py-3 pb-16">
      <div className="mx-auto max-w-xl space-y-3">
        {/* ── THE ROOM ─────────────────────────────────────────────────────── */}
        <section className="dg-panel p-3">
          <div className="dg-bar mb-3 flex items-center justify-between px-3 py-2">
            <span className="dg-title dg-outline text-[10px] text-white">My Room</span>
            <span className="flex items-center gap-1.5 text-[12px] text-dg-gold">
              <Coin />
              {money(state.balance)}
            </span>
          </div>

          <div className="dg-well p-1.5">
            <Room room={state.room} />
          </div>

          {collected > 0 && (
            <div className="dg-well mt-2 flex items-center justify-between px-3 py-2">
              <span className="text-[12px] text-dg-lime">
                +{money(collected)} coins — your work paid out
              </span>
              <button onClick={() => setCollected(0)} className="text-[11px] text-dg-bevel hover:text-white">
                ok
              </button>
            </div>
          )}

          <p className="mt-2 text-[11px] leading-5 text-dg-bevel">
            Buy the next thing up and it takes the place of the old one. Buy the same thing twice and
            the second one costs double.
          </p>
        </section>

        {/* ── THE WALLET, AND WHERE IT CAME FROM ────────────────────────────── */}
        <section className="dg-panel p-3">
          <div className="dg-bar mb-3 px-3 py-2">
            <span className="dg-title dg-outline text-[10px] text-white">Where coins come from</span>
          </div>

          <div className="mb-3 grid grid-cols-3 gap-2">
            <div className="dg-well px-2 py-2 text-center">
              <div className="dg-label text-[9px] text-dg-bevel">BALANCE</div>
              <div className="text-[14px] text-dg-gold">{money(state.balance)}</div>
            </div>
            <div className="dg-well px-2 py-2 text-center">
              <div className="dg-label text-[9px] text-dg-bevel">EARNED</div>
              <div className="text-[14px] text-dg-lime">{money(state.earned)}</div>
            </div>
            <div className="dg-well px-2 py-2 text-center">
              <div className="dg-label text-[9px] text-dg-bevel">SPENT</div>
              <div className="text-[14px] text-dg-red-hi">{money(state.spent)}</div>
            </div>
          </div>

          <ul className="space-y-1.5">
            {[
              { kind: "task", label: "TASK FINISHED", amount: 10, source: "any todo you tick off" },
              { kind: "habit_day", label: "HABIT DAY", amount: 25, source: "a day that counts toward a habit" },
              { kind: "milestone", label: "MILESTONE", amount: 100, source: "a step inside a goal, done" },
              { kind: "goal", label: "GOAL FINISHED", amount: 500, source: "a whole goal, completed" },
            ].map((rule) => {
              const got = state.byKind[rule.kind] ?? { count: 0, coins: 0 };
              return (
                <li key={rule.kind} className="flex items-center gap-2 text-[12px]">
                  <span className="dg-chip px-1.5 py-0.5 text-[10px] text-dg-lime">+{rule.amount}</span>
                  <span className="text-white">{rule.label}</span>
                  <span className="text-dg-bevel">{rule.source}</span>
                  <span className="ml-auto whitespace-nowrap text-dg-muted">
                    {got.count}× = {money(got.coins)}
                  </span>
                </li>
              );
            })}
          </ul>

          <p className="mt-2 text-[11px] leading-5 text-dg-bevel">
            Coins are earned once and stay earned — even if you later un-tick something. Every coin is a
            row with a source, so the number can always be checked.
          </p>
        </section>

        {note && (
          <div className="dg-well px-3 py-2 text-[12px] text-dg-lime">{note}</div>
        )}
        {error && <div className="dg-well px-3 py-2 text-[12px] text-dg-red-hi">{error}</div>}

        {/* ── THE SHOP ─────────────────────────────────────────────────────── */}
        {state.shop.map((slot) => (
          <section key={slot.slot} className="dg-panel p-3">
            <div className="dg-bar mb-3 flex items-center justify-between px-3 py-2">
              <span className="dg-title dg-outline text-[10px] text-white">{slot.label}</span>
              <span className="text-[10px] text-dg-muted">
                {slot.shows > 0 ? `SHOWING ${slot.items[slot.shows - 1].tierName}` : "EMPTY"}
              </span>
            </div>

            <div className="space-y-1.5">
              {slot.items.map((item) => (
                <ShopRow
                  key={item.id}
                  item={item}
                  needs={item.tier > 1 ? slot.items[item.tier - 2].tierName : null}
                  busy={busy === item.id}
                  onBuy={() =>
                    act({ action: "buy", slot: item.slot, tier: item.tier }, item.id, (r) =>
                      `bought ${item.tierName} ${item.slotLabel} for ${money(r.paid ?? item.price)}`
                    )
                  }
                  onShow={() =>
                    act({ action: "display", slot: item.slot, item: item.id }, item.id, () =>
                      `${item.tierName} ${item.slotLabel} is back in the room`
                    )
                  }
                />
              ))}
            </div>
          </section>
        ))}

        {/* ── THE LEDGER ───────────────────────────────────────────────────── */}
        <section className="dg-panel p-3">
          <div className="dg-bar mb-3 px-3 py-2">
            <span className="dg-title dg-outline text-[10px] text-white">The ledger</span>
          </div>
          <ul className="space-y-1">
            {state.ledger.map((row) => (
              <li key={row.id} className="flex items-baseline gap-2 text-[11px]">
                <span
                  className={`w-14 shrink-0 text-right ${
                    row.amount > 0 ? "text-dg-lime" : "text-dg-red-hi"
                  }`}
                >
                  {row.amount > 0 ? "+" : ""}
                  {money(row.amount)}
                </span>
                <span className="truncate text-dg-muted">{row.note ?? row.kind}</span>
                <span className="ml-auto shrink-0 text-dg-bevel-dark">
                  {row.created_at.slice(0, 16).replace("T", " ")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

/** One rung of a ladder: what it is, what it costs, and the one thing you can do about it. */
function ShopRow({
  item,
  needs,
  busy,
  onBuy,
  onShow,
}: {
  item: ShopItem;
  /** The material below this rung, so the hint names what he actually has to buy first. */
  needs: string | null;
  busy: boolean;
  onBuy: () => void;
  onShow: () => void;
}) {
  const colour = MATERIAL_COLOUR[item.tier] ?? "#8d8d99";

  return (
    <div className="dg-well flex items-center gap-2 px-2 py-1.5">
      {/* The thing itself, in this material. */}
      <div className="h-9 w-12 shrink-0 p-0.5">
        <Sprite slotId={item.slot} tier={item.tier} />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="text-[12px]" style={{ color: colour }}>
            {item.tierName}
          </span>
          {item.copies > 1 && (
            <span className="dg-chip px-1 py-0.5 text-[9px] text-dg-muted">×{item.copies}</span>
          )}
        </div>
        <div className="truncate text-[10px] text-dg-bevel-dark">
          {item.owned ? "in your collection" : item.tierBlurb}
        </div>
      </div>

      <div className="shrink-0 text-right">
        <div className="flex items-center justify-end gap-1 text-[11px] text-dg-gold">
          <Coin className="h-3 w-3" />
          {money(item.price)}
        </div>
        {!item.unlocked && needs && (
          <div className="text-[9px] text-dg-bevel-dark">NEEDS THE {needs} ONE FIRST</div>
        )}
      </div>

      <div className="flex shrink-0 gap-1">
        {item.unlocked ? (
          <button
            onClick={onBuy}
            disabled={busy || !item.affordable}
            className={`dg-btn px-2 py-2 text-[9px] ${item.affordable ? "dg-btn-lime" : ""}`}
          >
            {busy ? "…" : item.affordable ? (item.owned ? "BUY +1" : "BUY") : "TOO DEAR"}
          </button>
        ) : (
          <span className="dg-btn dg-btn-quiet px-2 py-2 text-[9px]">LOCKED</span>
        )}
        {item.owned && (
          <button onClick={onShow} disabled={busy} className="dg-btn dg-btn-quiet px-2 py-2 text-[9px]">
            SHOW
          </button>
        )}
      </div>
    </div>
  );
}
