"use client";

import { signIn, signOut } from "next-auth/react";
import { useState } from "react";

// The client half of the door. It is deliberately dumb: it knows the three things the server told it
// (where to go after signing in, whether a sign-in was refused, and who is signed in) and it owns one
// piece of state, `busy`.
//
// NOTHING HERE CALLS useSession(). That hook needs a <SessionProvider /> and there is none in
// layout.tsx — which is exactly what broke this page the first time it was deployed, with "a
// client-side exception has occurred". `signIn` and `signOut` are standalone functions and need no
// provider, so the signed-in/not answer comes from the server as a prop instead.
//
// VISUALLY this is the one screen allowed to be loud: the shop-menu gradient, a black title bar,
// and a single green button. If he ever wants the app calmer, this is the screen to keep as the
// exception — it is the cover of the cartridge.

export default function LoginForm({
  next,
  error,
  signedInAs,
}: {
  next: string;
  error: string | null;
  signedInAs: string | null;
}) {
  const [busy, setBusy] = useState(false);

  return (
    <main className="dg-psy relative flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="dg-panel p-4 sm:p-5">
          {/* The black title strip, the way every menu screen in the game opens. */}
          <div className="dg-bar mb-4 flex items-center justify-between px-3 py-2">
            <span className="dg-title dg-outline text-[13px] text-white">Nova</span>
            <span className="dg-chip px-2 py-1 text-[9px] text-dg-gold">
              <span className="dg-label">SIGN IN</span>
            </span>
          </div>

          <p className="mb-4 text-[13px] leading-6 text-dg-muted">
            This is a private assistant. It answers to one Google account.
          </p>

          {error === "AccessDenied" && (
            <div className="dg-well mb-4 border-dg-gold px-3 py-2">
              <p className="dg-label mb-1 text-[9px] text-dg-gold">REFUSED</p>
              <p className="text-[12px] leading-5 text-white">
                That Google account is not the owner of this installation, so it was refused. If this
                is you on a new address, add it to <code className="text-dg-cyan">ALLOWED_EMAILS</code>{" "}
                in the deployment.
              </p>
            </div>
          )}
          {error && error !== "AccessDenied" && (
            <div className="dg-well mb-4 border-dg-red px-3 py-2">
              <p className="dg-label mb-1 text-[9px] text-dg-red-hi">FAILED</p>
              <p className="text-[12px] leading-5 text-white">
                Sign-in did not complete ({error}). Try again.
              </p>
            </div>
          )}

          {signedInAs ? (
            <div className="space-y-3">
              <div className="dg-well px-3 py-2">
                <p className="dg-label mb-1 text-[9px] text-dg-lime">SIGNED IN</p>
                <p className="text-[12px] text-white">{signedInAs}</p>
              </div>
              <div className="flex gap-2">
                <a href={next} className="dg-btn dg-btn-lime flex-1 px-3 py-3 text-center text-[10px]">
                  Continue
                </a>
                <button
                  onClick={() => signOut({ callbackUrl: "/login" })}
                  className="dg-btn dg-btn-quiet px-3 py-3 text-[10px]"
                >
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void signIn("google", { callbackUrl: next });
              }}
              className="dg-btn dg-btn-lime w-full px-4 py-4 text-[11px]"
            >
              {busy ? "Waiting for Google…" : "Continue with Google"}
            </button>
          )}

          <p className="mt-4 text-[11px] leading-5 text-dg-bevel">
            Machine callers do not use this page: the cron routes authenticate with{" "}
            <code className="text-dg-muted">CRON_SECRET</code>, and the Alexa skill with Amazon{"'"}s
            signature.
          </p>
        </div>
      </div>
    </main>
  );
}
