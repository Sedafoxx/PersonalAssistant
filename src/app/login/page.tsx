import { getServerSession } from "next-auth";
import { authOptions } from "../../lib/auth";
import LoginForm from "./LoginForm";

// The door. Deliberately one button and a sentence: this app is private, it knows exactly one person,
// and a login screen that explains itself is worth more than one that apologises.
//
// WHY THIS IS A SERVER COMPONENT, and not a client one with `useSession()`:
// it was a client component, and it threw "Application error: a client-side exception has occurred"
// the first time he opened the deployed site. `useSession()` requires a <SessionProvider /> above it;
// this app has never had one in layout.tsx, so the hook threw on mount and the gate was a blank error
// page — worse than no gate, because it looked like the deployment was broken rather than closed.
// The page can simply ASK on the server who is signed in, which needs no provider and no client
// session fetch, and it lets the search params be read here too (so no Suspense boundary either).
//
// A denied sign-in comes back here with ?error=AccessDenied (auth.ts refuses any address that is not
// the owner, and logs it) — so the screen has to SAY that, or it looks like a bug.

export const dynamic = "force-dynamic";

function first(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw && raw.length > 0 ? raw : null;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;

  // `?next=` is attacker-controllable, so it may only ever be a path on THIS site: it must start with
  // a single "/". "//evil.example" is not a path, it is another origin.
  const candidate = first(params.next);
  const next = candidate && candidate.startsWith("/") && !candidate.startsWith("//") ? candidate : "/";

  const session = await getServerSession(authOptions);

  return (
    <LoginForm next={next} error={first(params.error)} signedInAs={session?.user?.email ?? null} />
  );
}
