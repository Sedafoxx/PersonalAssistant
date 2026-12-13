"use client";

import { useEffect, useState } from "react";

// THE PROFESSIONAL BRIEFING ON TODAY (his ask, 2026-12-12: "ich brauch den feed jedenfalls so nicht mehr. ich
// brauch mehr den beruflichen kontext").
//
// Three items, and the reason each one is here. DELIBERATELY NOT A FEED: no infinite list, no filters, no
// unread counter — the failure mode of a news reader is that it becomes another thing to skip. Two items on a
// quiet day is a complete answer, and the block says which day it belongs to when today's run has not happened
// yet, so old news never passes itself off as this morning's.
//
// The headline is a link (the one thing a briefing must do is let him read the source); the grey sentence under
// it is Nova's, and it is the product. If it is missing the card renders nothing: three naked links are a feed.

interface RoleItem {
  rank: number;
  title: string;
  url: string;
  outlet: string | null;
  published_at: string | null;
  why: string;
  tag: string | null;
  score: number;
}

interface Radar {
  day: string;
  isToday: boolean;
  items: RoleItem[];
}

function shortDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("de-AT", { day: "numeric", month: "numeric" });
}

function dayLabel(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("de-AT", { weekday: "short", day: "numeric", month: "numeric" });
}

const TAGS: Record<string, string> = {
  register: "Regulierung",
  tooling: "Werkzeug",
  industry: "Markt",
  role: "Rolle",
  research: "Forschung",
};

export function RoleRadarBlock({ day }: { day: string }) {
  const [radar, setRadar] = useState<Radar | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/role-radar?day=${day}`)
      .then((r) => r.json())
      .then((d: Radar & { error?: string }) => {
        if (alive && !d.error) setRadar(d);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [day]);

  if (!radar || radar.items.length === 0) return null;

  return (
    <section className="mb-3 border-l-[3px] border-dg-cyan/50 bg-dg-panel/40 px-3 py-2">
      <p className="text-[9px] uppercase tracking-wide text-dg-bevel">
        Beruf · {radar.isToday ? "heute" : dayLabel(radar.day)}
        <span className="normal-case text-dg-bevel-dark"> · was das für dich heisst</span>
      </p>
      <ul className="mt-1 space-y-2">
        {radar.items.map((item) => (
          <li key={item.url}>
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer noopener"
              className="block text-[13px] leading-snug text-dg-ink break-words hover:text-dg-cyan"
            >
              {item.title}
            </a>
            <p className="text-[10px] text-dg-bevel-dark">
              {[item.outlet, shortDate(item.published_at), item.tag ? TAGS[item.tag] ?? item.tag : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <p className="text-[12px] leading-relaxed text-dg-cyan/90 break-words">{item.why}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
