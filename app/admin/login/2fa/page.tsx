import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAdmin, safeAdminPath } from "@/lib/admin/auth";
import { backend } from "@/lib/env";
import { logoutAction } from "../actions";
import { TwoFactorForm } from "./TwoFactorForm";

export const metadata: Metadata = { title: "Kode 2FA" };

/* Second login step for an admin who set up 2FA: the password alone gives an aal1 session, which the
   database no longer treats as admin. The code turns it into aal2. */
export default async function TwoFactorPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeAdminPath((await searchParams).next);
  if (backend() !== "supabase") redirect("/admin");
  const admin = await getAdmin();
  if (!admin) redirect(`/admin/login?next=${encodeURIComponent(next)}`);
  if (!admin.needsCode) redirect(next);
  const { createServerSupabase } = await import("@/lib/supabase/server");
  const list = await (await createServerSupabase()).auth.mfa.listFactors();
  const factors = (list.data?.totp ?? []).map((f) => ({ id: f.id, name: f.friendly_name || "Aplikasi authenticator" }));
  return (
    <main className="adm-login">
      <div className="adm-login-card">
        <p className="adm-kicker">Verifikasi 2 langkah</p>
        <h1>Masukkan kode dari aplikasi authenticator</h1>
        <p className="adm-muted">Buka aplikasi authenticator di HP Anda, lalu ketik 6 angka untuk <b>Portofolio VL</b>. Kodenya berganti setiap 30 detik.</p>
        <TwoFactorForm factors={factors} next={next} />
        <form action={logoutAction} className="adm-2fa-out">
          <span className="adm-hint">Masuk dengan akun lain?</span>
          <button className="adm-btn adm-btn-small adm-btn-ghost" type="submit">Keluar</button>
        </form>
        <details className="adm-details adm-2fa-lost">
          <summary>HP hilang atau aplikasi terhapus?</summary>
          <p className="adm-hint">Pakai perangkat cadangan bila sudah didaftarkan. Bila tidak ada, hapus 2FA akun ini dari Supabase (lihat <code>docs/updates/BACA-INI-v0.2.15.txt</code>, bagian &ldquo;Kehilangan HP&rdquo;), lalu masuk seperti biasa dan pasang lagi.</p>
        </details>
      </div>
    </main>
  );
}
