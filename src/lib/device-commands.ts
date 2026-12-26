// COMMANDS FOR A DEVICE AT HOME (2026-12-26, migration 0065).
//
// His ask: the EGLO Connect.z lamps on/off, eventually driven by the morning routine. They speak Zigbee/BLE only —
// the Raspberry Pi in his flat speaks BLE to them, the app cannot. So the app leaves a COMMAND and the Pi picks
// it up while polling:
//
//   app  ──enqueue('light','on')──►  device_commands  ◄──claim──  Pi (every 2 s)  ──BLE──►  lamp
//                    ◄──finish(id, ok, result)──
//
// WHY THE LIFETIME MATTERS: a command written at 07:00 must NOT be executed at 09:00 because the Pi was off —
// that would turn the light on when nobody asked. So every command carries expires_at (5 minutes), and a
// claimed command is never handed out a second time. Both rules are asserted in light-command-test.

import { createServiceClient } from "./supabase";

export type DeviceName = "light";
export type LightAction = "on" | "off";

export interface DeviceCommand {
  id: number;
  device: string;
  action: string;
  created_at: string;
}

export interface CommandOutcome {
  id: number;
  action: string;
  ok: boolean | null;
  result: string | null;
  done_at: string | null;
  created_at: string;
}

const OPEN_MINUTES = 5;

/**
 * Leave one command for a device. IDEMPOTENT ON PURPOSE: pressing "Licht an" twice (or the routine and a manual
 * press in the same second) must not make the Pi switch twice — if an unclaimed command for the same device and
 * action is still open, that one is returned instead of a second row.
 */
export async function enqueueCommand(device: DeviceName, action: string): Promise<DeviceCommand> {
  const db = createServiceClient();
  const now = new Date();
  const { data: open } = await db
    .from("device_commands")
    .select("id,device,action,created_at")
    .eq("device", device)
    .eq("action", action)
    .is("claimed_at", null)
    .is("done_at", null)
    .gt("expires_at", now.toISOString())
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (open) return open as DeviceCommand;

  const { data, error } = await db
    .from("device_commands")
    .insert({
      device,
      action,
      expires_at: new Date(now.getTime() + OPEN_MINUTES * 60_000).toISOString(),
    })
    .select("id,device,action,created_at")
    .single();
  if (error) throw new Error(error.message);
  return data as DeviceCommand;
}

/**
 * The Pi's poll: hand out the OLDEST fresh, unclaimed command and mark it claimed in the same write.
 * Returns null when there is nothing to do — that is the normal answer, 30 times a minute.
 */
export async function claimCommand(device: DeviceName): Promise<DeviceCommand | null> {
  const db = createServiceClient();
  const now = new Date().toISOString();
  const { data: candidate } = await db
    .from("device_commands")
    .select("id,device,action,created_at")
    .eq("device", device)
    .is("claimed_at", null)
    .is("done_at", null)
    .gt("expires_at", now)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!candidate) return null;

  // Claim with the condition still in the WHERE, so two pollers can never both get the same command.
  const { data: claimed } = await db
    .from("device_commands")
    .update({ claimed_at: now })
    .eq("id", (candidate as DeviceCommand).id)
    .is("claimed_at", null)
    .select("id,device,action,created_at")
    .maybeSingle();
  return (claimed as DeviceCommand | null) ?? null;
}

/** The Pi's report: what happened, in its own words. Never throws into a page — this is telemetry. */
export async function finishCommand(id: number, ok: boolean, result: string): Promise<void> {
  try {
    const db = createServiceClient();
    await db
      .from("device_commands")
      .update({ done_at: new Date().toISOString(), ok, result: result.slice(0, 400) })
      .eq("id", id);
  } catch {
    // a lost report must not break the poller's next round
  }
}

/** The last command that actually RAN, for the status line in the Routine tab. */
export async function lastOutcome(device: DeviceName): Promise<CommandOutcome | null> {
  try {
    const db = createServiceClient();
    const { data } = await db
      .from("device_commands")
      .select("id,action,ok,result,done_at,created_at")
      .eq("device", device)
      .not("done_at", "is", null)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    return (data as CommandOutcome | null) ?? null;
  } catch {
    return null;
  }
}

/** How many commands are still waiting (the Pi is off, or stopped polling). */
export async function pendingCount(device: DeviceName): Promise<number> {
  try {
    const db = createServiceClient();
    const { count } = await db
      .from("device_commands")
      .select("id", { count: "exact", head: true })
      .eq("device", device)
      .is("done_at", null)
      .gt("expires_at", new Date().toISOString());
    return count ?? 0;
  } catch {
    return 0;
  }
}
