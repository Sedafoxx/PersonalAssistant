import { NextResponse } from "next/server";
import { checkBackupHealth } from "@/lib/backup-health";
import { pushToAll } from "@/lib/notify-run";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// THE ALARM ON THE BACKUP.
//
// It runs an hour after the backup cron (21:00 vs 20:00) and speaks only when something is wrong:
// no snapshot, or the newest one older than 30 hours. Silence then means what it should mean —
// "the backups are fine" — which is the only way an alarm is worth having.
//
// This exists because a backup that stops is invisible: his first request in this project was
// "can we do a regular data base back up or sth", and a daily job that quietly dies looks exactly
// like a daily job that works, until the day the data is needed.
async function handle() {
  try {
    const health = await checkBackupHealth(30);
    if (health.ok) {
      console.log(
        `  [backup] healthy: newest ${health.newest?.name ?? "(none)"}, ${health.ageHours}h old, ` +
          `${health.count} snapshot(s) kept`
      );
      return NextResponse.json({ ...health, notified: 0 });
    }

    console.log(`  [backup] ALARM: ${health.reason}`);
    const notified = await pushToAll({
      title: "Backup fehlt",
      body: health.reason ?? "Das tägliche Backup hat nicht geschrieben.",
      icon: "/icon-192.png",
      url: "/?tab=stats",
    });
    return NextResponse.json({ ...health, notified });
  } catch (err) {
    // A failed CHECK is not a failed backup, and it must not be reported as one — but it is
    // printed, because a watcher that dies quietly is the problem it was built to catch.
    const message = err instanceof Error ? err.message : String(err);
    console.log(`  [backup] the check itself failed: ${message}`);
    return NextResponse.json({ ok: null, error: message }, { status: 500 });
  }
}

export async function GET() {
  return handle();
}

export async function POST() {
  return handle();
}
