-- REST DAYS FOR A HABIT (his report, 2026-12-06).
--
-- His words, about "Handy in Jacke": "das ist gerade bei 3 von 5 und ich glaube, es wird erst als Wochenstreak gezählt,
-- wenn ich alle 5 von 5 mache, aber eigentlich ist es eine Tagesstreak, die einfach am Samstag und Sonntag pausiert
-- oder nicht? Also eigentlich brauchen wir eine andere Mechanik."
--
-- He is describing a habit that is DAILY, with two days off. The app had only two shapes: a day streak (every day
-- required, so a weekend breaks it) or a weekly target (5 of 5, so nothing counts until the week is over and the
-- number never says "3 of 5 weekdays"). Neither is the thing he does.
--
-- `habit_rest_days` lists the weekdays the habit RESTS on: 0 = Sunday … 6 = Saturday (Postgres EXTRACT(DOW)).
-- NULL / empty = every day counts, which is every goal that exists today — so this migration changes no behaviour
-- on its own. A habit with rest days is counted per DAY, the rest days are skipped when walking the streak, and the
-- week's denominator becomes the number of ACTIVE days in that week ("3 von 5").
alter table goals add column if not exists habit_rest_days smallint[];

comment on column goals.habit_rest_days is
  'Weekdays this habit rests on (0=Sun … 6=Sat). Rest days never break a streak and are never required; the weekly denominator becomes the count of active days. NULL = every day counts.';
