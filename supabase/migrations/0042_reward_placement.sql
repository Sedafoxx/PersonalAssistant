-- 0042: where he put things.
--
-- WHY A TABLE AND NOT COLUMNS ON reward_owned: a piece of furniture is placed as a THING IN THE ROOM,
-- not as a purchase. He can own three lamps and only one of them is on the floor at a time, and what he
-- moves is the lamp that is standing there. So the placement belongs to the SLOT ("the desk is here"),
-- which is also what makes dragging it a single row to write rather than a per-copy puzzle.
--
-- Absent = the slot's designed position (see SLOTS in src/lib/reward-art.ts), so a room he has never
-- arranged looks exactly as intended, and the table only ever holds his own overrides.
--
-- Additive + idempotent: safe to re-run.

create table if not exists reward_placement (
  slot text primary key,
  -- Pixel units in the room's own coordinate space (176x120), the same space the sprites are drawn in.
  x integer not null,
  y integer not null,
  updated_at timestamptz not null default now()
);
