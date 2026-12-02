import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { AUTH_JWT_MFA } from "./supabase-auth";

/* supabase/migrations/0003_brankas.sql
   - is_admin(): an admin who set up 2FA only counts as admin after typing the code (aal2), so a leaked
     password alone cannot change the site;
   - Brankas: only its owner, only admins, only with a 2FA session; the RPCs change everything or nothing. */

const STUBS = `
  create role anon nologin;
  create role authenticated nologin;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
  grant select, insert, update, delete on storage.objects to anon, authenticated;
`;

const ADMIN = "11111111-1111-4111-8111-111111111111"; // has 2FA
const ADMIN2 = "33333333-3333-4333-8333-333333333333"; // admin without 2FA
const USER = "22222222-2222-4222-8222-222222222222"; // signed in, not an admin
const m1 = readFileSync("supabase/migrations/0001_init.sql", "utf8");
const m2 = readFileSync("supabase/migrations/0002_stats.sql", "utf8");
const m3 = readFileSync("supabase/migrations/0003_brankas.sql", "utf8");
let db: PGlite;

type Who = { role: "anon" } | { role: "authenticated"; sub: string; aal: "aal1" | "aal2" };
const anon: Who = { role: "anon" };
const user = (sub: string, aal: "aal1" | "aal2" = "aal1"): Who => ({ role: "authenticated", sub, aal });

/** Runs `fn` like PostgREST does for a request carrying this JWT. */
async function as<T>(who: Who, fn: () => Promise<T>): Promise<T> {
  const claims = who.role === "anon" ? { role: "anon" } : { role: "authenticated", sub: who.sub, aal: who.aal };
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify(claims)]);
  await db.exec(`set role ${who.role}`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role`);
    await db.query(`select set_config('request.jwt.claims', '', false)`);
  }
}
const one = async <T,>(sql: string, params: unknown[] = []) => (await db.query<{ v: T }>(sql, params)).rows[0].v;
const n = async (sql: string) => Number(await one<number>(`select count(*)::int as v from (${sql}) q`));
/** The error code of a failing statement, or "ok". */
async function code(sql: string, params: unknown[] = []): Promise<string> {
  try { await db.query(sql, params); return "ok"; } catch (e) { return (e as { code?: string }).code ?? String(e); }
}

const b64 = (len: number, fill: number) => Buffer.alloc(len, fill).toString("base64");
const meta = (fill = 1, version = 1) => ({ salt: b64(16, fill), iterations: 600000, check_iv: b64(12, fill), check_data: b64(30, fill), version });
const item = (id: string, fill = 7) => ({ id, iv: b64(12, fill), data: b64(60, fill) });
const I1 = "aaaaaaaa-0000-4000-8000-000000000001";
const I2 = "aaaaaaaa-0000-4000-8000-000000000002";
const I3 = "aaaaaaaa-0000-4000-8000-000000000003";
const importVault = (m: object, items: object[]) => one<number>(`select public.vault_import($1::jsonb, $2::jsonb) as v`, [JSON.stringify(m), JSON.stringify(items)]);

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(STUBS);
  await db.exec(AUTH_JWT_MFA);
  await db.exec(m1);
  await db.exec(m2);
  await db.exec(m3);
  await db.exec(m3); // safe to run twice
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${ADMIN2}'), ('${USER}');
    insert into public.admins (user_id) values ('${ADMIN}'), ('${ADMIN2}');
    insert into auth.mfa_factors (user_id, status) values ('${ADMIN}', 'verified'), ('${ADMIN2}', 'unverified');
    insert into public.site_settings (id, data) values (1, '{"email":"a@b.c"}') on conflict (id) do nothing;
  `);
});

