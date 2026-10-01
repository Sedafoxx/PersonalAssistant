"use client";

import { signIn, signOut, useSession } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

// The door. Deliberately one button and a sentence: this app is private, it knows exactly one person,
// and a login screen that explains itself is worth more than one that apologises.
//
// A denied sign-in comes back here with ?error=AccessDenied (auth.ts refuses any address that is not
// the owner, and logs it) — so the screen has to SAY that, or it looks like a bug.

function LoginInner() {
  const params = useSearchParams();
  const next = params.get("next") ?? "/";
  const error = params.get("error");
  const { data: session, status } = useSession();
  const [busy, setBusy] = useState(false);

  return (
    <main className="min-h-dvh bg-[#0f0f0f] text-gray-100 flex items-center justify-center px-6">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-2">
          <h1 className="text-xl font-medium">Nova</h1>
          <p className="text-sm text-gray-400">
            This is a private assistant. It answers to one Google account.
          </p>
        </div>

        {error === "AccessDenied" && (
          <p className="text-sm text-amber-400 bg-amber-400/10 border border-amber-400/20 rounded-lg px-3 py-2">
            That Google account is not the owner of this installation, so it was refused. If this is
            you on a new address, set <code>ALLOWED_EMAIL</code> in the deployment.
          </p>
        )}
        {error && error !== "AccessDenied" && (
          <p className="text-sm text-amber-400 bg-amber-400/10 border border-amber-400/20 rounded-lg px-3 py-2">
            Sign-in did not complete ({error}). Try again.
          </p>
        )}

        {status === "authenticated" ? (
          <div className="space-y-3">
            <p className="text-sm text-gray-300">
              Signed in as <span className="text-gray-100">{session?.user?.email ?? "you"}</span>.
            </p>
            <div className="flex gap-2">
              <a
                href={next}
                className="flex-1 text-center px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-medium transition-colors"
              >
                Continue
              </a>
              <button
                onClick={() => signOut({ callbackUrl: "/login" })}
                className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm text-gray-300 transition-colors"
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
            className="w-full px-4 py-3 rounded-xl bg-white text-gray-900 hover:bg-gray-200 disabled:opacity-60 text-sm font-medium transition-colors"
          >
            {busy ? "Waiting for Google…" : "Continue with Google"}
          </button>
        )}

        <p className="text-xs text-gray-500">
          Machine callers do not use this page: the cron routes authenticate with{" "}
          <code>CRON_SECRET</code>, and the Alexa skill with Amazon{"'"}s signature.
        </p>
      </div>
    </main>
  );
}

export default function LoginPage() {
  // useSearchParams needs a Suspense boundary in the App Router, or the whole route opts out of
  // static rendering with a build error.
  return (
    <Suspense fallback={<main className="min-h-dvh bg-[#0f0f0f]" />}>
      <LoginInner />
    </Suspense>
  );
}
