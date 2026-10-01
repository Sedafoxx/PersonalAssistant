-- 0040: one owner for this app, recorded in the database.
--
-- WHY: the Google provider was already wired here (auth.ts, /api/auth/[...nextauth]) but nothing
-- enforced it, and its signIn callback wrote ANY successful sign-in into the single google_tokens row
-- — so a stranger who signed in would have overwritten his calendar tokens. Nothing said who the
-- owner is; that is what this column is for.
--
-- THE BOOTSTRAP RULE, deliberately self-starting so no config file can lock him out:
--   * the FIRST successful Google sign-in CLAIMS the row and becomes the only address that may sign in;
--   * every later sign-in must match it, or signIn returns false;
--   * setting ALLOWED_EMAIL / ALLOWED_EMAILS in the environment overrides the claimed address, which
--     is the intended end state (the database is the fallback, not the policy).
-- When the app is switched on, he signs in immediately, so the claim window is the minute after the
-- deploy; after that the address is fixed until he changes it by hand.
--
-- Additive + idempotent: safe to re-run.

alter table google_tokens
  -- The Google address that owns this installation. NULL until the first sign-in claims it.
  add column if not exists email text,
  -- When it was claimed, so the record says how it came about rather than only what it is.
  add column if not exists claimed_at timestamptz;
