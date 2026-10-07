-- ONE GOAL WITH BOTH A MILESTONE TREE AND A STREAK (his gap list, 2026-09-22, marked priority).
--
-- `goals.kind` was a single switch: 'tree' XOR 'habit'. A 'habit' goal's milestones were ignored
-- ("Steps — they do not move the number above"), a 'tree' goal had no streak — so "Zähler und
-- Meilenstein in einem Ziel" could not exist as data, however the UI dressed it up.
--
-- This adds the third value, 'both', where the milestone tree owns `progress` exactly as for a tree,
-- and the streak is the separate, ledger-derived number the reader already computes for habits
-- (lib/habits.ts). The streak is NEVER stored in `progress`, so the two numbers cannot drift.
--
-- Nothing is backfilled: no existing goal changes kind. This only widens what may be written.
-- Additive + idempotent: safe to re-run.
do $$
begin
  -- Replace the old two-value check created in 0032, so the allowed set becomes
  -- 'tree', 'habit', 'both'. Drop-then-add keeps this re-runnable.
  if exists (select 1 from pg_constraint where conname = 'goals_kind_check') then
    alter table goals drop constraint goals_kind_check;
  end if;
  alter table goals add constraint goals_kind_check check (kind in ('tree', 'habit', 'both'));
end $$;
