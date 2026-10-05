-- 0047: THE MORNING INTENTION, and the evening that looks back at it.
--
-- His note of 2026-10-05, "Intentional Journaling: Morgen-Intention + Abend-Reflexion" (idea from a
-- podcast): instead of ONLY defining to-dos, ask what the day is FOR.
--
--   MORGEN (2 Min):  Worauf will ich heute stolz sein — in einem Satz? / Worum geht es heute wirklich
--                    (eine Sache, nicht zehn)? / Wofür bin ich gerade dankbar? / Eine Sache, die ich
--                    heute NICHT mache (Schutz vor dem Tag).
--   ABEND:           Impact-Check zuerst, dann was gut lief, wo ich im Autopilot war, und woran ich
--                    morgen als Erstes anknüpfe.
--   UND IN DER APP:  "Impact-Ziel als eigenes Feld am Tag (nicht in der Aufgabenliste), damit es nicht als
--                    weiteres To-do missverstanden wird" — which is why this is a TABLE and not an item.
--
-- WHY A SEPARATE TABLE and not columns on daily_reflections: the intention is written in the MORNING and
-- read all day. A reflection row is created in the evening. Sharing one row would mean the intention only
-- exists once the reflection does, i.e. it would be invisible exactly when it is needed — during the day,
-- when the plan is being made and when a nudge should be measured against it.
--
-- Gratitude is a LIST that accumulates across days (his note: "Dankbarkeit als Liste, die sich über die
-- Wochen aufbaut — Muster werden sichtbar"). jsonb rather than a join table: it is three short strings a
-- day, read as a set, and the pattern he wants comes from scanning days, not from querying a relation.
--
-- Additive + idempotent: safe to re-run.

create table if not exists daily_intentions (
  id uuid primary key default gen_random_uuid(),
  day text not null unique,
  -- "Worauf will ich heute stolz sein — in einem Satz?" One sentence, deliberately: a paragraph cannot be
  -- looked back at, and the evening check reads it aloud.
  impact text,
  -- "Worum geht es heute wirklich?" The ONE thing, not ten.
  focus text,
  -- "Wofür bin ich gerade dankbar?" 1-3 things, in the morning rather than only at night.
  gratitude jsonb not null default '[]'::jsonb,
  -- "Eine Sache, die ich heute NICHT mache" — protection for the day, and the easiest thing to forget.
  not_today text,
  -- Whether the 2-minute step was actually done, so a streak can exist without a form being filled in.
  completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists daily_intentions_day_idx on daily_intentions (day desc);

-- The evening looks back: the impact check comes FIRST (his note: "Frage zuerst, dann speichern"), and the
-- autopilot question is the one that turns a mood into something he can act on.
alter table daily_reflections add column if not exists impact_check text;
alter table daily_reflections add column if not exists autopilot text;

-- Written by the conversation through the service role, like every other table here: RLS with no policy
-- means the public anon key reads nothing, and the service role (which bypasses RLS) is unaffected.
alter table daily_intentions enable row level security;
