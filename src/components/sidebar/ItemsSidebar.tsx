"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { type Item, type ItemType } from "@/lib/db";
import { ItemCard, type ItemEdit } from "./ItemCard";
import { ItemDetail } from "./ItemDetail";

type Filter = "all" | ItemType;
type SortKey = "created_at" | "priority" | "due_date";

// "Ideas" was a fourth button here until 2026-10-03. He asked for the two to be one thing ("merge
// notes and ideas into just notes. i dont need to distinguish those 2"), and a filter button IS the
// distinction made visible — so it goes, rather than becoming a second way to ask for the same rows.
const FILTERS: { label: string; value: Filter }[] = [
  { label: "All", value: "all" },
  { label: "Todos", value: "todo" },
  { label: "Notes", value: "note" },
];

type XpView = { level: number; totalXp: number; xpIntoLevel: number; xpForNextLevel: number };

export function ItemsSidebar({
  refreshKey,
  onItemsChange,
}: {
  refreshKey: number;
  /**
   * Tell the other views an item changed. The reverse direction (Today → this list) is
   * handled by `refreshKey`; this is the list → Today half of the "one checkmark" fix.
   */
  onItemsChange: () => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<SortKey>("created_at");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [searchTimeout, setSearchTimeout] = useState<ReturnType<typeof setTimeout> | null>(null);
  const [detail, setDetail] = useState<Item | null>(null);
  const [autoEditId, setAutoEditId] = useState<string | null>(null);
  const [xp, setXp] = useState<XpView | null>(null);
  const [reward, setReward] = useState<{ amount: number; levelUp: boolean } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch("/api/stats");
      const data = await res.json();
      if (typeof data.level === "number") setXp(data);
    } catch {
      // non-essential
    }
  }, []);

  // Keep the open detail panel in sync if the underlying item changes.
  const detailItem = detail ? items.find((i) => i.id === detail.id) ?? detail : null;

  const fetchItems = useCallback(
    async (q?: string) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (filter !== "all") params.set("type", filter);
        params.set("sort_by", sort);
        if (q) params.set("q", q);
        const res = await fetch(`/api/items?${params}`);
        const data = await res.json();
        setItems(Array.isArray(data) ? data : []);
      } finally {
        setLoading(false);
      }
    },
    [filter, sort]
  );

  // BUMPS OF refreshKey THAT THIS PANEL CAUSED ITSELF (2026-10-03). Its own changes are now applied in
  // place, so a bump it made must not come back as a second full fetch — that double reload replaced the
  // whole list under his finger when he crossed a todo out, which is what "the view resets" was. A bump
  // from ANOTHER view (Today, the chat) still refetches, and that half has to keep working.
  const ownBumps = useRef(0);

  useEffect(() => {
    if (ownBumps.current > 0) {
      ownBumps.current -= 1;
      // The XP bar still has to move when a todo is completed, so stats are fetched even on our own bump.
      fetchStats();
      return;
    }
    if (search) {
      if (searchTimeout) clearTimeout(searchTimeout);
      const t = setTimeout(() => fetchItems(search), 300);
      setSearchTimeout(t);
    } else {
      fetchItems();
    }
    fetchStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, sort, search, refreshKey]);

  // Open the list at the top instead of inheriting a restored scroll position.
  useEffect(() => {
    const raf = requestAnimationFrame(() => listRef.current?.scrollTo({ top: 0 }));
    return () => cancelAnimationFrame(raf);
  }, []);

  async function handleToggleDone(id: string, done: boolean) {
    const prevLevel = xp?.level ?? 1;
    // IN PLACE, NOT A RELOAD. Ticking a box used to call fetchItems() AND bump refreshKey (which fetched
    // again), so every tap replaced the array — order, scroll and filter came back from the server, which
    // is exactly the reset he reported. One row changes, so one row is swapped.
    setItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, status: done ? "done" : "active" } : i))
    );

    const res = await fetch(`/api/items/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: done ? "done" : "active" }),
    });

    if (!res.ok) {
      // Put it back rather than leaving a checkbox that lies about what was stored. There is no error
      // surface in this panel yet, so the revert IS the message — the box springs back and he can retry.
      setItems((prev) =>
        prev.map((i) => (i.id === id ? { ...i, status: done ? "active" : "done" } : i))
      );
      return;
    }

    // Reward feedback: server returns xpGained on the active->done transition.
    try {
      const updated = await res.json();
      const gained = updated?.xpGained ?? 0;
      if (done && gained > 0) {
        const fresh = await fetch("/api/stats").then((r) => r.json());
        const leveledUp = typeof fresh.level === "number" && fresh.level > prevLevel;
        if (typeof fresh.level === "number") setXp(fresh);
        setReward({ amount: gained, levelUp: leveledUp });
        setTimeout(() => setReward(null), leveledUp ? 3200 : 1800);
      } else {
        fetchStats();
      }
    } catch {
      fetchStats();
    }
    // The other views still have to hear about it; the bump is marked as ours so it does not fetch back.
    ownBumps.current += 1;
    onItemsChange();
  }

  // Same rule as the tick: one row changed, so one row changes. A delete removes its own row, a save
  // swaps its own row in place — no list reload, so scroll position and order survive the action.
  async function handleDelete(id: string) {
    const res = await fetch(`/api/items/${id}`, { method: "DELETE" });
    if (!res.ok) return; // nothing was deleted; the list still tells the truth
    setItems((prev) => prev.filter((i) => i.id !== id));
    ownBumps.current += 1;
    onItemsChange();
  }

  async function handleSave(id: string, patch: ItemEdit) {
    const res = await fetch(`/api/items/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return;
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    ownBumps.current += 1;
    onItemsChange();
  }

  const todoCount = items.filter((i) => i.type === "todo" && i.status === "active").length;

  const xpPct = xp
    ? Math.round((xp.xpIntoLevel / xp.xpForNextLevel) * 100)
    : 0;

  return (
    <div className="flex flex-col h-full relative">
      {/* Reward toast */}
      {reward && (
        <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-20">
          <div
            className={`px-3 py-1.5 text-xs font-semibold animate-bounce ${
              reward.levelUp
                ? "bg-gradient-to-r from-indigo-500 to-fuchsia-500 text-white"
                : "bg-amber-500 text-black"
            }`}
          >
            {reward.levelUp
              ? `🎉 Level up! +${reward.amount} XP`
              : `+${reward.amount} XP`}
          </div>
        </div>
      )}

      {/* Header */}
      <div className="px-4 pt-4 pb-3 border-b border-dg-ink">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            Items
            {todoCount > 0 && (
              <span className="text-[10px] bg-dg-green text-white px-1.5 py-0.5">
                {todoCount}
              </span>
            )}
          </h2>
          {xp && (
            <div
              className="flex items-center gap-1.5"
              title={`${xp.totalXp} XP · ${xp.xpIntoLevel}/${xp.xpForNextLevel} to next level`}
            >
              <span className="text-[11px] font-bold text-dg-cyan">
                Lv {xp.level}
              </span>
              <div className="w-12 h-1.5 bg-dg-panel-hi overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 transition-all"
                  style={{ width: `${xpPct}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Search */}
        <div className="relative mb-3">
          <svg
            className="absolute left-2.5 top-1/2 -translate-y-1/2 text-dg-bevel"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" strokeLinecap="round" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search…"
            className="w-full dg-panel-flat pl-7 pr-3 py-1.5 text-xs text-white placeholder-gray-600 outline-none focus:border-dg-cyan transition-colors"
          />
        </div>

        {/* Filter tabs */}
        <div className="flex gap-1">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              onClick={() => setFilter(f.value)}
              className={`flex-1 text-[10px] font-medium py-1 transition-colors ${
                filter === f.value
                  ? "bg-dg-green text-white"
                  : "text-dg-bevel hover:text-dg-muted hover:bg-dg-well"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Sort */}
        <div className="mt-2 flex items-center gap-2">
          <span className="text-[10px] text-dg-bevel-dark">Sort:</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="flex-1 text-[10px] bg-transparent text-dg-muted outline-none cursor-pointer"
          >
            <option value="created_at">Newest</option>
            <option value="priority">Priority</option>
            <option value="due_date">Due date</option>
          </select>
        </div>
      </div>

      {/* Items list */}
      <div ref={listRef} className="flex-1 overflow-y-auto py-2">
        {loading ? (
          <div className="flex items-center justify-center h-20">
            <div className="w-4 h-4 border-2 border-dg-cyan border-t-transparent animate-spin" />
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-10 px-4">
            <p className="text-dg-bevel-dark text-xs">
              {search ? "No results found" : "Nothing here yet"}
            </p>
            {!search && (
              <p className="text-dg-bevel-dark text-[10px] mt-1">
                Chat to create items
              </p>
            )}
          </div>
        ) : (
          [...items]
            // Keep completed items in the list but sink them below active ones.
            // Stable sort preserves the server-chosen order within each group.
            .sort(
              (a, b) =>
                (a.status === "done" ? 1 : 0) - (b.status === "done" ? 1 : 0)
            )
            .map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              onToggleDone={handleToggleDone}
              onDelete={handleDelete}
              onSave={handleSave}
              onOpen={setDetail}
              autoEdit={autoEditId === item.id}
              onConsumeAutoEdit={() => setAutoEditId(null)}
            />
          ))
        )}
      </div>

      {detailItem && (
        <ItemDetail
          item={detailItem}
          onClose={() => setDetail(null)}
          onEdit={() => {
            setAutoEditId(detailItem.id);
            setDetail(null);
          }}
        />
      )}
    </div>
  );
}
