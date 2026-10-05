-- 0046: the HOUR a session happened at is his hour, not the server's.
--
-- FOUND BY THE TEST, not by reasoning: scripts/usage-test.ts case 2c put a session at 23:00Z and expected
-- the busiest hour to be 23, and got 1 — because the summary bucketed hours with the SERVER's clock, and
-- this machine (and Vercel, and most of the internet) does not run on his wall clock. On Vercel, which runs
-- UTC, every hour in every summary would have been shifted by two hours in summer. "which apps i use WHEN"
-- is the entire feature, so a two-hour lie about "when" is the feature not working.
--
-- THE FIX has two halves, because there are two situations:
--
--   1. THE PHONE KNOWS ITS TIMEZONE, SO IT SHOULD SAY SO. Android's UsageStatsManager reports epoch
--      milliseconds; the app converts them and also sends the offset that was in force at the time. Stored
--      per session, because an offset is a fact about the MOMENT (a session on holiday, or in the hour the
--      clocks change, genuinely happened at a different local hour) and not a property of the account.
--   2. WHEN IT DOES NOT (old uploads, manual inserts, a phone that failed to send it), the fallback is a
--      configured zone (USAGE_TZ, default Europe/Vienna) rather than whatever the machine happens to be.
--
-- Additive + idempotent: safe to re-run.

alter table app_usage_sessions
  add column if not exists tz_offset_minutes int;

comment on column app_usage_sessions.tz_offset_minutes is
  'The UTC offset in force for the phone when the session started (+120 = UTC+2). NULL means unknown, and readers fall back to USAGE_TZ.';

-- The hourly bucket is computed from started_at + this offset, so both are read together.
create index if not exists app_usage_sessions_started_idx on app_usage_sessions (started_at desc);
