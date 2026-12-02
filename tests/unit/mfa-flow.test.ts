import { beforeEach, describe, expect, it, vi } from "vitest";

/* The 2FA and Brankas glue against a fake Supabase client shaped like @supabase/supabase-js: what the
   login does after the password, what the code step sends, how Brankas talks to the database. The real
   rules (aal2, owner only) live in the database and are tested in tests/sql/security.test.ts. */

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-admin-path": "/admin/brankas" }),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined, getAll: () => [] }),
}));

type Factor = { id: string; status: "verified" | "unverified"; factor_type: "totp"; friendly_name: string; created_at: string };
const F1 = "aaaaaaaa-1111-4111-8111-111111111111";
const F2 = "bbbbbbbb-2222-4222-8222-222222222222";
const state = {
  factors: [] as Factor[],
  aal: "aal1" as string,
  admin: true,
  verifyError: null as null | { message: string },
  calls: [] as string[],
  rpc: [] as { fn: string; args: unknown }[],
  upserts: [] as { row: unknown; opts: unknown }[],
  rpcError: null as null | { code: string; message: string },
};
const factor = (id: string, status: Factor["status"], name = "HP utama"): Factor => ({ id, status, factor_type: "totp", friendly_name: name, created_at: "2026-12-01T00:00:00Z" });

const fake = {
  auth: {
    signInWithPassword: async () => ({ data: { user: { id: "u1", email: "a@b.c", factors: state.factors } }, error: null }),
    getUser: async () => ({ data: { user: { id: "u1", email: "a@b.c", factors: state.factors } }, error: null }),
    getClaims: async () => ({ data: { claims: { sub: "u1", aal: state.aal } }, error: null }),
    signOut: async () => ({ error: null }),
    refreshSession: async () => ({ data: {}, error: null }),
    mfa: {
      listFactors: async () => ({
        data: { all: state.factors, totp: state.factors.filter((f) => f.status === "verified"), phone: [], webauthn: [] },
        error: null,
      }),
      challengeAndVerify: async ({ factorId, code }: { factorId: string; code: string }) => {
        state.calls.push(`verify ${factorId} ${code}`);
        if (state.verifyError) return { data: null, error: state.verifyError };
        state.aal = "aal2";
        return { data: {}, error: null };
      },
      enroll: async ({ friendlyName }: { friendlyName: string }) => {
        state.calls.push(`enroll ${friendlyName}`);
        return { data: { id: F2, type: "totp", friendly_name: friendlyName, totp: { qr_code: "data:image/svg+xml;utf-8,<svg/>", secret: "ABCDEFGH", uri: "otpauth://x" } }, error: null };
      },
      unenroll: async ({ factorId }: { factorId: string }) => {
        state.calls.push(`unenroll ${factorId}`);
        state.factors = state.factors.filter((f) => f.id !== factorId);
        return { data: { id: factorId }, error: null };
      },
    },
  },
  from: (table: string) => {
    const q = {
      _t: table,
      select: () => q,
      eq: () => q,
      order: () => q,
      maybeSingle: async () => (table === "admins" ? { data: state.admin ? { user_id: "u1" } : null, error: null } : { data: null, error: null }),
      single: async () => ({ data: { updated_at: "2026-12-03T00:00:00Z" }, error: state.rpcError }),
      upsert: (row: unknown, opts: unknown) => { state.upserts.push({ row, opts }); return q; },
      delete: () => q,
    };
    return q;
  },
  rpc: async (fn: string, args?: unknown) => {
    state.rpc.push({ fn, args });
    return { data: fn === "vault_save" && !state.rpcError ? "2026-12-03T00:00:00+00:00" : null, error: state.rpcError };
  },
};
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => fake }));

const redirected = async (p: Promise<unknown>) => {
  try { await p; return null; } catch (e) { const m = /^REDIRECT (.*)$/.exec((e as Error).message); if (m) return m[1]; throw e; }
};
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abcd.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  Object.assign(state, { factors: [], aal: "aal1", admin: true, verifyError: null, calls: [], rpc: [], upserts: [], rpcError: null });
});

