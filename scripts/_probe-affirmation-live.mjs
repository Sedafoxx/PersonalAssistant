// Throwaway: DOES THE DEPLOYED ENDPOINT ACTUALLY ANSWER?
//
// The local one was proven against the note; this asks PRODUCTION, through the same stable alias the phone uses,
// with the real token — including the two refusals (no token, wrong token) and the pinned line, because a
// feature that only works on the happy path is the kind of thing that surfaces at 08:00 on a Monday.
//
// The token is never printed: it goes into the URL and nowhere else.

const BASE = "https://personal-assistant-two-pi.vercel.app/api/widget/affirmation";
const token = (process.env.WIDGET_TOKEN || process.env.INGEST_TOKEN || "").trim();

async function get(label, query) {
  try {
    const res = await fetch(`${BASE}${query}`);
    const body = (await res.text()).slice(0, 300);
    console.log(`${label.padEnd(14)} ${res.status}  ${body || "(empty)"}`);
    return { status: res.status, body };
  } catch (err) {
    console.log(`${label.padEnd(14)} FETCH FAILED: ${err.message}`);
    return { status: 0, body: "" };
  }
}

async function main() {
  if (!token) {
    console.log("no WIDGET_TOKEN / INGEST_TOKEN in .env.local — cannot test the authorised path");
    process.exit(1);
  }
  console.log("\n=== THE LIVE ENDPOINT (production, real token) ===\n");
  await get("no token", "");
  await get("wrong token", "?token=nope");
  const today = await get("today (text)", `?token=${token}`);
  await get("today (json)", `?token=${token}&format=json`);
  await get("pinned line=2", `?token=${token}&format=json&line=2`);

  console.log(
    today.status === 200 && today.body.trim().length > 0
      ? `\nPASS — the widget and the lock screen have their sentence:\n  „${today.body.trim()}"`
      : `\nFAIL — authorised request returned ${today.status} with no text`
  );
  if (today.status !== 200 || today.body.trim().length === 0) process.exit(1);
}

main();
