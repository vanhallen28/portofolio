"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { vaultImportAction, vaultRekeyAction, vaultRemoveAction, vaultResetAction, vaultSaveAction } from "@/app/admin/(panel)/brankas/actions";
import {
  backupFile, CATEGORIES, createVault, generatePassword, LIMITS, masterStrength, metaFields, newId, normalizeEntry, openEntry, rekeyRows, safeHref, sealEntry, unlockVault,
  type Entry, type VaultMeta, type VaultRow,
} from "@/lib/vault/crypto";
import { parseBackup } from "@/lib/vault/schema";

/* Admin → Brankas. The master password and the opened entries exist only in this component's memory:
   locking (button, 5 minutes idle, 1 minute in a hidden tab, leaving the page) forgets them. Nothing is
   kept in localStorage, cookies, or the URL. */

const IDLE_MS = 5 * 60_000;
const HIDDEN_MS = 60_000;
const CLIPBOARD_MS = 30_000;
const REVEAL_MS = 20_000;

type Phase = "setup" | "locked" | "open";
type Toast = { text: string; bad?: boolean } | null;
type Draft = { id: string | null; entry: Entry };

const blank = (): Entry => normalizeEntry({ category: CATEGORIES[0] });

const hostOf = (url: string) => { const h = safeHref(url); try { return h ? new URL(h).host : ""; } catch { return ""; } };

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement("textarea");
    t.value = text;
    t.setAttribute("readonly", "");
    t.style.cssText = "position:fixed;left:-9999px;top:0";
    document.body.append(t);
    t.select();
    const ok = document.execCommand("copy");
    t.remove();
    return ok;
  }
}

