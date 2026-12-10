-- ROUTINES (2026-11-29). His ask: "i want a new tab called routine. in this routine tab i can create a routine
-- and i can build routine blocks. when i then start the timer, the routine starts with the first routine block
-- e.g. stretching. it is a timer going to 5 minutes. when it goes over 5 minutes the number becomes red. when i
-- press a button called Done, it moves on to the next routine block … basically what i am hoping is that this
-- will help me streamline my morning."
--
-- A routine is a SEQUENCE, and that is why it is not a list of items: the order and the length of each block are
-- the whole product. It is also not a plan for a day — nothing here becomes a todo, and the Today tab is left
-- exactly as it is.
--
-- `goal_id` is the one connection to the rest of the app: a block that names a STREAK ("Stretching") advances that
-- streak when he presses Done — one tap instead of two (his decision, 2026-11-29). The evidence is written with
-- the same identity a tap on the flame uses, so the database's once-per-day rule still holds.

create table if not exists routines (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists routine_blocks (
  id uuid primary key default gen_random_uuid(),
  routine_id uuid not null references routines(id) on delete cascade,
  title text not null,
  -- Minutes, because that is how he thinks about a block ("a timer going to 5 minutes"). Bounded so a typo
  -- cannot create a nine-hour block.
  minutes int not null default 5 check (minutes between 1 and 180),
  position int not null default 0,
  -- Optional: the streak this block advances. NULL means the block is neutral (no streak, no evidence).
  goal_id uuid references goals(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists routine_blocks_order_idx on routine_blocks (routine_id, position);
create index if not exists routines_position_idx on routines (position);
