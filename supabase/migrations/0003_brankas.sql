-- Portofolio Virgiawan Listanto — 2FA admin dan Brankas (v0.2.15).
-- Aman dijalankan ulang. Jalankan di Supabase → SQL Editor setelah 0001_init.sql dan 0002_stats.sql.
--
-- Brankas menyimpan kata sandi titipan admin. Isinya dikunci di browser (AES-256-GCM, kunci dari kata
-- sandi utama lewat PBKDF2) sebelum dikirim, jadi tabel di bawah hanya berisi data acak: server,
-- database, dan cadangan Supabase tidak pernah melihat isi aslinya. Kata sandi utama tidak disimpan
-- di mana pun.

-- ── 2FA: admin yang sudah memasang 2FA wajib masuk dengan kodenya ───────
-- Sama persis dengan 0001_init.sql (dicek oleh tests/sql/security.test.ts).
create or replace function public.is_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  has_factor boolean;
begin
  if not exists (select 1 from public.admins where user_id = auth.uid()) then
    return false;
  end if;
  if coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2' then
    return true;
  end if;
  begin
    select exists (select 1 from auth.mfa_factors where user_id = auth.uid() and status = 'verified') into has_factor;
  exception
    when undefined_table or insufficient_privilege then
      has_factor := false; -- daftar 2FA tidak terbaca: tetap seperti sebelum v0.2.15 (Brankas tetap wajib 2FA)
  end;
  return not has_factor;
end;
$$;

-- Untuk halaman Admin → Keamanan: apakah database bisa membaca daftar 2FA (dan jadi ikut menegakkannya).
create or replace function public.admin_mfa_check()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.admins where user_id = auth.uid()) then
    return 'not-admin';
  end if;
  perform 1 from auth.mfa_factors where user_id = auth.uid() limit 1;
  return 'ok';
exception
  when undefined_table or insufficient_privilege then
    return 'no-access';
end;
$$;

-- Brankas: hanya admin, dan hanya dengan sesi yang sudah melewati 2FA (aal2). Tanpa 2FA, Brankas tertutup.
create or replace function public.vault_access()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2' and public.is_admin();
$$;

revoke all on function public.admin_mfa_check(), public.vault_access() from public, anon;
grant execute on function public.admin_mfa_check(), public.vault_access() to authenticated;

