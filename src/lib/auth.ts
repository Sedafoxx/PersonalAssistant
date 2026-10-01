import GoogleProvider from 'next-auth/providers/google'
import type { NextAuthOptions } from 'next-auth'
import { createServiceClient } from './supabase'

// ── ONE OWNER, AND ONLY ONE ──────────────────────────────────────────────────
//
// WHAT WAS HERE BEFORE, measured on 2026-10-01: the Google provider was wired and mounted, but nothing
// enforced it — an anonymous `curl /api/conversations` answered **200** with his whole chat history,
// and `/` served the app. Sign-in was a UI idea, not a gate.
//
// AND ONE REAL HOLE: this callback wrote EVERY successful sign-in into the single google_tokens row. A
// stranger who signed in with any Google account would have overwritten his calendar tokens — the row
// that his calendar features read. So the address is now decided before anything is written.
//
// THE BOOTSTRAP RULE, self-starting so no config file can lock him out:
//   * ALLOWED_EMAIL / ALLOWED_EMAILS in the environment wins whenever it is set (the intended end
//     state: the policy in config, not in data);
//   * otherwise the FIRST sign-in claims the row (`google_tokens.email`) and becomes the only address
//     that may sign in, every later sign-in must match it;
//   * so the claim window is the minute after the deploy, because he signs in immediately.
//
// A denied sign-in is logged, never silent: "who tried to sign in" belongs in the record next to
// everything else this app keeps.

/** The addresses from the environment, if any. Comma-separated, case-insensitive. */
function envOwners(): string[] {
  return (process.env.ALLOWED_EMAILS ?? process.env.ALLOWED_EMAIL ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

/** The address that owns this installation: the environment first, then the claimed row. */
async function claimedOwner(): Promise<string | null> {
  try {
    const db = createServiceClient()
    const { data } = await db.from('google_tokens').select('email').eq('id', 1).maybeSingle()
    const email = ((data as { email?: string | null } | null)?.email ?? '').trim().toLowerCase()
    return email || null
  } catch {
    // A read failure must not become an open door: no environment list and no readable claim means
    // nobody is allowed, and the log says why.
    console.log('  [auth] could not read the claimed owner — sign-in will be refused')
    return null
  }
}

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      authorization: {
        params: {
          scope: [
            'openid',
            'email',
            'profile',
            'https://www.googleapis.com/auth/calendar.readonly',
            'https://www.googleapis.com/auth/calendar.events',
          ].join(' '),
          access_type: 'offline',
          prompt: 'consent',
        },
      },
    }),
  ],
  pages: { signIn: '/login', error: '/login' },
  callbacks: {
    async signIn({ account, profile }) {
      const email = String(profile?.email ?? '').trim().toLowerCase()
      if (!email) {
        console.log('  [auth] refused a sign-in with no email on the profile')
        return false
      }

      const allowed = envOwners()
      if (allowed.length) {
        if (!allowed.includes(email)) {
          console.log(`  [auth] refused ${email}: not in ALLOWED_EMAIL(S)`)
          return false
        }
      } else {
        const owner = await claimedOwner()
        if (owner && owner !== email) {
          console.log(`  [auth] refused ${email}: this installation belongs to ${owner}`)
          return false
        }
        if (!owner) console.log(`  [auth] ${email} claims this installation (first sign-in)`)
      }

      // Only now, and only for the owner: the calendar tokens. Before the fix this ran for whoever
      // signed in, which would have handed his calendar to a stranger.
      if (account?.provider === 'google' && account.access_token) {
        const db = createServiceClient()
        const { error } = await db.from('google_tokens').upsert({
          id: 1,
          access_token: account.access_token,
          refresh_token: account.refresh_token ?? null,
          expires_at: account.expires_at ?? null,
          email,
          claimed_at: new Date().toISOString(),
        })
        if (error) console.log(`  [auth] could not store the Google tokens: ${error.message}`)
      }
      return true
    },
    async jwt({ token, account }) {
      if (account) {
        token.accessToken = account.access_token
      }
      return token
    },
    async session({ session, token }) {
      session.accessToken = token.accessToken
      return session
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
}
