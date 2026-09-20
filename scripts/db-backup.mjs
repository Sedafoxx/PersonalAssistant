#!/usr/bin/env node
// A real backup of Nova's data: every table, to plain JSON on disk, on a schedule.
//
// WHY THIS EXISTS: on 2026-09-20 a merge script of mine deleted 14 rows — 8 keys
// that existed nowhere else — and there was no copy to restore from. Supabase's own
// backups are daily but restoring them happens IN PLACE (the whole project rolls
// back, taking everything written since with it), which is a bad trade for a handful
// of rows and unavailable on the free plan at row level. So: a backup whose unit of
// recovery is A ROW, not a database.
//
// WHAT IT DOES
//   `npm run db:backup`          write backups/<timestamp>/*.json + manifest.json
//                                and prune older runs (default: keep 14)
//   `npm run db:backup:check`    compare the newest backup with the live tables and
//                                shout when a table LOST rows
//   `npm run db:restore`         insert rows that are MISSING from the live tables,
//                                from a chosen backup. Never updates, never deletes:
//                                this is the operation that would have undone the
//                                loss above, and it cannot make things worse.
//   flags: --out=DIR  --keep=N  --no-embeddings  --dir=<backup>  --apply  --verbose
//
// DESIGN DECISIONS WORTH KNOWING
//   - The table list is DISCOVERED from PostgREST's OpenAPI schema, not hardcoded, so
//     a new migration is covered the next time this runs instead of silently missing
//     from every backup.
//   - Embeddings are included by default (they are data, and rebuilding 635 of them
//     costs real time and money) but they dominate the file size; --no-embeddings
//     drops them and records that fact in the manifest so a restore knows to run
//     `npm run memory:backfill` afterwards.
//   - The backup covers the app's `public` schema. Supabase auth users/sessions are
//     NOT in it (they live in another schema and are managed by Supabase).
//   - JSON, not SQL, on purpose: it is diffable, grep-able, and readable with no
//     tooling — which is what you want when you are hunting for one lost value.
import { createClient } from "@supabase/supabase-js";
import { mkdirSync, writeFileSync, readdirSync, rmSync, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";

const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const value = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : fallback;
};

const MODE = has("--check") ? "check" : has("--restore") ? "restore" : "backup";
const APPLY = has("--apply");
const VERBOSE = has("--verbose");
const KEEP = Number(value("--keep", "14"));
const PAGE = 1000;
const BACKUP_ROOT = value("--out", "backups");

// --cloud points the same commands at the snapshots Vercel writes to Supabase
// Storage (src/app/api/backup/route.ts). Those exist so the daily backup does not
// depend on this machine being switched on; --cloud back up also uploads a copy of a
// manual run, so the full-fidelity dump is not confined to one disk.
const CLOUD = has("--cloud");
const BUCKET = "backups";
const PREFIX = "daily";
/** Set when --cloud brings a snapshot down, so check/restore read that instead. */
let cloudDir = null;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — run with --env-file=.env.local");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

const log = (...parts) => console.log(...parts);

