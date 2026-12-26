"use client";

import { useState, useEffect } from "react";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { ListsPanel } from "@/components/lists/ListsPanel";
import { TodayPanel } from "@/components/today/TodayPanel";
import { CalendarPanel } from "@/components/calendar/CalendarPanel";
import { RoutinePanel } from "@/components/routine/RoutinePanel";
import { TrainingPanel } from "@/components/training/TrainingPanel";
import { MagazinePanel } from "@/components/magazine/MagazinePanel";
import { StatsPanel } from "@/components/stats/StatsPanel";
import { ItemsSidebar } from "@/components/sidebar/ItemsSidebar";
import { setupNotifications } from "@/lib/notifications";

// Journal and Reflection are gone as tabs on purpose: journaling and the evening
// reflection both happen in the conversation now, and the entries they produced
// still live in the database and still feed the assistant's context. Two forms
// asking what a conversation should ask was the whole problem.
//
// The Coach tab is gone for the same reason, and it was the last one standing:
// the morning plan, the evening wrap-up, the leftover triage and the goal
// conversation are all just things Nova does in the conversation, and the tab
// had become a second, staler door onto the same brain. What did NOT belong to
// the conversation — the notebook of facts, and the ability to correct it — moved
// to the Stats tab (see MemoryPanel), which is the record, not the coaching.
//
// The Rewards tab is GONE (his call, 2026-12-21: "das rewards tab ist unnötig. tun wir das weg."). The economy
// itself stays: the coins are still paid out from the achievement record (finished tasks, habit days,
// milestones, goals — see src/lib/rewards.ts) and the Stats tab still shows the balance. What is gone is only
// the tab: the panel and its room are still in the repo, nobody links to them any more.
//
// The Calendar tab exists because of his note "App-Idee: Event-Tab mit Poster-Analyse" (2026-10-10) and
// the older "Kalenderansicht in der App statt Google Calendar, mit eigenen Funktionen": a month view
// that holds his real appointments AND the events he might go to — the latter as OPTIONS, deliberately
// not bookings, so "unverbindliche Ideen" do not clog the calendar.
//
// The Routine tab (2026-11-29) is the first tab that is not about RECORDS: it is a stopwatch for a sequence —
// "i can create a routine and i can build routine blocks … start the timer … when i press Done, it moves on to the
// next routine block … basically what i am hoping is that this will help me streamline my morning." It sits next to
// Today because that is the hour it belongs to, and it writes nothing to the day: only a block that names a streak
// touches the rest of the app, by counting that streak once.
// The FEED TAB became the MAGAZIN (his call, 2026-12-13: "ich will den Feedtab komplett damit ersetzen … das
// ist quasi meine Zeitschrift"). Same slot, different product: the feed was a pool of goal-fitting links that
// refreshed daily; the magazine is a finished weekly issue with a lead story, plus the week so far above it. The
// feed's tables and 1.414 items stay in the database — this is a tab change, not a data deletion.
// The TRAINING tab (2026-12-26) is the second tab that is not a record: it is a LEDGER with a curve — his ask was
// "ich will einen trainingstab mit zielen usw und tracking und auch diesem bild zur motivation". It sits next to
// Routine because it is the other thing he does with his body on a schedule, and it reads the same habit the
// chat already knows ("Muskeln aufbauen", 3×/Woche). Nova's half of it stays in memory_facts; this tab never
// invents a plan, it only shows what he actually lifted.
type Tab = "chat" | "today" | "routine" | "training" | "calendar" | "magazin" | "lists" | "stats";

const TABS: Tab[] = [
  "chat",
  "today",
  "routine",
  "training",
  "calendar",
  "magazin",
  "lists",
  "stats",
];

