-- A streak that can count AMOUNTS, not only yes/no.
--
-- FROM HIS OWN GAP LIST (idea "Nova — Fähigkeiten & Lücken", 2026-09-22): "Streak kennt nur ja/nein,
-- kein Zähler (eine Seite vs. 20 Seiten)". And from the conversation that created the reading streak:
-- "Wir machen einfach eine Seite pro Tag" — a page is a UNIT, and the ledger could only ever say
-- whether a day had evidence, never how much. So a day that proved twenty pages was indistinguishable
-- from one that proved a single page, and there was no way to say "at least one page".
--
-- TWO ADDITIONS, both backward compatible:
--   1. `goal_evidence.amount` (default 1) — how much of it happened in that event. Every existing
--      row is 1, which is exactly what the old binary ledger meant, and every existing writer
--      (task, reflection, checklist, manual) keeps passing nothing.
--   2. `goals.habit_target` (null = any) — the daily amount that makes a day COUNT. With null the
--      rule is unchanged: any evidence counts the day. With a target, a day whose amounts add up to
--      less than it is simply not a day for the streak — which is the difference between "I opened
--      the book" and "I read a page".
--
-- The streak still counts DAYS, never amounts: a day is done or it is not. The amount only decides
-- whether the day was done, and it is shown back ("last: 20") so a big day looks like a big day.
--
-- Additive + idempotent: safe to re-run.
alter table goal_evidence
  add column if not exists amount numeric not null default 1;

alter table goals
  add column if not exists habit_target numeric;

do $$
begin
  -- Checked in the database, like kind and habit_sources: an amount of 0 would silently make a day
  -- impossible to count, and a negative one would subtract from the day's total.
  if not exists (select 1 from pg_constraint where conname = 'goal_evidence_amount_check') then
    alter table goal_evidence add constraint goal_evidence_amount_check check (amount > 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'goals_habit_target_check') then
    alter table goals add constraint goals_habit_target_check
      check (habit_target is null or habit_target > 0);
  end if;
end $$;

-- The reading streak is the one habit whose unit he named himself ("eine Seite pro Tag"), so it gets
-- its target set here rather than being left as an undifferentiated counter. A target of 1 changes
-- nothing about how it has counted so far — it only makes "one page" explicit, and gives the amount
-- somewhere to mean something.
update goals
   set habit_target = 1
 where kind = 'habit'
   and habit_target is null
   and title = 'Eine Seite lesen';