/** The tables PostgREST exposes, straight from its own schema. */
async function discoverTables() {
  const res = await fetch(`${url}/rest/v1/`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  if (!res.ok) throw new Error(`could not read the schema: HTTP ${res.status}`);
  const spec = await res.json();
  const defs = spec.definitions ?? spec.components?.schemas ?? {};
  return Object.entries(defs)
    .map(([name, def]) => ({
      name,
      // "id" is the pivot for paging AND for restore ("insert what is missing").
      hasId: Boolean(def?.properties?.id),
      hasCreatedAt: Boolean(def?.properties?.created_at),
      columns: Object.keys(def?.properties ?? {}),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Every row of a table, paged. `order` keeps paging stable; without it a page
 *  boundary can repeat or skip a row, which is how a backup quietly lies. */
async function readTable(table, { stripEmbeddings }) {
  const order = table.hasId ? "id" : table.hasCreatedAt ? "created_at" : null;
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    let q = db.from(table.name).select("*").range(from, from + PAGE - 1);
    if (order) q = q.order(order, { ascending: true });
    const { data, error } = await q;
    if (error) {
      // A view or a table with no select grant is reported, never fatal: one
      // unreadable relation must not cost the whole backup.
      log(`    ! ${table.name}: ${error.message}`);
      return { rows: null, error: error.message };
    }
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE) break;
    if (rows.length > 500_000) break; // paranoia, not a real limit here
  }
  const dropped = stripEmbeddings ? rows.filter((r) => "embedding" in r).length : 0;
  if (stripEmbeddings) for (const r of rows) if ("embedding" in r) r.embedding = null;
  return { rows, dropped };
}

function stamp(date = new Date()) {
  return date.toISOString().replace(/\.\d+Z$/, "").replace(/:/g, "-");
}

function listBackups() {
  if (!existsSync(BACKUP_ROOT)) return [];
  return readdirSync(BACKUP_ROOT)
    .filter((n) => {
      const p = join(BACKUP_ROOT, n);
      return statSync(p).isDirectory() && existsSync(join(p, "manifest.json"));
    })
    .sort()
    .reverse();
}

/** A FULL path (not a bare directory name — that mistake was made and caught here). */
function newestBackup() {
  if (cloudDir) return cloudDir;
  const explicit = value("--dir", null);
  if (explicit) return explicit;
  const all = listBackups();
  return all.length ? join(BACKUP_ROOT, all[0]) : null;
}

// --- the cloud copy ---------------------------------------------------------

async function cloudSnapshots() {
  const { data, error } = await db.storage.from(BUCKET).list(PREFIX, { limit: 200 });
  if (error) throw new Error(`storage list: ${error.message}`);
  return (data ?? [])
    .map((f) => f.name)
    .filter((n) => n.endsWith(".json.gz"))
    .sort()
    .reverse();
}

/**
 * Fetch the newest cloud snapshot and unpack it into the same layout the local
 * backups use, so `--check` and `--restore` need no cloud-specific code at all — and
 * so a cloud backup is not a write-only artefact. Downloading is cached: a restore you
 * re-run does not re-download 5 MB to do it.
 */
async function cloudMaterialize() {
  const files = await cloudSnapshots();
  if (files.length === 0) {
    throw new Error(
      `no snapshot in ${BUCKET}/${PREFIX} yet — trigger /api/backup, or run npm run db:backup -- --cloud`
    );
  }
  const newest = files[0];
  const dir = join(BACKUP_ROOT, "cloud", newest.replace(/\.json\.gz$/, ""));
  if (!existsSync(join(dir, "manifest.json"))) {
    const { data, error } = await db.storage.from(BUCKET).download(`${PREFIX}/${newest}`);
    if (error) throw new Error(`storage download: ${error.message}`);
    const parsed = JSON.parse(gunzipSync(Buffer.from(await data.arrayBuffer())).toString("utf8"));
    mkdirSync(dir, { recursive: true });
    for (const [table, rows] of Object.entries(parsed.tables ?? {})) {
      writeFileSync(join(dir, `${table}.json`), JSON.stringify(rows));
    }
    writeFileSync(
      join(dir, "manifest.json"),
      JSON.stringify(
        { ...parsed.manifest, source: `storage://${BUCKET}/${PREFIX}/${newest}`, unpacked_at: new Date().toISOString() },
        null,
        2
      )
    );
    log(`Downloaded ${newest} → ${dir}`);
  } else {
    log(`Using the already-downloaded ${newest} (${dir})`);
  }
  return dir;
}

// --- backup -----------------------------------------------------------------
async function runBackup() {
  const stripEmbeddings = has("--no-embeddings");
  const dir = join(BACKUP_ROOT, stamp());
  mkdirSync(dir, { recursive: true });
  log(`Backing up to ${dir}${stripEmbeddings ? " (without embeddings)" : ""}\n`);

  const tables = await discoverTables();
  const manifest = {
    created_at: new Date().toISOString(),
    project: url,
    embeddings_stripped: stripEmbeddings,
    tables: {},
    total_rows: 0,
    errors: {},
  };

  for (const table of tables) {
    const { rows, error, dropped } = await readTable(table, { stripEmbeddings });
    if (error) {
      manifest.errors[table.name] = error;
      continue;
    }
    writeFileSync(join(dir, `${table.name}.json`), JSON.stringify(rows, null, 0));
    manifest.tables[table.name] = { rows: rows.length, has_id: table.hasId };
    if (dropped) manifest.tables[table.name].embeddings_dropped = dropped;
    manifest.total_rows += rows.length;
    if (VERBOSE || rows.length > 0) {
      log(`  ${table.name.padEnd(28)} ${String(rows.length).padStart(6)} row(s)`);
    }
  }
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));

  if (CLOUD) {
    // The local snapshot is the primary here; this puts a copy somewhere other than
    // this disk, which is the only thing that makes a local backup worth anything.
    const tables = {};
    for (const name of Object.keys(manifest.tables)) {
      tables[name] = JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8"));
    }
    const body = gzipSync(Buffer.from(JSON.stringify({ manifest, tables })));
    const remote = `${PREFIX}/${stamp()}.json.gz`;
    const { error } = await db.storage
      .from(BUCKET)
      .upload(remote, body, { contentType: "application/gzip" });
    log(
      error
        ? `  ! cloud upload failed: ${error.message}`
        : `  cloud copy: ${BUCKET}/${remote} (${(body.length / 1048576).toFixed(1)} MB, gzipped)`
    );
  }

  const failed = Object.keys(manifest.errors).length;
  log(
    `\n${Object.keys(manifest.tables).length} table(s), ${manifest.total_rows} row(s)` +
      (failed ? `, ${failed} unreadable: ${Object.keys(manifest.errors).join(", ")}` : "")
  );

  // Retention: keep the newest KEEP, remove the rest. Loud about it, because a
  // backup that is silently pruned is not a backup either.
  const all = listBackups();
  if (KEEP > 0 && all.length > KEEP) {
    log(`\nPruning (keeping ${KEEP}):`);
    for (const old of all.slice(KEEP)) {
      rmSync(join(BACKUP_ROOT, old), { recursive: true, force: true });
      log(`  removed ${old}`);
    }
  }

  // The one check that matters: is the live count LOWER than the backup we just
  // took? That is impossible without a deletion, and it is how today's loss was
  // caught — after the fact, from a row count.
  log(`\nReminder: run ${cyan("npm run db:backup:check")} to compare live counts against this file.`);
  return failed === 0 ? 0 : 1;
}

function cyan(s) {
  return `\u001b[36m${s}\u001b[0m`;
}

// --- check ------------------------------------------------------------------
async function runCheck() {
  const dir = newestBackup();
  if (!dir) {
    console.error(`No backup found in ${BACKUP_ROOT}/. Run npm run db:backup first.`);
    return 1;
  }
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  log(`Comparing live tables against ${dir} (taken ${manifest.created_at})\n`);

  let losses = 0;
  let missingTables = 0;
  for (const [name, info] of Object.entries(manifest.tables)) {
    const { count, error } = await db.from(name).select("*", { count: "exact", head: true });
    if (error) {
      log(`  ?  ${name.padEnd(28)} unreadable now: ${error.message}`);
      continue;
    }
    const live = count ?? 0;
    const was = info.rows;
    if (live < was) {
      losses++;
      log(`  LOSS  ${name.padEnd(26)} ${was} → ${live}   (${was - live} row(s) gone since the backup)`);
    } else if (live === was) {
      if (VERBOSE) log(`  ok    ${name.padEnd(26)} ${live}`);
    } else {
      log(`  grew  ${name.padEnd(26)} ${was} → ${live}`);
    }
  }

  // A table that exists now but not in the backup is information, not an error:
  // it means a migration landed after the snapshot.
  const now = await discoverTables();
  for (const t of now) if (!manifest.tables[t.name] && !manifest.errors[t.name]) missingTables++;

  log(
    `\n${losses === 0 ? "No table lost rows." : `${losses} table(s) LOST rows — see above.`}` +
      (missingTables ? ` ${missingTables} table(s) are newer than the backup.` : "")
  );
  if (losses > 0) {
    log(
      `\nRecovery: ${cyan(`npm run db:restore -- --dir=${dir.replace(/\\/g, "/")}`)} prints the missing rows;\n` +
        `add --apply to insert them (insert-missing only — it never updates or deletes).`
    );
    return 1;
  }
  return 0;
}

// --- restore (insert-missing only) ------------------------------------------
/**
 * The recovery primitive, and the whole reason this file exists. It can only ADD:
 * for each table, rows present in the backup whose primary key is absent from the
 * live table are inserted. An existing row is never touched, so a restore can
 * never overwrite newer truth with older truth. Anything else needs a human.
 */
async function runRestore() {
  const dir = newestBackup();
  if (!dir) {
    console.error(`No backup found in ${BACKUP_ROOT}/.`);
    return 1;
  }
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  log(`${APPLY ? "RESTORING" : "DRY RUN"} from ${dir} (taken ${manifest.created_at})`);
  log("Insert-missing only: rows that already exist are never modified.\n");

  let totalMissing = 0;
  const plan = [];

  for (const [name, info] of Object.entries(manifest.tables)) {
    if (!info.has_id) {
      if (VERBOSE) log(`  skip ${name}: no id column, cannot tell missing from present`);
      continue;
    }
    const file = join(dir, `${name}.json`);
    if (!existsSync(file)) continue;
    const saved = JSON.parse(readFileSync(file, "utf8"));
    if (!Array.isArray(saved) || saved.length === 0) continue;

    const live = new Set();
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db.from(name).select("id").range(from, from + PAGE - 1);
      if (error) {
        log(`  skip ${name}: ${error.message}`);
        break;
      }
      const rows = data ?? [];
      for (const r of rows) live.add(r.id);
      if (rows.length < PAGE) break;
    }

    const missing = saved.filter((r) => !live.has(r.id));
    if (missing.length === 0) continue;
    totalMissing += missing.length;
    plan.push({ name, missing, embeddings: info.embeddings_dropped ?? 0 });
    log(`  ${name.padEnd(28)} ${String(missing.length).padStart(5)} missing of ${saved.length}`);
  }

  if (totalMissing === 0) {
    log("Nothing missing: every row in this backup is present in the live tables.");
    return 0;
  }
  log(`\n${totalMissing} row(s) missing across ${plan.length} table(s).`);
  if (!APPLY) {
    log(`\nDry run. Re-run with ${cyan("--apply")} to insert them.`);
    return 0;
  }

  /**
   * Insert one row, letting the database tell us which columns it REFUSES to take.
   *
   * `memory_facts.key_norm` is `generated always as (lower(btrim(key))) stored`, so it
   * is in the backup and Postgres rejects it on insert ("cannot insert a non-DEFAULT
   * value into column"). Hardcoding a list of generated columns would rot with the
   * next migration, so this drops whichever column the ERROR NAMES and retries — and
   * that error can only ever name a column the database computes itself, so dropping
   * it cannot lose data. The found-and-dropped columns are reported at the end.
   */
  async function insertTolerant(table, row) {
    const attempt = { ...row };
    const recomputed = [];
    for (let i = 0; i < 4; i++) {
      const { error } = await db.from(table).insert(attempt);
      if (!error) return { ok: true, recomputed };
      const named = /cannot insert a non-DEFAULT value into column "([^"]+)"/.exec(error.message);
      if (!named) return { ok: false, error: error.message, recomputed };
      delete attempt[named[1]];
      recomputed.push(named[1]);
    }
    return { ok: false, error: "generated-column retries exhausted", recomputed };
  }

  // ORDER OF INSERTS: a foreign key does not care that we walked the tables in
  // alphabetical order. `memory_facts` sorts before `memory_topics`, so inserting a
  // fact before its topic is rejected — and a restore that silently drops every
  // child row is exactly the kind of "backup" that fails when it is needed. Rather
  // than model the schema's graph, insert row by row and RETRY the failures: a row
  // rejected for a missing parent succeeds on the next pass, once the parent is in
  // place. Three passes is enough for any chain this schema has, and whatever still
  // fails is reported with its database error instead of being quietly dropped.
  //
  // Row-by-row is slower than batching. A restore is a rare, deliberate operation
  // and correctness is worth the seconds.
  let pending = plan.flatMap(({ name, missing }) => missing.map((row) => ({ table: name, row })));
  let inserted = 0;

  const recomputedCols = new Set();
  for (let pass = 1; pass <= 3 && pending.length > 0; pass++) {
    const retry = [];
    let ok = 0;
    for (const item of pending) {
      const row = { ...item.row };
      // pgvector arrives as an array and must go back as a vector literal.
      if (Array.isArray(row.embedding)) row.embedding = `[${row.embedding.join(",")}]`;
      const result = await insertTolerant(item.table, row);
      for (const col of result.recomputed) recomputedCols.add(`${item.table}.${col}`);
      if (!result.ok) retry.push({ ...item, error: result.error });
      else ok++;
    }
    inserted += ok;
    pending = retry;
    log(`  pass ${pass}: ${ok} inserted, ${retry.length} still failing`);
    if (ok === 0 && pass > 1) break; // no progress: another pass would repeat itself
  }

  log(`\nInserted ${inserted} row(s).`);
  if (recomputedCols.size > 0) {
    // Reported, because the database recomputing a column is not the same as losing
    // it: key_norm is derived from `key`, so the value is identical by construction.
    log(`Dropped generated column(s) the database recomputes: ${[...recomputedCols].join(", ")}`);
  }
  if (pending.length === 0) {
    const withEmbeddings = plan.filter((p) => p.embeddings > 0).map((p) => p.name);
    if (withEmbeddings.length) {
      log(
        `Note: this backup had embeddings stripped for ${withEmbeddings.join(", ")} — ` +
          `run ${cyan("npm run memory:backfill")} to rebuild them.`
      );
    }
    return 0;
  }
  console.log(`\n${pending.length} row(s) could NOT be restored:`);
  for (const p of pending.slice(0, 10)) console.log(`  ${p.table}: ${p.error}`);
  if (pending.length > 10) console.log(`  … and ${pending.length - 10} more`);
  console.log("Nothing else was changed. These are reported rather than guessed at.");
  return 1;
}

async function main() {
  if (CLOUD && MODE !== "backup") cloudDir = await cloudMaterialize();
  if (MODE === "check") return runCheck();
  if (MODE === "restore") return runRestore();
  return runBackup();
}

main()
  .then((code) => {
    process.exitCode = code ?? 0;
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
