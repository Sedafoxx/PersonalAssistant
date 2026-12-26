-- EINE ÜBUNG, EIN NAME (2026-12-26) — und die letzte echte Einheit, die noch fehlte.
--
-- Sein Sport-Topic führt die Geräte schon unter eigenen Keys; der Trainingstab hatte für zwei davon Zwillings-Keys
-- erfunden (`triceps` neben `cable_tower_triceps_pull`, `curls` neben `hammer_curl`). Genau der Fehler, vor dem
-- docs/TRAINING.md §5 warnt ("brustpresse neben chest_press ist der Fehler von 2026-12-22"). Der Ledger zieht
-- nach, damit Tab und Novas Mund dieselbe Übung meinen.
update training_log set exercise = 'cable_tower_triceps_pull' where exercise = 'triceps';
update training_log set exercise = 'hammer_curl' where exercise = 'curls';

-- Die Beinstrecke vom 29.11. stand nur im Gedächtnis (memory_facts: leg_extension = "3×12 @ 12,5 kg (29.11.)") und
-- fehlte in der Kurve. Nachgetragen, woertlich wie sie dort steht. "leg_raise_dip 3×12" hat kein Gewicht und
-- damit keine Zeile (weight_kg is not null) — und die Beinpresse-Einheit mit Schwindel bleibt absichtlich
-- draussen: memory_facts führt sie als "Gewicht unklar (90 oder 100)". Keine erfundene Zahl.
insert into training_log (day, kind, exercise, weight_kg, reps, sets, note)
select '2026-11-29', 'lift', 'leg_extension', 12.5, 12, 3,
       'aus dem Gedächtnis (Sport: leg_extension 3×12 @ 12,5 kg, 29.11.)'
where not exists (
  select 1 from training_log where kind = 'lift' and exercise = 'leg_extension' and day = '2026-11-29'
);
