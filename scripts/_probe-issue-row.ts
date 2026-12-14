// Throwaway: what did the production run actually store? Lead length, paragraph count, paywall labels.
// Run: node --env-file=.env.local --import tsx scripts/_probe-issue-row.ts
import { createServiceClient } from "../src/lib/supabase";

interface Item {
  i?: number;
  headline?: string;
  outlet?: string;
  url?: string;
  image?: string | null;
  body?: string;
  paywalled?: boolean;
}

interface Section {
  name?: string;
  items?: Item[];
}

interface Row {
  week_start: string;
  title: string;
  lead: Item | null;
  sections: Section[] | null;
  sources: Item[] | null;
  created_at: string;
}

async function main(): Promise<void> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("role_issue")
    .select("week_start,title,lead,sections,sources,created_at")
    .order("week_start", { ascending: false })
    .limit(3);
  if (error) throw new Error(error.message);

  for (const row of (data ?? []) as Row[]) {
    const lead = row.lead ?? {};
    const body = String(lead.body ?? "");
    const paras = body.split(/\n{2,}/).filter((p) => p.trim().length > 0).length;
    console.log(`\n=== ${row.week_start}  ${row.title}`);
    console.log(`created ${row.created_at}`);
    console.log(`lead: i=${lead.i ?? "?"} "${lead.headline ?? "?"}" @${lead.outlet ?? "?"}`);
    console.log(`      ${lead.url ?? "(no url)"}`);
    console.log(`      bild=${lead.image ? "ja" : "nein"}  paywall=${lead.paywalled ? "ja" : "nein"}`);
    console.log(`      ${body.length} Zeichen, ${paras} Absaetze`);
    console.log(`      ${body.slice(0, 220).replace(/\n/g, "\\n")}`);
    for (const s of row.sections ?? []) {
      console.log(`  Ressort "${s.name || "(leer)"}" (${(s.items ?? []).length} Beitraege)`);
      for (const it of s.items ?? []) {
        console.log(
          `    ${it.paywalled ? "[PAYWALL] " : ""}${it.headline ?? "?"} @${it.outlet ?? "?"} — ${String(it.body ?? "").length} Zeichen`
        );
      }
    }
    for (const src of row.sources ?? []) {
      console.log(`  Quelle: ${src.outlet ?? "?"}  ${src.url ?? ""}${src.paywalled ? "  (Paywall)" : ""}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
