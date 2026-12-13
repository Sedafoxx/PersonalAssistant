-- THE ROLE RADAR (2026-12-12). Three professional items a day, chosen for HIS role.
--
-- His ask, verbatim: "ich brauch den feed jedenfalls so nicht mehr. ich brauch mehr den beruflichen kontext."
-- The existing feed is a GOAL feed on purpose — `RANK_SYSTEM` asks "which of this person's active goals does it
-- move him toward?" and `NEWS_CAP_PER_DAY = 2` keeps news out of it. Bolting professional news onto that rubric
-- would fight both, so the radar is its own table with its own question ("what changed in his field that affects
-- his work in the next weeks?") and its own output: THREE items, each with one sentence about what it means for
-- him. A news item is not a goal; pretending otherwise is how the two lists end up half-satisfying both.
--
-- WHY A DAY COLUMN RATHER THAN A "current" FLAG: the radar is a briefing, not a stream. Every day has its own
-- three; yesterday's stay readable instead of being overwritten, which is what makes "und letzte Woche?" answerable
-- and what makes a bad run visible afterwards (the same reason feed_items keeps `surfaced_day`).
--
-- `url_norm` + the unique index IS the dedupe: the same article reached through two queries is one row, so one day
-- can never show the same link twice — the arXiv-five-times bug the feed already paid for.

create table if not exists role_news (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  rank smallint not null,
  title text not null,
  url text not null,
  url_norm text not null,
  outlet text,
  published_at timestamptz,
  why text not null,
  tag text,
  score smallint not null,
  created_at timestamptz not null default now(),
  unique (day, url_norm)
);

comment on column role_news.why is
  'One sentence, second person: what this means for HIS role. Never a summary of the article — the reason it is here.';
comment on column role_news.tag is
  'register | tooling | industry | role | research — the kind of signal, capped per day so three of a kind cannot fill the briefing.';

create index if not exists role_news_day_idx on role_news (day, rank);
