// DID 0043 ACTUALLY DO IT? Read-only, via the same direct Postgres connection the migration uses,
// because the question "is the type constraint really on the table" cannot be asked through the REST
// API that supabase-js speaks.
//
// Run: node --env-file=.env.local scripts/_probe-note-merge-verify.mjs

import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL not set (needed for the constraint check).");
  process.exit(1);
}

const u = new URL(url);
const client = new pg.Client({
  host: u.hostname,
  port: Number(u.port) || 5432,
  user: decodeURIComponent(u.username),
  password: process.env.DB_PASSWORD ?? decodeURIComponent(u.password),
  database: u.pathname.replace(/^\//, "") || "postgres",
  ssl: { rejectUnauthorized: false },
});

await client.connect();

const types = await client.query(
  "select type, count(*)::int as n from items group by type order by n desc"
);
console.log("\n=== items by type (after 0043) ===");
for (const r of types.rows) console.log(`  ${String(r.n).padStart(5)}  ${r.type}`);

const leftover = await client.query(
  "select count(*)::int as n from items where type = 'idea'"
);
console.log(`\nrows still typed 'idea': ${leftover.rows[0].n}  (must be 0)`);

const con = await client.query(`
  select conname, pg_get_constraintdef(oid) as def
    from pg_constraint
   where conrelid = 'items'::regclass and contype = 'c'
`);
console.log("\n=== check constraints on items ===");
if (!con.rows.length) console.log("  (none)");
for (const r of con.rows) console.log(`  ${r.conname}: ${r.def}`);

const applied = await client.query(
  "select name, applied_at from _migrations where name like '0043%'"
);
console.log("\n=== _migrations ===");
for (const r of applied.rows) console.log(`  ${r.name} @ ${r.applied_at.toISOString()}`);

await client.end();
