import { createServiceClient } from "./supabase";

// Is the cloud backup still happening?
//
// HIS FIRST REQUEST IN THIS PROJECT: "can we do a regular data base back up or sth?" The daily cron
// and the restore are both in place and tested (scripts/db-backup-test.ts proves a destroyed row
// comes back). What was missing is the one thing that makes a backup worth trusting: knowing when it
// STOPS. A scheduled job that dies quietly leaves a perfect chain of alarms going off in nobody's
// head — the failure is only discovered on the day the data is needed.
//
// So: read the bucket the cron writes to, and say whether the newest snapshot is recent enough.

const BUCKET = "backups";
const PREFIX = "daily";

/** The cron writes `daily/<iso with : and . replaced by ->.json.gz`, so the name carries the time. */
const STAMP = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/;

export interface BackupHealth {
  ok: boolean;
  /** The newest snapshot's object name and the moment it was taken (null when there is none). */
  newest: { name: string; at: string } | null;
  ageHours: number | null;
  count: number;
  /** One line, in his language, for the notification body. */
  reason: string | null;
}

/**
 * Pure: is a snapshot taken at `at` too old as of `now`?
 *
 * Separate from the read so it can be tested without a network, and so the threshold lives in ONE
 * place: the cron runs daily at 20:00, the check follows at 21:00, and 30 hours therefore means
 * "yesterday's run and today's run both failed" rather than "today is running a bit late".
 */
export function backupIsStale(at: string | null, now: Date, maxHours: number): boolean {
  if (!at) return true;
  const t = Date.parse(at);
  if (Number.isNaN(t)) return true;
  return now.getTime() - t > maxHours * 3600_000;
}

/** Parse the timestamp out of a snapshot's object name, or null when it does not look like one. */
export function stampFromName(name: string): string | null {
  const m = STAMP.exec(name);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}.000Z`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/**
 * Read the backups bucket and judge it. Never throws: an unreadable bucket is itself a finding, and
 * the alarm must be able to SAY that rather than fail silently like the thing it watches.
 */
export async function checkBackupHealth(maxHours = 30): Promise<BackupHealth> {
  try {
    const db = createServiceClient();
    const { data, error } = await db.storage.from(BUCKET).list(PREFIX, { limit: 200 });
    if (error) throw new Error(error.message);

    const files = ((data ?? []) as { name: string }[])
      .map((f) => f.name)
      .filter((n) => n.endsWith(".json.gz"))
      // The names are fixed-width ISO stamps with : and . swapped for -, so this IS chronological.
      .sort()
      .reverse();

    const newestName = files[0] ?? null;
    const at = newestName ? stampFromName(newestName) : null;
    const ageHours =
      at === null ? null : Math.round(((Date.now() - Date.parse(at)) / 3600_000) * 10) / 10;
    const stale = backupIsStale(at, new Date(), maxHours);

    return {
      ok: !stale,
      newest: newestName ? { name: newestName, at: at ?? "" } : null,
      ageHours,
      count: files.length,
      reason: stale
        ? newestName
          ? `Das letzte Backup ist ${ageHours} Stunden alt (${at ?? newestName}) — der tägliche Lauf um 20:00 hat nicht geschrieben.`
          : "Es liegt kein Backup im Storage — der tägliche Lauf hat noch nie geschrieben."
        : null,
    };
  } catch (err) {
    return {
      ok: false,
      newest: null,
      ageHours: null,
      count: 0,
      reason: `Das Backup-Storage ist nicht lesbar: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
