// ALEXA LOGIN — run this ONCE, locally (2026-12-25).
//
//   npm run alexa:login
//
// It starts a tiny proxy on 127.0.0.1:3456 and prints a URL. Open that URL in your browser, sign in to Amazon
// (the 2FA code goes to your phone as usual) and the script finishes by itself. Everything it stores goes into
// Supabase app_settings:
//
//   alexa_auth     the cookie + refresh token the unofficial API needs (never a password)
//   alexa_devices  the Echos on the account, so the Routine tab has a picker without logging in again
//   alexa_device   the first Echo, if none was chosen yet
//   alexa_wake_playlist_name  the Spotify name of the seeded playlist (what Alexa is told to play)
//
// Why a script and not the website: the login must happen in a browser you control, on your own IP, with your
// 2FA code. A serverless function cannot do that, and a password in a form would be worse. After this, the server
// only ever uses the stored cookie — refreshed automatically by the library, written back to app_settings.
//
// Run: npm run alexa:login

import { createClient } from "@supabase/supabase-js";
import alexaCookie from "alexa-cookie2";
import AlexaRemote from "alexa-remote2";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY fehlen — mit --env-file=.env.local starten.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

async function setSetting(name, value) {
  const { error } = await db
    .from("app_settings")
    .upsert({ key: name, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`${name}: ${error.message}`);
}

async function getSetting(name) {
  const { data } = await db.from("app_settings").select("value").eq("key", name).maybeSingle();
  return data?.value ?? null;
}

const config = {
  logger: (...args) => console.log(...args),
  // The IP you will type in the browser. It has to MATCH, or Amazon shows a "use the app" QR page.
  proxyOwnIp: "127.0.0.1",
  proxyPort: 3456,
  proxyOnly: true,
  setupProxy: true,
  amazonPage: "amazon.de",
  acceptLanguage: "de-DE",
  amazonPageProxyLanguage: "de_DE",
  proxyLogLevel: "info",
};

console.log("Alexa-Login läuft. Gleich erscheint eine URL (http://127.0.0.1:3456/…).\n");

alexaCookie.generateAlexaCookie(undefined, undefined, config, async (err, result) => {
  try {
    // THE FIRST CALLBACK IS NOT A FAILURE (2026-12-25, his first attempt): with proxyOnly the library reports
    // "Please open http://127.0.0.1:3456/ with your browser …" AS AN ERROR, while the proxy keeps running and
    // the callback fires again once the login is done. Treating that error as fatal stopped the proxy — so the
    // browser got ERR_CONNECTION_REFUSED (-102) the moment he opened the URL. Wait instead.
    if (err && !result?.csrf && /Please open http/i.test(err.message ?? "")) {
      console.log("\n➜  Jetzt im Browser öffnen: http://127.0.0.1:3456/  und mit Amazon anmelden.");
      console.log("   (Der 2FA-Code kommt aufs Handy. Dieses Fenster offen lassen — es meldet sich, wenn's fertig ist.)\n");
      return;
    }
    if (err || !result || !result.csrf) {
      console.error(`\nLogin fehlgeschlagen: ${err?.message ?? "keine Daten zurückbekommen"}`);
      alexaCookie.stopProxyServer();
      process.exit(1);
    }
    console.log("\nLogin ok — Token werden gespeichert …");
    await setSetting("alexa_auth", JSON.stringify(result));

    // The Echos, so the Routine tab has a picker without a second login.
    const alexa = new AlexaRemote();
    await new Promise((resolve, reject) => {
      alexa.init(
        { cookie: result, bluetooth: false, useWsMqtt: false, cookieRefreshInterval: 0, logger: () => {} },
        (e) => (e ? reject(e) : resolve())
      );
    });
    const devices = Object.entries(alexa.serialNumbers ?? {})
      .map(([serial, d]) => ({ serial, name: String(d.deviceName ?? d.friendlyName ?? serial) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    await setSetting("alexa_devices", JSON.stringify(devices));
    console.log(`Echos gefunden: ${devices.map((d) => d.name).join(", ") || "(keiner)"}`);
    if (devices.length && !(await getSetting("alexa_device"))) {
      await setSetting("alexa_device", devices[0].name);
      console.log(`Standard-Echo: ${devices[0].name} (im Routine-Tab änderbar)`);
    }

    // The seeded playlist's NAME — that is what Alexa is told to play.
    const playlistUrl = await getSetting("alexa_wake_playlist_url");
    if (playlistUrl) {
      try {
        const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(playlistUrl)}`);
        const title = res.ok ? (await res.json())?.title : null;
        if (title) {
          await setSetting("alexa_wake_playlist_name", String(title).trim());
          console.log(`Weck-Playlist: ${title}`);
        }
      } catch {
        // he can still save the link in the Routine tab
      }
    }

    console.log("\nFertig. Im Routine-Tab testet 'Jetzt abspielen' die Kette, dann startet die Morgenroutine die Musik.");
  } catch (e) {
    console.error(`\nFehler beim Speichern: ${e.message}`);
    process.exitCode = 1;
  } finally {
    alexaCookie.stopProxyServer();
    process.exit(process.exitCode ?? 0);
  }
});
