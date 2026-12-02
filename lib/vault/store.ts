import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { VaultMeta, VaultRow } from "./crypto";
import type { MetaIn, RowIn } from "./schema";

/* Where Brankas keeps its locked rows. Nothing here can read them: only the browser holding the master
   password can.
   - supabase: public.vault_meta / public.vault_items (supabase/migrations/0003_brankas.sql); RLS lets
     only the owner in, and only with a 2FA session.
   - local:    .data/vault.json next to the local content file (development and tests on this computer).
   The file calls carry turbopackIgnore, like the statistics store. */

export type VaultData = { meta: VaultMeta | null; items: VaultRow[] };
export type VaultErrorCode = "missing" | "forbidden" | "conflict" | "exists" | "no-vault" | "invalid" | "error";

export class VaultError extends Error {
  constructor(readonly code: VaultErrorCode, message: string) {
    super(message);
  }
}

export interface VaultStore {
  load(): Promise<VaultData>;
  /** Creates the vault (optionally with rows from a backup). Fails with "exists" if there is one. */
  importAll(meta: MetaIn, items: RowIn[]): Promise<void>;
  /** Adds or replaces one row locked with the key of vault `version`; returns its new updated_at.
   *  Refused ("conflict") when the master password was changed meanwhile (another tab). */
  save(row: RowIn, version: number): Promise<string>;
  remove(id: string): Promise<void>;
  /** New master password: new meta and every row, all at once. `version` is the version being replaced. */
  rekey(meta: MetaIn & { version: number }, items: RowIn[]): Promise<void>;
  reset(): Promise<void>;
}

const MSG = {
  conflict: "Isi brankas berubah dari tab lain. Muat ulang halaman, lalu coba lagi.",
  exists: "Brankas sudah ada. Muat ulang halaman.",
  noVault: "Brankas belum dibuat.",
  rekeyed: "Kata sandi utama sudah diganti dari tab lain. Muat ulang halaman, lalu coba lagi.",
};

/* ---------- local file ---------- */

export function localVaultFile(): string {
  if (process.env.PORTO_VAULT_FILE) return process.env.PORTO_VAULT_FILE;
  const content = process.env.PORTO_DATA_FILE || path.join(process.cwd(), ".data", "content.json");
  return path.join(path.dirname(content), "vault.json");
}

type LocalFile = { meta: (VaultMeta & { updated_at: string }) | null; items: (VaultRow & { created_at: string; updated_at: string })[] };

export class LocalVault implements VaultStore {
  constructor(private readonly file = localVaultFile()) {}

  private async read(): Promise<LocalFile> {
    try {
      const raw = JSON.parse(await fs.readFile(/*turbopackIgnore: true*/ this.file, "utf8")) as LocalFile;
      return { meta: raw.meta ?? null, items: Array.isArray(raw.items) ? raw.items : [] };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return { meta: null, items: [] };
      throw e;
    }
  }

  private async write(f: LocalFile): Promise<void> {
    await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(/*turbopackIgnore: true*/ tmp, JSON.stringify(f, null, 1), { encoding: "utf8", mode: 0o600 });
    await fs.rename(/*turbopackIgnore: true*/ tmp, this.file);
  }

  async load(): Promise<VaultData> {
    const f = await this.read();
    return {
      meta: f.meta ? { salt: f.meta.salt, iterations: f.meta.iterations, check_iv: f.meta.check_iv, check_data: f.meta.check_data, version: f.meta.version } : null,
      items: [...f.items].sort((a, b) => (a.created_at < b.created_at ? -1 : 1)).map(({ id, iv, data, updated_at }) => ({ id, iv, data, updated_at })),
    };
  }

  async importAll(meta: MetaIn, items: RowIn[]) {
    const f = await this.read();
    if (f.meta) throw new VaultError("exists", MSG.exists);
    const now = new Date().toISOString();
    await this.write({ meta: { ...meta, version: 1, updated_at: now }, items: items.map((r) => ({ ...r, created_at: now, updated_at: now })) });
  }

