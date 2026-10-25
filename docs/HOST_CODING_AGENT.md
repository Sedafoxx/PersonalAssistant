# Hosting the coding agent — for free, honestly

His ask (2026-10-25): *"eine Möglichkeit, sein Harness gratis/ohne Kosten zu hosten (z.B. Oracle Cloud Free Tier,
Fly.io, Render)."*

This is the runbook. It is written to be pasted, and it says out loud what each option costs and what it cannot do.

---

## What actually has to be hosted

[`scripts/coding-agent-server.mjs`](../scripts/coding-agent-server.mjs:1) — **179 lines, zero dependencies**, plain
Node `http`. It exposes five endpoints over a repo it is locked to (`CODING_AGENT_ROOT`):

| endpoint | what it does | what that requires |
|---|---|---|
| `/read`, `/write`, `/list` | edit files | a **persistent checkout** on a **persistent disk** |
| `/run` | `exec()` a shell command, 60 s cap | a real filesystem with node/git/npm available |
| `/git` | status, diff, add, commit, push | credentials to push (deploy key) |

And one property that decides the whole design: **the token is the only door.** `POST /run` executes arbitrary
commands, so whoever holds the token owns that machine. Two consequences, both non-negotiable:

1. **TLS in front of it.** Over plain HTTP the `Authorization: Bearer …` header crosses every network in clear text.
2. **A user that is not root**, and a repo clone — not his laptop's working copy.

That single requirement — a disk that persists and a shell that exists — eliminates half of the "free" options
before price is even discussed.

## The options, with the verdict first

| option | cost | verdict |
|---|---|---|
| **Oracle Cloud Always Free** (ARM Ampere: 4 OCPU / 24 GB, 200 GB disk) | **€0**, permanently | ✅ **Recommended.** The only option that is free *and* always on *and* owns a disk |
| **Fly.io** | ~€2–3/mo (256 MB machine + 1 GB volume) | Good and managed, but not free — the trial credit ends |
| **Render free** | €0 | ❌ Sleeps after 15 min: the first `code_*` call of the day waits 30–60 s, and a free disk is not persistent, so the clone is lost on every wake |
| **Cloudflare Tunnel to his PC** | €0 | ✅ if the agent must edit *his own* working copy — but his PC must be on, which is the thing he wanted to avoid |
| **GitHub Codespaces** | free hours/month | Works, but stops when idle; the same cold-start problem as Render |
| **Cloudflare Workers / Vercel** | — | ❌ no child processes, no persistent disk. Cannot host this at all |

## The recommended path: Oracle Always Free + Caddy

Six steps, ~15 minutes. `$IP` is the VM's public IPv4.

### 1. Create the VM (his account, once)
Oracle Cloud → **Compute → Instances → Create**. Shape **VM.Standard.A1.Flex** (Ampere ARM), 4 OCPU / 24 GB,
image **Ubuntu 24.04**, and **download the SSH key**. Always Free does not expire, but Oracle *does* reclaim idle
instances — a machine that answers `/health` is not idle.

### 2. Base packages
```bash
sudo apt update && sudo apt install -y git curl caddy
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo useradd -m -s /bin/bash nova
```

### 3. The repo clone, owned by the unprivileged user
```bash
sudo -u nova git clone https://github.com/<him>/PersonalAssistant.git /opt/nova/PersonalAssistant
```
Do **not** copy `.env.local` onto the VM. The agent needs `git`, `node` and `npm` — not the production keys.

### 4. The token and the environment
```bash
sudo mkdir -p /etc/nova
openssl rand -hex 32 | sudo tee /etc/nova/coding-agent.env >/dev/null
sudo sed -i '1s/^/CODING_AGENT_TOKEN=/' /etc/nova/coding-agent.env
sudo chmod 600 /etc/nova/coding-agent.env
```
The same value goes into Vercel as `CODING_AGENT_TOKEN` (step 6). It never appears in a URL, only in a header.

### 5. The service and the proxy
```bash
sudo cp deploy/coding-agent.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now coding-agent

sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile     # put $IP with dots→dashes in place of 203-0-113-7
sudo systemctl reload caddy
```
Caddy fetches a **real Let's Encrypt certificate** for the `sslip.io` name — no domain purchase, no registration.
The firewall needs **80** (the challenge) and **443**; port **8787 stays closed**, because the agent binds to
`127.0.0.1`.

Verify from anywhere:
```bash
curl -sS https://203-0-113-7.sslip.io/health      # → {"ok":true,…}
```

### 6. Point Nova at it
In Vercel → Settings → Environment Variables:
```
CODING_AGENT_URL   = https://203-0-113-7.sslip.io
CODING_AGENT_TOKEN = <the same 64 hex chars>
```
Redeploy. Then ask Nova to read a file in the repo — the `code_read_file` tool answering with real content *is* the
end-to-end proof, and a failure says which side failed.

## Keeping it alive

| job | command |
|---|---|
| is it running | `systemctl status coding-agent --no-pager` |
| its log | `journalctl -u coding-agent -f` |
| the proxy's log | `tail -f /var/log/caddy/coding-agent.log` |
| after a reboot | nothing — `Restart=always` plus `enable` covers it |

**Patching is his.** That is the honest price of a free VM: `sudo apt update && sudo apt upgrade` is now a chore
nobody will do for him. A managed host (Fly) charges ~€3/month to take that away.

## The residual risk, stated plainly

- Anyone with the token can run commands on that VM, as user `nova`, inside the clone. There is no second factor.
  If it leaks: `openssl rand -hex 32` again, update both places, done.
- The clone is not his laptop. Changes it makes must be **pushed** (`/git push`, needs a deploy key on the VM) before
  Vercel rebuilds from them. A commit that stays on the VM changes nothing he can see.
- The agent sees the repo, not his data: no Supabase keys, no `.env.local`, no statements.

## Why not just leave it on his laptop

Nothing is wrong with it — `npm run agent` is still the fastest path when he is working at the machine. The hosted
copy exists for the other 22 hours of the day, when the laptop is closed and Nova should still be able to read the
code and answer *"wie ist das Widget nochmal gebaut?"*. Both can exist: the app reads `CODING_AGENT_URL`, so
pointing it at the VM is a one-variable change back and forth.
