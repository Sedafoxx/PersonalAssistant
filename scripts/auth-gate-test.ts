// The gate: who gets in, and who is told no.
//
// Run: npm run auth:test
//
// WHY THIS EXISTS, measured on 2026-10-01 before it was built: an anonymous
//   curl https://…/api/conversations   → 200, his whole chat history.
// The provider was wired and mounted, but nothing checked it, and his other project enforces sign-in
// in the UI only (its proxy.ts is a no-op), which protects the screen and not the data.
//
// What matters here is not that a redirect happens — it is the LIST: the browser paths, the NextAuth
// handshake, and the machine callers (crons, Alexa, the widget) that cannot carry a session. A gate
// that locks out the nightly backup is a gate that breaks his data, so every entry of that list is
// asserted, including the one that must FAIL when CRON_SECRET is set and no bearer is sent.

import { NextRequest } from "next/server";
import { encode } from "next-auth/jwt";
import { middleware } from "../src/middleware";
import { readFileSync, readdirSync } from "fs";
import { join, relative } from "path";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (ok) passed++;
  else failed++;
}

function request(path: string, init: { cookie?: string; bearer?: string } = {}): NextRequest {
  const headers = new Headers();
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.bearer) headers.set("authorization", `Bearer ${init.bearer}`);
  return new NextRequest(new URL(`https://example.test${path}`), { headers });
}

