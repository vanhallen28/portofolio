"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { cancelEnrollAction, confirmEnrollAction, removeFactorAction, startEnrollAction } from "@/app/admin/(panel)/keamanan/actions";

export type DbCheck = "ok" | "no-access" | "missing" | "error";
type Device = { id: string; name: string; created: string };
type Enrolling = { factorId: string; qr: string; secret: string; name: string };

const date = (iso: string) => {
  try { return new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }); } catch { return ""; }
};

export function SecurityPanel({ devices, dbCheck, email }: { devices: Device[]; dbCheck: DbCheck; email: string }) {
  const router = useRouter();
  const on = devices.length > 0;
  const [name, setName] = useState(on ? "HP cadangan" : "HP utama");
  const [enrolling, setEnrolling] = useState<Enrolling | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);

  async function start() {
    setBusy(true); setError(null); setDone(null);
    const r = await startEnrollAction(name);
    setBusy(false);
    if (r.ok) { setEnrolling(r); setCode(""); } else setError(r.error);
  }
  async function confirm() {
    if (!enrolling) return;
    setBusy(true); setError(null);
    const r = await confirmEnrollAction(enrolling.factorId, code);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setDone(`${enrolling.name} terpasang. Mulai sekarang, masuk admin butuh kode dari aplikasi ini.`);
    setEnrolling(null);
    setName("HP cadangan");
    router.refresh();
  }
  async function cancel() {
    if (enrolling) await cancelEnrollAction(enrolling.factorId);
    setEnrolling(null); setError(null);
  }
  async function remove(id: string) {
    if (armed !== id) { setArmed(id); return; }
    setBusy(true); setError(null); setDone(null);
    const r = await removeFactorAction(id);
    setBusy(false); setArmed(null);
    if (!r.ok) { setError(r.error); return; }
    setDone(devices.length === 1 ? "2FA dimatikan. Brankas tertutup sampai 2FA dipasang lagi." : "Perangkat dihapus.");
    router.refresh();
  }

  return (
    <>
      <section className="adm-card">
        <div className="adm-card-head">
          <div>
            <h2>Verifikasi 2 langkah (2FA)</h2>
            <p>{email}</p>
          </div>
          <span className={`adm-pill${on ? " is-on" : " is-warn"}`}>{on ? "Aktif" : "Belum aktif"}</span>
        </div>

        {on ? (
          <ul className="sec-devices">
            {devices.map((d) => (
              <li key={d.id}>
                <div><b>{d.name}</b><span>Dipasang {date(d.created)}</span></div>
                <button type="button" className={`adm-btn adm-btn-small adm-btn-danger${armed === d.id ? " is-armed" : ""}`} disabled={busy}
                  onClick={() => remove(d.id)} onBlur={() => setArmed((a) => (a === d.id ? null : a))}>
                  {armed === d.id ? (devices.length === 1 ? "Yakin? 2FA akan mati" : "Yakin hapus?") : "Hapus"}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="adm-hint sec-intro">Saat ini admin cukup memakai email dan kata sandi. Dengan 2FA, kata sandi yang bocor saja tidak bisa dipakai untuk masuk atau mengubah situs, karena database juga meminta kodenya.</p>
        )}

        {enrolling ? (
          <div className="sec-enroll">
            <ol className="sec-steps">
              <li>Buka aplikasi authenticator di HP: Google Authenticator, Microsoft Authenticator, 2FAS, Aegis, atau 1Password.</li>
              <li>Tambah akun baru, lalu pindai kode QR ini. Bila tidak bisa memindai, ketik kunci di bawahnya.</li>
              <li>Ketik 6 angka yang muncul untuk <b>Portofolio VL</b>.</li>
            </ol>
            <div className="sec-qr">
              <img src={enrolling.qr} alt={`Kode QR 2FA untuk ${enrolling.name}`} width={184} height={184} />
              <div className="adm-grid">
                <div className="adm-field">
                  <span className="adm-label">Kunci (bila tidak memindai)</span>
                  <code className="sec-secret">{enrolling.secret.replace(/(.{4})/g, "$1 ").trim()}</code>
                </div>
                <label className="adm-field">
                  <span className="adm-label">Kode 6 angka</span>
                  <input className="adm-input adm-code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123 456"
                    value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void confirm(); }} />
                </label>
                <div className="adm-head-actions">
                  <button type="button" className="adm-btn adm-btn-primary" disabled={busy || code.replace(/\s/g, "").length !== 6} onClick={confirm}>
                    {busy ? "Memeriksa…" : "Aktifkan"}
                  </button>
                  <button type="button" className="adm-btn adm-btn-ghost" disabled={busy} onClick={cancel}>Batal</button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="sec-add">
            <label className="adm-field">
              <span className="adm-label">{on ? "Tambah perangkat cadangan" : "Nama perangkat"}</span>
              <input className="adm-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            </label>
            <button type="button" className={`adm-btn${on ? "" : " adm-btn-primary"}`} disabled={busy} onClick={start}>
              {busy ? "Menyiapkan…" : on ? "Tambah perangkat" : "Aktifkan 2FA"}
            </button>
          </div>
        )}

        {error ? <p className="adm-error" role="alert">{error}</p> : null}
        {done ? <p className="sec-done" role="status">{done}</p> : null}
      </section>

      <section className="adm-card">
        <div className="adm-card-head"><div><h2>Penjagaan di database</h2><p>Bukan hanya halaman admin: database Supabase juga menolak sesi tanpa kode.</p></div></div>
        {dbCheck === "ok" ? (
          <p className="adm-hint">✓ Aktif. Setelah 2FA terpasang, perubahan isi situs dan Brankas hanya diterima dari sesi yang sudah memasukkan kode.</p>
        ) : dbCheck === "missing" ? (
          <div className="adm-callout"><p><b>Belum dipasang.</b> Jalankan <code>supabase/migrations/0003_brankas.sql</code> di Supabase → SQL Editor, lalu muat ulang halaman ini.</p></div>
        ) : dbCheck === "no-access" ? (
          <div className="adm-callout"><p><b>Sebagian.</b> Database tidak bisa membaca daftar 2FA, jadi perubahan isi situs hanya dijaga halaman admin. Brankas tetap wajib 2FA.</p></div>
        ) : (
          <div className="adm-callout"><p>Status tidak bisa diperiksa. Coba muat ulang halaman.</p></div>
        )}
      </section>

      <section className="adm-card">
        <div className="adm-card-head"><div><h2>Kalau HP hilang</h2><p>Supabase tidak memberi kode cadangan, jadi siapkan jalan keluarnya sekarang.</p></div></div>
        <ul className="st-list sec-list">
          <li><b>Pasang perangkat cadangan</b> (HP kedua, atau aplikasi authenticator di tempat lain) lewat tombol di atas. Kode dari salah satunya cukup untuk masuk.</li>
          <li>Bila semuanya hilang: hapus 2FA akun ini dari Supabase, lalu masuk dengan email dan kata sandi dan pasang lagi. Langkahnya ada di <code>docs/updates/BACA-INI-v0.2.15.txt</code>, bagian &ldquo;Kehilangan HP&rdquo;.</li>
          <li>Isi Brankas tidak hilang saat 2FA dihapus atau dipasang ulang. Yang tidak bisa dipulihkan hanyalah <b>kata sandi utama</b> Brankas.</li>
        </ul>
      </section>
    </>
  );
}
