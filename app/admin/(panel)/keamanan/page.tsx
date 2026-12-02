import { SecurityPanel, type DbCheck } from "@/components/admin/security/SecurityPanel";
import { requireAdmin } from "@/lib/admin/auth";

export const metadata = { title: "Keamanan & 2FA" };

export default async function Page() {
  const admin = await requireAdmin();
  const head = (
    <div className="adm-head"><div><h1>Keamanan &amp; 2FA</h1><p>Verifikasi 2 langkah untuk akun admin: setelah kata sandi, admin juga perlu kode dari aplikasi authenticator di HP. Brankas hanya terbuka dengan 2FA.</p></div></div>
  );
  if (admin.mfa === "local") {
    return (
      <>
        {head}
        <div className="adm-card">
          <div className="adm-card-head"><div><h2>Mode lokal</h2><p>2FA dipasang di situs yang terhubung ke Supabase.</p></div></div>
          <p className="adm-hint">Di komputer ini admin masuk dengan satu kata sandi dari <code>ADMIN_LOCAL_PASSWORD</code>, dan Brankas tersimpan di <code>.data/vault.json</code> (tetap terkunci dengan kata sandi utama). Buka halaman ini di situs yang sudah tayang untuk memasang 2FA.</p>
        </div>
      </>
    );
  }
  const { createServerSupabase } = await import("@/lib/supabase/server");
  const db = await createServerSupabase();
  const [list, check] = await Promise.all([db.auth.mfa.listFactors(), db.rpc("admin_mfa_check")]);
  const devices = (list.data?.totp ?? []).map((f) => ({ id: f.id, name: f.friendly_name || "Aplikasi authenticator", created: f.created_at }));
  const missing = check.error && /PGRST202|42883/.test(check.error.code ?? "");
  const dbCheck: DbCheck = check.error ? (missing ? "missing" : "error") : check.data === "ok" ? "ok" : "no-access";
  return (
    <>
      {head}
      <SecurityPanel devices={devices} dbCheck={dbCheck} email={admin.email} />
    </>
  );
}
