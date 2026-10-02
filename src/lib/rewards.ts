import { randomUUID } from "crypto";
import { createServiceClient } from "./supabase";
import {
  catalogue,
  clampToRoom,
  itemId,
  priceFor,
  slotById,
  SLOTS,
  tierOf,
  TIERS,
  TIER_MAX,
  type Slot,
} from "./reward-art";

// ── THE ECONOMY ─────────────────────────────────────────────────────────────────────────────────
//
// Coins are earned by achieving things that ALREADY EXIST in this app — a finished task, a recorded
// habit day, a completed milestone, a finished goal. Nothing new has to be tracked for this to work,
// and nothing can be earned by clicking around: the achievement tables are the only source.
//
// THE AMOUNTS ARE SIZED TO HIM, not guessed. Measured on 2026-10-02 (scripts/_probe-earnings.mjs):
// 163 tasks finished all-time and 42 in the last week; 151 habit days all-time and 41 in the last
// week; 7 milestones; 0 goals finished. That is ~1,450 coins a week at these rates, so the cheap end
// of the shop is a day or two of normal work and the gold end is the long game — which is the point
// of a ladder. If the numbers feel wrong in a week, they are one table, right here.
export type EarnKind = "task" | "habit_day" | "milestone" | "goal";

export interface EarnRule {
  kind: EarnKind;
  amount: number;
  label: string;
  source: string;
}

export const EARN: EarnRule[] = [
  { kind: "task", amount: 10, label: "TASK FINISHED", source: "any todo you tick off" },
  { kind: "habit_day", amount: 25, label: "HABIT DAY", source: "a day that counts toward a habit" },
  { kind: "milestone", amount: 100, label: "MILESTONE", source: "a step inside a goal, done" },
  { kind: "goal", amount: 500, label: "GOAL FINISHED", source: "a whole goal, completed" },
];

const amountFor = (kind: string): number => EARN.find((e) => e.kind === kind)?.amount ?? 0;

export interface LedgerRow {
  id: string;
  kind: string;
  source_ref: string;
  amount: number;
  note: string | null;
  created_at: string;
}

export interface AwardResult {
  /** Coins that were NEW this run. Re-running pays 0 — that is the whole safety property. */
  coins: number;
  byKind: Record<string, number>;
  /** How many achievements were found in total (most of them usually already paid). */
  scanned: number;
}

const LEDGER = "coin_ledger";
const OWNED = "reward_owned";
const DISPLAY = "reward_display";
const PLACEMENT = "reward_placement";

// ── Money in ────────────────────────────────────────────────────────────────────────────────────

/**
 * Pay for every achievement that has not been paid for yet, and return what that was worth.
 *
 * IDEMPOTENT BY CONSTRUCTION, not by checking: the rows go in with ON CONFLICT (kind, source_ref) DO
 * NOTHING, and only the rows that were actually inserted come back. So this can run on a cron, on
 * every tab open, twice in a row, or from two devices at once, and the same finished task can only
 * ever pay once. There is no "have I already awarded this?" query to get wrong.
 *
 * Nothing is ever clawed back: if he un-ticks a task, the coins stay. Coins are a record of what he
 * did, and rewriting history on a mis-tap would be worse than a small overpay — the ledger says
 * exactly where every coin came from, so the record is honest either way.
 */
