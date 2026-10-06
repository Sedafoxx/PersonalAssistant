"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SmartLink } from "@/components/SmartLink";
import { FEED_MEDIUMS, mediumDef, type FeedMedium } from "@/lib/feed-mediums";

// The Feed tab (P4): the day's ranked shortlist, and nothing else.
//
// Everything the panel renders comes from ONE call to /api/feed — the day's
// items, the saved ones, the interests and the volume preferences — so there is
// no sequencing and no invented default. The counts in the header come from that
// payload; NONE of them are hardcoded in this file.
//
// Deliberate absences: no autoplay (a link opens in a new tab, this app is not a
// player), no infinite scroll, no "load more", no counters and no streaks. The
// list is finite and the saved section is finite, and the empty state is the
// product working rather than an error.

type ItemKind = "article" | "video" | "podcast" | "post";
type Bucket = "growth" | "fun";
type Signal = "save" | "not_for_me" | "done";

interface FeedItem {
  id: string;
  url: string;
  kind: ItemKind;
  platform: string;
  title: string;
  summary: string | null;
  creator: string | null;
  published_at: string | null;
  duration_seconds: number | null;
  image_url: string | null;
  validated: boolean;
  matched_interest_id: string | null;
  status: string;
  surfaced_day: string | null;
  created_at: string;
  updated_at: string;
}

interface RankedItem {
  item: FeedItem;
  score: number;
  reason: string;
  bucket: Bucket;
  /** The goal the item was attributed to, as the ranker named it. */
  goal: string;
  /** The id of that goal, or null when the model named no active goal. */
  goalId: string | null;
  /** That goal's TITLE, resolved server-side; the group heading. */
  goalTitle: string;
}

interface Shortlist {
  items: RankedItem[];
  minutes: number;
  budgetMinutes: number;
}

