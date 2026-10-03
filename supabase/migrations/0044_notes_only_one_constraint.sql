-- 0044 — ONE AUTHORITY FOR items.type.
--
-- 0043 added `items_type_todo_or_note` next to a constraint it did not know about. The probe found the
-- live database already carries `items_type_check` permitting (todo, note, idea) — and that constraint
-- appears NOWHERE in this repo: neither `items` nor that constraint is created by any migration, so the
-- base schema lives outside this directory. I found it by reading pg_constraint, not by reading the repo,
-- which is the only reason it did not stay hidden.
--
-- Two check constraints on one column is not enforcement, it is a coin flip for the next person: the
-- permissive one still declares 'idea' legal, so the day anyone drops the stricter one — or rebuilds the
-- table from the original schema — the third type walks back in with nothing to stop it. The merge he
-- asked for ("merge notes and ideas into just notes. i dont need to distinguish those 2") has to survive
-- the next schema rebuild, so this replaces the old constraint instead of shadowing it: ONE constraint,
-- the familiar name, the merged rule.
--
-- Safe by construction: if any row outside (todo, note) exists, this names the count and changes nothing,
-- rather than failing halfway with the old constraint already dropped.

do $$
declare
  stragglers integer;
begin
  select count(*) into stragglers from items where type not in ('todo', 'note');

  if stragglers > 0 then
    raise warning '0044: % item row(s) outside (todo, note) — constraints left untouched', stragglers;
    return;
  end if;

  alter table items drop constraint if exists items_type_todo_or_note;
  alter table items drop constraint if exists items_type_check;
  alter table items add constraint items_type_check check (type in ('todo', 'note'));

  raise notice '0044: items.type now has exactly one constraint (items_type_check: todo | note)';
end $$;
