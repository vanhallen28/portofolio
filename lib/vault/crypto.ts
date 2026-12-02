/* Brankas: everything is locked in the browser before it leaves.
   - The master password is stretched with PBKDF2-SHA256 (600 000 rounds, random 16-byte salt) into an
     AES-256-GCM key that cannot be exported and never leaves this tab.
   - Each entry (title, username, password, URL, notes) is one JSON blob, locked with its own random IV and
     bound to its id (associated data), so locked entries cannot be swapped or moved between ids.
   - A known text locked with the same key ("check") tells a wrong master password from a right one.
   Works the same in the browser and in Node (globalThis.crypto), so it is unit-tested as is. */

export const KDF_ITERATIONS = 600_000;
const CHECK_TEXT = "vl-brankas:ok";
const AAD_CHECK = "vl-brankas/1/check";
const aadItem = (id: string) => `vl-brankas/1/item/${id}`;
const te = new TextEncoder();
const td = new TextDecoder();

export type VaultMeta = { salt: string; iterations: number; check_iv: string; check_data: string; version: number };
export type VaultRow = { id: string; iv: string; data: string; updated_at?: string };
export type Entry = {
  title: string;
  category: string;
  username: string;
  password: string;
  url: string;
  notes: string;
  created: string;
  updated: string;
};

export const CATEGORIES = [
  "Hosting & server",
  "Domain & DNS",
  "Email",
  "CMS & situs klien",
  "Tools & langganan",
  "Media sosial",
  "Lainnya",
] as const;

export const LIMITS = { title: 120, username: 200, password: 500, url: 500, notes: 4000 } as const;

function subtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new Error("Browser ini tidak bisa mengunci data (butuh HTTPS atau browser yang lebih baru).");
  return c.subtle;
}

export function toB64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function random(n: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(new ArrayBuffer(n)));
}

export function newId(): string {
  return globalThis.crypto.randomUUID();
}

/** The AES key for a master password. Slow on purpose (about half a second). */
export async function deriveKey(password: string, salt: string, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey("raw", te.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: fromB64(salt), iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function seal(key: CryptoKey, text: string, aad: string): Promise<{ iv: string; data: string }> {
  const iv = random(12);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv, additionalData: te.encode(aad) }, key, te.encode(text));
  return { iv: toB64(iv), data: toB64(new Uint8Array(ct)) };
}

async function unseal(key: CryptoKey, iv: string, data: string, aad: string): Promise<string> {
  const pt = await subtle().decrypt({ name: "AES-GCM", iv: fromB64(iv), additionalData: te.encode(aad) }, key, fromB64(data));
  return td.decode(pt);
}

/** A new, empty vault for this master password. */
export async function createVault(password: string, iterations = KDF_ITERATIONS): Promise<{ meta: VaultMeta; key: CryptoKey }> {
  const salt = toB64(random(16));
  const key = await deriveKey(password, salt, iterations);
  const check = await seal(key, CHECK_TEXT, AAD_CHECK);
  return { meta: { salt, iterations, check_iv: check.iv, check_data: check.data, version: 1 }, key };
}

/** The meta without its version: what is sent when a vault is created or its password changed. */
export function metaFields(m: Pick<VaultMeta, "salt" | "iterations" | "check_iv" | "check_data">) {
  return { salt: m.salt, iterations: m.iterations, check_iv: m.check_iv, check_data: m.check_data };
}

