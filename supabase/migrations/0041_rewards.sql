-- 0041: coins — earned by achieving things, spent on a room.
--
-- WHY A LEDGER AND NOT A BALANCE COUNTER. A number you increment is a number that can be incremented
-- twice: a re-run of the nightly award, or two taps on a slow button, and money exists that nobody
-- earned. Here every coin is a ROW with a named source — the task that was finished, the habit day
-- that was recorded, the milestone that was completed — and the unique index on (kind, source_ref)
-- means the same achievement can only ever pay ONCE, no matter how often the scan runs. The balance
-- is then sum(amount), which also answers "where did these coins come from" without guesswork, and
-- makes the whole economy auditable in the same way the rest of this app is.
--
-- The amounts and what counts as an achievement live in src/lib/rewards.ts (the EARN table), because
-- those are product decisions, not schema ones. This file only stores the consequences.

create table if not exists coin_ledger (
  id uuid primary key default gen_random_uuid(),
  -- 'task' | 'habit_day' | 'milestone' | 'goal' | 'spend'
  kind text not null,
  -- Earning rows: the id of the thing that earned it (items.id, goal_evidence.id, goal_milestones.id,
  -- goals.id). Spending rows: the purchase uuid. Unique with kind — that is the anti-mint rule.
  source_ref text not null,
  -- Positive to earn, negative to spend. Never zero: a zero row would be a lie in a ledger.
  amount integer not null,
  -- Human-readable, shown in the panel: "finished: Buy the screws", "bought: STEEL DESK".
  note text,
  created_at timestamptz not null default now(),
  constraint coin_ledger_amount_not_zero check (amount <> 0)
);

create unique index if not exists coin_ledger_source_idx on coin_ledger (kind, source_ref);
create index if not exists coin_ledger_created_idx on coin_ledger (created_at desc);
create index if not exists coin_ledger_kind_idx on coin_ledger (kind);

-- WHAT HE OWNS. One row per catalogue item; the catalogue itself is CODE (src/lib/reward-art.ts),
-- because it is content I author rather than user data — and because a sprite belongs next to the
-- numbers that price it. copies is what makes the next one dearer.
create table if not exists reward_owned (
  item_id text primary key,
  copies integer not null default 1,
  -- What he has actually paid for this item, in total. Lets the panel say "you spent 240 on desks".
  coins_spent integer not null default 0,
  first_bought_at timestamptz not null default now(),
  last_bought_at timestamptz not null default now(),
  constraint reward_owned_copies_positive check (copies > 0)
);

-- WHICH ONE IS IN THE ROOM, when he overrides the automatic choice. Absent = the highest tier he
-- owns is shown. Present = he decided that the wooden desk was nicer, and the app respects it.
create table if not exists reward_display (
  slot text primary key,
  item_id text not null,
  updated_at timestamptz not null default now()
);
