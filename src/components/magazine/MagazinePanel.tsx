"use client";

import { useCallback, useEffect, useState } from "react";

// THE MAGAZINE TAB — the feed tab's replacement (his call, 2026-12-13: "ich will den Feedtab komplett damit
// ersetzen … ein schön designten feed, so wie als wär ich auf einer Website … meine Zeitschrift … Sonntag
// abend").
//
// THREE PARTS, IN THIS ORDER, and the order is the point:
//   1. "diese Woche unterwegs" — what the daily radar found since Monday, collapsed by default. This is why the
//      tab has something to show on a Tuesday instead of an empty page waiting for Sunday.
//   2. THE ISSUE — cover line, lead with its own picture, short pieces, a closing paragraph. Longer, calmer
//      type than the rest of the app, because this is the one screen built to be read rather than tapped.
//   3. THE SHELF — the last issues, one line each. A magazine that can be scrolled forever is a feed again, so
//      it ends here.
//
// NO INFINITE LIST, NO FILTERS, NO UNREAD COUNT. Every one of those turns a magazine into another thing to skip.

interface IssueItem {
  headline: string;
  body: string;
  url: string;
  outlet: string | null;
  published_at: string | null;
  /** No text could be read — behind a paywall. Marked, never invented over. */
  paywalled?: boolean;
}

interface IssueLead extends IssueItem {
  image: string | null;
}

/**
 * THE EXTRAS (2026-12-16, his ask: "mach dieses magazin länger. probier ein paar mehr dinge aus und soo und ich
 * kann dir dann feedback geben was ich mehr mag und was weniger"). Every field is optional — an issue without
 * them renders exactly as before, and he can say which of these he wants to keep.
 */
interface IssueBrief {
  headline: string;
  body: string;
  url: string;
  outlet: string | null;
}

interface IssueExtras {
  briefs: IssueBrief[];
  callout: { label: string; text: string } | null;
  quote: { text: string; source: string | null } | null;
  term: { name: string; text: string } | null;
  tryThis: string | null;
}

interface Issue {
  weekStart: string;
  title: string;
  dek: string | null;
  lead: IssueLead;
  sections: { name: string; items: IssueItem[] }[];
  closing: string | null;
  greeting: string | null;
  sources: { headline: string; url: string; outlet: string | null }[];
  extras?: IssueExtras | null;
  itemCount: number;
  createdAt: string;
}

interface Payload {
  current: Issue | null;
  shelf: Issue[];
  error?: string;
}

function weekRange(weekStart: string): string {
  const from = new Date(`${weekStart}T12:00:00`);
  const to = new Date(from);
  to.setDate(to.getDate() + 6);
  const fmt = (d: Date) => d.toLocaleDateString("de-AT", { day: "numeric", month: "long" });
  return `${fmt(from)} – ${fmt(to)}`;
}

function shortDay(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("de-AT", { day: "numeric", month: "numeric" });
}

function Byline({ item }: { item: IssueItem }) {
  const bits = [item.outlet, shortDay(item.published_at), item.paywalled ? "hinter der Paywall" : null].filter(Boolean);
  return <p className="mt-1 text-[10px] uppercase tracking-wide text-dg-bevel-dark">{bits.join(" · ")}</p>;
}

