-- THE FOUR HORIZONS ON TODAY (2026-12-25, his ask):
--   "im today tab, ich will die daily componente, die weekly componente, die monthly und die yearly. und jedes
--    dieser sections soll einerseits todos enthalten können und andererseits, wenn ich ziele hab, die kein todo
--    haben, dann will ich dass qualitativ da was steht also ein vorsatz oder sowas."
--
-- TWO THINGS ARE MISSING TODAY:
--   1. a month and a year bucket for todos. `planned_for` is the day and `planned_week` the week (0052); a
--      task that belongs to "this month" has nowhere to live. Exactly the same shape as the week column, so
--      the same rule holds: a todo sits in ONE bucket.
--   2. the VORSATZ. Not a todo and not a measurable goal — his example: "ich will overall offener sein
--      gegenüber menschen. das kann man nicht messen aber ich kann das täglich lesen und mir dessen bewusst
--      werden." It has no checkbox and no target; it has a horizon, and the Today tab shows it in that
--      section so it is read.
--
-- Additive and idempotent.

alter table items
    add column if not exists planned_month text,
    add column if not exists planned_year text;

comment on column items.planned_month is
    'YYYY-MM. The todo belongs to this MONTH (the monthly section on Today). A todo sits in one bucket: planned_for / planned_week / planned_month / planned_year.';
comment on column items.planned_year is
    'YYYY. The todo belongs to this YEAR (the yearly section on Today).';

create index if not exists items_planned_month_idx
    on items (planned_month)
    where planned_month is not null;

create index if not exists items_planned_year_idx
    on items (planned_year)
    where planned_year is not null;

create table if not exists vows (
    id          uuid primary key default gen_random_uuid(),
    -- 'day' | 'week' | 'month' | 'year' — the section on Today it is read in.
    horizon     text not null check (horizon in ('day', 'week', 'month', 'year')),
    text        text not null,
    active      boolean not null default true,
    created_at  timestamptz not null default now(),
    updated_at  timestamptz not null default now()
);

comment on table vows is
    'Vorsätze: qualitative directions that are NOT todos and cannot be measured (his example: "offener sein gegenüber menschen"). Read in their horizon section on Today; no checkbox, no target, no score.';

create index if not exists vows_horizon_idx
    on vows (horizon)
    where active;
