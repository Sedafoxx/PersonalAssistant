-- COMMANDS FOR A DEVICE AT HOME (2026-12-26) — the way the app tells the Raspberry Pi to switch a lamp.
--
-- His ask: "smart glühbirnen von eglo zigbee rgb … ich will die ein und ausmachen mit wlan bzw dann letztendlich
-- über die routine ansteuern." The bulbs reach Zigbee/BLE only; the Pi in his flat speaks BLE to them. So the
-- app cannot call the bulb — it leaves a COMMAND, and the Pi picks it up while polling.
--
-- WHY A TABLE AND NOT A SETTING: a command has a lifetime. "Licht an" written at 07:00 must NOT be executed at
-- 09:00 because the Pi was off — that would turn the light on when nobody asked. expires_at is the honest part:
-- the Pi only takes commands that are still fresh, and a claimed command is never handed out twice.
create table if not exists device_commands (
  id bigserial primary key,
  device text not null,
  action text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '5 minutes',
  claimed_at timestamptz,
  done_at timestamptz,
  ok boolean,
  result text
);

-- The poller asks "the oldest open command for this device", so that is the index.
create index if not exists device_commands_open_idx
  on device_commands (device, id)
  where done_at is null and claimed_at is null;

-- AND THE MORNING ROUTINE'S OWN SWITCH: what the routine start should send. Seeded "on" because that is what he
-- asked for ("wenn ich die morning routine starte …"); the Routine tab can set it to "off" or "" (nothing).
insert into app_settings (key, value)
values ('morning_light_action', 'on')
on conflict (key) do nothing;
