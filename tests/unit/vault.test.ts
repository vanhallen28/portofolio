import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  backupFile, createVault, generatePassword, masterStrength, metaFields, newId, normalizeEntry, openEntry, rekeyRows, sealEntry, unlockVault,
  type Entry, type VaultRow,
} from "@/lib/vault/crypto";
import { MetaInput, parseBackup, RowInput } from "@/lib/vault/schema";

vi.mock("server-only", () => ({}));

/* Brankas: locked in the browser, opened only with the master password. The tests use few PBKDF2 rounds
   (the minimum the database accepts) so they run fast; the real vault uses 600 000. */
const FAST = 100_000;
const entry = (over: Partial<Entry> = {}): Entry => normalizeEntry({
  title: "Hosting klien A", category: "Hosting & server", username: "admin@klien-a.test", password: "S3cret-Ünïcode-🔑", url: "https://panel.klien-a.test", notes: "PIN-1234-uji", ...over,
});

describe("Brankas: locking", () => {
  it("opens with the right master password and refuses a wrong one", async () => {
    const { meta } = await createVault("kalimat panjang yang hanya saya tahu", FAST);
    expect(await unlockVault("kalimat panjang yang hanya saya tahu", meta)).not.toBeNull();
    expect(await unlockVault("kalimat panjang yang hanya saya tahU", meta)).toBeNull();
    expect(await unlockVault("", meta)).toBeNull();
  });

  it("produces exactly the shapes the database accepts", async () => {
    const { meta, key } = await createVault("kalimat panjang yang hanya saya tahu", FAST);
    expect(MetaInput.safeParse(meta).success).toBe(true);
    const row = await sealEntry(key, newId(), entry({ notes: "x".repeat(4000) }));
    expect(RowInput.safeParse(row).success).toBe(true);
  });

  it("round-trips every field, including emoji and accents", async () => {
    const { key } = await createVault("kalimat panjang yang hanya saya tahu", FAST);
    const e = entry();
    const row = await sealEntry(key, newId(), e);
    expect(await openEntry(key, row)).toEqual(e);
  });

  it("never stores the plain text, and the same entry locks differently each time", async () => {
    const { key } = await createVault("kalimat panjang yang hanya saya tahu", FAST);
    const id = newId();
    const a = await sealEntry(key, id, entry()), b = await sealEntry(key, id, entry());
    expect(a.iv).not.toBe(b.iv);
    expect(a.data).not.toBe(b.data);
    const raw = Buffer.from(a.data, "base64").toString("latin1");
    for (const s of ["Hosting klien", "klien-a", "S3cret-", "PIN-1234"]) expect(raw).not.toContain(s);
  });

  it("detects edited data and data moved to another id", async () => {
    const { key } = await createVault("kalimat panjang yang hanya saya tahu", FAST);
    const row = await sealEntry(key, newId(), entry());
    const bytes = Buffer.from(row.data, "base64");
    bytes[3] ^= 1;
    await expect(openEntry(key, { ...row, data: bytes.toString("base64") })).rejects.toThrow();
    await expect(openEntry(key, { ...row, id: newId() })).rejects.toThrow();
  });

  it("a different vault's key cannot open an entry", async () => {
    const a = await createVault("kalimat panjang yang hanya saya tahu", FAST);
    const b = await createVault("kalimat panjang yang hanya saya tahu", FAST); // same password, different salt
    const row = await sealEntry(a.key, newId(), entry());
    await expect(openEntry(b.key, row)).rejects.toThrow();
  });

  it("changing the master password re-locks every entry; the old password stops working", async () => {
    const old = await createVault("kata sandi utama yang lama sekali", FAST);
    const rows: VaultRow[] = [];
    for (const t of ["A", "B", "C"]) rows.push(await sealEntry(old.key, newId(), entry({ title: t })));
    const fresh = await createVault("kata sandi utama yang baru sekali", FAST);
    const moved = await rekeyRows(old.key, fresh.key, rows);
    expect(moved.map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect((await Promise.all(moved.map((r) => openEntry(fresh.key, r)))).map((e) => e.title)).toEqual(["A", "B", "C"]);
    expect(await unlockVault("kata sandi utama yang lama sekali", fresh.meta)).toBeNull();
    await expect(openEntry(old.key, moved[0])).rejects.toThrow();
  });

  it("opens entries saved by an older version with missing fields", async () => {
    expect(normalizeEntry({ title: "Lama" })).toMatchObject({ title: "Lama", category: "Lainnya", username: "", password: "", notes: "" });
  });
});

describe("Brankas: backup file", () => {
  it("restores what it saved, still locked", async () => {
    const { meta, key } = await createVault("kalimat panjang yang hanya saya tahu", FAST);
    const rows = [await sealEntry(key, newId(), entry())];
    const back = parseBackup(backupFile(meta, rows));
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(back.items).toEqual(rows.map(({ id, iv, data }) => ({ id, iv, data })));
    const k = await unlockVault("kalimat panjang yang hanya saya tahu", back.meta);
    expect(k).not.toBeNull();
    expect((await openEntry(k!, back.items[0])).title).toBe("Hosting klien A");
    expect(backupFile(meta, rows)).not.toContain("Hosting");
  });

  it("refuses files that are not a backup", () => {
    expect(parseBackup("bukan json").ok).toBe(false);
    expect(parseBackup(JSON.stringify({ format: "lain", version: 1 })).ok).toBe(false);
    expect(parseBackup(JSON.stringify({ format: "vl-brankas", version: 1, meta: {}, items: [] })).ok).toBe(false);
  });
});

describe("Brankas: passwords", () => {
  it("generates the requested length with every kind of character and no look-alikes", () => {
    for (let i = 0; i < 200; i++) {
      const p = generatePassword(20, true);
      expect(p).toHaveLength(20);
      expect(p).toMatch(/[a-z]/);
      expect(p).toMatch(/[A-Z]/);
      expect(p).toMatch(/\d/);
      expect(p).toMatch(/[!@#$%^&*\-_=+?]/);
      expect(p).not.toMatch(/[lIO01]/);
    }
    expect(generatePassword(12, false)).toMatch(/^[A-Za-z0-9]{12}$/);
    expect(generatePassword(3)).toHaveLength(8);
    expect(generatePassword(999)).toHaveLength(64);
    expect(new Set(Array.from({ length: 50 }, () => generatePassword())).size).toBe(50);
  });

  it("rates master passwords by what actually makes them hard to guess", () => {
    expect(masterStrength("pendek").level).toBe(0);
    expect(masterStrength("password12345").level).toBe(0);
    expect(masterStrength("aaaaaaaaaaaaaaaa").level).toBe(0);
    expect(masterStrength("kopisusuhangat").level).toBe(1);
    expect(masterStrength("kopi susu hangat di pagi").level).toBe(2);
    expect(masterStrength("Kopi-Susu-7am").level).toBe(1);
    expect(masterStrength("Kopi-Susu-7am!").level).toBe(2);
  });
});

describe("Brankas: local store", () => {
  it("keeps only locked data, in a file only this user can read, and follows the database rules", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "vault-"));
    const file = path.join(dir, "vault.json");
    const { LocalVault, VaultError } = await import("@/lib/vault/store");
    const s = new LocalVault(file);
    expect(await s.load()).toEqual({ meta: null, items: [] });

    const { meta, key } = await createVault("kalimat panjang yang hanya saya tahu", FAST);
    const m = metaFields(meta);
    await expect(s.save(await sealEntry(key, newId(), entry()), 1)).rejects.toThrow(VaultError);
    await s.importAll(m, []);
    await expect(s.importAll(m, [])).rejects.toMatchObject({ code: "exists" });

    const a = await sealEntry(key, newId(), entry({ title: "A" }));
    const b = await sealEntry(key, newId(), entry({ title: "B" }));
    await s.save(a, 1);
    await s.save(b, 1);
    const a2 = await sealEntry(key, a.id, entry({ title: "A2-rahasia-uji" }));
    await s.save(a2, 1);
    let got = await s.load();
    expect(got.items.map((r) => r.id)).toEqual([a.id, b.id]);
    expect((await openEntry(key, got.items[0])).title).toBe("A2-rahasia-uji");
    expect(readFileSync(file, "utf8")).not.toContain("rahasia-uji"); // "-" never appears in base64
    if (process.platform !== "win32") expect(statSync(file).mode & 0o077).toBe(0);

    // rekey: wrong version or a different set of entries changes nothing
    const fresh = await createVault("kata sandi utama yang baru sekali", FAST);
    const fm = metaFields(fresh.meta);
    const moved = await rekeyRows(key, fresh.key, got.items);
    await expect(s.rekey({ ...fm, version: 9 }, moved)).rejects.toMatchObject({ code: "conflict" });
    await expect(s.rekey({ ...fm, version: 1 }, moved.slice(0, 1))).rejects.toMatchObject({ code: "conflict" });
    expect((await s.load()).meta?.version).toBe(1);
    await s.rekey({ ...fm, version: 1 }, moved);
    got = await s.load();
    expect(got.meta?.version).toBe(2);
    expect(await unlockVault("kata sandi utama yang baru sekali", got.meta!)).not.toBeNull();
    // a tab still holding the old key cannot save an entry nobody could open
    await expect(s.save(await sealEntry(key, a.id, entry({ title: "lama" })), 1)).rejects.toMatchObject({ code: "conflict" });
    expect((await openEntry(fresh.key, (await s.load()).items[0])).title).toBe("A2-rahasia-uji");
    expect((await openEntry(fresh.key, got.items[1])).title).toBe("B");

    await s.remove(b.id);
    expect((await s.load()).items).toHaveLength(1);
    await s.reset();
    expect(await s.load()).toEqual({ meta: null, items: [] });
  });
});
