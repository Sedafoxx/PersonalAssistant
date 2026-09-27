import { createServiceClient } from "./supabase";

export type ListKind = "grocery" | "shopping";

export interface ListItem {
  id: string;
  list: ListKind;
  name: string;
  checked: boolean;
  created_at: string;
  updated_at: string;
}

const COLS = "id,list,name,checked,created_at,updated_at";

function norm(name: string): string {
  return name.trim().toLowerCase();
}

// Unchecked first, then oldest-first so the list reads in the order added.
export async function getList(list: ListKind): Promise<ListItem[]> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("list_items")
    .select(COLS)
    .eq("list", list)
    .order("checked", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as ListItem[];
}

export interface AddToListResult {
  /** False means the item was already there (the dedup no-op). */
  added: boolean;
  item: ListItem | null;
  /**
   * True only when a READ-BACK in this same call found the row on the list.
   *
   * This field exists because of 2026-09-26: the assistant told him "Karotten und Kichererbsen
   * stehen noch drauf" twice, and neither the call nor the row existed. `{ added: false }` alone
   * cannot tell "already on the list" from "the write did nothing" — both look identical to the
   * model — so the caller is given the thing it actually needs: proof read out of the table.
   */
  verified: boolean;
}

export async function addToList(list: ListKind, name: string): Promise<AddToListResult> {
  const db = createServiceClient();
  const clean = name.trim();
  if (!clean) return { added: false, item: null, verified: false };

  const { data, error } = await db
    .from("list_items")
    .upsert(
      { list, name: clean },
      { onConflict: "list,name_norm", ignoreDuplicates: true }
    )
    .select(COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);

  // READ IT BACK. One extra query, and it is the whole point: after this, "it is on the list" is
  // something the code has SEEN rather than something the write implied.
  const { data: readBack, error: readErr } = await db
    .from("list_items")
    .select(COLS)
    .eq("list", list)
    .eq("name_norm", norm(clean))
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);

  const row = (readBack as ListItem | null) ?? (data as ListItem | null);
  // ignoreDuplicates → no row returned on conflict, i.e. already present.
  return { added: data !== null, item: row, verified: row !== null };
}

export interface RemoveFromListResult {
  /** Whether the row was there to remove. */
  removed: boolean;
  /** True when the read-back confirms the name is no longer on the list. */
  verified: boolean;
}

export async function removeFromList(
  list: ListKind,
  name: string
): Promise<RemoveFromListResult> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("list_items")
    .delete()
    .eq("list", list)
    .eq("name_norm", norm(name))
    .select("id");
  if (error) throw new Error(error.message);

  // Verified by ABSENCE, not by the delete's own row count: a delete that reports "1 row" while a
  // second spelling of the same name survives is exactly the confusion this guards.
  const { data: still, error: stillErr } = await db
    .from("list_items")
    .select("id")
    .eq("list", list)
    .eq("name_norm", norm(name))
    .limit(1);
  if (stillErr) throw new Error(stillErr.message);

  return { removed: (data ?? []).length > 0, verified: (still ?? []).length === 0 };
}

export async function removeById(id: string): Promise<void> {
  const db = createServiceClient();
  const { error } = await db.from("list_items").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function setChecked(
  id: string,
  checked: boolean
): Promise<ListItem> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("list_items")
    .update({ checked, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(COLS)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error(`No list item with id "${id}"`);
  return data as ListItem;
}

// Clears checked-off items after a shopping trip. Returns the count removed AND whether a read-back
// confirms none are left — the same rule as the other list writes: report what was verified, not
// what the statement claimed.
export async function clearChecked(
  list: ListKind
): Promise<{ removed: number; verified: boolean }> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("list_items")
    .delete()
    .eq("list", list)
    .eq("checked", true)
    .select("id");
  if (error) throw new Error(error.message);

  const { data: left, error: leftErr } = await db
    .from("list_items")
    .select("id")
    .eq("list", list)
    .eq("checked", true)
    .limit(1);
  if (leftErr) throw new Error(leftErr.message);

  return { removed: (data ?? []).length, verified: (left ?? []).length === 0 };
}

// Removes EVERYTHING from a list (checked and unchecked). Use only for an
// explicit "clear my list" request. Returns count removed.
export async function clearList(list: ListKind): Promise<number> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("list_items")
    .delete()
    .eq("list", list)
    .select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length;
}
