import "server-only";
import { backend } from "@/lib/env";
import { LocalVault, SupabaseVault, VaultError, type VaultStore } from "./store";

/** The Brankas store for this request, with the signed-in admin's own session (Supabase) or the local file. */
export async function vaultStore(): Promise<VaultStore> {
  const b = backend();
  if (b === "local") return new LocalVault();
  if (b !== "supabase") throw new VaultError("error", "Database belum terhubung.");
  const { createServerSupabase } = await import("@/lib/supabase/server");
  return new SupabaseVault(await createServerSupabase());
}