/** Every .ts/.tsx under a directory, skipping the builds and the dependencies. */
function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSources(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

async function main(): Promise<void> {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("NEXTAUTH_SECRET is not set — the gate cannot be tested without it");

  // --- a browser without a session -----------------------------------------
  const root = await middleware(request("/"));
  check(
    "1a. the app sends an anonymous browser to the login page, and says where it was going",
    root.status === 307 && (root.headers.get("location") ?? "").includes("/login") &&
      (root.headers.get("location") ?? "").includes("next=%2F"),
    `${root.status} → ${root.headers.get("location")}`
  );

  const api = await middleware(request("/api/conversations"));
  check(
    "1b. an anonymous API call is a 401, not a login page it cannot read",
    api.status === 401 && (await api.text()).includes("unauthorised"),
    `status ${api.status}`
  );

  const chat = await middleware(request("/api/chat"));
  check("1c. the chat endpoint is behind the same door", chat.status === 401, `status ${chat.status}`);

  // --- paths that must stay reachable --------------------------------------
  const login = await middleware(request("/login"));
  check("2a. the login page itself is public", login.status === 200, `status ${login.status}`);

  const handshake = await middleware(request("/api/auth/callback/google"));
  check(
    "2b. the NextAuth handshake is public — a gate over it would make sign-in impossible",
    handshake.status === 200,
    `status ${handshake.status}`
  );

  const asset = await middleware(request("/_next/static/chunks/app.js"));
  check("2c. static assets are not gated", asset.status === 200, `status ${asset.status}`);

  const icon = await middleware(request("/icon-192.png"));
  check("2d. the app icons are not gated (the manifest needs them)", icon.status === 200);

  // --- machine callers ------------------------------------------------------
  // The variable is CONTROLLED, not assumed: the first version of this test asserted "unset" and
  // failed the moment CRON_SECRET was actually configured — a test that depends on the environment is
  // a test that lies about the code.
  const savedSecret = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  const cronNoSecret = await middleware(request("/api/notifications/send"));
  check(
    "3a. a cron route stays reachable while CRON_SECRET is unset (the documented status quo)",
    cronNoSecret.status === 200,
    `status ${cronNoSecret.status}`
  );

  process.env.CRON_SECRET = "test-secret-value";
  const cronWrong = await middleware(request("/api/notifications/send"));
  const cronRight = await middleware(request("/api/notifications/send", { bearer: "test-secret-value" }));
  check(
    "3b. with CRON_SECRET set, a cron route demands the bearer — and accepts the right one",
    cronWrong.status === 401 && cronRight.status === 200,
    `without: ${cronWrong.status}, with: ${cronRight.status}`
  );

  // EVERY SCHEDULE IN vercel.json MUST BE ON THE MACHINE LIST (2026-12-13). This is the failure that shipped
  // today: the role radar's cron was added to vercel.json and not to the middleware, so Vercel would have fired
  // it every morning into a 401 — scheduled, logged as run, and never producing anything. Reading the schedule
  // from the file that actually deploys it is the only version of this check that cannot drift.
  const schedule = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as {
    crons?: { path: string; schedule: string }[];
  };
  const unreachable: string[] = [];
  for (const cron of schedule.crons ?? []) {
    const res = await middleware(request(cron.path, { bearer: "test-secret-value" }));
    if (res.status !== 200) unreachable.push(`${cron.path} (${res.status})`);
  }
  check(
    `3c. all ${schedule.crons?.length ?? 0} scheduled path(s) in vercel.json reach the handler with the bearer`,
    unreachable.length === 0,
    unreachable.length ? unreachable.join(", ") : "every cron path is on the machine list"
  );
  const backup = await middleware(request("/api/backup"));
  check(
    "3c. the backup endpoint is behind the same secret (it holds his whole database)",
    backup.status === 401,
    `status ${backup.status}`
  );
  // Restored, so the test does not leak a variable into whatever runs next.
  if (savedSecret) process.env.CRON_SECRET = savedSecret;
  else delete process.env.CRON_SECRET;

  // With the secret SET, because that is his production state — and the first version of this check
  // failed exactly there: the Alexa skill was being 401'd, and Amazon cannot send a bearer token.
  process.env.CRON_SECRET = "test-secret-value";
  const alexa = await middleware(request("/api/alexa"));
  const widget = await middleware(request("/api/widget/todos"));
  check(
    "4a. the Alexa skill and the widget are never gated by our secret — they authenticate themselves",
    alexa.status === 200 && widget.status === 200,
    `alexa ${alexa.status}, widget ${widget.status}`
  );
  if (savedSecret) process.env.CRON_SECRET = savedSecret;
  else delete process.env.CRON_SECRET;

  // --- the owner ------------------------------------------------------------
  const jwt = await encode({
    token: { sub: "owner", email: "owner@example.test" },
    secret,
  });
  const cookie = `next-auth.session-token=${jwt}`;
  const ownerApi = await middleware(request("/api/conversations", { cookie }));
  const ownerPage = await middleware(request("/", { cookie }));
  check(
    "4b. a signed-in session opens the API and the app",
    ownerApi.status === 200 && ownerPage.status === 200,
    `api ${ownerApi.status}, page ${ownerPage.status}`
  );

  // --- 5. the login page is a page he can actually SEE ------------------------
  //
  // WHY THIS SECTION EXISTS. Every check above passed, and the deployed site said "Application error:
  // a client-side exception has occurred" the first time he opened it. The login page was a client
  // component calling useSession(), and this app has no <SessionProvider /> in layout.tsx — so the
  // hook threw on mount. The page was still a 200, because a status code cannot see a thrown hook.
  // That is how a gate turns into a blank screen that looks like the deployment is broken.
  //
  // So the invariants are asserted directly, in the source, where the mistake was made:
  const repo = process.cwd();
  const sources = listSources(join(repo, "src"));

  // The IMPORT is the signal, not the word: both login files explain in their comments why they do not
  // use useSession, and a scan over raw text is then satisfied by prose instead of by code.
  const hookImport = /import\s*\{[^}]*\buseSession\b[^}]*\}\s*from/;
  const hookUsers = sources.filter((f) => hookImport.test(readFileSync(f, "utf8")));
  check(
    "5a. nothing IMPORTS useSession — there is no SessionProvider here, so the hook would throw on mount",
    hookUsers.length === 0,
    hookUsers.map((f) => relative(repo, f)).join(", ") || "none"
  );

  const loginSource = readFileSync(join(repo, "src/app/login/page.tsx"), "utf8");
  check(
    "5b. the login route asks the SERVER who is signed in, so it cannot throw on mount",
    loginSource.includes("getServerSession") && !loginSource.includes('"use client"'),
    loginSource.includes("getServerSession") ? "server component" : "does not call getServerSession"
  );

  const formSource = readFileSync(join(repo, "src/app/login/LoginForm.tsx"), "utf8");
  check(
    "5c. the button he presses lives in the client half, which signs in without a provider",
    formSource.includes('"use client"') &&
      formSource.includes("Continue with Google") &&
      formSource.includes("signIn("),
    formSource.includes("Continue with Google") ? "button present" : "button missing"
  );

  console.log(
    `\n${passed} passed, ${failed} failed ` +
      `(${failed === 0 ? "THE GATE HOLDS" : "FAILURES ABOVE"})`
  );
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error("auth gate test crashed:", err);
  process.exitCode = 1;
});
