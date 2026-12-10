-- WEEK TODOS (2026-11-22). A todo that belongs to a WEEK, not to a day.
--
-- His ask, verbatim: "in the today tab, i want weekly todos, so like if i say i wanna do sth this week, or when
-- i say on sunday when i do the sunday reflection that i want to have my week planned, i want the todos to be
-- collected there. so i guess after the streaks, another todo section for weekly stuff."
--
-- WHY A COLUMN AND NOT `due_date` OR THE BACKLOG:
--   · `due_date` is a DEADLINE. "I want to do this sometime this week" is not a promise to a calendar, and
--     writing one there would make it show up under "Due / overdue" the moment Sunday came — a fake debt.
--   · the BACKLOG is "someday". Mixing a week's intention into it loses the one distinction he is asking for.
--
-- THE RULE THAT KEEPS THE LISTS DISJOINT is `planned_for IS NULL`: an item is in the week bucket only while it
-- has no day. "→ today" sets `planned_for` and clears `planned_week`, in one update, so nothing appears in two
-- sections at once (that is the duplicate he has reported about three different features).
--
-- The value is the MONDAY of the week (YYYY-MM-DD), so every comparison is a plain calendar-day string and no
-- timezone can move an item into the wrong week. lib/week.ts `mondayOf()` is the only place that computes it.

alter table items add column if not exists planned_week date;

comment on column items.planned_week is
  'Monday of the week this todo belongs to (YYYY-MM-DD). NULL when it is planned for a day or sits in the backlog.';

-- Partial: only week items are ever searched by this column, and they are a small slice of the table.
create index if not exists items_planned_week_idx
  on items (planned_week)
  where planned_week is not null;
