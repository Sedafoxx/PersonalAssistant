-- THE NAME ALEXA IS TOLD (2026-12-25).
--
-- 0063 seeded the LINK he pasted; the music needs the NAME, because a text command says "spiele die Playlist
-- <Name> auf Spotify" — an URL would be read out as a URL. Spotify's public oEmbed endpoint knows the name (the
-- same call the Routine tab and the login script make), so it is seeded here too and 0063 stays as it was.
insert into app_settings (key, value)
values ('alexa_wake_playlist_name', 'Energy Wake Up Mix')
on conflict (key) do nothing;
