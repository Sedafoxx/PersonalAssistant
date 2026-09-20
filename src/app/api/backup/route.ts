import { NextRequest, NextResponse } from "next/server";
import { gzipSync } from "node:zlib";
import { createServiceClient } from "@/lib/supabase";

// The daily backup that does NOT need your computer to be on.
//
// The Windows task in plans/db-backup.md runs at 22:00 local and only fires if the
// machine is awake (it now also catches up when the machine comes back — but a laptop
// that is off for a week still means a week with no backup). Vercel's scheduler runs
// this route instead, and the dump goes to a Supabase Storage bucket, so the chain is
// cloud → cloud and the only thing that can stop it is the project itself.
//
// WHAT IT DOES NOT DO: keep the embeddings. They are 13.8 MB of the 18.7 MB dump and
// they are REBUILDABLE (`npm run memory:backfill`), so the daily snapshot strips them
// and records that in its manifest. The full-fidelity dump stays the local script's
// job, run by hand before anything that writes in bulk — losing a row is the risk this
// guards against, and a row never needs a vector to come back.
//
// Restore from it with `npm run db:restore -- --cloud`, which downloads the newest
// snapshot and feeds it to the same insert-missing-only restore as the local one.
//
// A backup you cannot restore from is not a backup: that path is tested in
// scripts/db-backup-test.ts.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BUCKET = "backups";
const PREFIX = "daily";
const KEEP = 14;
const PAGE = 1000;

/** Tables PostgREST exposes, read from its own schema so migrations are covered. */
async function discoverTables(): Promise<{ name: string; hasId: boolean; hasCreatedAt: boolean }[]> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const res = await fetch(`${url}/rest/v1/`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`schema read failed: HTTP ${res.status}`);
  const spec = (await res.json()) as {
    definitions?: Record<string, { properties?: Record<string, unknown> }>;
    components?: { schemas?: Record<string, { properties?: Record<string, unknown> }> };
  };
  const defs = spec.definitions ?? spec.components?.schemas ?? {};
  return Object.entries(defs)
    .map(([name, def]) => ({
      name,
      hasId: Boolean(def?.properties?.id),
      hasCreatedAt: Boolean(def?.properties?.created_at),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function GET(req: NextRequest) {
  // Fail closed. Vercel sends `Authorization: Bearer $CRON_SECRET` for cron runs, so
  // without the secret set this route refuses to do anything rather than sitting
  // there as an open endpoint that dumps the whole database into storage.
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not set — this route is disabled on purpose" },
      { status: 503 }
    );
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const db = createServiceClient();
  const started = Date.now();

  const { data: buckets } = await db.storage.listBuckets();
  if (!((buckets ?? []) as { name: string }[]).some((b) => b.name === BUCKET)) {
    const { error } = await db.storage.createBucket(BUCKET, { public: false });
    // A race with another run is fine: the bucket exists either way.
    if (error && !/already exists/i.test(error.message)) {
      return NextResponse.json({ error: `bucket: ${error.message}` }, { status: 500 });
    }
  }

  const manifest = {
    created_at: new Date().toISOString(),
    trigger: req.headers.get("user-agent") ?? "manual",
    embeddings_stripped: true,
    tables: {} as Record<string, { rows: number; has_id: boolean }>,
    errors: {} as Record<string, string>,
    total_rows: 0,
  };
  const dump: Record<string, unknown[]> = {};

  for (const table of await discoverTables()) {
    const rows: unknown[] = [];
    const order = table.hasId ? "id" : table.hasCreatedAt ? "created_at" : null;
    for (let from = 0; ; from += PAGE) {
      let q = db.from(table.name).select("*").range(from, from + PAGE - 1);
      if (order) q = q.order(order, { ascending: true });
      const { data, error } = await q;
      if (error) {
        // One unreadable relation must not cost the whole snapshot.
        manifest.errors[table.name] = error.message;
        break;
      }
      const page = data ?? [];
      for (const row of page) {
        if ("embedding" in (row as Record<string, unknown>)) {
          (row as Record<string, unknown>).embedding = null;
        }
        rows.push(row);
      }
      if (page.length < PAGE) break;
    }
    if (manifest.errors[table.name]) continue;
    dump[table.name] = rows;
    manifest.tables[table.name] = { rows: rows.length, has_id: table.hasId };
    manifest.total_rows += rows.length;
  }

  const body = gzipSync(Buffer.from(JSON.stringify({ manifest, tables: dump })));
  const name = `${PREFIX}/${new Date().toISOString().replace(/[:.]/g, "-")}.json.gz`;
  const { error: upErr } = await db.storage
    .from(BUCKET)
    .upload(name, body, { contentType: "application/gzip", upsert: false });
  if (upErr) {
    return NextResponse.json({ error: `upload: ${upErr.message}` }, { status: 500 });
  }

  // Retention, with the same honesty as the local script: it reports what it removed.
  const { data: existing } = await db.storage.from(BUCKET).list(PREFIX, { limit: 200 });
  const files = ((existing ?? []) as { name: string }[])
    .map((f) => f.name)
    .filter((n) => n.endsWith(".json.gz"))
    .sort()
    .reverse();
  const removed: string[] = [];
  if (files.length > KEEP) {
    const { error: rmErr } = await db.storage
      .from(BUCKET)
      .remove(files.slice(KEEP).map((n) => `${PREFIX}/${n}`));
    if (!rmErr) removed.push(...files.slice(KEEP));
  }

  return NextResponse.json({
    ok: true,
    path: `${BUCKET}/${name}`,
    bytes: body.length,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    tables: Object.keys(manifest.tables).length,
    total_rows: manifest.total_rows,
    embeddings_stripped: true,
    errors: manifest.errors,
    pruned: removed,
  });
}