export async function awardCoins(): Promise<AwardResult> {
  const db = createServiceClient();

  // Cap the scan: at a few hundred achievements this is nothing, and the cap only ever means "pay
  // the recent ones now, the rest on the next run" — never a double payment.
  const CAP = 5000;

  const [tasks, habitDays, milestones, goals] = await Promise.all([
    db.from("items").select("id,title").eq("type", "todo").eq("status", "done").limit(CAP),
    db.from("goal_evidence").select("id,goal_id,day,amount").limit(CAP),
    db.from("goal_milestones").select("id,title").eq("done", true).limit(CAP),
    db.from("goals").select("id,title").eq("status", "done").limit(CAP),
  ]);

  const rows: { kind: string; source_ref: string; amount: number; note: string | null }[] = [];
  const add = (kind: EarnKind, sourceRef: string, note: string) => {
    rows.push({ kind, source_ref: sourceRef, amount: amountFor(kind), note: note.slice(0, 200) });
  };

  for (const r of (tasks.data ?? []) as { id: string; title: string }[]) {
    add("task", r.id, `finished: ${r.title}`);
  }
  for (const r of (habitDays.data ?? []) as { id: string; day: string }[]) {
    add("habit_day", r.id, `habit day: ${r.day}`);
  }
  for (const r of (milestones.data ?? []) as { id: string; title: string }[]) {
    add("milestone", r.id, `milestone: ${r.title}`);
  }
  for (const r of (goals.data ?? []) as { id: string; title: string }[]) {
    add("goal", r.id, `goal done: ${r.title}`);
  }

  const byKind: Record<string, number> = {};
  let coins = 0;

  // In batches: one huge insert is a bigger request than it needs to be, and a failure in the middle
  // of fifty is easier to reason about than a failure in the middle of a thousand.
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    const { data, error } = await db
      .from(LEDGER)
      .upsert(batch, { onConflict: "kind,source_ref", ignoreDuplicates: true })
      .select("kind,amount");
    if (error) throw new Error(`could not pay for achievements: ${error.message}`);
    for (const row of (data ?? []) as { kind: string; amount: number }[]) {
      coins += row.amount;
      byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;
    }
  }

  return { coins, byKind, scanned: rows.length };
}

export async function balance(): Promise<number> {
  const db = createServiceClient();
  const { data, error } = await db.from(LEDGER).select("amount");
  if (error) throw new Error(error.message);
  return ((data ?? []) as { amount: number }[]).reduce((sum, r) => sum + r.amount, 0);
}

export async function ledgerTail(limit = 40): Promise<LedgerRow[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from(LEDGER)
    .select("id,kind,source_ref,amount,note,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as LedgerRow[];
}

/** What he is made of, per kind — the panel's "where the coins came from" table. */
export async function earningsByKind(): Promise<Record<string, { count: number; coins: number }>> {
  const db = createServiceClient();
  const { data, error } = await db.from(LEDGER).select("kind,amount");
  if (error) throw new Error(error.message);
  const out: Record<string, { count: number; coins: number }> = {};
  for (const row of (data ?? []) as { kind: string; amount: number }[]) {
    const entry = (out[row.kind] ??= { count: 0, coins: 0 });
    entry.count += 1;
    entry.coins += row.amount;
  }
  return out;
}

// ── What he owns ────────────────────────────────────────────────────────────────────────────────

export interface OwnedRow {
  item_id: string;
  copies: number;
  coins_spent: number;
}

export async function ownedAll(): Promise<Map<string, OwnedRow>> {
  const db = createServiceClient();
  const { data, error } = await db.from(OWNED).select("item_id,copies,coins_spent");
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as OwnedRow[]).map((r) => [r.item_id, r]));
}

export async function displayChoices(): Promise<Record<string, string>> {
  const db = createServiceClient();
  const { data, error } = await db.from(DISPLAY).select("slot,item_id");
  if (error) throw new Error(error.message);
  const out: Record<string, string> = {};
  for (const row of (data ?? []) as { slot: string; item_id: string }[]) out[row.slot] = row.item_id;
  return out;
}

export interface ShopItem {
  id: string;
  slot: string;
  slotLabel: string;
  tier: number;
  tierName: string;
  tierBlurb: string;
  /** What the NEXT one costs, given how many he has. Never trust a client with this. */
  price: number;
  copies: number;
  owned: boolean;
  /** The ladder is walked in order: the steel desk needs the wooden one first. */
  unlocked: boolean;
  affordable: boolean;
}

export interface ShopSlot {
  slot: string;
  label: string;
  /** The tier the room would show right now, or 0 when he owns nothing here. */
  shows: number;
  items: ShopItem[];
}

// ── Buying ──────────────────────────────────────────────────────────────────────────────────────

export interface BuyResult {
  ok: boolean;
  reason?: string;
  paid?: number;
  balance?: number;
  item?: ShopItem;
}

/**
 * Buy one of a thing. The price is computed HERE, from the catalogue and the number of copies he
 * owns — the client's idea of the price is never used, so a stale tab cannot buy at yesterday's
 * price, and neither can a hand-written request.
 *
 * Money first, then the goods, then a compensating refund if the goods fail: the ledger is the
 * truth, so a coin that left the balance without an item arriving is the one outcome that must not
 * be possible. A refund is another ledger row, not a deletion — the story stays readable.
 */
