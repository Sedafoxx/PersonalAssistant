import http from "node:http";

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

const PROXY_URL = "http://127.0.0.1:3456/";

// A CRASH MUST BE VISIBLE (2026-12-25). "Die Website ist nicht erreichbar" is exactly what a silent exit looks
// like from the browser: the proxy dies with the process. So nothing is swallowed here — an unhandled rejection
// prints its reason and the script keeps the proxy up.
process.on("unhandledRejection", (e) => console.error("\n(ignoriert, Proxy läuft weiter)", e?.message ?? e));
process.on("uncaughtException", (e) => console.error("\n(Fehler im Hintergrund, Proxy läuft weiter)", e?.message ?? e));

/**
 * ANSWER FROM THE TERMINAL, NOT FROM THE BROWSER. Every 5 s the script asks its own proxy whether it answers, so
 * the window says where the problem is: proxy down (script side) or proxy up and the browser cannot reach it.
 */
let said = false;
function selfCheck() {
  const req = http.get(PROXY_URL, (res) => {
    res.resume();
    if (!said) {
      said = true;
      console.log(`\n[proxy] antwortet (HTTP ${res.statusCode}) — ${PROXY_URL} ist offen.`);
      console.log(`        Genau diese Adresse im Browser öffnen (nicht "localhost", nicht am Handy).`);
      console.log(`        Der 2FA-Code kommt aufs Handy; dieses Fenster offen lassen.\n`);
    }
  });
  req.on("error", (e) => {
    said = false;
    console.log(`[proxy] NICHT erreichbar: ${e.message}`);
  });
  req.end();
}
const heartbeat = setInterval(selfCheck, 5000);
setTimeout(() => {
  console.error("\n10 Minuten ohne Login — abgebrochen. Einfach neu starten: npm run alexa:login");
  alexaCookie.stopProxyServer();
  process.exit(1);
}, 10 * 60_000).unref();

console.log("Alexa-Login läuft. Der Proxy startet gleich auf http://127.0.0.1:3456/ …\n");

alexaCookie.generateAlexaCookie(undefined, undefined, config, async (err, result) => {
  // THE FIRST CALLBACK IS NOT A FAILURE (2026-12-25, his first attempt): with proxyOnly the library reports
  // "Please open http://127.0.0.1:3456/ with your browser …" AS AN ERROR, while the proxy keeps running and the
  // callback fires again once the login is done.
  //
  // "Login unsuccessfull …" is the AUTOMATIC attempt Amazon refused (captcha, 2FA) — also not fatal: that is the
  // whole reason the proxy exists. Only a broken proxy or a finished login ends this script.
  //
  // AND NOTHING TO `finally` (his second attempt, "die Website sagt nicht erreichbar"): the first version wrapped
  // the whole callback in try/finally with stopProxyServer() + process.exit() in the finally — so the early
  // `return` above still ran it and killed the proxy an instant after printing the URL. Only the paths below
  // that END the login may stop it now.
  if (!result?.csrf && err && /Please open http|Login unsuccessfull/i.test(err.message ?? "")) {
    if (!said) console.log("\n➜  Im Browser öffnen: http://127.0.0.1:3456/  und mit Amazon anmelden.\n");
    return;
  }

  const finish = (code) => {
    clearInterval(heartbeat);
    alexaCookie.stopProxyServer();
    process.exit(code);
  };

  if (err || !result || !result.csrf) {
    console.error(`\nLogin fehlgeschlagen: ${err?.message ?? "keine Daten zurückbekommen"}`);
    finish(1);
    return;
  }

  try {
    clearInterval(heartbeat);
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
    // THE READABLE NAME IS accountName ("Dimitris Echo Dot"), and "This Device" is the app device the login
    // itself registered — filtered out, or the picker shows a phantom next to his speaker.
    const devices = Object.entries(alexa.serialNumbers ?? {})
      .map(([serial, d]) => ({
        serial,
        name: String(d.accountName ?? d._name ?? d.deviceName ?? d.friendlyName ?? serial).trim(),
      }))
      .filter((d) => !/^this device$/i.test(d.name))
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
    finish(0);
  } catch (e) {
    console.error(`\nFehler beim Speichern: ${e.message}`);
    finish(1);
  }
});
