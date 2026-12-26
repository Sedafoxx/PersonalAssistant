// SETTINGS — the few things he can change on the website that are not a record (2026-12-25, migration 0063).
//
// His ask: "wenn ich die morning routine starte, dann fängt meine wake up playlist auf spotify an über alexa zu
// laufen … ich will die playlist evtl ändern können über die personal assistant website."
//
// Everything else in this app is a RECORD — a todo, a fact, a streak, a reflection — and records want a day, a
// goal and an age. A setting has none of those: it is one row per key, and reading it never fails a page. So
// these three functions are deliberately tiny and never throw: a missing table or a failed read returns the
// fallback, exactly like the best-effort blocks in coach.ts.

import { createServiceClient } from "./supabase";

/** One setting, or null when it was never written. Never throws. */
export async function getSetting(key: string): Promise<string | null> {
  try {
    const db = createServiceClient();
    const { data, error } = await db
      .from("app_settings")
      .select("value")
      .eq("key", key)
      .maybeSingle();
    if (error) return null;
    return (data as { value: string } | null)?.value ?? null;
  } catch {
    return null;
  }
}

/** Several settings in one read — the page that shows them should not make four round trips. Never throws. */
export async function getSettings(keys: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  try {
    const db = createServiceClient();
    const { data, error } = await db.from("app_settings").select("key,value").in("key", keys);
    if (error) return out;
    for (const row of (data ?? []) as { key: string; value: string }[]) out[row.key] = row.value;
  } catch {
    // best-effort
  }
  return out;
}

/** Write one setting. Throws, because here the caller is a human waiting for an answer. */
export async function setSetting(key: string, value: string): Promise<void> {
  const db = createServiceClient();
  const { error } = await db
    .from("app_settings")
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
}

export async function deleteSetting(key: string): Promise<void> {
  try {
    const db = createServiceClient();
    await db.from("app_settings").delete().eq("key", key);
  } catch {
    // best-effort
  }
}

/** The keys this feature owns — spelled once, so a typo cannot silently read nothing. */
export const SETTING_KEYS = {
  playlistUrl: "alexa_wake_playlist_url",
  playlistName: "alexa_wake_playlist_name",
  device: "alexa_device",
  auth: "alexa_auth",
  /** Cached device list (JSON) — opening the Routine tab must not log in to Amazon. */
  devices: "alexa_devices",
  /** The motivation picture of the Training tab: a path inside the private chat-media bucket (migration 0066). */
  motivationImage: "training_motivation_image",
} as const;
