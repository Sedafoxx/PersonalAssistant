-- SETTINGS — the few things he can change on the website that are not a record (2026-12-25).
--
-- His ask: "wenn ich die morning routine starte, dann fängt meine wake up playlist auf spotify an über alexa zu
-- laufen … ich will die playlist evtl ändern können über die personal assistant website."
--
-- A key/value table, because these are CONFIGURATION, not history: the wake-up playlist's link and name, which
-- Echo answers, and the Alexa login the unofficial remote control needs. They have no day, no goal and no age —
-- a memory fact would age them (verify_after), and a column per setting would be a migration per setting.
create table if not exists app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

-- The playlist he named on 2026-12-25. Seeded so the feature works the moment the Alexa login exists; he can
-- replace it from the Routine tab.
insert into app_settings (key, value)
values ('alexa_wake_playlist_url', 'https://open.spotify.com/playlist/37i9dQZF1EIgtVfRcpEwjp')
on conflict (key) do nothing;
