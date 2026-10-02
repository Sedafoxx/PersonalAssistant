"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Coin, Room, Sprite } from "./Room";
// TYPE-ONLY import on purpose: a value import would drag the server module (and node:crypto) into
// the browser bundle. The shapes are all this component needs.
import type { RewardsState, ShopItem, ShopSlot } from "@/lib/rewards";

// THE REWARDS TAB.
//
// REBUILT 2026-10-02, because the first version was unusable and he said so plainly: "the buying
// mechanic is so messy and cluncky right now. like i want icons and when i click them it should ask
// me whether i want to upgrade or sth. currently you just have like 400 buttons, this is so stupidly
// unhandy". It listed all 72 catalogue items with three buttons each — a wall of rows for a game
// about a room.
//
// Now: the room on top, a strip of what is actually in it, and the shop as a GRID OF ICONS — one tile
// per place in the room. Tapping a tile opens a single dialog for that slot: the ladder, the price of
// the next step, and one button. Nothing else.
//
// The arrange mode is here rather than hidden: "i wanna be able to rearrange it".

const MATERIAL_COLOUR: Record<number, string> = {
  1: "#a9743f",
  2: "#8b5a2b",
  3: "#8d8d99",
  4: "#29c5f6",
  5: "#e8e8ef",
  6: "#ffc21f",
};

const money = (n: number) => n.toLocaleString("en-US");

