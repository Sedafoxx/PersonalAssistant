// Send ONE text command to the Echo — the manual door behind the "Jetzt abspielen" button.
//
//   npm run alexa:play                    → the wake-up playlist
//   npm run alexa:play -- "pause"         → any sentence, exactly as you would type it in the Alexa app
//
// Prints what was sent, where, and the error if Amazon refused. This is the whole mechanism in one call: if
// this says "sent", the routine start does the same thing.
import { alexaText, playWakePlaylist, wakePlaylist } from "../src/lib/alexa-remote";

async function main(): Promise<void> {
  const words = process.argv.slice(2).join(" ").trim();
  if (words) {
    const result = await alexaText(words);
    console.log(result.sent ? `gesendet an ${result.device}: ${result.command}` : `NICHT gesendet: ${result.error}`);
    process.exitCode = result.sent ? 0 : 1;
    return;
  }
  const { url, name } = await wakePlaylist();
  console.log(`Playlist: ${name ?? "(kein Name)"} ${url ? `· ${url}` : ""}`);
  const result = await playWakePlaylist();
  console.log(result.sent ? `gesendet an ${result.device}: ${result.command}` : `NICHT gesendet: ${result.error}`);
  process.exitCode = result.sent ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
