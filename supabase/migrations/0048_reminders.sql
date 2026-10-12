-- REMINDERS: an item that has to BUZZ AT A TIME (his ask, 2026-10-12: "remind me then e.g. 15:00 or on the
-- 25.10. that i need to do ... then it should send me a notification on my phone via app and it needs to be
-- reliable").
--
-- `items.notification_time` already existed, and so did the web-push sender. What was missing is what makes
-- a reminder RELIABLE, and that is two stamps — one per failure mode he would feel:
--
--   notified_at   The moment the SERVER pushed it (web push). Idempotence: two overlapping runs, a retry
--                 after a timeout, or a manual trigger must never buzz the same reminder twice.
--
--   scheduled_at  The moment the PHONE took it. The Nova Android app pulls upcoming reminders and schedules
--                 an exact local alarm for each (AlarmManager.setExactAndAllowWhileIdle → fires at the
--                 minute, works offline, needs no Firebase). This column is its receipt.
--
-- WHY scheduled_at SILENCES THE SERVER: one intention must produce one buzz. Two notifications for the same
-- reminder (the phone's alarm and a server push a few minutes later) is exactly what "unreliable" feels
-- like. So a reminder the phone has taken is not pushed by the server; a reminder the phone has NOT taken
-- (no app installed, phone offline for days) still gets its push on the next run. Redundancy that the user
-- can feel as noise is not redundancy.
alter table items add column if not exists notified_at timestamptz;
alter table items add column if not exists scheduled_at timestamptz;

-- The delivery query: "reminders that are past due and not yet delivered", which runs on every notify run.
create index if not exists items_reminders_due_idx
  on items (notification_time)
  where notification_time is not null and notified_at is null;

-- The phone's query: everything upcoming, in time order, whether or not it has been pushed yet.
create index if not exists items_reminders_upcoming_idx
  on items (notification_time)
  where notification_time is not null and status = 'active';

comment on column items.notification_time is
  'When the reminder must fire, as UTC. Set by the set_reminder tool from local (Europe/Vienna) input.';
comment on column items.notified_at is
  'When the server pushed this reminder. Non-null means delivered once — the push is idempotent.';
comment on column items.scheduled_at is
  'When the phone took this reminder for its own exact alarm. Non-null silences the server push.';