describe("is_admin() with 2FA", () => {
  it("is the same function in 0001_init.sql and 0003_brankas.sql", () => {
    const fn = (s: string) => /create or replace function public\.is_admin\(\)[\s\S]*?\n\$\$;/.exec(s)?.[0];
    expect(fn(m1)).toBeTruthy();
    expect(fn(m1)).toBe(fn(m3));
  });

  it("an admin without 2FA stays admin with a password login (an unverified device does not count)", async () => {
    expect(await as(user(ADMIN2), () => one<boolean>(`select public.is_admin() as v`))).toBe(true);
  });

  it("an admin with 2FA is only admin after the code (aal2)", async () => {
    expect(await as(user(ADMIN, "aal1"), () => one<boolean>(`select public.is_admin() as v`))).toBe(false);
    expect(await as(user(ADMIN, "aal2"), () => one<boolean>(`select public.is_admin() as v`))).toBe(true);
  });

  it("visitors and non-admins are never admin", async () => {
    expect(await as(anon, () => one<boolean>(`select public.is_admin() as v`))).toBe(false);
    expect(await as(user(USER, "aal2"), () => one<boolean>(`select public.is_admin() as v`))).toBe(false);
  });

  it("a leaked password alone cannot change the site", async () => {
    const upd = `update public.site_settings set updated_at = now() where id = 1 returning id`;
    expect(await as(user(ADMIN, "aal1"), async () => (await db.query(upd)).rows.length)).toBe(0);
    expect(await as(user(ADMIN, "aal2"), async () => (await db.query(upd)).rows.length)).toBe(1);
    expect(await as(user(ADMIN2, "aal1"), async () => (await db.query(upd)).rows.length)).toBe(1);
  });

  it("signed-in users cannot read the 2FA list themselves; the check function can", async () => {
    expect(await as(user(ADMIN, "aal2"), () => code(`select * from auth.mfa_factors`))).toBe("42501");
    expect(await as(user(ADMIN, "aal2"), () => one<string>(`select public.admin_mfa_check() as v`))).toBe("ok");
    expect(await as(user(USER, "aal2"), () => one<string>(`select public.admin_mfa_check() as v`))).toBe("not-admin");
    expect(await as(anon, () => code(`select public.admin_mfa_check()`))).toBe("42501");
  });
});