export async function buy(slotId: string, tier: number): Promise<BuyResult> {
  const slot = slotById(slotId);
  if (!slot) return { ok: false, reason: "there is no such thing" };
  if (!Number.isInteger(tier) || tier < 1 || tier > TIER_MAX) {
    return { ok: false, reason: "there is no such tier" };
  }

  const id = itemId(slotId, tier);
  const owned = await ownedAll();
  const mine = owned.get(id);

  // The ladder, enforced: nothing above the next rung.
  const highestHere = highestOwnedTier(owned, slotId);
  if (tier > highestHere + 1) {
    const need = tierOf(highestHere + 1).name;
    return {
      ok: false,
      reason: highestHere === 0 ? `buy the ${need} ${slot.label} first` : `buy the ${need} ${slot.label} first`,
    };
  }

  const copies = mine?.copies ?? 0;
  const price = priceFor(slot, tier, copies);
  const wallet = await balance();
  if (wallet < price) {
    return { ok: false, reason: `that costs ${price} and you have ${wallet}`, paid: 0, balance: wallet };
  }

  const db = createServiceClient();
  const purchaseId = randomUUID();
  const note = `bought: ${tierOf(tier).name} ${slot.label}`;
  const { error: spendError } = await db
    .from(LEDGER)
    .insert({ kind: "spend", source_ref: purchaseId, amount: -price, note });
  if (spendError) throw new Error(`could not record the purchase: ${spendError.message}`);

  const { error: ownError } = await db.from(OWNED).upsert({
    item_id: id,
    copies: copies + 1,
    coins_spent: (mine?.coins_spent ?? 0) + price,
    first_bought_at: mine ? undefined : new Date().toISOString(),
    last_bought_at: new Date().toISOString(),
  });

  if (ownError) {
    // Put the coins back, audibly. A silent refund and a silent loss are equally bad.
    await db.from(LEDGER).insert({
      kind: "spend",
      source_ref: `refund:${purchaseId}`,
      amount: price,
      note: `refunded: ${note} (the item could not be stored)`,
    });
    throw new Error(`the purchase was refunded: ${ownError.message}`);
  }

  return { ok: true, paid: price, balance: wallet - price };
}

function highestOwnedTier(owned: Map<string, OwnedRow>, slotId: string): number {
  let highest = 0;
  for (let tier = 1; tier <= TIER_MAX; tier++) {
    if (owned.has(itemId(slotId, tier))) highest = tier;
  }
  return highest;
}

/**
 * Put a specific one of his own things in the room — which is how the wooden desk comes back after he
 * has bought the gold one. Refuses anything he does not own: the display table is not a shortcut to
 * owning things.
 */
export async function chooseDisplay(slotId: string, item: string): Promise<{ ok: boolean; reason?: string }> {
  const slot = slotById(slotId);
  if (!slot) return { ok: false, reason: "there is no such slot" };
  const parsed = parseItemId(item);
  if (!parsed || parsed.slot !== slotId) return { ok: false, reason: "that does not belong in that slot" };
  const owned = await ownedAll();
  if (!owned.has(item)) return { ok: false, reason: "you do not own that" };
  const db = createServiceClient();
  const { error } = await db
    .from(DISPLAY)
    .upsert({ slot: slotId, item_id: item, updated_at: new Date().toISOString() });
  if (error) return { ok: false, reason: error.message };
  return { ok: true };
}

export function parseItemId(id: string): { slot: string; tier: number } | null {
  const m = /^(.*)_t(\d+)$/.exec(id);
  if (!m) return null;
  const slot = slotById(m[1]);
  const tier = Number(m[2]);
  if (!slot || !Number.isInteger(tier) || tier < 1 || tier > TIER_MAX) return null;
  return { slot: m[1], tier };
}

// ── The room ────────────────────────────────────────────────────────────────────────────────────

export interface RoomPiece {
  slot: Slot;
  tier: number;
  itemId: string;
  /** Where it actually stands: his own arrangement if he moved it, otherwise the designed spot. */
  x: number;
  y: number;
}

export type Placements = Record<string, { x: number; y: number }>;

/** Everything he has ever dragged, so the room can render his arrangement instead of the default one. */
export async function placements(): Promise<Placements> {
  const db = createServiceClient();
  const { data, error } = await db.from(PLACEMENT).select("slot,x,y");
  if (error) return {}; // a missing table is not worth blanking the room over
  const out: Placements = {};
  for (const row of (data ?? []) as { slot: string; x: number; y: number }[]) {
    out[row.slot] = { x: row.x, y: row.y };
  }
  return out;
}