interface Interest {
  id: string;
  slug: string | null;
  text: string;
  kind: "topic" | "avoid";
  weight: number;
  queries: string[];
  evidence: string | null;
  source: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

interface FeedView {
  shortlist: Shortlist;
  saved: FeedItem[];
  interests: Interest[];
  prefs: { daily_count: number; daily_minutes: number };
}

// The per-kind length estimate, mirrored from the ranker: a real duration when
// the source gave one, otherwise the same guess the ranking used. Kept in sync
// so the chip and the header budget never disagree.
function itemMinutes(item: FeedItem): number {
  if (item.duration_seconds && item.duration_seconds > 0) {
    return item.duration_seconds / 60;
  }
  switch (item.kind) {
    case "video":
      return 12;
    case "podcast":
      return 30;
    case "post":
      return 3;
    default:
      return 6;
  }
}

// "18 min video", "1h 05 podcast", "12 min read". The kind is spelled as the
// user reads it, not as the database stores it.
function kindLabel(kind: ItemKind): string {
  switch (kind) {
    case "video":
      return "video";
    case "podcast":
      return "podcast";
    case "post":
      return "post";
    default:
      return "read";
  }
}

function lengthLabel(minutes: number): string {
  if (minutes >= 60) {
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    return `${h}h ${String(m).padStart(2, "0")}`;
  }
  return `${Math.max(1, Math.round(minutes))} min`;
}

function chipLabel(item: FeedItem): string {
  return `${lengthLabel(itemMinutes(item))} ${kindLabel(item.kind)}`;
}

// A host, shown as a quiet hint of where a link goes. Best-effort: an item with
// an odd URL simply shows no host rather than throwing.
function hostLabel(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

const BUCKET_STYLE: Record<Bucket, string> = {
  growth: "bg-dg-green/15 text-dg-cyan border-dg-cyan/20",
  fun: "bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/20",
};

// --- one request per app run, and one prefetch -------------------------------
//
// THE COMPLAINT THIS ANSWERS (2026-09-24): "can the feed load faster? like can you make sure,
// when i open the feed tab there is stuff preloaded or sth?" Two waits sat in front of the
// first card, and both are gone:
//
//   1. the SERVER wait — /api/feed used to rank the day from scratch on every open, with a real
//      model call. It now reads back the picks the day already has (see getDayPicks in
//      src/lib/feed.ts), so the request is an indexed read;
//   2. the NETWORK wait — this cache plus prefetchFeed(), which page.tsx calls once on mount.
//      The request is therefore already in flight (or already finished) before the tab is
//      tapped, and switching away and back renders from memory instead of refetching.
//
// The cache is deliberately module-level rather than React state: it has to survive the tab
// unmounting, which is exactly when the user navigates away from Feed.
// ONE CACHE PER MEDIUM (2026-10-06), because each medium is a different list rather than a filter on the
// same one. It is also what makes switching back instant — which matters most for the medium he is least
// likely to find much in, the one that would otherwise show a spinner and then an empty state.
const cachedFeed = new Map<FeedMedium, FeedView>();
const inflightFeed = new Map<FeedMedium, Promise<FeedView | null>>();
let lastFeedError: string | null = null;

// One in-flight request per medium, shared by the prefetch and the tab, so tapping Feed while the
// prefetch is running joins it instead of starting a second one.
function requestFeed(medium: FeedMedium = "all"): Promise<FeedView | null> {
  const running = inflightFeed.get(medium);
  if (running) return running;

  const promise = (async () => {
    try {
      const res = await fetch(medium === "all" ? "/api/feed" : `/api/feed?medium=${medium}`);
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const data = (await res.json()) as FeedView;
      cachedFeed.set(medium, data);
      lastFeedError = null;
      return data;
    } catch (err) {
      lastFeedError = (err as Error).message;
      return null;
    } finally {
      inflightFeed.delete(medium);
    }
  })();

  inflightFeed.set(medium, promise);
  return promise;
}

/** Warm the feed before the tab is opened. Safe to call more than once: the second call joins. */
export function prefetchFeed(): void {
  void requestFeed("all");
}

// An answered card must not come back when the tab is reopened from the cache. The server has
// already moved it out of `status='new'`; this keeps the screen in step without a refetch.
//
// EVERY cached medium, not just the visible one: he can answer a card in Threads and then switch to All,
// and a card that reappears there would be the app forgetting what he just told it.
function pruneFromCache(itemId: string): void {
  for (const [key, view] of cachedFeed) {
    cachedFeed.set(key, {
      ...view,
      shortlist: {
        ...view.shortlist,
        items: view.shortlist.items.filter((r) => r.item.id !== itemId),
      },
    });
  }
}

export function FeedPanel() {
  // WHICH MEDIUM (2026-10-06, his "dropdown at the top": podcast / video / articles / threads). Default ALL,
  // and switching reloads that medium from its own cache.
  const [medium, setMedium] = useState<FeedMedium>("all");
  // Read inside the paging callbacks, which are memoised with their own dependencies: the medium must not
  // force them to be rebuilt, or the IntersectionObserver below would be re-created on every switch.
  const mediumRef = useRef<FeedMedium>("all");
  mediumRef.current = medium;
  // Seeded from the cache, so a return to the tab paints immediately instead of showing the
  // spinner it showed the first time. `loading` is only true when there is nothing to show.
  const [view, setView] = useState<FeedView | null>(cachedFeed.get("all") ?? null);
  const [loading, setLoading] = useState(cachedFeed.get("all") == null);
  const [error, setError] = useState<string | null>(null);
  // The cards the user just answered, hidden immediately while the write is in
  // flight. The list is finite and removing an answered card IS the interaction,
  // so this is the optimistic half of it.
  const [answered, setAnswered] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);

  // --- the scrollable pool (P8) -------------------------------------------
  //
  // Separate from the day's shortlist on purpose. The shortlist is today's six
  // curated picks; the pool is every other item that cleared the SAME bar (3+,
  // unanswered), ordered by score. Keeping them apart is what lets the tab be
  // honest: "today's picks" first, then "more of the same quality" — never a
  // prettied-up second helping passed off as a first.
  const [pageItems, setPageItems] = useState<RankedItem[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [poolSize, setPoolSize] = useState(0);
  const [started, setStarted] = useState(false);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreNote, setMoreNote] = useState("");
  const [drained, setDrained] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // SWITCHING MEDIUM: paint what that medium's cache holds (instantly, if he has been here before), clear
  // the pool, then revalidate. One effect rather than a call from the click handler, so the mount case and
  // the switch case follow the same path — a medium cannot be half-applied depending on how it was chosen.
  useEffect(() => {
    let cancelled = false;
    const cached = cachedFeed.get(medium);
    if (cached) setView(cached);
    setLoading(!cached);
    setError(null);
    setPageItems([]);
    setNextOffset(null);
    setPoolSize(0);
    setStarted(false);
    setDrained(false);
    setMoreNote("");

    void (async () => {
      const data = await requestFeed(medium);
      if (cancelled) return;
      if (data) setView(data);
      else if (!cached) setError(lastFeedError ?? "The feed could not be loaded.");
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [medium]);

  // Renders whatever the cache holds, then REVALIDATES in the background: the day's picks are
  // stable, so a successful revalidation usually changes nothing, and a failed one leaves the
  // cached screen alone rather than replacing good content with an error.
  const fetchFeed = useCallback(async () => {
    // The CURRENT medium, read through the ref so this callback keeps its empty dependency list: it is also
    // the Retry handler, and it must retry what he is looking at rather than sending him back to "Alles".
    const hadCache = cachedFeed.has(mediumRef.current);
    const data = await requestFeed(mediumRef.current);
    if (data) {
      setView(data);
      setError(null);
    } else if (!hadCache) {
      setError(lastFeedError ?? "Could not load the feed.");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchFeed();
  }, [fetchFeed]);

  // One page of the pool, and then one more when the bottom comes into view.
  //
  // The order matters for cost: page the pool first (free, it is already stored),
  // and only ask for new material when the pool is genuinely empty. /api/feed/more
  // is the only call that can spend money, so it is never on a timer and never on
  // a page turn.
  const loadMore = useCallback(async () => {
    if (moreBusy || drained) return;
    setMoreBusy(true);
    try {
      const wantOffset = started ? nextOffset : 0;

      if (wantOffset !== null) {
        const res = await fetch(
          `/api/feed?offset=${wantOffset}&limit=12&medium=${mediumRef.current}`
        );
        const data = (await res.json()) as {
          page?: { items: RankedItem[]; nextOffset: number | null; poolSize: number };
        };
        const page = data.page;
        if (!page) {
          setMoreNote("Could not load more right now.");
          return;
        }
        setPageItems((prev) => {
          const seen = new Set(prev.map((p) => p.item.id));
          return [...prev, ...page.items.filter((i) => !seen.has(i.item.id))];
        });
        setNextOffset(page.nextOffset);
        setPoolSize(page.poolSize);
        setStarted(true);
        if (page.nextOffset === null) {
          setMoreNote("That is the whole pool above your bar.");
        }
        return;
      }

      // The pool is exhausted, so look for more material. The answer says what it
      // did (judged stored candidates, or ran a real discovery round), and that is
      // shown rather than hidden — it is also the moment money is spent.
      const res = await fetch("/api/feed/more", { method: "POST" });
      const data = (await res.json()) as {
        exhausted?: boolean;
        added?: number;
        discovered?: number;
        detail?: string;
      };
      setMoreNote(data.detail ?? "");

      if (data.exhausted) {
        setDrained(true);
        return;
      }

      const after = await fetch(
        `/api/feed?offset=${pageItems.length}&limit=12&medium=${mediumRef.current}`
      );
      const afterData = (await after.json()) as {
        page?: { items: RankedItem[]; nextOffset: number | null; poolSize: number };
      };
      const page = afterData.page;
      if (!page || page.items.length === 0) {
        // Nothing new cleared the bar. That is the honest end of the scroll, and it
        // is said plainly rather than filled with something weaker.
        setDrained(true);
        return;
      }
      setPageItems((prev) => {
        const seen = new Set(prev.map((p) => p.item.id));
        return [...prev, ...page.items.filter((i) => !seen.has(i.item.id))];
      });
      setNextOffset(page.nextOffset);
      setPoolSize(page.poolSize);
    } catch (err) {
      setMoreNote((err as Error).message);
    } finally {
      setMoreBusy(false);
    }
  }, [moreBusy, drained, started, nextOffset, pageItems.length]);

  // The visible bottom IS the trigger, with a margin so the next page is usually
  // there before it is reached.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "400px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore]);

  // The single write path: every card action is a POST of (item_id, signal).
  // On success the card leaves the list; on failure it comes back with the
  // error, because pretending an answer was recorded is worse than showing it
  // was not.
  const send = useCallback(
    async (itemId: string, signal: Signal) => {
      // The card collapses FIRST and is hidden only when the answer is recorded. It waits for the request
      // AND at least EXIT_MS (whichever is longer) so the collapse always plays in full instead of being
      // cut off by a fast response.
      setLeaving((prev) => new Set(prev).add(itemId));
      try {
        const [res] = await Promise.all([
          fetch("/api/feed/feedback", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ item_id: itemId, signal }),
          }),
          new Promise((resolve) => setTimeout(resolve, EXIT_MS)),
        ]);
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        // Recorded: the card now leaves for good, from the screen and the cache alike, so reopening the tab
        // cannot resurrect it.
        setAnswered((prev) => new Set(prev).add(itemId));
        setLeaving((prev) => {
          const next = new Set(prev);
          next.delete(itemId);
          return next;
        });
        pruneFromCache(itemId);
      } catch (err) {
        // Nothing was recorded, so the card comes back — and it comes back UNCOLLAPSED rather than claiming
        // an answer nobody kept.
        setLeaving((prev) => {
          const next = new Set(prev);
          next.delete(itemId);
          return next;
        });
        setError((err as Error).message);
      }
    },
    []
  );

  // Removing an interest is a PATCH that sets active=false. The row is never
  // deleted, so this hides the area from the discovery pool without destroying
  // it.
  const removeInterest = useCallback(async (id: string) => {
    try {
      const res = await fetch("/api/feed/interests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, active: false }),
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      setView((prev) =>
        prev
          ? { ...prev, interests: prev.interests.filter((i) => i.id !== id) }
          : prev
      );
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  // The quiet refresh control: the same daily refresh the cron runs, offered as
  // a text link rather than a button with a badge.
  const refresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const res = await fetch("/api/feed/refresh", { method: "POST" });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      await fetchFeed();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, fetchFeed]);

  // CARDS ON THEIR WAY OUT (2026-10-03, his note: the same jump as the Today list). Answering used to add
  // the id to `answered` in the same tick, so the card was filtered out of the render instantly and the
  // rows below jumped up to fill the gap. A leaving card stays MOUNTED and collapses first; it is hidden
  // (`answered`) only once the answer is actually recorded.
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const EXIT_MS = 200;

  const items = useMemo(
    () => (view?.shortlist.items ?? []).filter((r) => !answered.has(r.item.id)),
    [view, answered]
  );

  // THE SAME FILTER FOR THE SCROLLED POOL, which it did not have until 2026-09-24. That was the
  // whole bug the user reported — "what happens if i click on Not for me or Done on the Feed? the
  // UI does not respond kinda... i need more feedback there": answering a card in the day's picks
  // made it vanish, while answering one in the pool left it sitting there looking untouched,
  // because only the picks were filtered. The answer WAS recorded both times; the screen just did
  // not show it. One filter, both lists.
  const poolItems = useMemo(
    () => pageItems.filter((r) => !answered.has(r.item.id)),
    [pageItems, answered]
  );

  // The pool counter has to shrink with them, or "12 of 145" keeps claiming items that are already
  // answered — the same lie in a smaller place.
  const poolLeft = Math.max(0, poolSize - (pageItems.length - poolItems.length));

  // The shortlist grouped under its goal heading. A goal is the product's unit
  // of judgement, so the day reads as "this serves that goal" rather than as a
  // stream. Groups keep the ranker's order (best score first) and so do the
  // items within a group; a goal appears at the position of its best item.
  const groups = useMemo(() => {
    const byTitle = new Map<string, RankedItem[]>();
    for (const r of items) {
      const title = r.goalTitle || "Everything else";
      const list = byTitle.get(title);
      if (list) list.push(r);
      else byTitle.set(title, [r]);
    }
    return [...byTitle.entries()].map(([title, list]) => ({ title, items: list }));
  }, [items]);

  const minutes = Math.round(view?.shortlist.minutes ?? 0);
  const budgetMinutes = view?.shortlist.budgetMinutes ?? 0;
  const count = items.length;
  const pct =
    budgetMinutes > 0 ? Math.min(100, Math.round((minutes / budgetMinutes) * 100)) : 0;

  return (
    <div className="h-full overflow-y-auto overscroll-contain">
      <div className="px-4 py-4 pb-16 max-w-xl mx-auto space-y-4">
        {/* Header */}
        <div className="dg-panel p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">
                {view ? `Your ${count} for today` : "Your feed"}
                {view && (
                  <span className="text-dg-muted font-normal">
                    {" "}
                    · about {minutes} minutes
                  </span>
                )}
              </h2>
              <p className="text-xs text-dg-bevel mt-0.5">
                Links open in a new tab. Nothing plays on its own.
              </p>
              <p className="text-xs text-dg-bevel mt-0.5">
                Only what scores 3 or more, grouped by the goal it serves.
              </p>
            </div>
          </div>

          {/* Thin budget bar (used / total minutes). */}
          <div className="mt-3 h-1.5 bg-dg-panel-hi overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="text-[11px] text-dg-bevel mt-1.5 tabular-nums">
            {minutes} of {budgetMinutes} minutes
          </p>

          {/* WHICH MEDIUM (2026-10-06, his goal: "replace my doom scrolling with insightful short blocks of
              information ... a dropdown at the top? podcast / video / articles / threads").

              A row of buttons rather than a dropdown, because there are five options and a dropdown would
              hide four of them — the point is to see what is on offer. Each choice explains below what it
              includes, so "Articles" containing Hacker News is stated rather than discovered. */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {FEED_MEDIUMS.map((m) => (
              <button
                key={m.value}
                onClick={() => setMedium(m.value)}
                aria-pressed={medium === m.value}
                className={
                  medium === m.value
                    ? "text-[11px] px-2.5 py-1 border border-dg-cyan bg-dg-cyan/15 text-dg-cyan transition-colors"
                    : "text-[11px] px-2.5 py-1 border border-dg-bevel-dark text-dg-muted hover:text-white hover:border-dg-bevel transition-colors"
                }
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="text-[11px] text-dg-bevel mt-2">{mediumDef(medium).hint}</p>
        </div>

        {error && (
          <div className="bg-dg-red/10 border border-red-500/30 p-3 text-xs text-red-300 flex items-center justify-between gap-2">
            <span>{error}</span>
            <button onClick={fetchFeed} className="underline flex-shrink-0">
              Retry
            </button>
          </div>
        )}

        {/* The day's shortlist */}
        <section>
          {loading && !view ? (
            <div className="flex items-center justify-center h-20">
              <div className="w-5 h-5 border-2 border-dg-cyan border-t-transparent animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <div className="dg-panel px-4 py-8 text-center">
              {/* An empty medium is a FACT about today's pool, not a failed load — so it is stated as one,
                  with the way out. Blurring the two is how an empty tab starts reading as a broken app. */}
              <p className="text-sm text-dg-muted">
                {medium === "all"
                  ? "That is everything for today."
                  : `Nothing in ${mediumDef(medium).label} cleared the bar today.`}
              </p>
              {medium !== "all" && (
                <p className="text-[11px] text-dg-bevel mt-1">
                  3 or more is the bar, and nothing in this medium reached it. The other mediums may have
                  more — or look for new material below.
                </p>
              )}
              <button
                onClick={refresh}
                disabled={refreshing}
                className="mt-2 text-xs text-dg-bevel hover:text-dg-muted underline disabled:opacity-50 transition-colors"
              >
                {refreshing ? "Looking again…" : "Look for more"}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {groups.map((group) => (
                <div key={group.title}>
                  <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel px-1 mb-2">
                    {group.title}
                  </h3>
                  <ul className="space-y-2">
                    {group.items.map((r) => (
                      // grid-template-rows 1fr -> 0fr collapses a card of ANY height (a card with its
                      // reader open is tall), which max-height cannot do without snapping at the end.
                      <li
                        key={r.item.id}
                        className={`grid transition-[grid-template-rows,opacity] ease-out ${
                          leaving.has(r.item.id)
                            ? "grid-rows-[0fr] opacity-0"
                            : "grid-rows-[1fr] opacity-100"
                        }`}
                        style={{ transitionDuration: `${EXIT_MS}ms` }}
                      >
                        <div className="overflow-hidden">
                          <FeedCard
                            ranked={r}
                            onDone={() => send(r.item.id, "done")}
                            onDismiss={() => send(r.item.id, "not_for_me")}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* More of the same quality: the rest of the pool, paged.
            The heading states the count, and the line at the very bottom says
            plainly when there is nothing left above the bar. */}
        <section>
          <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel px-1 mb-2">
            More, same bar
            {poolLeft > 0 && (
              <span className="text-dg-bevel-dark normal-case tracking-normal">
                {" "}
                · {poolItems.length} of {poolLeft}
              </span>
            )}
          </h3>

          <ul className="space-y-2">
            {poolItems.map((r) => (
              <li
                key={r.item.id}
                className={`grid transition-[grid-template-rows,opacity] ease-out ${
                  leaving.has(r.item.id) ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"
                }`}
                style={{ transitionDuration: `${EXIT_MS}ms` }}
              >
                <div className="overflow-hidden">
                  <FeedCard
                    ranked={r}
                    onDone={() => send(r.item.id, "done")}
                    onDismiss={() => send(r.item.id, "not_for_me")}
                  />
                </div>
              </li>
            ))}
          </ul>

          {/* The trigger. Kept in the DOM while there is more to come. */}
          <div ref={sentinelRef} className="h-6" aria-hidden="true" />

          <p className="text-center text-[11px] text-dg-bevel py-2 leading-relaxed">
            {moreBusy
              ? "Looking for more…"
              : !started
                ? ""
                : drained
                  ? "That is everything above your bar. Nothing was padded in."
                  : moreNote || "Keep scrolling for the rest."}
          </p>
        </section>

        {/* Saved — finite on purpose. */}
        {/* The "Saved" list is GONE, along with the Save button that filled it: he never wanted to
            file things for later, he wanted to mark what he had FINISHED ("what does Save mean
            here? i dont need that"). Nothing was deleted to do it — those rows still carry status
            'saved' in the database and /api/feed still returns them; the screen that asked him to
            maintain them is simply no longer rendered. */}

        {/* What I think you are into — quiet, and removable in one tap. */}
        {view && view.interests.length > 0 && (
          <section>
            <h3 className="text-[11px] uppercase tracking-wide text-dg-bevel px-1 mb-2">
              What I think you are into
            </h3>
            <ul className="space-y-1.5">
              {view.interests.map((interest) => (
                <li
                  key={interest.id}
                  className="dg-panel px-3 py-2.5 flex items-start gap-3"
                >
                  <div className="flex-1 min-w-0">
                    <span
                      className={`block text-sm ${
                        interest.kind === "avoid" ? "text-dg-muted line-through" : "text-white"
                      }`}
                    >
                      {interest.text}
                    </span>
                    {interest.evidence && (
                      <span className="block text-[11px] text-dg-bevel mt-0.5 leading-snug">
                        {interest.evidence}
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => removeInterest(interest.id)}
                    aria-label={`Remove ${interest.text}`}
                    className="flex-shrink-0 h-9 w-9 flex items-center justify-center text-dg-bevel hover:text-red-300 hover:bg-red-500/10 transition-colors"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

/**
 * One item, readable where it is.
 *
 * THE POINT: a feed of doors is not a feed you can scroll. So a card carries the
 * substance — the coach's reason, and on open the actual text — and only falls back
 * to a plain link when there is genuinely nothing to read (a video's description is
 * a description; playing happens in the app, and saying so is better than an empty
 * reader).
 *
 * The text is fetched ONCE, on first open, and kept server-side, so re-opening costs
 * nothing and the feed stops depending on a live page.
 */
function FeedCard({
  ranked,
  onDone,
  onDismiss,
}: {
  ranked: RankedItem;
  onDone: () => void;
  onDismiss: () => void;
}) {
  const { item, reason, bucket, score } = ranked;
  const host = hostLabel(item.url);
  const [reading, setReading] = useState(false);
  const [reader, setReader] = useState<{
    text: string | null;
    source: string;
    chars: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const isMedia = item.kind === "video" || item.kind === "podcast";

  const toggleReader = useCallback(async () => {
    if (reading) {
      setReading(false);
      return;
    }
    setReading(true);
    if (reader) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/feed/text?id=${encodeURIComponent(item.id)}`);
      const data = await res.json();
      setReader({
        text: typeof data.text === "string" ? data.text : null,
        source: String(data.source ?? "unavailable"),
        chars: Number(data.chars ?? 0),
      });
    } catch {
      setReader({ text: null, source: "unavailable", chars: 0 });
    } finally {
      setBusy(false);
    }
  }, [reading, reader, item.id]);

  // Say where the words came from. A snippet is not an article and a description is
  // not a transcript, and calling them what they are costs nothing.
  const sourceLabel = !reader
    ? ""
    : reader.source === "fetched"
      ? "read from the page just now"
      : reader.text && isMedia
        ? "the description — playing happens in the app"
        : reader.text
          ? "the stored snippet; the page itself could not be read (paywall or bot wall)"
          : "this one could not be read here";

  return (
    <div className="dg-panel p-3.5">
      <SmartLink
        href={item.url}
        className="block text-sm font-medium text-white leading-snug hover:text-dg-cyan transition-colors"
      >
        {item.title}
      </SmartLink>

      <div className="flex items-center gap-1.5 mt-2 flex-wrap">
        <span className="text-[10px] px-1.5 py-0.5 bg-dg-well text-dg-muted">
          {chipLabel(item)}
        </span>
        <span
          className={`text-[10px] px-1.5 py-0.5 border ${BUCKET_STYLE[bucket]}`}
        >
          {bucket}
        </span>
        {/* The 1-5 score, as a chip, right beside the bucket tag. */}
        <span
          title={`Scores ${score} of 5 for this goal`}
          className="text-[10px] px-1.5 py-0.5 bg-dg-well text-dg-muted tabular-nums"
        >
          {score}/5
        </span>
        {item.creator && (
          <span className="text-[11px] text-dg-bevel truncate">{item.creator}</span>
        )}
        {/* The host is a LINK, not a label: it is the smallest possible version of the thing he
            actually wants from a card, so it is clickable wherever it appears. */}
        {host && (
          <SmartLink
            href={item.url}
            className="text-[11px] text-dg-cyan underline underline-offset-2 truncate hover:text-white"
          >
            {host} ↗
          </SmartLink>
        )}
      </div>

      <p className="text-xs text-dg-bevel mt-2 leading-snug">because {reason}</p>

      {/* The text itself, in place. */}
      {item.summary && !reading && (
        <p className="text-xs text-dg-muted mt-2 leading-relaxed line-clamp-3">
          {item.summary}
        </p>
      )}

      {reading && (
        <div className="mt-3 border-t border-dg-bevel-dark pt-3">
          {busy ? (
            <p className="text-xs text-dg-bevel">Getting the text…</p>
          ) : (
            <>
              <p className="text-[10px] uppercase tracking-wide text-dg-bevel-dark mb-1.5">
                {sourceLabel}
              </p>
              {reader?.text ? (
                <div className="max-h-[60vh] overflow-y-auto pr-1">
                  <p className="text-[13px] text-dg-muted leading-relaxed whitespace-pre-wrap">
                    {reader.text}
                  </p>
                </div>
              ) : (
                <p className="text-xs text-dg-bevel">
                  Nothing readable was stored for this one.
                </p>
              )}
              <SmartLink
                href={item.url}
                className="inline-block mt-2 text-[11px] text-dg-cyan underline underline-offset-2"
              >
                {isMedia ? "Open in the app" : "Open the original"}
              </SmartLink>
            </>
          )}
        </div>
      )}

      <div className="flex gap-2 mt-3">
        {/* For a video or a podcast the primary action IS the app handoff, so it has
            to be a real LINK carrying the intent URL. It used to be a button calling
            window.open(item.url) with the plain https URL — which is why tapping it
            always opened the browser even though the title link did the right thing.
            The user hit exactly that. */}
        {isMedia ? (
          <SmartLink
            href={item.url}
            className="dg-btn dg-btn-lime flex flex-1 items-center justify-center px-3 py-2.5 text-[10px]"
          >
            {item.kind === "podcast" ? "Play in the app" : "Watch in the app"}
          </SmartLink>
        ) : (
          // THE LINK IS THE PRIMARY ACTION (2026-10-02). He never reads an article inside the app:
          // "these news and articles in the feed i will never read directly in the app. please always
          // have the link there". So opening the original is the green button and reading here is the
          // option BESIDE it — the card used to push him into a reader he was never going to use, with
          // the actual link buried under it.
          <>
            <SmartLink
              href={item.url}
              className="dg-btn dg-btn-lime flex flex-1 items-center justify-center gap-1 px-3 py-2.5 text-[10px]"
            >
              Open{host ? ` · ${host}` : " the original"} ↗
            </SmartLink>
            <button
              onClick={toggleReader}
              disabled={busy}
              className="dg-btn dg-btn-quiet px-3 py-2.5 text-[10px]"
            >
              {reading ? "Close" : "Read here"}
            </button>
          </>
        )}
        {isMedia && item.summary && (
          <button
            onClick={toggleReader}
            disabled={busy}
            className="dg-btn dg-btn-quiet px-3 py-2.5 text-[10px]"
          >
            {reading ? "Hide" : "About"}
          </button>
        )}
        {/* DONE is the one-tap "I used this and it was worth it". It records the answer
            permanently in feed_feedback, and the ranker reads it as the strongest positive signal
            it has ("finished it and liked it"). It replaces Save, which asked him to file something
            for later when the only thing he ever wanted to say was "I listened to it" — and there
            is no saved list on screen to file it into. */}
        <button onClick={onDone} className="dg-btn px-3 py-2.5 text-[10px]">
          Done
        </button>
        <button onClick={onDismiss} className="dg-btn dg-btn-quiet px-3 py-2.5 text-[10px]">
          Not for me
        </button>
      </div>
    </div>
  );
}