-- ── Brankas ────────────────────────────────────────────────────────────
-- Satu baris per admin: garam dan putaran PBKDF2, plus satu teks uji terkunci untuk mengenali
-- kata sandi utama yang salah. `version` naik setiap kata sandi utama diganti.
create table if not exists public.vault_meta (
  owner uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  salt text not null check (salt ~ '^[A-Za-z0-9+/]{22}==$'),
  iterations integer not null check (iterations between 100000 and 5000000),
  check_iv text not null check (check_iv ~ '^[A-Za-z0-9+/]{16}$'),
  check_data text not null check (check_data ~ '^[A-Za-z0-9+/]+={0,2}$' and char_length(check_data) between 24 and 400),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Satu baris per entri. Judul, username, password, URL, dan catatan semuanya ada di dalam `data` yang
-- terkunci; database hanya tahu jumlah entri dan kapan diubah.
create table if not exists public.vault_items (
  id uuid primary key,
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  iv text not null check (iv ~ '^[A-Za-z0-9+/]{16}$'),
  data text not null check (data ~ '^[A-Za-z0-9+/]+={0,2}$' and char_length(data) between 24 and 120000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists vault_items_owner on public.vault_items (owner);

alter table public.vault_meta enable row level security;
alter table public.vault_items enable row level security;
revoke all on public.vault_meta, public.vault_items from anon, authenticated;
grant select, insert, update, delete on public.vault_meta, public.vault_items to authenticated;

drop policy if exists "brankas: pemilik dengan 2FA" on public.vault_meta;
create policy "brankas: pemilik dengan 2FA" on public.vault_meta for all to authenticated
  using (owner = (select auth.uid()) and (select public.vault_access()))
  with check (owner = (select auth.uid()) and (select public.vault_access()));

drop policy if exists "brankas: pemilik dengan 2FA" on public.vault_items;
create policy "brankas: pemilik dengan 2FA" on public.vault_items for all to authenticated
  using (owner = (select auth.uid()) and (select public.vault_access()))
  with check (owner = (select auth.uid()) and (select public.vault_access()));

-- Membuat brankas baru, atau memulihkannya dari file cadangan (isi tetap terkunci). Sekaligus, atau tidak sama sekali.
create or replace function public.vault_import(p_meta jsonb, p_items jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  n integer;
begin
  if not public.vault_access() then
    raise exception 'Brankas hanya untuk admin yang masuk dengan 2FA' using errcode = '42501';
  end if;
  if exists (select 1 from public.vault_meta where owner = auth.uid()) then
    raise exception 'Brankas sudah ada' using errcode = '23505';
  end if;
  if jsonb_typeof(coalesce(p_items, '[]'::jsonb)) <> 'array' then
    raise exception 'Isi brankas tidak valid' using errcode = '22023';
  end if;
  insert into public.vault_meta (owner, salt, iterations, check_iv, check_data, version)
  values (auth.uid(), p_meta ->> 'salt', (p_meta ->> 'iterations')::integer, p_meta ->> 'check_iv', p_meta ->> 'check_data', 1);
  insert into public.vault_items (id, owner, iv, data)
  select x.id, auth.uid(), x.iv, x.data
  from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as x (id uuid, iv text, data text);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Ganti kata sandi utama: garam baru dan SEMUA entri yang dikunci ulang di browser disimpan sekaligus.
-- Ditolak (dan tidak ada yang berubah) bila ada entri yang ditambah/dihapus dari tab lain sementara itu.
create or replace function public.vault_rekey(p_meta jsonb, p_items jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  n_have integer;
  n_done integer;
begin
  if not public.vault_access() then
    raise exception 'Brankas hanya untuk admin yang masuk dengan 2FA' using errcode = '42501';
  end if;
  -- Lock the vault row first: a save from another tab waits, then sees the new version and is refused.
  perform 1 from public.vault_meta where owner = auth.uid() and version = (p_meta ->> 'version')::integer for update;
  if not found then
    raise exception 'Kata sandi utama sudah diganti dari tab lain. Muat ulang halaman, lalu coba lagi.' using errcode = '40001';
  end if;
  select count(*) into n_have from public.vault_items where owner = auth.uid();
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) <> n_have then
    raise exception 'Isi brankas berubah dari tab lain. Muat ulang halaman, lalu coba lagi.' using errcode = '40001';
  end if;
  update public.vault_meta
     set salt = p_meta ->> 'salt',
         iterations = (p_meta ->> 'iterations')::integer,
         check_iv = p_meta ->> 'check_iv',
         check_data = p_meta ->> 'check_data',
         version = version + 1,
         updated_at = now()
   where owner = auth.uid();
  update public.vault_items v
     set iv = x.iv, data = x.data, updated_at = now()
    from jsonb_to_recordset(p_items) as x (id uuid, iv text, data text)
   where v.id = x.id and v.owner = auth.uid();
  get diagnostics n_done = row_count;
  if n_done <> n_have then
    raise exception 'Isi brankas berubah dari tab lain. Muat ulang halaman, lalu coba lagi.' using errcode = '40001';
  end if;
  return n_done;
end;
$$;

-- Simpan satu entri, hanya bila kata sandi utama di tab ini masih yang berlaku (versinya sama). Entri
-- yang dikunci dengan kata sandi lama dari tab lain ditolak, bukan disimpan dalam keadaan tak terbuka.
create or replace function public.vault_save(p_row jsonb, p_version integer)
returns timestamptz
language plpgsql
security invoker
set search_path = public
as $$
declare
  at timestamptz := now();
begin
  if not public.vault_access() then
    raise exception 'Brankas hanya untuk admin yang masuk dengan 2FA' using errcode = '42501';
  end if;
  perform 1 from public.vault_meta where owner = auth.uid() and version = p_version for update;
  if not found then
    raise exception 'Kata sandi utama sudah diganti dari tab lain. Muat ulang halaman, lalu coba lagi.' using errcode = '40001';
  end if;
  insert into public.vault_items (id, owner, iv, data, created_at, updated_at)
  values ((p_row ->> 'id')::uuid, auth.uid(), p_row ->> 'iv', p_row ->> 'data', at, at)
  on conflict (id) do update set iv = excluded.iv, data = excluded.data, updated_at = at;
  return at;
end;
$$;

-- Lupa kata sandi utama: hapus brankas beserta isinya, lalu mulai dari awal.
create or replace function public.vault_reset()
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if not public.vault_access() then
    raise exception 'Brankas hanya untuk admin yang masuk dengan 2FA' using errcode = '42501';
  end if;
  delete from public.vault_items where owner = auth.uid();
  delete from public.vault_meta where owner = auth.uid();
end;
$$;

revoke all on function public.vault_import(jsonb, jsonb), public.vault_rekey(jsonb, jsonb), public.vault_save(jsonb, integer), public.vault_reset() from public, anon;
grant execute on function public.vault_import(jsonb, jsonb), public.vault_rekey(jsonb, jsonb), public.vault_save(jsonb, integer), public.vault_reset() to authenticated;
