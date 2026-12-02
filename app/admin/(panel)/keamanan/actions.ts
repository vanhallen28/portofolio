"use server";
import { requireAdmin } from "@/lib/admin/auth";
import { backend } from "@/lib/env";

/* Admin → Keamanan & 2FA: add and remove authenticator apps (Supabase Auth TOTP). All calls run with
   the admin's own session; Supabase itself requires the 2FA code (aal2) to remove a device. */

export type Plain = { ok: true } | { ok: false; error: string };
export type EnrollStart = { ok: true; factorId: string; qr: string; secret: string; name: string } | { ok: false; error: string };

async function client() {
  const { createServerSupabase } = await import("@/lib/supabase/server");
  return createServerSupabase();
}

function friendly(message = ""): string {
  if (/disabled/i.test(message)) return "2FA dimatikan di Supabase. Buka Supabase → Authentication, cari pengaturan Multi-Factor (MFA), aktifkan App Authenticator (TOTP), lalu coba lagi.";
  if (/rate|too many/i.test(message)) return "Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.";
  if (/aal2|assurance/i.test(message)) return "Masuk dulu dengan kode 2FA (keluar, lalu masuk lagi).";
  if (/invalid|expired|code/i.test(message)) return "Kode salah atau sudah kedaluwarsa. Tunggu kode berikutnya muncul, lalu coba lagi.";
  return message ? `Gagal: ${message}` : "Gagal. Coba lagi.";
}

const cleanName = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 40) : "") || "Aplikasi authenticator";
const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

export async function startEnrollAction(name: unknown): Promise<EnrollStart> {
  await requireAdmin();
  if (backend() !== "supabase") return { ok: false, error: "2FA hanya tersedia saat situs terhubung ke Supabase." };
  const db = await client();
  const list = await db.auth.mfa.listFactors();
  if (list.error) return { ok: false, error: "Sesi habis. Muat ulang halaman." };
  // An earlier attempt that was never confirmed would block the name and clutter the list.
  for (const f of list.data.all) if (f.status !== "verified") await db.auth.mfa.unenroll({ factorId: f.id });
  const taken = new Set(list.data.all.filter((f) => f.status === "verified").map((f) => f.friendly_name));
  const base = cleanName(name);
  let label = base;
  for (let i = 2; taken.has(label); i++) label = `${base} ${i}`;
  const r = await db.auth.mfa.enroll({ factorType: "totp", friendlyName: label, issuer: "Portofolio VL" });
  if (r.error || !r.data || r.data.type !== "totp") return { ok: false, error: friendly(r.error?.message) };
  return { ok: true, factorId: r.data.id, qr: r.data.totp.qr_code, secret: r.data.totp.secret, name: label };
}

export async function confirmEnrollAction(factorId: unknown, code: unknown): Promise<Plain> {
  await requireAdmin();
  const c = typeof code === "string" ? code.replace(/\s+/g, "") : "";
  if (!isUuid(factorId)) return { ok: false, error: "Perangkat tidak dikenal. Mulai lagi." };
  if (!/^\d{6}$/.test(c)) return { ok: false, error: "Kodenya 6 angka, dari aplikasi authenticator." };
  const r = await (await client()).auth.mfa.challengeAndVerify({ factorId, code: c });
  return r.error ? { ok: false, error: friendly(r.error.message) } : { ok: true };
}

export async function cancelEnrollAction(factorId: unknown): Promise<Plain> {
  await requireAdmin();
  if (!isUuid(factorId)) return { ok: true };
  const db = await client();
  const list = await db.auth.mfa.listFactors();
  const f = list.data?.all.find((x) => x.id === factorId);
  if (f && f.status !== "verified") await db.auth.mfa.unenroll({ factorId });
  return { ok: true };
}

export async function removeFactorAction(factorId: unknown): Promise<Plain> {
  await requireAdmin();
  if (!isUuid(factorId)) return { ok: false, error: "Perangkat tidak dikenal." };
  const db = await client();
  const r = await db.auth.mfa.unenroll({ factorId });
  if (r.error) return { ok: false, error: friendly(r.error.message) };
  await db.auth.refreshSession(); // the session's level follows the devices left
  return { ok: true };
}
