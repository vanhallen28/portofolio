/* What Supabase Auth adds besides auth.uid(): the whole JWT (auth.jwt()) and the list of 2FA devices
   (auth.mfa_factors). Defined like Supabase does: auth.jwt() reads the claims the API puts on each request,
   and signed-in users cannot read auth.mfa_factors themselves. Appended to each test's own stubs. */
export const AUTH_JWT_MFA = `
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb $$;
  grant execute on function auth.jwt() to anon, authenticated;
  create type auth.factor_status as enum ('unverified', 'verified');
  create table auth.mfa_factors (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users (id) on delete cascade,
    friendly_name text,
    factor_type text not null default 'totp',
    status auth.factor_status not null,
    created_at timestamptz not null default now()
  );
`;