export function RewardsPanel() {
  const [state, setState] = useState<RewardsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [collected, setCollected] = useState(0);
  const [openSlot, setOpenSlot] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [showEconomy, setShowEconomy] = useState(false);

  const load = useCallback(async (award: boolean) => {
    try {
      const res = await fetch(`/api/rewards${award ? "" : "?award=false"}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`the shop did not answer (${res.status})`);
      const data = (await res.json()) as RewardsState;
      setState(data);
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
    async (body: Record<string, unknown>, key: string, ok: (r: { paid?: number }) => string): Promise<boolean> => {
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
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "that did not work");
        return false;
      } finally {
        setBusy(null);
      }
    },
    [load]
  );

  const placed = useMemo(() => new Set((state?.room ?? []).map((p) => p.slot.id)), [state]);
  const openShop: ShopSlot | null = useMemo(
    () => state?.shop.find((s) => s.slot === openSlot) ?? null,
    [state, openSlot]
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
        <div className="dg-well px-3 py-2 text-[12px] text-dg-red-hi">{error ?? "the room could not be loaded"}</div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-3 py-3 pb-16">
      <div className="mx-auto max-w-xl space-y-3">
        {/* ── THE ROOM ─────────────────────────────────────────────────────── */}
        <section className="dg-panel p-3">
          <div className="dg-bar mb-2 flex items-center justify-between px-3 py-2">
            <span className="dg-title dg-outline text-[10px] text-white">My Room</span>
            <span className="flex items-center gap-1.5 text-[12px] text-dg-gold">
              <Coin />
              {money(state.balance)}
            </span>
          </div>

          <div className="dg-well p-1.5">
            <Room
              room={state.room}
              editable={editing}
              onMove={(slot, x, y) =>
                void act(
                  { action: "place", slot, x, y },
                  `place-${slot}`,
                  () => "" // a nudge is not worth a banner
                )
              }
            />
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {state.room.length === 0 ? (
              <p className="text-[11px] text-dg-bevel">
                Nothing in here yet. Pick a spot below — the WALL and the FLOOR change the whole room.
              </p>
            ) : (
              <p className="text-[11px] text-dg-bevel">
                {state.room.length} thing{state.room.length === 1 ? "" : "s"} in your room.
              </p>
            )}
            <button
              onClick={() => {
                setEditing((e) => !e);
                setNote(null);
              }}
              className={`dg-btn px-2.5 py-2 text-[9px] ${editing ? "dg-btn-lime" : "dg-btn-quiet"}`}
            >
              {editing ? "Done arranging" : "Arrange"}
            </button>
          </div>

          {editing && (
            <p className="dg-well mt-2 px-3 py-2 text-[11px] text-dg-cyan">
              Drag the things to move them. The wall and the floor are the room itself. You have to own
              something here before you can place it.
            </p>
          )}

          {collected > 0 && (
            <div className="dg-well mt-2 flex items-center justify-between px-3 py-2">
              <span className="text-[12px] text-dg-lime">+{money(collected)} coins — your work paid out</span>
              <button onClick={() => setCollected(0)} className="text-[11px] text-dg-bevel hover:text-white">
                ok
              </button>
            </div>
          )}

          {note && <div className="dg-well mt-2 px-3 py-2 text-[12px] text-dg-lime">{note}</div>}
          {error && <div className="dg-well mt-2 px-3 py-2 text-[12px] text-dg-red-hi">{error}</div>}
        </section>

        {/* ── THE SHOP, AS ICONS ───────────────────────────────────────────── */}
        <section className="dg-panel p-3">
          <div className="dg-bar mb-3 flex items-center justify-between px-3 py-2">
            <span className="dg-title dg-outline text-[10px] text-white">The Shop</span>
            <span className="text-[10px] text-dg-muted">
              {state.ownedCount} of {state.shop.length * 6} things
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {state.shop.map((slot) => {
              const shown = slot.shows > 0 ? slot.items[slot.shows - 1] : null;
              const next = slot.items.find((i) => !i.owned && i.unlocked) ?? null;
              return (
                <button
                  key={slot.slot}
                  onClick={() => setOpenSlot(slot.slot)}
                  className="dg-well flex flex-col items-center gap-1 px-1.5 py-2 text-center hover:bg-dg-panel-hi"
                >
                  <span className="flex h-10 w-full items-center justify-center p-0.5">
                    {shown ? (
                      <Sprite slotId={slot.slot} tier={shown.tier} />
                    ) : (
                      // An EMPTY spot, drawn as a dim dotted frame — he can see there is a place for it.
                      <span className="block h-8 w-8 border-2 border-dashed border-dg-bevel-dark" />
                    )}
                  </span>
                  <span className="dg-label text-[8px] text-dg-muted">{slot.label}</span>
                  <span className="text-[8px] leading-tight" style={{ color: shown ? MATERIAL_COLOUR[shown.tier] : "#4a4a55" }}>
                    {shown ? shown.tierName : "EMPTY"}
                  </span>
                  {next && (
                    <span className="flex items-center gap-1 text-[8px] text-dg-gold">
                      <Coin className="h-2.5 w-2.5" />
                      {money(next.price)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <p className="mt-3 text-[11px] leading-5 text-dg-bevel">
            Tap a spot to buy the next one up. Each material costs three times the last, and a second
            copy of the same thing costs double.
          </p>
        </section>

        {/* ── THE WALLET, FOLDED AWAY ──────────────────────────────────────── */}
        <section className="dg-panel p-3">
          <button
            onClick={() => setShowEconomy((v) => !v)}
            className="dg-bar flex w-full items-center justify-between px-3 py-2"
          >
            <span className="dg-title dg-outline text-[10px] text-white">Where coins come from</span>
            <span className="text-[10px] text-dg-muted">
              +{money(state.earned)} / −{money(state.spent)}
            </span>
          </button>

          {showEconomy && (
            <div className="mt-3 space-y-3">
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
                      <span className="truncate text-dg-bevel">{rule.source}</span>
                      <span className="ml-auto whitespace-nowrap text-dg-muted">
                        {got.count}× = {money(got.coins)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <ul className="space-y-1">
                {state.ledger.map((row) => (
                  <li key={row.id} className="flex items-baseline gap-2 text-[11px]">
                    <span className={`w-14 shrink-0 text-right ${row.amount > 0 ? "text-dg-lime" : "text-dg-red-hi"}`}>
                      {row.amount > 0 ? "+" : ""}
                      {money(row.amount)}
                    </span>
                    <span className="truncate text-dg-muted">{row.note ?? row.kind}</span>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] leading-5 text-dg-bevel">
                Coins are earned once and stay earned. Every coin is a row with a source, so the number
                can always be checked.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* ── ONE SLOT, ONE DIALOG ───────────────────────────────────────────── */}
      {openShop && (
        <SlotDialog
          slot={openShop}
          placed={placed.has(openShop.slot)}
          busy={busy}
          onClose={() => setOpenSlot(null)}
          onBuy={(item) =>
            void act({ action: "buy", slot: item.slot, tier: item.tier }, item.id, (r) =>
              `${item.tierName} ${item.slotLabel} for ${money(r.paid ?? item.price)} — it is in the room`
            ).then((okBuy) => okBuy && setOpenSlot(null))
          }
          onUse={(item) =>
            void act({ action: "display", slot: item.slot, item: item.id }, item.id, () =>
              `${item.tierName} ${item.slotLabel} is in the room`
            )
          }
        />
      )}
    </div>
  );
}

/**
 * One place in the room, and the ladder of materials for it. The whole point of the rebuild: he picks
 * a SPOT and the app tells him the one next step and what it costs, instead of offering 72 rows.
 */
function SlotDialog({
  slot,
  placed,
  busy,
  onClose,
  onBuy,
  onUse,
}: {
  slot: ShopSlot;
  placed: boolean;
  busy: string | null;
  onClose: () => void;
  onBuy: (item: ShopItem) => void;
  onUse: (item: ShopItem) => void;
}) {
  const owned = slot.items.filter((i) => i.owned);
  const best = owned.length ? owned[owned.length - 1] : null;
  const next = slot.items.find((i) => !i.owned && i.unlocked) ?? null;
  const locked = !next && (!best || best.tier < slot.items.length);
  // What the room is ACTUALLY showing, which is not always the best thing he owns — he can pin a
  // cheaper one, and nothing used to say so.
  const shown = slot.shows > 0 ? slot.items[slot.shows - 1] : null;
  const showingCheaper = !!shown && !!best && shown.id !== best.id;

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-3 sm:items-center" onClick={onClose}>
      <div className="dg-panel w-full max-w-md p-3" onClick={(e) => e.stopPropagation()}>
        <div className="dg-bar mb-3 flex items-center justify-between px-3 py-2">
          <span className="dg-title dg-outline text-[10px] text-white">{slot.label}</span>
          <button onClick={onClose} className="text-[11px] text-dg-muted hover:text-white">
            close
          </button>
        </div>

        <div className="dg-well mb-3 flex items-center gap-3 p-3">
          <span className="flex h-14 w-20 shrink-0 items-center justify-center">
            {best ? <Sprite slotId={slot.slot} tier={best.tier} /> : <span className="block h-10 w-10 border-2 border-dashed border-dg-bevel-dark" />}
          </span>
          <div className="min-w-0">
            <p className="text-[12px] text-white">
              {best ? `${best.tierName} ${slot.label}` : "Nothing here yet"}
            </p>
            <p className="text-[11px] text-dg-bevel">
              {best ? (placed ? "in your room" : "owned — not placed") : "this spot is empty"}
            </p>
          </div>
        </div>

        {/* The ladder: every material he may reach, with its price. */}
        <div className="mb-3 grid grid-cols-6 gap-1.5">
          {slot.items.map((item) => (
            <div
              key={item.id}
              className={`dg-well flex flex-col items-center gap-0.5 px-1 py-1.5 ${item.owned ? "" : "opacity-70"}`}
              title={`${item.tierName} — ${money(item.price)}`}
            >
              <span className="flex h-8 w-full items-center justify-center">
                <Sprite slotId={slot.slot} tier={item.tier} />
              </span>
              <span className="text-[7px] leading-tight" style={{ color: MATERIAL_COLOUR[item.tier] }}>
                {item.tierName}
              </span>
              <span className="text-[7px] text-dg-gold">{money(item.price)}</span>
              {item.owned && <span className="text-[7px] text-dg-lime">OWNED</span>}
            </div>
          ))}
        </div>

        {/* ONE action, and it is the honest one. */}
        {next ? (
          <button
            onClick={() => onBuy(next)}
            disabled={busy === next.id || !next.affordable}
            className={`dg-btn w-full px-3 py-4 text-[11px] ${next.affordable ? "dg-btn-lime" : ""}`}
          >
            {busy === next.id
              ? "…"
              : !next.affordable
                ? `${next.tierName} COSTS ${money(next.price)} — NOT ENOUGH YET`
                : `${best ? "Upgrade to" : "Buy"} ${next.tierName} · ${money(next.price)}`}
          </button>
        ) : (
          <div className="dg-well px-3 py-2 text-[11px] text-dg-gold">
            {locked
              ? "Buy the one below this first."
              : `The ${slot.label} is GOLD. There is nothing above it.`}
          </div>
        )}

        {/* THE PINNED-CHEAPER CASE, said out loud with the one tap that fixes it. This is exactly how he
            ended up seeing CARDBOARD while owning WOOD and asking where his stuff had gone: he pinned the
            cheap one, and nothing on screen mentioned it. */}
        {showingCheaper && best && (
          <div className="dg-well mt-2 flex flex-wrap items-center gap-2 px-3 py-2">
            <span className="text-[11px] text-dg-gold">
              Showing the {shown?.tierName} one, not the best you own.
            </span>
            <button
              onClick={() => onUse(best)}
              disabled={busy === best.id}
              className="dg-btn dg-btn-lime ml-auto px-2.5 py-2 text-[9px]"
            >
              Put the {best.tierName} back
            </button>
          </div>
        )}

        {/* Put a cheaper one back, deliberately — this used to be a button on every row, which is how he
            ended up wearing cardboard while owning wood. */}
        {owned.length > 1 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] text-dg-bevel">or put back:</span>
            {owned
              .filter((i) => i.id !== best?.id)
              .map((item) => (
                <button
                  key={item.id}
                  onClick={() => onUse(item)}
                  disabled={busy === item.id}
                  className="dg-btn dg-btn-quiet px-2 py-1.5 text-[9px]"
                >
                  {item.tierName}
                </button>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