/** The key, or null when the master password is wrong. */
export async function unlockVault(password: string, meta: Pick<VaultMeta, "salt" | "iterations" | "check_iv" | "check_data">): Promise<CryptoKey | null> {
  const key = await deriveKey(password, meta.salt, meta.iterations);
  try {
    return (await unseal(key, meta.check_iv, meta.check_data, AAD_CHECK)) === CHECK_TEXT ? key : null;
  } catch {
    return null;
  }
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Fills in missing fields, so entries written by an older version still open. */
export function normalizeEntry(v: Partial<Entry> | Record<string, unknown>): Entry {
  const o = v as Record<string, unknown>;
  const now = new Date().toISOString();
  return {
    title: str(o.title, LIMITS.title),
    category: str(o.category, 60) || "Lainnya",
    username: str(o.username, LIMITS.username),
    password: str(o.password, LIMITS.password),
    url: str(o.url, LIMITS.url),
    notes: str(o.notes, LIMITS.notes),
    created: str(o.created, 40) || now,
    updated: str(o.updated, 40) || now,
  };
}

export async function sealEntry(key: CryptoKey, id: string, entry: Entry): Promise<VaultRow> {
  const { iv, data } = await seal(key, JSON.stringify({ v: 1, ...normalizeEntry(entry) }), aadItem(id));
  return { id, iv, data };
}

/** Throws when the row was not locked with this key for this id (wrong key, edited or moved data). */
export async function openEntry(key: CryptoKey, row: VaultRow): Promise<Entry> {
  return normalizeEntry(JSON.parse(await unseal(key, row.iv, row.data, aadItem(row.id))));
}

/** Every row opened with the old key and locked again with the new one (changing the master password). */
export async function rekeyRows(oldKey: CryptoKey, newKey: CryptoKey, rows: VaultRow[]): Promise<VaultRow[]> {
  const out: VaultRow[] = [];
  for (const r of rows) out.push(await sealEntry(newKey, r.id, await openEntry(oldKey, r)));
  return out;
}

/** Only web links open; anything else (javascript:, data:) is shown as text. */
export function safeHref(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  try {
    const p = new URL(/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`);
    return p.protocol === "https:" || p.protocol === "http:" ? p.href : null;
  } catch {
    return null;
  }
}

/* ---------- passwords ---------- */

const SETS = {
  lower: "abcdefghijkmnopqrstuvwxyz",
  upper: "ABCDEFGHJKLMNPQRSTUVWXYZ",
  digits: "23456789",
  symbols: "!@#$%^&*-_=+?",
} as const;

/** Uniform random index below n (no modulo bias). */
function pick(n: number): number {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

/** A random password with every chosen kind of character. Look-alikes (l, I, O, 0, 1) are left out. */
export function generatePassword(length = 20, symbols = true): string {
  const len = Math.min(64, Math.max(8, Math.round(length)));
  const sets = [SETS.lower, SETS.upper, SETS.digits, ...(symbols ? [SETS.symbols] : [])];
  const all = sets.join("");
  for (;;) {
    let s = "";
    for (let i = 0; i < len; i++) s += all[pick(all.length)];
    if (sets.every((set) => [...s].some((c) => set.includes(c)))) return s;
  }
}

/* ---------- master password ---------- */

const WEAK = /^(.)\1+$|^(?:password|kata ?sandi|sandi|rahasia|qwerty|admin|portofolio|virgiawan)\d*$|^\d+$/i;

/** Simple and honest: length matters most. A long sentence beats a short complicated word. */
export function masterStrength(pw: string): { level: 0 | 1 | 2; label: string; hint: string } {
  const len = [...pw].length;
  if (len === 0) return { level: 0, label: "", hint: "Minimal 12 karakter. Paling mudah: kalimat 4–5 kata yang hanya Anda tahu." };
  if (len < 12) return { level: 0, label: "Terlalu pendek", hint: `Tambah ${12 - len} karakter lagi.` };
  if (WEAK.test(pw.replace(/\s+/g, ""))) return { level: 0, label: "Mudah ditebak", hint: "Hindari kata umum, nama, atau angka berulang." };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9\s]/].filter((r) => r.test(pw)).length;
  const words = pw.trim().split(/\s+/).length;
  if (len >= 20 || (words >= 4 && len >= 16) || (len >= 14 && kinds >= 3)) return { level: 2, label: "Kuat", hint: "Bagus. Simpan juga di tempat aman di luar komputer ini." };
  return { level: 1, label: "Cukup", hint: "Lebih panjang lebih aman: tambah satu atau dua kata." };
}

/* ---------- backup file ---------- */

export const BACKUP_FORMAT = "vl-brankas";

export function backupFile(meta: VaultMeta, rows: VaultRow[]): string {
  return JSON.stringify({
    format: BACKUP_FORMAT,
    version: 1,
    exported: new Date().toISOString(),
    note: "Cadangan Brankas. Isinya tetap terkunci dan hanya bisa dibuka dengan kata sandi utama saat cadangan dibuat.",
    meta: metaFields(meta),
    items: rows.map(({ id, iv, data }) => ({ id, iv, data })),
  }, null, 1);
}
