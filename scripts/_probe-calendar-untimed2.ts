// Throwaway, round 2: is the failure specific to all-day → timed (patch works timed → timed?), and does a full
// `events.update` (not patch) make the transition?
import { createEvent, updateEvent, deleteEvent } from "../src/lib/calendar";
import { getCalendarClient } from "../src/lib/google-auth";

const TZ = "Europe/Vienna";

async function attempt(label: string, run: () => Promise<unknown>): Promise<void> {
  try {
    const out = await run();
    console.log(`  ${label}: OK → ${JSON.stringify(out).slice(0, 140)}`);
  } catch (err) {
    const e = err as { message?: string };
    console.log(`  ${label}: FAIL → ${e.message?.slice(0, 200)}`);
  }
}

async function main(): Promise<void> {
  // f) timed → timed: does patch work at all on a normal event?
  const timed = await createEvent({ title: "NOVA-PROBE timed", start: "2027-06-05T18:00:00+02:00", end: "2027-06-05T19:00:00+02:00" });
  await attempt("f) timed → timed (patch)", () =>
    updateEvent({ eventId: timed.id, start: "2027-06-05T20:00:00", end: "2027-06-05T21:00:00", allDay: false })
  );
  await deleteEvent(timed.id).catch(() => undefined);

  // h) all-day → timed with a FULL update (events.update, not patch)
  const allDay = await createEvent({ title: "NOVA-PROBE full update", start: "2027-06-06", end: "2027-06-07", allDay: true });
  const calendar = await getCalendarClient();
  await attempt("h) all-day → timed (events.update, full body)", async () => {
    const res = await calendar.events.update({
      calendarId: "primary",
      eventId: allDay.id,
      requestBody: {
        summary: "NOVA-PROBE full update",
        start: { dateTime: "2027-06-06T20:00:00", timeZone: TZ },
        end: { dateTime: "2027-06-06T23:00:00", timeZone: TZ },
      },
    });
    return { allDay: !res.data.start?.dateTime, start: res.data.start?.dateTime };
  });

  // i) all-day → timed by first clearing to a DIFFERENT date-only day? (does a date patch work at all?)
  const third = await createEvent({ title: "NOVA-PROBE date patch", start: "2027-06-08", end: "2027-06-09", allDay: true });
  await attempt("i) all-day → all-day (other day, patch)", () =>
    updateEvent({ eventId: third.id, start: "2027-06-09", end: "2027-06-10", allDay: true })
  );
  await deleteEvent(third.id).catch(() => undefined);

  await deleteEvent(allDay.id).catch(() => undefined);
  console.log("\ndone — scratch events deleted.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
