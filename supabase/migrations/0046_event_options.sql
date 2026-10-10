-- EVENT OPTIONS — an event he MIGHT go to, not an appointment he has.
--
-- His note, 2026-10-10 ("App-Idee: Event-Tab mit Poster-Analyse") in his own words:
--   "Event-Tab bzw. Kalender-Integration für Event-Möglichkeiten (nicht fixe Termine). … Der Assistent
--    analysiert die Inhalte (Datum, Ort, Uhrzeit, Art des Events). Das Event wird als MÖGLICHKEIT im
--    Kalender eingetragen — als Option, nicht als gebuchter Termin. So verstopfen unverbindliche Ideen
--    nicht den Kalender. Am fraglichen Tag wird beim Tagesplanen kurz in die Optionen geschaut, und der
--    Assistent schlägt vor: 'man könnte dort und dort hingehen'."
--
-- WHY A SEPARATE TABLE and not `items` (todo/note) — three reasons, all his:
--   1. On 2026-10-03 he merged notes and ideas ("i dont need to distinguish those 2"), so `items` has
--      exactly TWO types on purpose. A third would reopen that decision.
--   2. An option is neither a task (nothing is owed) nor a note (it has a DATE and a PLACE). It is a
--      possibility with a time window — the shape the calendar needs.
--   3. Options must never be counted as open todos, evidence for a goal, or a commitment. Keeping them
--      in their own table makes that structurally true instead of a rule someone has to remember.
--
-- `day` is the APP day (same 04:00 boundary as todos and the chat dividers). `start_time` is free text
-- "HH:MM" on purpose: a poster often says "doors 19:30" or nothing at all, and a real `time` column
-- would force a precision he does not have. Status never leaves this table — an option becoming a real
-- appointment is a deliberate act in the calendar, not a side effect.
create table if not exists event_options (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  day        date not null,
  start_time text,
  end_time   text,
  location   text,
  kind       text not null default 'other'
             check (kind in ('concert', 'market', 'talk', 'exhibition', 'sport', 'food', 'meetup', 'other')),
  note       text,
  source     text not null default 'chat',
  status     text not null default 'idea'
             check (status in ('idea', 'planned', 'attended', 'skipped')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists event_options_day_idx on event_options (day);

-- A soft dedupe guard, like list_items: the same title on the same day is one option, so sending the
-- same poster twice cannot litter the calendar with twins. Different day = a genuinely different
-- occurrence, and that is allowed.
create unique index if not exists event_options_day_title_uniq
  on event_options (day, lower(btrim(title)));