export default function Home() {
  const [refreshKey, setRefreshKey] = useState(0);
  // Chat is the default view: the items sidebar starts collapsed so opening the
  // app lands on chat, not the todo/ideas list. The toggle is remembered.
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return localStorage.getItem("pa:sidebarOpen") === "1";
    } catch {
      return false;
    }
  });
  const [tab, setTab] = useState<Tab>("chat");

  // ONE refresh signal for every view that can change an item.
  //
  // Why it is needed at all (the "one checkmark" bug, 2026-09-21): the data was never
  // duplicated — both the Today tab and the Items list write `items.status` through the
  // same function. But the VIEWS never told each other. The sidebar lives in the <aside>,
  // so it stays mounted while the tabs come and go, and it only refetches when this key
  // changes. Ticking a task in Today therefore updated the database and Today, and the
  // Items list went on showing the old checkmark until something unrelated forced a
  // refetch — the user saw a task that was done in one view and open in the other.
  //
  // With every panel bumping the same key, both directions are covered: Today → list and
  // list → Today.
  const refreshItems = () => setRefreshKey((k) => k + 1);

  useEffect(() => {
    setupNotifications();
    // The magazine prefetch is gone with the feed: one issue a week is a single small read, and warming it from
    // the chat screen was a guess that only paid off for a tab opened seconds later.
    // Honor deep links from notifications, e.g. /?tab=journal
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t && (TABS as string[]).includes(t)) setTab(t as Tab);
  }, []);

  // Remember the sidebar preference across sessions.
  useEffect(() => {
    try {
      localStorage.setItem("pa:sidebarOpen", sidebarOpen ? "1" : "0");
    } catch {
      // ignore (private mode etc.)
    }
  }, [sidebarOpen]);

  return (
    <div className="flex h-dvh bg-dg-ink text-white">
      {/* Sidebar. The header is the one place in the app that gets the loud shop-menu gradient,
          so the loudness has a home and the working surfaces stay dark. */}
      <aside
        className={`${
          sidebarOpen ? "w-72" : "w-0"
        } flex-shrink-0 overflow-hidden border-r-[3px] border-black bg-dg-panel transition-all duration-200`}
      >
        <div className="flex h-full flex-col">
          <div className="dg-psy border-b-[3px] border-black px-3 py-3">
            <span className="dg-title dg-outline text-[11px] text-white">Items</span>
          </div>
          <div className="min-h-0 flex-1">
            <ItemsSidebar refreshKey={refreshKey} onItemsChange={refreshItems} />
          </div>
        </div>
      </aside>

      {/* Main chat area */}
      <main className="flex min-w-0 flex-1 flex-col">
        {/* The top bar is a black strip with the wordmark and the tabs, exactly like the black
            title strips on every Duck Game menu screen. */}
        <div className="dg-bar flex items-center gap-2 px-2 py-2 sm:px-3">
          <button
            onClick={() => setSidebarOpen((o) => !o)}
            className="dg-btn dg-btn-quiet flex h-9 w-9 items-center justify-center"
            title="Toggle sidebar"
            aria-label="Toggle sidebar"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              className="dg-pixel"
            >
              <rect x="3" y="3" width="18" height="18" />
              <path d="M9 3v18" />
            </svg>
          </button>

          <h1 className="dg-title dg-outline hidden text-[12px] text-dg-lime sm:block">
            Nova
          </h1>

          {/* Tabs */}
          <div className="ml-auto flex gap-1.5 overflow-x-auto pb-1">
            {TABS.map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`dg-btn min-h-[36px] whitespace-nowrap px-2.5 text-[9px] sm:text-[10px] ${
                  tab === t ? "dg-btn-lime" : "dg-btn-quiet"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-hidden">
          {tab === "chat" ? (
            <ChatPanel onItemsChange={refreshItems} />
          ) : tab === "today" ? (
            <TodayPanel refreshKey={refreshKey} onItemsChange={refreshItems} />
          ) : tab === "routine" ? (
            <RoutinePanel />
          ) : tab === "training" ? (
            <TrainingPanel />
          ) : tab === "calendar" ? (
            <CalendarPanel />
          ) : tab === "magazin" ? (
            <MagazinePanel />
          ) : tab === "lists" ? (
            <ListsPanel refreshKey={refreshKey} />
          ) : (
            <StatsPanel />
          )}
        </div>
      </main>
    </div>
  );
}
