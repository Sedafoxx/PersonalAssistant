// Probes the DEPLOYED app for the Duck Game restyle — what the browser actually receives, not what
// the build claims. Run: node scripts/_probe-pixel.mjs

const BASE = "https://personal-assistant-two-pi.vercel.app";

const ok = (label, value) => console.log(`${value ? "yes" : "NO "}  ${label}`);

const login = await fetch(`${BASE}/login`);
const html = await login.text();

console.log(`login          status ${login.status}`);
ok("has the magenta/blue gradient surface (dg-psy)", html.includes("dg-psy"));
ok("has a gunmetal plate (dg-panel)", html.includes("dg-panel"));
ok("has the green sign-in button", html.includes("Continue with Google"));
ok("wears the two font variables on the root element", html.includes("__variable"));
ok("no client-side-only bailout (the page is really rendered)", !html.includes("BAILOUT_TO_CLIENT_SIDE_RENDERING"));

// The CSS is where the look actually lives, so read the file the page points at.
const cssPath = (html.match(/\/_next\/static\/css\/[a-z0-9]+\.css/) || [])[0];
console.log(`\nstylesheet     ${cssPath}`);
const css = await (await fetch(BASE + cssPath)).text();

ok("the plate wins over stray utilities (.dg-panel.dg-panel)", css.includes(".dg-panel.dg-panel"));
ok("the light bevel ring is in there", css.includes("inset 0 0 0 3px"));
ok("the hard offset shadow is in there", css.includes("6px 6px 0 0"));
ok("the CRT scanline sheet is in there", css.includes("dg-scanlines"));
ok("Press Start 2P is referenced", /Press_Start_2P|Press Start 2P/.test(css));
ok("Silkscreen is referenced", css.includes("Silkscreen"));
ok("antialiasing is off for the bitmap face", css.includes("-webkit-font-smoothing"));

// A font that 404s looks like a fallback monospace, which would undo the whole thing quietly.
const fontUrls = [...new Set(css.match(/\/_next\/static\/media\/[^)"']+\.woff2/g) || [])];
console.log(`\nfont files     ${fontUrls.length} in the stylesheet`);
for (const url of fontUrls.slice(0, 6)) {
  const res = await fetch(BASE + url);
  console.log(`   ${res.status}  ${res.headers.get("content-type") || "?"}  ${url.split("/").pop()}`);
}
ok("the HTML preloads at least one font", html.includes(".woff2"));

// And the gate is untouched by all of this.
const root = await fetch(`${BASE}/`, { redirect: "manual" });
const api = await fetch(`${BASE}/api/conversations`, { redirect: "manual" });
console.log("");
ok(`the app still redirects an anonymous browser (${root.status} to ${root.headers.get("location")})`, root.status === 307);
ok(`the API is still closed (${api.status})`, api.status === 401);
