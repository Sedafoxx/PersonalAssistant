import { NextResponse, type NextRequest } from 'next/server'
import { getToken } from 'next-auth/jwt'

// ── THE GATE ─────────────────────────────────────────────────────────────────
//
// WHY IT IS AT THE EDGE AND NOT IN THE UI: in his other project (CoupleCalendar) sign-in is enforced
// in the page — `proxy.ts` there is `return NextResponse.next()` with `matcher: []`, a no-op — so the
// screen asks for a login while the API answers anyone. That is fine for a shared calendar and not
// fine for this: on 2026-10-01 an anonymous `curl /api/conversations` returned **200** with his chat
// history, and the memory, the day, the finances notes and the tool log are all behind the same door.
//
// Two kinds of caller, and only two:
//   * a BROWSER, which must carry a NextAuth session cookie, or it is sent to /login (and told why);
//   * a MACHINE — a Vercel cron, the Alexa skill, the Android widget — which cannot carry a session.
//     Those paths authenticate themselves, and once CRON_SECRET is set the cron routes require it as a
//     bearer token. Without the secret they stay as they were, because a schedule that silently starts
//     failing at 03:00 is worse than the status quo — but the log says so out loud.

const PUBLIC: RegExp[] = [
  /^\/login$/,
  /^\/api\/auth\//, // NextAuth itself: the sign-in handshake cannot require a session
  /^\/_next\//,
  /^\/(favicon\.ico|icon-\d+\.png|icon\.svg|manifest\.json|sw\.js|robots\.txt)$/,
  // THE ANDROID UPDATE CHANNEL (2026-10-19): a version number and the app itself. The phone reads the version
  // BEFORE it has a session — it is checking whether to install, which is not a request for data — and the APK
  // carries no secrets (its token is pasted by hand on the setup screen). Without this line both were redirected
  // to the login page, and the app would have parsed a login form as JSON.
  /^\/(app-version\.json|nova\.apk)$/,
]

// Two kinds of machine, and conflating them was a bug this file's own test caught before it shipped:
// with CRON_SECRET set, the Alexa skill was being 401'd — and Amazon cannot send that header. So:
//
//   SELF-AUTHENTICATING: they verify the caller themselves and must NEVER need our secret.
//     - the Alexa skill checks Amazon's request signature (lib/alexa/verify.ts);
//     - the Android widget is his phone, and is left as it was rather than broken by a change here.
//   CRON: scheduled, no session, and a bearer token once CRON_SECRET exists. /api/backup already
//   refused without its secret before this file existed; the others get the same treatment.
const SELF_AUTHENTICATING: RegExp[] = [/^\/api\/alexa/, /^\/api\/widget\//]

const CRON: RegExp[] = [
  /^\/api\/notifications\/send/,
  /^\/api\/review$/,
  /^\/api\/backup$/,
  /^\/api\/feed\/refresh$/,
  // THE ROLE RADAR (2026-12-13). Found by calling it after the deploy: without this line the 06:30 cron is
  // 401'd by this file before its own CRON_SECRET check ever runs — the schedule would look scheduled and
  // never produce a briefing, which is the quiet kind of broken. The same bearer token rules as the others.
  /^\/api\/role-radar\/refresh$/,
  // …and its Sunday edition, which had the same trap waiting. auth-gate-test now reads vercel.json and checks
  // every scheduled path against this list, so the next one is caught before it is deployed rather than after.
  /^\/api\/role-issue\/refresh$/,
]

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl

  if (PUBLIC.some((re) => re.test(pathname))) return NextResponse.next()

  if (SELF_AUTHENTICATING.some((re) => re.test(pathname))) return NextResponse.next()

  if (CRON.some((re) => re.test(pathname))) {
    const secret = process.env.CRON_SECRET
    if (!secret) {
      console.log(`  [auth] ${pathname} is on the machine list and CRON_SECRET is not set — allowing it`)
      return NextResponse.next()
    }
    const ok = req.headers.get('authorization') === `Bearer ${secret}`
    if (!ok) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
    return NextResponse.next()
  }

  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET })
  if (token) return NextResponse.next()

  if (pathname.startsWith('/api/')) {
    // A machine-readable refusal, so an anonymous call is a clear 401 rather than a login page it
    // cannot read.
    return NextResponse.json(
      { error: 'unauthorised', hint: 'this installation is private — sign in at /login' },
      { status: 401 }
    )
  }

  const url = req.nextUrl.clone()
  url.pathname = '/login'
  url.searchParams.set('next', pathname)
  return NextResponse.redirect(url)
}

export const config = {
  // Everything except the static assets Next serves itself; the path lists above do the real deciding,
  // in one place, where they can be read.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
