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
