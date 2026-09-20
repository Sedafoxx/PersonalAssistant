// End-to-end proof that the backup can actually recover what the store loses.
//
// A backup nobody has restored from is a hope, not a backup. This test performs the
// exact failure that happened on 2026-09-20 (rows destroyed by a bad write, with no
// copy to go back to) on data it owns, and checks that the row comes back:
//
//   seed two topics + two facts  →  back up  →  destroy one topic (cascade)
//   →  restore (insert-missing only)  →  the destroyed row is back
//   →  and the SURVIVING row still holds its newer value, not the backup's older one
//
// The last part is the important one: a restore that can overwrite newer truth with
// older truth turns one problem into two. This one cannot — it only ever inserts rows
// whose primary key is absent.
//
// Everything it creates is deleted at the end, including the scratch backup folder.
//
// Run: npm run db:backup:test
import { createServiceClient } from "../src/lib/supabase";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const db = createServiceClient();
const marker = `backup-test-${Date.now()}`;
const outDir = join("backups-test");

let checks = 0;
let failures = 0;

function check(name: string, ok: boolean, detail = ""): void {
  checks++;
  if (ok) {
    console.log(`  PASS  ${name}`);
    return;
  }
  failures++;
  console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

/** Run the backup script in-process-equivalent form (a child process, like the CLI). */
function run(extraArgs: string[]): { code: number; out: string } {
  const res = spawnSync(
    process.execPath,
    ["--env-file=.env.local", "scripts/db-backup.mjs", `--out=${outDir}`, ...extraArgs],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }
  );
  return { code: res.status ?? -1, out: `${res.stdout ?? ""}${res.stderr ?? ""}` };
}

interface Seeded {
  topicId: string;
  factId: string;
}

async function seedTopicAndFact(label: string, value: string, key = "notiz"): Promise<Seeded> {
  const { data: topic, error: tErr } = await db
    .from("memory_topics")
    .insert({ slug: `${marker}-${label}`, title: `${marker} ${label}`, summary: null })
    .select("id")
    .single();
  if (tErr) throw new Error(`seed topic: ${tErr.message}`);
  const { data: fact, error: fErr } = await db
    .from("memory_facts")
    .insert({
      topic_id: (topic as { id: string }).id,
      key,
      value,
      status: "active",
      kind: "durable",
      source: "db-backup-test",
    })
    .select("id")
    .single();
  if (fErr) throw new Error(`seed fact: ${fErr.message}`);
  return { topicId: (topic as { id: string }).id, factId: (fact as { id: string }).id };
}

async function factRow(id: string) {
  const { data } = await db
    .from("memory_facts")
    .select("id,topic_id,key,value,status,kind")
    .eq("id", id)
    .maybeSingle();
  return data as { id: string; value: string; status: string; kind: string } | null;
}

function newestBackupDir(): string | null {
  if (!existsSync(outDir)) return null;
  const dirs = readdirSync(outDir)
    .filter((n) => existsSync(join(outDir, n, "manifest.json")))
    .sort()
    .reverse();
  return dirs.length ? join(outDir, dirs[0]) : null;
}

function rowsFrom(dir: string, table: string): Record<string, unknown>[] {
  const file = join(dir, `${table}.json`);
  if (!existsSync(file)) return [];
  return JSON.parse(readFileSync(file, "utf8"));
}

async function cleanup(): Promise<void> {
  await db.from("memory_topics").delete().like("slug", `${marker}%`);
  await db.from("memory_facts").delete().like("value", `${marker}%`);
  if (existsSync(outDir)) rmSync(outDir, { recursive: true, force: true });
}

async function main(): Promise<void> {
  console.log("db backup + restore\n");

  // --- seed ------------------------------------------------------------------
  const doomed = await seedTopicAndFact("doomed", `${marker} before`);
  const kept = await seedTopicAndFact("kept", `${marker} before`);
  console.log(`  seeded 2 topics/facts (${doomed.topicId.slice(0, 8)}, ${kept.topicId.slice(0, 8)})\n`);

  // --- back up ---------------------------------------------------------------
  const backup = run(["--keep=0"]);
  check("1. the backup run exits 0", backup.code === 0, backup.out.slice(-400));
  const dir = newestBackupDir();
  check("2. it wrote a snapshot with a manifest", !!dir, `${outDir} has no backup folder`);
  if (!dir) return report();

  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  check(
    "3. the manifest counts every table it read",
    Object.keys(manifest.tables).length > 10 && manifest.total_rows > 0,
    `${Object.keys(manifest.tables).length} tables, ${manifest.total_rows} rows`
  );

  const savedTopics = rowsFrom(dir, "memory_topics") as { id: string }[];
  const savedFacts = rowsFrom(dir, "memory_facts") as { id: string }[];
  check(
    "4. the seeded rows ARE in the backup (the point of the exercise)",
    savedTopics.some((t) => t.id === doomed.topicId) &&
      savedFacts.some((f) => f.id === doomed.factId),
    `${savedTopics.length} topic(s), ${savedFacts.length} fact(s) saved`
  );

  // --- destroy, exactly like the incident ------------------------------------
  // Deleting the topic takes the fact with it: `on delete cascade`. That is the
  // real mechanism, not a simulation of one.
  const { error: delErr } = await db.from("memory_topics").delete().eq("id", doomed.topicId);
  const goneFact = await factRow(doomed.factId);
  check(
    "5. the seeded fact is really gone (cascade, as in the incident)",
    !delErr && goneFact === null,
    delErr?.message ?? `fact still there: ${JSON.stringify(goneFact)}`
  );

  // --- dry run ---------------------------------------------------------------
  const dry = run(["--restore", `--dir=${dir.replace(/\\/g, "/")}`]);
  check("6. the dry run reports what it would insert", /missing across/.test(dry.out), dry.out.slice(-300));
  check("7. the dry run writes nothing", (await factRow(doomed.factId)) === null);

  // --- the surviving row gets a NEWER value before the restore ---------------
  // This is the property that matters: inserting must never win over an update.
  await db.from("memory_facts").update({ value: `${marker} after` }).eq("id", kept.factId);

  // --- restore --------------------------------------------------------------
  const restore = run(["--restore", "--apply", `--dir=${dir.replace(/\\/g, "/")}`]);
  check("8. the restore exits 0", restore.code === 0, restore.out.slice(-400));
  check(
    "9. it inserted the destroyed row and reported no failures",
    /Inserted [1-9]/.test(restore.out) && !/could NOT be restored/.test(restore.out),
    restore.out.slice(-400)
  );

  const back = await factRow(doomed.factId);
  check(
    "10. the destroyed fact is back, with its value and kind intact",
    back?.value === `${marker} before` && back.kind === "durable" && back.status === "active",
    JSON.stringify(back)
  );

  const stillNewer = await factRow(kept.factId);
  check(
    "11. a row that already existed was NOT overwritten with the older value",
    stillNewer?.value === `${marker} after`,
    `value is now ${stillNewer?.value}`
  );

  const goneTopic = await db.from("memory_topics").select("id").eq("id", doomed.topicId).maybeSingle();
  check(
    "12. its parent topic came back too (the FK retry pass works)",
    !!goneTopic.data,
    "topic still missing — the fact must have been restored in a later pass"
  );

  return report();
}

function report(): void {
  console.log(`\n${checks - failures}/${checks} checks passed`);
  if (failures > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup();
  });
