-- 0045: WHAT HIS PHONE IS DOING — where the screen time lives.
--
-- His words, 2026-10-05, when I asked what the Android app should do first:
--   "for the blocking behaviour: in the first step i just want NOVA to see how i use my phone, like which
--    apps i use when. and of course the widgets. No blocking behaviour for now."
--
-- So the app's FIRST job is to be a witness, not a jailer. That is also the better first step for a
-- technical reason worth writing down: reading usage is Android's SANCTIONED mechanism (UsageStatsManager,
-- the API Digital Wellbeing itself uses) and needs one permission he grants by hand. Blocking would have
-- needed an AccessibilityService, which is the fragile, OEM-killed, policy-hostile route. The order he
-- chose is the one with the smaller blast radius.
--
-- WHY SESSIONS AND NOT A DAILY TOTAL. He asked "which apps i use WHEN", which a per-day number cannot
-- answer: 40 minutes of Instagram is a different thing at 07:00 in the morning than at 23:30 in bed. A
-- session row costs ~100 bytes, he generates maybe a few hundred a day, and it keeps the question open
-- instead of answering it wrongly forever. Aggregates are computed on read (see src/lib/usage.ts).
--
-- IDEMPOTENT BY CONSTRUCTION. The phone uploads a rolling window and will re-send sessions it already
-- sent (no client can know for certain what the server received), so (package, started_at) is UNIQUE and
-- an upload of a session that already exists is a no-op rather than a double count. Without this, a
-- retry after a flaky connection would inflate his screen time and there would be no way to tell.
--
-- Additive + idempotent: safe to re-run.

create table if not exists app_usage_sessions (
  id uuid primary key default gen_random_uuid(),
  -- The Android package name ("com.instagram.android") — the only stable identifier an app has.
  package text not null,
  -- What it calls itself on the launcher ("Instagram"). Display only; the package is the identity.
  app_label text,
  started_at timestamptz not null,
  ended_at timestamptz,
  duration_seconds int,
  -- The app's own LOGICAL day, not the calendar date: everything here groups by the day he was awake for,
  -- so "today" in a question and "today" in a usage row mean the same thing.
  day text not null,
  -- Where it came from, so a future iOS or manual entry cannot be mistaken for the Android uploader.
  source text not null default 'android',
  created_at timestamptz not null default now(),
  -- A session is identified by which app it was and when it started. See the note above.
  unique (package, started_at)
);

-- "What did today look like" is the whole read pattern, and it is asked on every usage question.
create index if not exists app_usage_sessions_day_idx on app_usage_sessions (day, started_at);
create index if not exists app_usage_sessions_app_idx on app_usage_sessions (package, day);

-- The roll-up, readable by eye in the SQL editor and cheap enough to be a view rather than a job.
create or replace view app_usage_daily as
select
  day,
  package,
  max(app_label) as app_label,
  sum(coalesce(duration_seconds, 0))::int as seconds,
  count(*)::int as sessions,
  min(started_at) as first_at,
  max(coalesce(ended_at, started_at)) as last_at
from app_usage_sessions
group by day, package;

-- Locked by default ON PURPOSE. This table is written by the phone uploader and read by the assistant,
-- both through the service-role key on the server; it is never queried from a browser with a user session.
-- Enabling RLS with no policy means the public anon key can read exactly nothing, and the service role —
-- which bypasses RLS — is unaffected. The alternative (a permissive policy) would put his phone habits on
-- the open internet keyed only by the anon key that ships in the client bundle.
alter table app_usage_sessions enable row level security;