describe("login with 2FA", () => {
  it("without 2FA the password is enough", async () => {
    const { loginAction } = await import("@/app/admin/login/actions");
    expect(await redirected(loginAction({ error: null }, form({ email: "a@b.c", password: "x", next: "/admin/brankas" })))).toBe("/admin/brankas");
  });

  it("with 2FA the password leads to the code step, keeping where the admin was going", async () => {
    state.factors = [factor(F1, "verified")];
    const { loginAction } = await import("@/app/admin/login/actions");
    expect(await redirected(loginAction({ error: null }, form({ email: "a@b.c", password: "x", next: "/admin/brankas" }))))
      .toBe("/admin/login/2fa?next=%2Fadmin%2Fbrankas");
  });

  it("an unfinished enrollment does not count as 2FA", async () => {
    state.factors = [factor(F1, "unverified")];
    const { loginAction } = await import("@/app/admin/login/actions");
    expect(await redirected(loginAction({ error: null }, form({ email: "a@b.c", password: "x", next: "/admin" })))).toBe("/admin");
  });

  it("the code step checks the format, reports a wrong code, and continues after a right one", async () => {
    state.factors = [factor(F1, "verified"), factor(F2, "verified", "HP cadangan")];
    const { verifyTwoFactorAction } = await import("@/app/admin/login/actions");
    expect(await verifyTwoFactorAction({ error: null }, form({ code: "12a456", next: "/admin" }))).toMatchObject({ error: expect.stringContaining("6 angka") });
    state.verifyError = { message: "Invalid TOTP code entered" };
    expect(await verifyTwoFactorAction({ error: null }, form({ code: "123 456", factor: F2, next: "/admin" }))).toMatchObject({ error: expect.stringContaining("Kode salah") });
    state.verifyError = { message: "Too many requests" };
    expect(await verifyTwoFactorAction({ error: null }, form({ code: "123456", next: "/admin" }))).toMatchObject({ error: expect.stringContaining("Terlalu banyak") });
    state.verifyError = null;
    expect(await redirected(verifyTwoFactorAction({ error: null }, form({ code: "123 456", factor: F2, next: "https://evil.test" })))).toBe("/admin");
    expect(state.calls).toContain(`verify ${F2} 123456`);
  });

  it("every admin page sends a session without the code to the code step, back to the same page", async () => {
    state.factors = [factor(F1, "verified")];
    const { requireAdmin, getAdmin } = await import("@/lib/admin/auth");
    expect(await getAdmin()).toMatchObject({ mfa: "on", needsCode: true });
    expect(await redirected(requireAdmin())).toBe("/admin/login/2fa?next=%2Fadmin%2Fbrankas");
    state.aal = "aal2";
    expect(await requireAdmin()).toMatchObject({ mfa: "on", needsCode: false });
    state.admin = false;
    expect(await redirected(requireAdmin())).toBe("/admin/login");
  });
});

describe("Admin → Keamanan & 2FA", () => {
  it("adding a device clears an unfinished attempt and never reuses a device name", async () => {
    state.factors = [factor(F1, "verified", "HP utama"), factor("cccccccc-3333-4333-8333-333333333333", "unverified", "lama")];
    state.aal = "aal2";
    const { startEnrollAction } = await import("@/app/admin/(panel)/keamanan/actions");
    const r = await startEnrollAction("  HP   utama ");
    expect(r).toMatchObject({ ok: true, factorId: F2, name: "HP utama 2", secret: "ABCDEFGH" });
    expect(state.calls).toEqual(["unenroll cccccccc-3333-4333-8333-333333333333", "enroll HP utama 2"]);
  });

  it("confirming needs a 6-digit code for a real device id", async () => {
    const { confirmEnrollAction } = await import("@/app/admin/(panel)/keamanan/actions");
    expect(await confirmEnrollAction("bukan-id", "123456")).toMatchObject({ ok: false });
    expect(await confirmEnrollAction(F2, "12345")).toMatchObject({ ok: false });
    expect(await confirmEnrollAction(F2, "123 456")).toEqual({ ok: true });
  });
});

describe("Brankas over Supabase", () => {
  it("saves one locked row with the vault version and maps database refusals to clear messages", async () => {
    const { SupabaseVault } = await import("@/lib/vault/store");
    const v = new SupabaseVault(fake as never);
    const row = { id: F1, iv: "A".repeat(16), data: "B".repeat(40) };
    expect(await v.save(row, 3)).toBe("2026-12-03T00:00:00+00:00");
    expect(state.rpc[0]).toEqual({ fn: "vault_save", args: { p_row: row, p_version: 3 } });
    await v.rekey({ salt: "s", iterations: 600000, check_iv: "i", check_data: "d", version: 3 }, [row]);
    expect(state.rpc[1]).toEqual({ fn: "vault_rekey", args: { p_meta: { salt: "s", iterations: 600000, check_iv: "i", check_data: "d", version: 3 }, p_items: [row] } });
    state.rpcError = { code: "42501", message: "denied" };
    await expect(v.reset()).rejects.toMatchObject({ code: "forbidden" });
    state.rpcError = { code: "40001", message: "Isi brankas berubah dari tab lain." };
    await expect(v.rekey({ salt: "s", iterations: 1, check_iv: "i", check_data: "d", version: 1 }, [])).rejects.toMatchObject({ code: "conflict", message: "Isi brankas berubah dari tab lain." });
    state.rpcError = { code: "PGRST202", message: "not found" };
    await expect(v.importAll({ salt: "s", iterations: 1, check_iv: "i", check_data: "d" }, [])).rejects.toMatchObject({ code: "missing" });
  });

  it("refuses Brankas actions until 2FA is set up", async () => {
    const { vaultResetAction } = await import("@/app/admin/(panel)/brankas/actions");
    expect(await vaultResetAction()).toMatchObject({ ok: false, code: "need-2fa" });
    expect(state.rpc).toHaveLength(0);
    state.factors = [factor(F1, "verified")];
    state.aal = "aal2";
    expect(await vaultResetAction()).toEqual({ ok: true });
    expect(state.rpc).toEqual([{ fn: "vault_reset", args: undefined }]);
  });
});
