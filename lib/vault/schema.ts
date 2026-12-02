import { z } from "zod";
import { BACKUP_FORMAT } from "./crypto";

/* The shapes the server accepts for Brankas. Only locked data ever reaches it, so these check form, not
   meaning: the same rules as the CHECK constraints in supabase/migrations/0003_brankas.sql. */

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export const MetaInput = z.object({
  salt: z.string().regex(/^[A-Za-z0-9+/]{22}==$/),
  iterations: z.number().int().min(100_000).max(5_000_000),
  check_iv: z.string().regex(/^[A-Za-z0-9+/]{16}$/),
  check_data: z.string().min(24).max(400).regex(B64),
});

export const RowInput = z.object({
  id: z.uuid(),
  iv: z.string().regex(/^[A-Za-z0-9+/]{16}$/),
  data: z.string().min(24).max(120_000).regex(B64),
});

export const RowsInput = z.array(RowInput).max(5000).refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length, "id kembar");

export const BackupInput = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.literal(1),
  meta: MetaInput,
  items: RowsInput,
});

export type MetaIn = z.infer<typeof MetaInput>;
export type RowIn = z.infer<typeof RowInput>;

/** A backup file's contents, or a sentence saying why it is not one. */
export function parseBackup(text: string): { ok: true; meta: MetaIn; items: RowIn[] } | { ok: false; error: string } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: "File ini bukan cadangan Brankas (bukan JSON)." }; }
  const r = BackupInput.safeParse(raw);
  if (!r.success) return { ok: false, error: "File ini bukan cadangan Brankas, atau isinya rusak." };
  return { ok: true, meta: r.data.meta, items: r.data.items };
}
