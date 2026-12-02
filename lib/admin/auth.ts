import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { backend } from "@/lib/env";
import { LOCAL_COOKIE, verifyLocalSession } from "./local-session";

/** mfa: "on" = an authenticator app is set up, "off" = not yet, "local" = local mode (no 2FA there).
 *  needsCode: 2FA is on but this session has not typed the code yet (aal1). */
export type Admin = { email: string; mfa: "on" | "off" | "local"; needsCode: boolean };

/** What to do with a signed-in admin's session, from the user's factors and the session's level. */
export function mfaState(factors: { status: string }[] | undefined, aal: unknown): Pick<Admin, "mfa" | "needsCode"> {
  const on = (factors ?? []).some((f) => f.status === "verified");
  return { mfa: on ? "on" : "off", needsCode: on && aal !== "aal2" };
}

/** The signed-in admin, or null. Checked again on every admin page and every save. */
export async function getAdmin(): Promise<Admin | null> {
  const b = backend();
  if (b === "local") {
    const jar = await cookies();
    return verifyLocalSession(jar.get(LOCAL_COOKIE)?.value) ? { email: "admin (mode lokal)", mfa: "local", needsCode: false } : null;
  }
  if (b !== "supabase") return null;
  const { createServerSupabase } = await import("@/lib/supabase/server");
  const db = await createServerSupabase();
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) return null;
  const row = await db.from("admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (row.error || !row.data) return null;
  let aal: unknown = null;
  if ((data.user.factors ?? []).some((f) => f.status === "verified")) {
    const claims = await db.auth.getClaims();
    aal = claims.data?.claims?.aal ?? null;
  }
  return { email: data.user.email ?? "admin", ...mfaState(data.user.factors, aal) };
}

/** Where to come back to after the 2FA code: the admin page being opened (set by proxy.ts). */
export async function adminPath(): Promise<string> {
  const p = (await headers()).get("x-admin-path") ?? "/admin";
  return safeAdminPath(p);
}

export function safeAdminPath(v: unknown): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/admin") && !s.startsWith("//") && !s.startsWith("/admin/login") ? s : "/admin";
}

export async function requireAdmin(): Promise<Admin> {
  const admin = await getAdmin();
  if (!admin) redirect("/admin/login");
  if (admin.needsCode) redirect(`/admin/login/2fa?next=${encodeURIComponent(await adminPath())}`);
  return admin;
}
