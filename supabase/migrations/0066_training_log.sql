-- TRAINING LOG (2026-12-26) — what he actually lifted, and what the scale said.
--
-- His ask: "ich will einen trainingstab mit zielen usw und tracking und auch diesem bild zur motivation."
--
-- WHY A TABLE AND NOT MEMORY FACTS: memory_facts holds the LATEST value of a key (chest_press = "50 kg × 9"),
-- which is what Nova needs to talk about it — but a training tab must show the HISTORY: 50×9 in December, 52,5×8
-- in January. The doc (docs/TRAINING.md §5) keeps both rules: Nova's numbers stay memory facts, the ledger of
-- sets and weigh-ins lives here.
create table if not exists training_log (
  id bigserial primary key,
  day date not null,
  -- 'lift' = a working set on a machine, 'weight' = a bodyweight reading on the scale
  kind text not null check (kind in ('lift', 'weight')),
  -- for kind='lift': the machine key (chest_press, shoulder_press, …). NULL for a weigh-in.
  exercise text,
  -- for 'lift': the load; for 'weight': the bodyweight in kg
  weight_kg numeric(6, 2) not null,
  reps int,
  sets int,
  note text,
  created_at timestamptz not null default now()
);

-- "the last sets of this machine" and "the weigh-ins of the last weeks" are the two reads the tab makes.
create index if not exists training_log_lift_idx on training_log (exercise, day desc) where kind = 'lift';
create index if not exists training_log_weight_idx on training_log (day desc) where kind = 'weight';

-- ONE NOTE FOR ONE TRUTH: his numbers from the conversation of 2026-12-26 (docs/TRAINING.md §1) — so the tab has
-- today's state before he logs the next session. No guard against duplicates on purpose: if he logs it again
-- tomorrow, that is a new session, not a mistake.
insert into training_log (day, kind, exercise, weight_kg, reps, sets, note)
select '2026-12-26', 'lift', 'chest_press', 50, 9, 3, 'aus dem Chat (docs/TRAINING.md)'
where not exists (select 1 from training_log where kind = 'lift' and exercise = 'chest_press');

insert into training_log (day, kind, weight_kg, note)
select '2026-12-26', 'weight', 63, 'aus dem Chat (docs/TRAINING.md)'
where not exists (select 1 from training_log where kind = 'weight');

-- The motivation picture lives in the private chat-media bucket (not in public/, not in git): its path.
insert into app_settings (key, value)
values ('training_motivation_image', '')
on conflict (key) do nothing;
