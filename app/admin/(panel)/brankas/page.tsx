import Link from "next/link";
import { VaultApp } from "@/components/admin/vault/VaultApp";
import { requireAdmin } from "@/lib/admin/auth";
import { vaultStore } from "@/lib/vault/server";
import { VaultError, type VaultData } from "@/lib/vault/store";

export const metadata = { title: "Brankas" };

export default async function Page() {
  const admin = await requireAdmin();
  const head = (
    <div className="adm-head"><div><h1>Brankas</h1><p>Kata sandi titipan, hanya untuk Anda. Semua isi dikunci di browser ini dengan kata sandi utama sebelum disimpan, jadi server dan database hanya menyimpan data acak.</p></div></div>
  );
  if (admin.mfa === "off") {
    return (
      <>
        {head}
        <div className="adm-card">
          <div className="adm-card-head"><div><h2>Pasang 2FA dulu</h2><p>Brankas hanya terbuka untuk admin yang masuk dengan kode dari aplikasi authenticator.</p></div></div>
          <p className="adm-hint">Dengan begitu, kata sandi admin yang bocor saja tidak cukup untuk menyentuh Brankas.</p>
          <p style={{ marginTop: 14 }}><Link className="adm-btn adm-btn-primary" href="/admin/keamanan">Buka Keamanan &amp; 2FA</Link></p>
        </div>
      </>
    );
  }
  let data: VaultData | null = null;
  let problem: string | null = null;
  try {
    data = await (await vaultStore()).load();
  } catch (e) {
    problem = e instanceof VaultError ? e.message : "Brankas tidak bisa dimuat. Muat ulang halaman.";
    if (!(e instanceof VaultError)) console.error("[brankas]", e);
  }
  return (
    <>
      {head}
      {data ? <VaultApp initial={data} local={admin.mfa === "local"} /> : <div className="adm-callout"><p>{problem}</p></div>}
    </>
  );
}
