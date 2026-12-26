-- THE HISTORY HE ALREADY HAS (2026-12-26) — the ledger starts with more than one row.
--
-- Migration 0066 seeded only what the CHAT of 2026-12-26 said (Chest Press 50 × 9 × 3, 63 kg). But his habit
-- notes in goal_evidence (docs/TRAINING.md §5: "eine Einheit = ein Ledger-Tag, Details in der Notiz") already
-- hold real sets from 18.–23.12. Without them the Training tab would open on an empty curve and he would have
-- to type four sessions he has already written down.
--
-- TRANSCRIBED, NOT INTERPRETED: every load is exactly what his note says, and the `note` column names the day's
-- habit note it came from. What the note gives without a set count (Low Pull 12,5 kg × 10, Reverse Fly 3 @ 10)
-- stays without one — no number is invented to fill a column. "Klimmzüge assistiert @ 21 kg" is an ASSISTANCE
-- weight and not a load, so it is left out on purpose.
--
-- The two chest-press sessions are NOT doubled: the 22.12. Push note ("Brustpresse 9 @ 50 kg") and the chat of
-- 26.12 ("50 kg × 9 × 3") are one lift written twice. 0066 already holds it.
--
-- Source: goal_evidence, goal "Muskeln aufbauen".
insert into training_log (day, kind, exercise, weight_kg, reps, sets, note)
select v.day::date, 'lift', v.exercise, v.weight_kg, v.reps, v.sets, v.note
from (values
  ('2026-12-18', 'shoulder_press', 25.0,  8,   3,   'aus dem Habit-Log: Schulterpresse 3×8 @ 25 kg (letzte Wdh nicht sauber)'),
  ('2026-12-20', 'leg_curl',       8.75,  10,  3,   'aus dem Habit-Log: Legs & Core — Standing Leg Curl 3×10 @ 8,75 kg'),
  ('2026-12-22', 'shoulder_press', 27.5,  8,   3,   'aus dem Habit-Log: Push — Schulterpresse 3×8 @ 27,5 kg'),
  ('2026-12-22', 'triceps',        15.0,  10,  3,   'aus dem Habit-Log: Push — Trizeps Kabelturm 3×10 @ 15 kg'),
  ('2026-12-22', 'reverse_fly',    10.0,  3,   null,'aus dem Habit-Log: Push — Reverse Fly 3 Reps @ 10 kg'),
  ('2026-12-23', 'lat_pulldown',   40.0,  10,  3,   'aus dem Habit-Log: Pull — Latzug 3×10 @ 40 kg'),
  ('2026-12-23', 'low_pull',       12.5,  10,  null,'aus dem Habit-Log: Pull — Low Pull 12,5 kg × 10'),
  ('2026-12-23', 'curls',          4.0,   12,  3,   'aus dem Habit-Log: Pull — Hammer Curl 3×12 @ 4 kg pro Arm')
) as v(day, exercise, weight_kg, reps, sets, note)
where not exists (
  select 1 from training_log t
  where t.day = v.day::date and t.kind = 'lift' and t.exercise = v.exercise
);
