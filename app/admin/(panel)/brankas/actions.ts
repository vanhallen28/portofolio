"use server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/auth";
import { MetaInput, RowInput, RowsInput } from "@/lib/vault/schema";
import { vaultStore } from "@/lib/vault/server";
import { VaultError, type VaultStore } from "@/lib/vault/store";

/* Brankas saves. The browser sends only locked rows; these check the admin, the shape, and pass them on.
   With Supabase, row-level security checks again: owner only, and only with a 2FA session. */

export type VaultResult<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string; code?: string };

const Version = z.number().int().min(1);

async function run<T extends object>(fn: (s: VaultStore) => Promise<T>): Promise<VaultResult<T>> {
  const admin = await requireAdmin(); // may redirect to the login or the 2FA code; never inside try
  if (admin.mfa === "off") return { ok: false, code: "need-2fa", error: "Aktifkan 2FA dulu di Admin → Keamanan & 2FA." };
  try {
    return { ok: true, ...(await fn(await vaultStore())) };
  } catch (e) {
    if (e instanceof VaultError) return { ok: false, code: e.code, error: e.message };
    if (e instanceof z.ZodError) return { ok: false, code: "invalid", error: "Data yang dikirim tidak valid. Muat ulang halaman." };
    console.error("[brankas]", e);
    return { ok: false, code: "error", error: "Gagal menyimpan. Coba lagi." };
  }
}

export async function vaultImportAction(meta: unknown, items: unknown) {
  return run(async (s) => { await s.importAll(MetaInput.parse(meta), RowsInput.parse(items)); return {}; });
}

export async function vaultSaveAction(row: unknown, version: unknown) {
  return run(async (s) => ({ updated_at: await s.save(RowInput.parse(row), Version.parse(version)) }));
}

export async function vaultRemoveAction(id: unknown) {
  return run(async (s) => { await s.remove(z.uuid().parse(id)); return {}; });
}

export async function vaultRekeyAction(meta: unknown, items: unknown) {
  return run(async (s) => {
    const m = MetaInput.extend({ version: Version }).parse(meta);
    await s.rekey(m, RowsInput.parse(items));
    return {};
  });
}

export async function vaultResetAction() {
  return run(async (s) => { await s.reset(); return {}; });
}
