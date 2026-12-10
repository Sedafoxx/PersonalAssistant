// Throwaway: why did `update_calendar_event` fail three times with "Invalid start time." when he turned an all-day
// event into a 20:00 one? (2026-12-09 22:21, Tobias' birthday.) Reproduced on a scratch event, then cleaned up.
import { createEvent, updateEvent, deleteEvent } from "../src/lib/calendar";

async function attempt(label: string, run: () => Promise<unknown>): Promise<void> {
  try {
    const out = await run();
    console.log(`  ${label}: OK → ${JSON.stringify(out).slice(0, 160)}`);
  } catch (err) {
    const e = err as { message?: string; code?: number; errors?: unknown };
    console.log(`  ${label}: FAIL → ${e.message?.slice(0, 200)}${e.errors ? ` | ${JSON.stringify(e.errors).slice(0, 220)}` : ""}`);
  }
}

async function main(): Promise<void> {
  console.log("scratch all-day event on 2027-06-01 …");
  const created = await createEvent({ title: "NOVA-PROBE all-day → timed", start: "2027-06-01", end: "2027-06-02", allDay: true });
  console.log(`  created ${created.id} allDay=${created.allDay} start=${created.start} end=${created.end}`);

  try {
    // (a) exactly what the tool sent: dateTime WITHOUT an offset + timeZone, allDay flipped to false
    await attempt("a) dateTime w/o offset + allDay:false", () =>
      updateEvent({ eventId: created.id, start: "2027-06-01T20:00:00", end: "2027-06-01T23:00:00", allDay: false })
    );
  } finally {
    // (b) a fresh all-day event for each further variant, so one attempt cannot poison the next
  }

  await deleteEvent(created.id).catch(() => undefined);

  const second = await createEvent({ title: "NOVA-PROBE b", start: "2027-06-02", end: "2027-06-03", allDay: true });
  await attempt("b) dateTime w/o offset, allDay omitted", () =>
    updateEvent({ eventId: second.id, start: "2027-06-02T20:00:00", end: "2027-06-02T23:00:00" })
  );
  await deleteEvent(second.id).catch(() => undefined);

  const third = await createEvent({ title: "NOVA-PROBE c", start: "2027-06-03", end: "2027-06-04", allDay: true });
  await attempt("c) dateTime WITH offset + allDay:false", () =>
    updateEvent({ eventId: third.id, start: "2027-06-03T20:00:00+02:00", end: "2027-06-03T23:00:00+02:00", allDay: false })
  );
  await deleteEvent(third.id).catch(() => undefined);

  console.log("\ndone — every scratch event deleted.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
