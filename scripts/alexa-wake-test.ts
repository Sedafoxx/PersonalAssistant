// THE WAKE-UP PLAYLIST, PINNED (2026-12-25) — cheap tier, no Amazon login needed.
//
// Run: npm run alexa:wake:test
//
// His ask: "wenn ich die morning routine starte, dann fängt meine wake up playlist auf spotify an über alexa zu
// laufen … ich will die playlist evtl ändern können über die personal assistant website."
//
// WHAT IS ASSERTED (everything that can be checked without his Amazon credentials):
//   1. the settings table round-trips a value (migration 0063), and the seeded playlist link is there.
//   2. a Spotify link resolves to the playlist's REAL name — that name is what Alexa is told to play.
//   3. a non-Spotify link is refused (no name, no save).
//   4. the spoken command has one shape: "spiele die Playlist <Name> auf Spotify".
//   5. ONLY the morning routine earns music — the evening routine and a new one stay silent.
//   6. without an Alexa login the send fails with the sentence that tells him what to do (never a crash).
//
// The test cleans up after itself: the temp setting is deleted, the seeded link is restored.

import { deleteSetting, getSetting, setSetting, SETTING_KEYS } from "../src/lib/settings";
import {
  alexaConnected,
  isMorningRoutine,
  playWakePlaylist,
  resolvePlaylistName,
  wakeCommand,
  wakePlaylist,
} from "../src/lib/alexa-remote";

let passed = 0;
let failed = 0;
const TEMP_KEY = "alexa_test_temp";

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

async function main(): Promise<void> {
  // --- 1. the settings store ------------------------------------------------
  await setSetting(TEMP_KEY, "hallo");
  const readBack = await getSetting(TEMP_KEY);
  await deleteSetting(TEMP_KEY);
  const gone = await getSetting(TEMP_KEY);
  check(
    "1a. app_settings round-trips a value and deletes it again",
    readBack === "hallo" && gone === null,
    `read=${readBack ?? "null"} afterDelete=${gone ?? "null"}`
  );

  // SHAPE, NOT IDENTITY (2026-12-26): the migration seeded HIS first link, then he replaced it in the Routine tab
  // with a playlist of his own (the editorial mix is one Alexa cannot call by name). Asserting the seed's id
  // made this test red the moment he did the very thing the feature asks for.
  const seeded = await getSetting(SETTING_KEYS.playlistUrl);
  const named = await getSetting(SETTING_KEYS.playlistName);
  check(
    "1b. a playlist link is set (Spotify playlist URL) and it has a name for Alexa",
    !!seeded && /^https?:\/\/(open\.)?spotify\.com\/playlist\//i.test(seeded) && !!named?.trim(),
    `${seeded ?? "(missing)"} · name=${named ?? "(none)"}`
  );

  const before = await wakePlaylist();

  // --- 2. the name behind the link -----------------------------------------
  // THREE TRIES: this is the one check that leaves the building, and in the parallel cheap tier (70 processes,
  // one network) Spotify sometimes answers late — a red gate for a slow socket teaches you to re-run until
  // green, which is the same as not having a gate.
  const url = seeded ?? "https://open.spotify.com/playlist/37i9dQZF1EIgtVfRcpEwjp";
  let name: string | null = null;
  for (let attempt = 0; attempt < 3 && !name; attempt++) {
    name = await resolvePlaylistName(url);
    if (!name) await new Promise((r) => setTimeout(r, 1500));
  }
  check(
    "2. a Spotify link resolves to the playlist's real name (that is what Alexa hears)",
    !!name && name.length > 2,
    name ?? "(no name resolved — Spotify oEmbed unreachable?)"
  );

  // --- 3. junk is refused ---------------------------------------------------
  const notSpotify = await resolvePlaylistName("https://example.com/playlist/abc");
  check("3. a non-Spotify link is not turned into a playlist name", notSpotify === null, String(notSpotify));

  // --- 4. the command ------------------------------------------------------
  check(
    "4. the spoken command has one shape — and says MY playlist, so Alexa looks in his Spotify library",
    wakeCommand("Wecker 2027") === "spiele meine Playlist Wecker 2027 auf Spotify",
    wakeCommand("Wecker 2027")
  );

  // --- 5. which routine earns music ---------------------------------------
  check(
    "5. only the morning routine plays music",
    isMorningRoutine("morgen routine") &&
      isMorningRoutine("Morgenroutine") &&
      !isMorningRoutine("abend routine") &&
      !isMorningRoutine("") &&
      !isMorningRoutine("Wochenputz"),
    `morgen=${isMorningRoutine("morgen routine")} abend=${isMorningRoutine("abend routine")}`
  );

  // --- 6. without a login: an honest error, never a crash -------------------
  const connected = await alexaConnected();
  if (connected) {
    check("6. Alexa is connected — the send path is live (not exercised here)", true, "skip: would play music");
  } else {
    const result = await playWakePlaylist();
    check(
      "6. without an Alexa login the send explains what to do (and plays nothing)",
      result.sent === false && /alexa:login/i.test(result.error ?? ""),
      `${result.error ?? "(no error text)"}`
    );
  }

  // Leave the store as it was (the test never writes the playlist, but a manual edit could have).
  if (before.url && before.url !== seeded) await setSetting(SETTING_KEYS.playlistUrl, before.url);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