/** Remember where he put something. Surfaces (wall, floor) are not movable — they ARE the room. */
export async function placeItem(slotId: string, x: number, y: number): Promise<{ ok: boolean; reason?: string; at?: { x: number; y: number } }> {
  const slot = slotById(slotId);
  if (!slot) return { ok: false, reason: "there is no such slot" };
  if (slot.surface) return { ok: false, reason: "the wall and the floor are the room itself" };
  const at = clampToRoom(slot, x, y);
  const db = createServiceClient();
  const { error } = await db
    .from(PLACEMENT)
    .upsert({ slot: slotId, x: at.x, y: at.y, updated_at: new Date().toISOString() });
  if (error) return { ok: false, reason: error.message };
  return { ok: true, at };
}

/** The highest thing he owns in each slot, unless he has said which one he wants. */
export function roomFrom(
  owned: Map<string, OwnedRow>,
  choices: Record<string, string>,
  placed: Placements = {}
): RoomPiece[] {
  const out: RoomPiece[] = [];
  for (const slot of SLOTS) {
    const chosen = choices[slot.id];
    let tier = 0;
    let id = "";
    if (chosen && owned.has(chosen)) {
      const parsed = parseItemId(chosen);
      if (parsed) {
        tier = parsed.tier;
        id = chosen;
      }
    }
    if (tier === 0) {
      tier = highestOwnedTier(owned, slot.id);
      if (tier > 0) id = itemId(slot.id, tier);
    }
    if (tier === 0) continue;
    const at = placed[slot.id] ?? { x: slot.x, y: slot.y };
    out.push({ slot, tier, itemId: id, x: at.x, y: at.y });
  }
  return out;
}

// ── One payload for the panel ───────────────────────────────────────────────────────────────────

export interface RewardsState {
  balance: number;
  earned: number;
  spent: number;
  byKind: Record<string, { count: number; coins: number }>;
  ledger: LedgerRow[];
  room: RoomPiece[];
  shop: ShopSlot[];
  /** How many things he owns in total, so the panel can say "3 of 72" instead of nothing. */
  ownedCount: number;
  /** Just paid, this request: the panel shows it so opening the tab feels like collecting. */
  justPaid: AwardResult;
}

export async function rewardsState(opts: { award?: boolean } = {}): Promise<RewardsState> {
  const justPaid = opts.award === false ? { coins: 0, byKind: {}, scanned: 0 } : await awardCoins();
  const [wallet, owned, choices, placed, byKind, ledger] = await Promise.all([
    balance(),
    ownedAll(),
    displayChoices(),
    placements(),
    earningsByKind(),
    ledgerTail(40),
  ]);

  const showTier: Record<string, number> = {};
  for (const slot of SLOTS) showTier[slot.id] = highestOwnedTier(owned, slot.id);

  const shop: ShopSlot[] = SLOTS.map((slot) => ({
    slot: slot.id,
    label: slot.label,
    shows: showTier[slot.id],
    items: catalogue()
      .filter((c) => c.slot === slot.id)
      .map((c) => {
        const mine = owned.get(c.id);
        const copies = mine?.copies ?? 0;
        const price = priceFor(slot, c.tier, copies);
        return {
          id: c.id,
          slot: slot.id,
          slotLabel: slot.label,
          tier: c.tier,
          tierName: tierOf(c.tier).name,
          tierBlurb: tierOf(c.tier).blurb,
          price,
          copies,
          owned: copies > 0,
          unlocked: c.tier <= showTier[slot.id] + 1,
          affordable: wallet >= price,
        };
      }),
  }));

  const earned = Object.entries(byKind)
    .filter(([kind]) => kind !== "spend")
    .reduce((sum, [, v]) => sum + v.coins, 0);
  const spentTotal = byKind["spend"]?.coins ?? 0;

  return {
    balance: wallet,
    earned,
    spent: spentTotal,
    byKind,
    ledger,
    room: roomFrom(owned, choices, placed),
    shop,
    justPaid,
    /** How many things he owns in total, so the panel can say "you own 3 of 72" instead of nothing. */
    ownedCount: owned.size,
  };
}

/** Exposed for the test and the panel's legend: the six materials, cheapest first. */
export const MATERIALS = TIERS.map((t) => ({ level: t.level, name: t.name, blurb: t.blurb }));