function Prose({ text }: { text: string }) {
  return (
    // THE INK IS THE BACKGROUND (2026-12-13, his report: "im Block 'was das für dich heißt' die schrift ist
    // schwarz? also ich les da nix"): `--dg-ink` is #0a0a0c, the page colour. Every place that used `text-dg-ink`
    // for body copy was black on black — here, in the section pieces, in the week column and in the shelf.
    <div className="mt-2 space-y-2 text-[14px] leading-relaxed text-white/85 font-serif">
      {text.split(/\n+/).map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  );
}

export function MagazinePanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/role-issue");
      const json = (await res.json()) as Payload;
      setData(json);
    } catch {
      setData({ current: null, shelf: [] });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const issue = data?.current ?? null;
  const shelf = data?.shelf ?? [];

  return (
    <div className="h-full overflow-y-auto overscroll-contain">
      <div className="mx-auto max-w-[40rem] px-4 py-5 pb-20 space-y-6">
        {/* THE WEEK-COLUMN IS GONE (2026-12-16, his call: "gib diese weirde link sammlung im magazin tab oben
            weg. ich will nur ein schönes magazin lowkey"). It was a list of link + one line + outlet above the
            edition — a feed again, in the one place that exists to not be one. The tab starts with the magazine. */}

        {loading ? <p className="text-xs text-dg-muted">Lade die Ausgabe…</p> : null}

        {/* 2. THE ISSUE. */}
        {!loading && !issue ? (
          <section className="dg-panel p-4">
            <p className="text-[10px] uppercase tracking-wide text-dg-bevel">Noch keine Ausgabe</p>
            <p className="mt-1 text-sm text-white/85">
              Die erste erscheint am Sonntag um 18:30.
            </p>
          </section>
        ) : null}

        {issue ? (
          <article>
            <header className="border-b-[3px] border-black pb-3">
              {/* HIS CORRECTION (2026-12-16): "da steht letzte ausgabe 7.12. - 13.12. … da soll einfach der
                  zeitraum stehn wo es gültig ist" — no editorial label in front of the range, just the week the
                  edition covers. Whether the edition is this week's is visible from the date itself. */}
              <p className="text-[10px] uppercase tracking-[0.2em] text-dg-bevel">
                {weekRange(issue.weekStart)}
              </p>
              <h1 className="mt-1 text-2xl font-bold leading-tight text-white">{issue.title}</h1>
              {issue.dek ? <p className="mt-1 text-sm text-dg-muted">{issue.dek}</p> : null}
            </header>

            {issue.greeting ? (
              <aside className="mt-4 border-l-[3px] border-dg-cyan bg-dg-panel/60 px-3 py-2">
                <p className="text-[10px] uppercase tracking-wide text-dg-bevel">Nova über deine Woche</p>
                <p className="mt-1 text-[13px] leading-relaxed text-dg-cyan/90">{issue.greeting}</p>
              </aside>
            ) : null}

            {/* THE LEAD — the one piece with a picture and room to breathe. */}
            <section className="mt-5">
              {issue.lead.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={issue.lead.image}
                  alt=""
                  className="mb-3 w-full border-[3px] border-black object-cover"
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
              ) : null}
              <h2 className="text-xl font-bold leading-snug text-white">
                <a
                  href={issue.lead.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="hover:text-dg-cyan"
                >
                  {issue.lead.headline}
                </a>
              </h2>
              <Byline item={issue.lead} />
              <Prose text={issue.lead.body} />
            </section>

            {/* KURZ & WICHTIG — the small items, one or two sentences each, each with its link. */}
            {issue.extras?.briefs?.length ? (
              <section className="mt-6">
                <h3 className="border-t border-dg-bevel-dark/60 pt-2 text-[10px] uppercase tracking-[0.2em] text-dg-cyan">
                  Kurz & wichtig
                </h3>
                <ul className="mt-2 space-y-3">
                  {issue.extras.briefs.map((b) => (
                    <li key={b.url || b.headline} className="border-l-2 border-dg-cyan/25 pl-2">
                      <h4 className="text-[14px] font-semibold leading-snug text-white">
                        <a href={b.url} target="_blank" rel="noreferrer noopener" className="hover:text-dg-cyan">
                          {b.headline}
                        </a>
                      </h4>
                      <p className="mt-1 text-[13px] leading-relaxed text-white/85 font-serif">{b.body}</p>
                      {b.outlet ? (
                        <p className="mt-1 text-[10px] uppercase tracking-wide text-dg-bevel-dark">{b.outlet}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {issue.sections.map((section) => (
              <section key={section.name} className="mt-6">
                <h3 className="border-t border-dg-bevel-dark/60 pt-2 text-[10px] uppercase tracking-[0.2em] text-dg-cyan">
                  {section.name}
                </h3>
                <ul className="mt-2 space-y-4">
                  {section.items.map((item) => (
                    <li key={item.url}>
                      <h4 className="text-[15px] font-semibold leading-snug text-white">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="hover:text-dg-cyan"
                        >
                          {item.headline}
                        </a>
                      </h4>
                      <Byline item={item} />
                      <p className="mt-1 text-[13px] leading-relaxed text-white/85 font-serif">{item.body}</p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            {/* ZITAT — verbatim from an excerpt, or it would not be here at all (see groundedIn). */}
            {issue.extras?.quote ? (
              <blockquote className="mt-7 border-l-[3px] border-dg-cyan pl-3">
                <p className="text-[18px] leading-relaxed text-white/90 font-serif italic">
                  {/* German quotes on both sides — an ASCII " here is an ESLint error that fails the build. */}
                  „{issue.extras.quote.text}“
                </p>
                {issue.extras.quote.source ? (
                  <footer className="mt-1 text-[10px] uppercase tracking-wide text-dg-bevel-dark">
                    — {issue.extras.quote.source}
                  </footer>
                ) : null}
              </blockquote>
            ) : null}

            {/* BEGRIFF DER WOCHE — one term, explained so he can use it in a meeting. */}
            {issue.extras?.term ? (
              <section className="mt-7 border-[3px] border-black bg-dg-panel/50 px-3 py-3">
                <p className="text-[10px] uppercase tracking-wide text-dg-bevel">Begriff der Woche</p>
                <h4 className="mt-1 text-[16px] font-bold leading-snug text-white">{issue.extras.term.name}</h4>
                <div className="mt-1 space-y-2 text-[14px] leading-relaxed text-white/85 font-serif">
                  {issue.extras.term.text.split(/\n+/).map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </div>
              </section>
            ) : null}

            {/* ZAHL DER WOCHE — a number from the material, and why it matters. */}
            {issue.extras?.callout ? (
              <section className="mt-7">
                <p className="text-[10px] uppercase tracking-wide text-dg-bevel">{issue.extras.callout.label}</p>
                <p className="mt-1 text-[19px] leading-snug text-dg-cyan font-serif">{issue.extras.callout.text}</p>
              </section>
            ) : null}

            {issue.closing ? (
              <section className="mt-6 border-[3px] border-black bg-dg-well px-3 py-3">
                <p className="text-[10px] uppercase tracking-wide text-dg-bevel">Was das für deine Woche heisst</p>
                <p className="mt-1 text-[14px] leading-relaxed text-white font-serif">{issue.closing}</p>
              </section>
            ) : null}

            {/* PROBIER DAS — the one thing he could actually do this week. */}
            {issue.extras?.tryThis ? (
              <section className="mt-6 border-l-[3px] border-dg-cyan bg-dg-well px-3 py-3">
                <p className="text-[10px] uppercase tracking-wide text-dg-bevel">Probier das diese Woche</p>
                <p className="mt-1 text-[14px] leading-relaxed text-white/90 font-serif">{issue.extras.tryThis}</p>
              </section>
            ) : null}

            {issue.sources.length ? (
              <details className="mt-4">
                <summary className="cursor-pointer text-[10px] uppercase tracking-wide text-dg-bevel-dark">
                  Quellen · {issue.sources.length}
                  <span className="normal-case"> · gebaut aus {issue.itemCount} Radar-Einträgen</span>
                </summary>
                <ul className="mt-2 space-y-1">
                  {issue.sources.map((src) => (
                    <li key={src.url} className="text-[11px] leading-snug text-dg-muted break-words">
                      <a href={src.url} target="_blank" rel="noreferrer noopener" className="hover:text-dg-cyan">
                        {src.outlet ?? "?"} — {src.headline}
                      </a>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </article>
        ) : null}

        {/* 3. THE SHELF — it ends here, on purpose. */}
        {shelf.length ? (
          <section className="border-t-[3px] border-black pt-3">
            <p className="text-[10px] uppercase tracking-[0.2em] text-dg-bevel">Frühere Ausgaben</p>
            <ul className="mt-2 space-y-1">
              {shelf.map((old) => (
                <li key={old.weekStart} className="flex items-baseline gap-2">
                  <span className="text-[10px] uppercase text-dg-bevel-dark">{weekRange(old.weekStart)}</span>
                  <span className="truncate text-[13px] text-white/90">{old.title}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[10px] text-dg-bevel-dark">
              Die Ausgabe bleibt, wie sie war — nachträglich wächst sie nicht.
            </p>
          </section>
        ) : null}
      </div>
    </div>
  );
}