describe("Brankas", () => {
  it("is closed to visitors", async () => {
    await as(anon, async () => {
      expect(await code(`select * from public.vault_items`)).toBe("42501");
      expect(await code(`select * from public.vault_meta`)).toBe("42501");
      expect(await code(`select public.vault_import('{}'::jsonb, '[]'::jsonb)`)).toBe("42501");
      expect(await code(`select public.vault_reset()`)).toBe("42501");
    });
  });

  it("cannot be created without a 2FA session, even by an admin", async () => {
    expect(await as(user(ADMIN2, "aal1"), () => code(`select public.vault_import($1::jsonb, '[]'::jsonb)`, [JSON.stringify(meta())]))).toBe("42501");
    expect(await as(user(ADMIN, "aal1"), () => code(`select public.vault_import($1::jsonb, '[]'::jsonb)`, [JSON.stringify(meta())]))).toBe("42501");
    expect(await as(user(USER, "aal2"), () => code(`select public.vault_import($1::jsonb, '[]'::jsonb)`, [JSON.stringify(meta())]))).toBe("42501");
    expect(await as(user(ADMIN, "aal1"), () => code(`insert into public.vault_meta (salt, iterations, check_iv, check_data) values ($1, 600000, $2, $3)`, [b64(16, 1), b64(12, 1), b64(30, 1)]))).toBe("42501");
    expect(await n(`select * from public.vault_meta`)).toBe(0);
  });

  it("the owner with 2FA creates it, with its entries, in one go", async () => {
    expect(await as(user(ADMIN, "aal2"), () => importVault(meta(), [item(I1), item(I2)]))).toBe(2);
    expect(await as(user(ADMIN, "aal2"), () => n(`select * from public.vault_items`))).toBe(2);
    expect(await as(user(ADMIN, "aal2"), () => code(`select public.vault_import($1::jsonb, '[]'::jsonb)`, [JSON.stringify(meta())]))).toBe("23505");
  });

  it("is invisible again as soon as the session is not 2FA", async () => {
    expect(await as(user(ADMIN, "aal1"), () => n(`select * from public.vault_items`))).toBe(0);
    expect(await as(user(ADMIN, "aal1"), () => n(`select * from public.vault_meta`))).toBe(0);
    expect(await as(user(ADMIN, "aal1"), async () => (await db.query(`delete from public.vault_items returning id`)).rows.length)).toBe(0);
    expect(await n(`select * from public.vault_items`)).toBe(2);
  });

  it("belongs to one admin: another admin with 2FA sees nothing of it and gets their own", async () => {
    await db.exec(`update auth.mfa_factors set status = 'verified' where user_id = '${ADMIN2}'`);
    await as(user(ADMIN2, "aal2"), async () => {
      expect(await n(`select * from public.vault_items`)).toBe(0);
      expect(await n(`select * from public.vault_meta`)).toBe(0);
      expect(await code(`update public.vault_items set data = $1 returning id`, [b64(60, 9)])).toBe("ok");
      expect(await code(`insert into public.vault_items (id, owner, iv, data) values ($1, $2, $3, $4)`, [I3, ADMIN, b64(12, 1), b64(60, 1)])).toBe("42501");
      expect(await importVault(meta(5), [item(I3)])).toBe(1);
    });
    expect(await as(user(ADMIN, "aal2"), () => n(`select * from public.vault_items`))).toBe(2);
    expect(await n(`select * from public.vault_items where data = '${b64(60, 9)}'`)).toBe(0);
    await db.exec(`update auth.mfa_factors set status = 'unverified' where user_id = '${ADMIN2}'`);
  });

  it("only accepts locked data in the expected shape", async () => {
    await as(user(ADMIN, "aal2"), async () => {
      const ins = (iv: string, data: string) => code(`insert into public.vault_items (id, iv, data) values (gen_random_uuid(), $1, $2)`, [iv, data]);
      expect(await ins(b64(12, 3), "judul: rahasia")).toBe("23514");
      expect(await ins("pendek", b64(60, 3))).toBe("23514");
      expect(await ins(b64(12, 3), b64(60, 3))).toBe("ok");
      expect(await code(`delete from public.vault_items where iv = $1`, [b64(12, 3)])).toBe("ok");
    });
  });

  it("changing the master password replaces everything at once, or nothing", async () => {
    await as(user(ADMIN, "aal2"), async () => {
      const rekey = (m: object, items: object[]) => code(`select public.vault_rekey($1::jsonb, $2::jsonb)`, [JSON.stringify(m), JSON.stringify(items)]);
      const before = (await db.query<{ id: string; data: string }>(`select id, data from public.vault_items order by id`)).rows;
      // an entry was added in another tab: the count no longer matches
      expect(await rekey(meta(2, 1), [item(I1, 8)])).toBe("40001");
      // the password was already changed in another tab: wrong version
      expect(await rekey(meta(2, 7), [item(I1, 8), item(I2, 8)])).toBe("40001");
      // someone else's entry id: nothing may change
      expect(await rekey(meta(2, 1), [item(I1, 8), item(I3, 8)])).toBe("40001");
      expect((await db.query(`select id, data from public.vault_items order by id`)).rows).toEqual(before);
      expect(await one<number>(`select version as v from public.vault_meta`)).toBe(1);
      expect(await rekey(meta(2, 1), [item(I1, 8), item(I2, 8)])).toBe("ok");
      expect(await one<number>(`select version as v from public.vault_meta`)).toBe(2);
      expect(await one<string>(`select salt as v from public.vault_meta`)).toBe(b64(16, 2));
      expect(await n(`select * from public.vault_items where data = '${b64(60, 8)}'`)).toBe(2);
    });
    expect(await n(`select * from public.vault_items where id = '${I3}' and data = '${b64(60, 7)}'`)).toBe(1);
  });

  it("saving an entry needs the current vault version, so a tab with the old key cannot write", async () => {
    await as(user(ADMIN, "aal2"), async () => {
      const save = (row: object, v: number) => code(`select public.vault_save($1::jsonb, $2)`, [JSON.stringify(row), v]);
      expect(await save(item(I1, 4), 1)).toBe("40001"); // the password was changed to version 2 above
      expect(await n(`select * from public.vault_items where data = '${b64(60, 4)}'`)).toBe(0);
      expect(await save(item(I1, 4), 2)).toBe("ok");
      const fresh = "aaaaaaaa-0000-4000-8000-000000000009";
      expect(await save(item(fresh, 4), 2)).toBe("ok");
      expect(await n(`select * from public.vault_items where data = '${b64(60, 4)}'`)).toBe(2);
      expect(await save(item(I3, 4), 2)).toBe("42501"); // another admin's entry id
      expect(await code(`delete from public.vault_items where id = $1`, [fresh])).toBe("ok");
    });
    expect(await as(user(ADMIN, "aal1"), () => code(`select public.vault_save($1::jsonb, 2)`, [JSON.stringify(item(I1, 5))]))).toBe("42501");
    expect(await n(`select * from public.vault_items where id = '${I3}' and data = '${b64(60, 7)}'`)).toBe(1);
  });

  it("reset removes only the owner's vault", async () => {
    await as(user(ADMIN, "aal2"), async () => {
      expect(await code(`select public.vault_reset()`)).toBe("ok");
      expect(await n(`select * from public.vault_items`)).toBe(0);
      expect(await n(`select * from public.vault_meta`)).toBe(0);
    });
    expect(await n(`select * from public.vault_items where id = '${I3}'`)).toBe(1);
    expect(await n(`select * from public.vault_meta`)).toBe(1);
  });
});