export function VaultApp({ initial, local }: { initial: { meta: VaultMeta | null; items: VaultRow[] }; local: boolean }) {
  const [meta, setMeta] = useState<VaultMeta | null>(initial.meta);
  const [rows, setRows] = useState<VaultRow[]>(initial.items);
  const [phase, setPhase] = useState<Phase>(initial.meta ? "locked" : "setup");
  const [entries, setEntries] = useState<Map<string, Entry>>(new Map());
  const [broken, setBroken] = useState<string[]>([]);
  const [toast, setToast] = useState<Toast>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [panel, setPanel] = useState<null | "rekey">(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState("");
  const keyRef = useRef<CryptoKey | null>(null);
  const clipTimer = useRef<number | undefined>(undefined);
  const revealTimer = useRef<number | undefined>(undefined);

  const say = useCallback((text: string, bad = false) => setToast({ text, bad }), []);
  useEffect(() => {
    if (!toast || toast.bad) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const lock = useCallback((why?: string) => {
    keyRef.current = null;
    if (clipTimer.current !== undefined) { // a copied password does not outlive the lock
      window.clearTimeout(clipTimer.current);
      clipTimer.current = undefined;
      void copyText("");
    }
    setEntries(new Map());
    setBroken([]);
    setDraft(null);
    setPanel(null);
    setRevealed(null);
    setPhase("locked");
    if (why) setToast({ text: why });
  }, []);

  /* automatic locking */
  useEffect(() => {
    if (phase !== "open") return;
    let idle = window.setTimeout(() => lock("Brankas terkunci otomatis setelah 5 menit tanpa aktivitas."), IDLE_MS);
    let hidden: number | undefined;
    const bump = () => {
      window.clearTimeout(idle);
      idle = window.setTimeout(() => lock("Brankas terkunci otomatis setelah 5 menit tanpa aktivitas."), IDLE_MS);
    };
    const vis = () => {
      window.clearTimeout(hidden);
      if (document.visibilityState === "hidden") hidden = window.setTimeout(() => lock("Brankas terkunci karena tab ini ditinggal."), HIDDEN_MS);
    };
    const leave = () => lock();
    const ev = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of ev) window.addEventListener(e, bump, { capture: true, passive: true });
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("pagehide", leave);
    return () => {
      window.clearTimeout(idle);
      window.clearTimeout(hidden);
      for (const e of ev) window.removeEventListener(e, bump, { capture: true });
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("pagehide", leave);
    };
  }, [phase, lock]);

  useEffect(() => () => { window.clearTimeout(clipTimer.current); window.clearTimeout(revealTimer.current); }, []);

  async function openAll(key: CryptoKey, list: VaultRow[]) {
    const m = new Map<string, Entry>();
    const bad: string[] = [];
    for (const r of list) {
      try { m.set(r.id, await openEntry(key, r)); } catch { bad.push(r.id); }
    }
    keyRef.current = key;
    setEntries(m);
    setBroken(bad);
    setPhase("open");
  }

  async function copy(text: string, what: string) {
    if (!(await copyText(text))) { say("Browser menolak menyalin. Salin manual dari tombol Lihat.", true); return; }
    window.clearTimeout(clipTimer.current);
    if (what === "Password") {
      clipTimer.current = window.setTimeout(() => { clipTimer.current = undefined; void copyText(""); }, CLIPBOARD_MS);
      say("Password disalin. Clipboard dikosongkan dalam 30 detik.");
    } else say(`${what} disalin.`);
  }

  function reveal(id: string) {
    window.clearTimeout(revealTimer.current);
    if (revealed === id) { setRevealed(null); return; }
    setRevealed(id);
    revealTimer.current = window.setTimeout(() => setRevealed(null), REVEAL_MS);
  }

  async function saveDraft(d: Draft): Promise<boolean> {
    const key = keyRef.current;
    if (!key || !meta) return false;
    const id = d.id ?? newId();
    const before = d.id ? entries.get(d.id) : undefined;
    const now = new Date().toISOString();
    const entry = normalizeEntry({ ...d.entry, created: before?.created ?? now, updated: now });
    const row = await sealEntry(key, id, entry);
    const r = await vaultSaveAction(row, meta.version);
    if (!r.ok) { say(r.error, true); return false; }
    setRows((list) => (list.some((x) => x.id === id) ? list.map((x) => (x.id === id ? { ...row, updated_at: r.updated_at } : x)) : [...list, { ...row, updated_at: r.updated_at }]));
    setEntries((m) => new Map(m).set(id, entry));
    setDraft(null);
    say(d.id ? "Perubahan disimpan." : "Entri ditambahkan.");
    return true;
  }

  async function remove(id: string) {
    const r = await vaultRemoveAction(id);
    if (!r.ok) { say(r.error, true); return; }
    setRows((list) => list.filter((x) => x.id !== id));
    setEntries((m) => { const n = new Map(m); n.delete(id); return n; });
    setBroken((b) => b.filter((x) => x !== id));
    setDraft(null);
    say("Entri dihapus.");
  }

  function download() {
    if (!meta) return;
    const blob = new Blob([backupFile(meta, rows)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `brankas-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    say("Cadangan diunduh. Isinya tetap terkunci dengan kata sandi utama saat ini.");
  }

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...entries.entries()]
      .filter(([, e]) => (!cat || e.category === cat) && (!q || [e.title, e.username, e.url, e.category, e.notes].some((s) => s.toLowerCase().includes(q))))
      .sort(([, a], [, b]) => a.title.localeCompare(b.title, "id", { sensitivity: "base" }));
  }, [entries, query, cat]);
  const cats = useMemo(() => [...new Set([...entries.values()].map((e) => e.category))].sort(), [entries]);

  return (
    <div className="vlt">
      {local ? <p className="adm-hint vlt-local">Mode lokal: Brankas tersimpan di <code>.data/vault.json</code> di komputer ini, tetap terkunci. Brankas di situs yang tayang terpisah dari yang ini.</p> : null}

      {phase === "setup" ? (
        <Setup
          onCreate={async (pw) => {
            const { meta: m, key } = await createVault(pw);
            const r = await vaultImportAction(metaFields(m), []);
            if (!r.ok) { say(r.error, true); return; }
            setMeta(m); setRows([]);
            await openAll(key, []);
            say("Brankas siap. Tambahkan entri pertama Anda.");
          }}
          onRestore={async (text, pw) => {
            const b = parseBackup(text);
            if (!b.ok) return b.error;
            const key = await unlockVault(pw, b.meta);
            if (!key) return "Kata sandi utama cadangan ini salah.";
            const r = await vaultImportAction(b.meta, b.items);
            if (!r.ok) return r.error;
            setMeta({ ...b.meta, version: 1 }); setRows(b.items);
            await openAll(key, b.items);
            say(`Cadangan dipulihkan: ${b.items.length} entri.`);
            return null;
          }}
        />
      ) : null}

      {phase === "locked" && meta ? (
        <Locked
          count={rows.length}
          onUnlock={async (pw) => {
            const key = await unlockVault(pw, meta);
            if (!key) return false;
            await openAll(key, rows);
            return true;
          }}
          onReset={async () => {
            const r = await vaultResetAction();
            if (!r.ok) { say(r.error, true); return; }
            setMeta(null); setRows([]); setPhase("setup");
            say("Brankas dihapus. Buat brankas baru dengan kata sandi utama baru.");
          }}
        />
      ) : null}

      {phase === "open" && meta ? (
        <>
          <div className="vlt-bar">
            <input className="adm-input vlt-search" type="search" placeholder="Cari judul, username, atau situs" aria-label="Cari di Brankas"
              value={query} onChange={(e) => setQuery(e.target.value)} />
            <select className="adm-select vlt-cat" aria-label="Saring kategori" value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="">Semua kategori</option>
              {cats.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <button type="button" className="adm-btn adm-btn-primary" onClick={() => { setPanel(null); setDraft({ id: null, entry: blank() }); }}>+ Tambah</button>
            <button type="button" className="adm-btn" onClick={() => lock()}>Kunci</button>
          </div>
          <p className="adm-hint vlt-sub">
            {rows.length} entri · terkunci otomatis setelah 5 menit tanpa aktivitas ·{" "}
            <button type="button" className="vlt-link" onClick={() => { setDraft(null); setPanel(panel === "rekey" ? null : "rekey"); }}>Ganti kata sandi utama</button>{" · "}
            <button type="button" className="vlt-link" onClick={download}>Unduh cadangan</button>
          </p>

          {panel === "rekey" ? (
            <Rekey
              blocked={broken.length > 0}
              onCancel={() => setPanel(null)}
              onRekey={async (current, next) => {
                if (!keyRef.current) return "Brankas terkunci.";
                if (!(await unlockVault(current, meta))) return "Kata sandi utama saat ini salah.";
                const fresh = await createVault(next);
                const moved = await rekeyRows(keyRef.current, fresh.key, rows);
                const r = await vaultRekeyAction({ ...metaFields(fresh.meta), version: meta.version }, moved);
                if (!r.ok) return r.error;
                const now = new Date().toISOString();
                keyRef.current = fresh.key;
                setMeta({ ...fresh.meta, version: meta.version + 1 });
                setRows(moved.map((x) => ({ ...x, updated_at: now })));
                setPanel(null);
                say("Kata sandi utama diganti. Cadangan lama tetap memakai kata sandi lama; unduh cadangan baru.");
                return null;
              }}
            />
          ) : null}

          {draft ? <Editor draft={draft} onCancel={() => setDraft(null)} onSave={saveDraft} onDelete={draft.id ? () => remove(draft.id!) : undefined}
            onCopy={copy} /> : null}

          {broken.length ? (
            <div className="adm-callout vlt-broken">
              <p><b>{broken.length} entri tidak bisa dibuka</b> (rusak, atau dikunci dengan kata sandi lain). Entri lain aman.</p>
              <div className="adm-head-actions">{broken.map((id) => <button key={id} type="button" className="adm-btn adm-btn-small adm-btn-danger" onClick={() => remove(id)}>Hapus {id.slice(0, 8)}</button>)}</div>
            </div>
          ) : null}

          {entries.size === 0 && !draft ? (
            <p className="adm-empty">Belum ada entri. Simpan login hosting klien, akun tools, atau akses CMS proyek di sini.</p>
          ) : list.length === 0 && entries.size > 0 ? (
            <p className="adm-empty">Tidak ada yang cocok dengan pencarian.</p>
          ) : (
            <ul className="vlt-list" aria-label="Isi Brankas">
              {list.map(([id, e]) => {
                const href = safeHref(e.url);
                return (
                  <li key={id} className="vlt-item">
                    <span className="vlt-ico" aria-hidden="true">{(e.title.trim()[0] ?? "?").toUpperCase()}</span>
                    <div className="vlt-main">
                      <b>{e.title || "(tanpa judul)"}</b>
                      <span>{[e.username, hostOf(e.url), e.category].filter(Boolean).join(" · ")}</span>
                      {revealed === id ? <code className="vlt-pass" aria-label="Password">{e.password || "(kosong)"}</code> : null}
                    </div>
                    <div className="vlt-tools">
                      {e.username ? <button type="button" className="adm-btn adm-btn-small" onClick={() => copy(e.username, "Username")}>Salin user</button> : null}
                      {e.password ? <button type="button" className="adm-btn adm-btn-small" onClick={() => copy(e.password, "Password")}>Salin sandi</button> : null}
                      {e.password ? <button type="button" className="adm-btn adm-btn-small adm-btn-ghost" aria-pressed={revealed === id} onClick={() => reveal(id)}>{revealed === id ? "Sembunyikan" : "Lihat"}</button> : null}
                      {href ? <a className="adm-btn adm-btn-small adm-btn-ghost" href={href} target="_blank" rel="noopener noreferrer">Buka ↗</a> : null}
                      <button type="button" className="adm-btn adm-btn-small adm-btn-ghost" onClick={() => { setPanel(null); setDraft({ id, entry: e }); }}>Ubah</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : null}

      {toast ? (
        <div className={`adm-toast${toast.bad ? " is-bad" : ""}`} role={toast.bad ? "alert" : "status"}>
          <button type="button" onClick={() => setToast(null)} aria-label="Tutup">×</button>
          <p>{toast.text}</p>
        </div>
      ) : null}
    </div>
  );
}

/* ---------- pieces ---------- */

function Meter({ pw }: { pw: string }) {
  const s = masterStrength(pw);
  const color = ["var(--a-bad)", "var(--a-warn)", "var(--a-ok)"][s.level];
  return (
    <div className="vlt-strength" aria-live="polite">
      <span className="vlt-meter"><i style={{ width: pw ? `${(s.level + 1) * 33.4}%` : "0%", background: color }} /></span>
      <span className="adm-hint">{s.label ? <b>{s.label}. </b> : null}{s.hint}</span>
    </div>
  );
}

function Busy({ busy, idle, children }: { busy: boolean; idle: string; children?: ReactNode }) {
  return <>{busy ? children ?? "Sebentar…" : idle}</>;
}

function Setup({ onCreate, onRestore }: { onCreate: (pw: string) => Promise<void>; onRestore: (text: string, pw: string) => Promise<string | null> }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [rpw, setRpw] = useState("");
  const [rerr, setRerr] = useState<string | null>(null);
  const strong = masterStrength(pw).level > 0;
  const ready = strong && pw === pw2 && sure;

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    await onCreate(pw);
    setBusy(false);
  }
  async function restore(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true); setRerr(null);
    setRerr(await onRestore(file.text, rpw));
    setBusy(false);
  }

  return (
    <div className="adm-grid-2 vlt-setup">
      <form className="adm-card adm-grid" onSubmit={create}>
        <div className="adm-card-head"><div><h2>Buat Brankas</h2><p>Satu kata sandi utama untuk membuka semuanya.</p></div></div>
        <ul className="st-list">
          <li><b>Tidak bisa direset.</b> Kata sandi utama tidak disimpan di mana pun. Lupa berarti isi Brankas tidak bisa dibuka lagi.</li>
          <li>Pakai yang berbeda dari kata sandi admin. Paling mudah: kalimat 4–5 kata yang hanya Anda tahu.</li>
          <li>Tulis di kertas atau simpan di pengelola password pribadi Anda.</li>
        </ul>
        <div className="adm-field">
          <label className="adm-label" htmlFor="vlt-new">Kata sandi utama</label>
          <input id="vlt-new" className="adm-input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          <Meter pw={pw} />
        </div>
        <div className="adm-field">
          <label className="adm-label" htmlFor="vlt-new2">Ulangi</label>
          <input id="vlt-new2" className="adm-input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)}
            aria-invalid={pw2 && pw2 !== pw ? true : undefined} />
          {pw2 && pw2 !== pw ? <span className="adm-hint">Belum sama.</span> : null}
        </div>
        <label className="vlt-sure"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> Saya mengerti kata sandi utama tidak bisa dipulihkan.</label>
        <button type="submit" className="adm-btn adm-btn-primary" disabled={!ready || busy}><Busy busy={busy} idle="Buat Brankas">Mengunci…</Busy></button>
      </form>

      <form className="adm-card adm-grid" onSubmit={restore}>
        <div className="adm-card-head"><div><h2>Pulihkan dari cadangan</h2><p>File <code>brankas-….json</code> dari tombol Unduh cadangan.</p></div></div>
        <label className="adm-field">
          <span className="adm-label">File cadangan</span>
          <input className="adm-input" type="file" accept="application/json,.json" onChange={async (e) => {
            const f = e.target.files?.[0];
            setRerr(null);
            setFile(f ? { name: f.name, text: await f.text() } : null);
          }} />
        </label>
        <label className="adm-field">
          <span className="adm-label">Kata sandi utama saat cadangan dibuat</span>
          <input className="adm-input" type="password" autoComplete="off" value={rpw} onChange={(e) => setRpw(e.target.value)} />
        </label>
        {rerr ? <p className="adm-error" role="alert">{rerr}</p> : null}
        <button type="submit" className="adm-btn" disabled={!file || !rpw || busy}><Busy busy={busy} idle="Pulihkan">Membuka…</Busy></button>
      </form>
    </div>
  );
}

function Locked({ count, onUnlock, onReset }: { count: number; onUnlock: (pw: string) => Promise<boolean>; onReset: () => Promise<void> }) {
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fails, setFails] = useState(0);
  const [wait, setWait] = useState(0);
  const [confirm, setConfirm] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (!wait) return;
    const t = window.setTimeout(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [wait]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!pw || busy || wait) return;
    setBusy(true); setError(null);
    const ok = await onUnlock(pw);
    setBusy(false);
    if (ok) return;
    const n = fails + 1;
    setFails(n);
    setPw("");
    if (n % 5 === 0) { setWait(30); setError("Kata sandi utama salah 5 kali. Tunggu 30 detik."); }
    else setError("Kata sandi utama salah.");
    input.current?.focus();
  }

  return (
    <div className="adm-card vlt-locked">
      <form className="adm-grid" onSubmit={submit}>
        <div className="adm-card-head"><div><h2>🔒 Brankas terkunci</h2><p>{count} entri. Masukkan kata sandi utama untuk membuka.</p></div></div>
        <label className="adm-field">
          <span className="adm-label">Kata sandi utama</span>
          <input ref={input} className="adm-input" type="password" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} />
        </label>
        {error ? <p className="adm-error" role="alert">{error}{wait ? ` (${wait})` : ""}</p> : null}
        <button type="submit" className="adm-btn adm-btn-primary" disabled={!pw || busy || wait > 0}><Busy busy={busy} idle="Buka">Membuka…</Busy></button>
      </form>
      <details className="adm-details vlt-forgot">
        <summary>Lupa kata sandi utama?</summary>
        <div>
          <p className="adm-hint">Tidak ada cara membukanya tanpa kata sandi utama, termasuk dari Supabase. Yang bisa dilakukan: pulihkan dari file cadangan (bila kata sandinya Anda ingat), atau hapus Brankas lalu mulai dari awal. <b>Semua {count} entri akan hilang.</b></p>
          <label className="adm-field">
            <span className="adm-label">Ketik HAPUS untuk menghapus Brankas</span>
            <input className="adm-input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          </label>
          <button type="button" className="adm-btn adm-btn-danger" disabled={confirm.trim() !== "HAPUS"} onClick={() => void onReset()}>Hapus Brankas dan mulai dari awal</button>
        </div>
      </details>
    </div>
  );
}

function Rekey({ blocked, onCancel, onRekey }: { blocked: boolean; onCancel: () => void; onRekey: (current: string, next: string) => Promise<string | null> }) {
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = cur && masterStrength(pw).level > 0 && pw === pw2 && pw !== cur && !blocked;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true); setError(null);
    setError(await onRekey(cur, pw));
    setBusy(false);
  }
  return (
    <form className="adm-card adm-grid vlt-rekey" onSubmit={submit}>
      <div className="adm-card-head"><div><h2>Ganti kata sandi utama</h2><p>Semua entri dikunci ulang di browser ini, lalu disimpan sekaligus.</p></div></div>
      {blocked ? <p className="adm-callout">Hapus dulu entri yang tidak bisa dibuka, baru kata sandi utama bisa diganti.</p> : null}
      <label className="adm-field"><span className="adm-label">Kata sandi utama saat ini</span>
        <input className="adm-input" type="password" autoComplete="off" value={cur} onChange={(e) => setCur(e.target.value)} /></label>
      <div className="adm-grid-2">
        <div className="adm-field"><label className="adm-label" htmlFor="vlt-re">Kata sandi utama baru</label>
          <input id="vlt-re" className="adm-input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          <Meter pw={pw} /></div>
        <div className="adm-field"><label className="adm-label" htmlFor="vlt-re2">Ulangi</label>
          <input id="vlt-re2" className="adm-input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} aria-invalid={pw2 && pw2 !== pw ? true : undefined} /></div>
      </div>
      {error ? <p className="adm-error" role="alert">{error}</p> : null}
      <div className="adm-head-actions">
        <button type="submit" className="adm-btn adm-btn-primary" disabled={!ok || busy}><Busy busy={busy} idle="Ganti">Mengunci ulang…</Busy></button>
        <button type="button" className="adm-btn adm-btn-ghost" onClick={onCancel} disabled={busy}>Batal</button>
      </div>
    </form>
  );
}

function Editor({ draft, onCancel, onSave, onDelete, onCopy }: {
  draft: Draft; onCancel: () => void; onSave: (d: Draft) => Promise<boolean>; onDelete?: () => Promise<void>; onCopy: (t: string, what: string) => void;
}) {
  const [e, setE] = useState<Entry>(draft.entry);
  const [show, setShow] = useState(!draft.id);
  const [len, setLen] = useState(20);
  const [sym, setSym] = useState(true);
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const set = <K extends keyof Entry>(k: K, v: Entry[K]) => setE((x) => ({ ...x, [k]: v }));
  useEffect(() => { title.current?.focus(); }, []);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    if (!e.title.trim()) return;
    setBusy(true);
    await onSave({ id: draft.id, entry: { ...e, title: e.title.trim() } });
    setBusy(false);
  }
  const href = safeHref(e.url);
  return (
    <form className="adm-card adm-grid vlt-editor" onSubmit={submit}>
      <div className="adm-card-head"><div><h2>{draft.id ? "Ubah entri" : "Entri baru"}</h2><p>Dikunci di browser ini sebelum disimpan.</p></div></div>
      <div className="adm-grid-2">
        <div className="adm-field"><label className="adm-label" htmlFor="vlt-title">Judul</label>
          <input id="vlt-title" ref={title} className="adm-input" required maxLength={LIMITS.title} placeholder="Hosting klien Ciri" value={e.title} onChange={(x) => set("title", x.target.value)} /></div>
        <div className="adm-field"><label className="adm-label" htmlFor="vlt-cat">Kategori</label>
          <select id="vlt-cat" className="adm-select" value={e.category} onChange={(x) => set("category", x.target.value)}>
            {[...new Set([...CATEGORIES, e.category])].map((c) => <option key={c} value={c}>{c}</option>)}
          </select></div>
        <div className="adm-field"><label className="adm-label" htmlFor="vlt-user">Username atau email</label>
          <input id="vlt-user" className="adm-input" autoComplete="off" maxLength={LIMITS.username} value={e.username} onChange={(x) => set("username", x.target.value)} /></div>
        <div className="adm-field">
          <label className="adm-label" htmlFor="vlt-pw">Password</label>
          <div className="vlt-pw">
            <input id="vlt-pw" className="adm-input" type={show ? "text" : "password"} autoComplete="new-password" spellCheck={false} maxLength={LIMITS.password}
              value={e.password} onChange={(x) => set("password", x.target.value)} />
            <button type="button" className="adm-btn adm-btn-small" onClick={() => setShow((s) => !s)} aria-pressed={show}>{show ? "Sembunyikan" : "Lihat"}</button>
            {e.password ? <button type="button" className="adm-btn adm-btn-small" onClick={() => onCopy(e.password, "Password")}>Salin</button> : null}
          </div>
          <div className="vlt-gen">
            <button type="button" className="adm-btn adm-btn-small" onClick={() => { set("password", generatePassword(len, sym)); setShow(true); }}>Buat acak</button>
            <label>Panjang <input type="range" min={12} max={40} value={len} onChange={(x) => setLen(Number(x.target.value))} aria-label="Panjang password acak" /> {len}</label>
            <label><input type="checkbox" checked={sym} onChange={(x) => setSym(x.target.checked)} /> Simbol</label>
          </div>
        </div>
        <div className="adm-field"><label className="adm-label" htmlFor="vlt-url">Alamat situs (URL)</label>
          <input id="vlt-url" className="adm-input" inputMode="url" autoComplete="off" maxLength={LIMITS.url} placeholder="https://…" value={e.url} onChange={(x) => set("url", x.target.value)} />
          {e.url && !href ? <span className="adm-hint">Bukan alamat web; disimpan sebagai teks.</span> : null}</div>
        <div className="adm-field"><label className="adm-label" htmlFor="vlt-notes">Catatan <small>{e.notes.length}/{LIMITS.notes}</small></label>
          <textarea id="vlt-notes" className="adm-textarea" rows={3} maxLength={LIMITS.notes} placeholder="PIN, pertanyaan keamanan, kode cadangan…" value={e.notes} onChange={(x) => set("notes", x.target.value)} /></div>
      </div>
      <div className="adm-head-actions">
        <button type="submit" className="adm-btn adm-btn-primary" disabled={busy || !e.title.trim()}><Busy busy={busy} idle="Simpan">Menyimpan…</Busy></button>
        <button type="button" className="adm-btn adm-btn-ghost" onClick={onCancel} disabled={busy}>Batal</button>
        {onDelete ? (
          <button type="button" className={`adm-btn adm-btn-danger${armed ? " is-armed" : ""}`} disabled={busy} onBlur={() => setArmed(false)}
            onClick={async () => { if (!armed) { setArmed(true); return; } setBusy(true); await onDelete(); setBusy(false); }}>
            {armed ? "Yakin hapus?" : "Hapus"}
          </button>
        ) : null}
      </div>
    </form>
  );
}
