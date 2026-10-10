// Restore his pantry after compaction retired the register row.
//
// WHAT HAPPENED (2026-10-10, found by the eval, not by luck): the eval's `kitchen-in` case reported
// "pantry now holds 0 item(s)" and its register cleanup refused to write ("nothing to store: the
// register 'vorratsschrank' would be empty"). The register is not a record on its own table — it is a
// `memory_facts` row with kind='register', and the newest one had been marked `superseded` with
// superseded_by = null, i.e. retired with NOTHING taking its place. A restructure run (compact_memory)
// had swept it up with the ordinary facts.
//
// THE RESTORE USES THE PRODUCT'S OWN DOOR (updateRegister), not a raw UPDATE, so the new row is written
// exactly the way the app writes one — and the content is the LAST KNOWN value, read back from the row
// that was retired, not retyped by me.
//
// Run: node --env-file=.env.local --import tsx scripts/_restore-pantry.ts          (dry run)
//      node --env-file=.env.local --import tsx scripts/_restore-pantry.ts --apply
import { createServiceClient } from "../src/lib/supabase";
import { getRegister, updateRegister } from "../src/lib/registers";

const APPLY = process.argv.includes("--apply");

async function main(): Promise<void> {
  const db = createServiceClient();

  const { data: rows } = await db
    .from("memory_facts")
    .select("id,key,value,status,kind,updated_at")
    .ilike("key", "vorratsschrank")
    .eq("kind", "register")
    .order("updated_at", { ascending: false })
    .limit(1);

  const last = (rows ?? [])[0] as { value: string; updated_at: string } | undefined;
  if (!last) {
    console.log("no register row found at all — nothing to restore from");
    return;
  }

  const items = last.value
    .split("\n")
    .map((l) => l.replace(/^-\s*/, "").trim())
    .filter(Boolean);

  console.log(`last known register (${last.updated_at}): ${items.length} item(s)`);
  for (const i of items) console.log(`  - ${i}`);

  const now = await getRegister("vorratsschrank");
  console.log(`\ncurrently it holds ${now?.items.length ?? 0} item(s)`);

  if (!APPLY) {
    console.log("\nDRY RUN — add --apply to write it back");
    return;
  }

  const result = await updateRegister("vorratsschrank", { set: items });
  console.log(`\nrestored: ${JSON.stringify(result)}`);

  const after = await getRegister("vorratsschrank");
  console.log(`now holds ${after?.items.length ?? 0} item(s): ${after?.items.join(", ") ?? "-"}`);
}

void main();