  async save(row: RowIn, version: number) {
    const f = await this.read();
    if (!f.meta) throw new VaultError("no-vault", MSG.noVault);
    if (f.meta.version !== version) throw new VaultError("conflict", MSG.rekeyed);
    const now = new Date().toISOString();
    const at = f.items.findIndex((r) => r.id === row.id);
    if (at >= 0) f.items[at] = { ...f.items[at], iv: row.iv, data: row.data, updated_at: now };
    else f.items.push({ ...row, created_at: now, updated_at: now });
    await this.write(f);
    return now;
  }

  async remove(id: string) {
    const f = await this.read();
    await this.write({ ...f, items: f.items.filter((r) => r.id !== id) });
  }

  async rekey(meta: MetaIn & { version: number }, items: RowIn[]) {
    const f = await this.read();
    if (!f.meta) throw new VaultError("no-vault", MSG.noVault);
    if (f.meta.version !== meta.version) throw new VaultError("conflict", MSG.rekeyed);
    const have = new Set(f.items.map((r) => r.id));
    if (items.length !== have.size || !items.every((r) => have.has(r.id))) throw new VaultError("conflict", MSG.conflict);
    const now = new Date().toISOString();
    const next = new Map(items.map((r) => [r.id, r]));
    await this.write({
      meta: { salt: meta.salt, iterations: meta.iterations, check_iv: meta.check_iv, check_data: meta.check_data, version: f.meta.version + 1, updated_at: now },
      items: f.items.map((r) => ({ ...r, iv: next.get(r.id)!.iv, data: next.get(r.id)!.data, updated_at: now })),
    });
  }

  async reset() {
    await this.write({ meta: null, items: [] });
  }
}

/* ---------- Supabase ---------- */

const MISSING = new Set(["PGRST205", "PGRST202", "42P01", "42883"]);

function fail(e: { code?: string; message: string }): never {
  if (e.code && MISSING.has(e.code)) throw new VaultError("missing", "Tabel Brankas belum ada. Jalankan supabase/migrations/0003_brankas.sql di Supabase → SQL Editor.");
  if (e.code === "42501") throw new VaultError("forbidden", "Brankas hanya bisa dibuka setelah masuk dengan kode 2FA.");
  if (e.code === "40001") throw new VaultError("conflict", e.message || MSG.conflict);
  if (e.code === "23505") throw new VaultError("exists", MSG.exists);
  if (e.code === "23514" || e.code === "22023" || e.code === "22P02") throw new VaultError("invalid", "Data yang dikirim tidak valid.");
  throw new VaultError("error", e.message);
}

export class SupabaseVault implements VaultStore {
  constructor(private readonly db: SupabaseClient) {}

  async load(): Promise<VaultData> {
    const [m, i] = await Promise.all([
      this.db.from("vault_meta").select("salt,iterations,check_iv,check_data,version").maybeSingle(),
      this.db.from("vault_items").select("id,iv,data,updated_at").order("created_at", { ascending: true }).order("id", { ascending: true }),
    ]);
    if (m.error) fail(m.error);
    if (i.error) fail(i.error);
    return { meta: (m.data as VaultMeta | null) ?? null, items: (i.data as VaultRow[]) ?? [] };
  }

  async importAll(meta: MetaIn, items: RowIn[]) {
    const r = await this.db.rpc("vault_import", { p_meta: meta, p_items: items });
    if (r.error) fail(r.error);
  }

  async save(row: RowIn, version: number) {
    const r = await this.db.rpc("vault_save", { p_row: row, p_version: version });
    if (r.error) fail(r.error);
    return String(r.data);
  }

  async remove(id: string) {
    const r = await this.db.from("vault_items").delete().eq("id", id);
    if (r.error) fail(r.error);
  }

  async rekey(meta: MetaIn & { version: number }, items: RowIn[]) {
    const r = await this.db.rpc("vault_rekey", { p_meta: meta, p_items: items });
    if (r.error) fail(r.error);
  }

  async reset() {
    const r = await this.db.rpc("vault_reset");
    if (r.error) fail(r.error);
  }
}
