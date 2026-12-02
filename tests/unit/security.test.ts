import { describe, expect, it, vi } from "vitest";
import { adminCsp } from "@/lib/admin/csp";
import { safeHref } from "@/lib/vault/crypto";

vi.mock("server-only", () => ({}));

describe("2FA: what a signed-in admin's session needs", () => {
  it("asks for the code only when an authenticator is set up and the session has not used it", async () => {
    const { mfaState } = await import("@/lib/admin/auth");
    expect(mfaState(undefined, null)).toEqual({ mfa: "off", needsCode: false });
    expect(mfaState([{ status: "unverified" }], "aal1")).toEqual({ mfa: "off", needsCode: false });
    expect(mfaState([{ status: "verified" }], "aal1")).toEqual({ mfa: "on", needsCode: true });
    expect(mfaState([{ status: "verified" }], null)).toEqual({ mfa: "on", needsCode: true });
    expect(mfaState([{ status: "unverified" }, { status: "verified" }], "aal2")).toEqual({ mfa: "on", needsCode: false });
  });

  it("only returns to admin pages after the code, never to another site or back to the login", async () => {
    const { safeAdminPath } = await import("@/lib/admin/auth");
    expect(safeAdminPath("/admin/brankas")).toBe("/admin/brankas");
    expect(safeAdminPath("/admin/projects/1?tab=2")).toBe("/admin/projects/1?tab=2");
    for (const bad of ["https://evil.test/admin", "//evil.test", "/admin/login/2fa", "/admin/login", "", undefined, 5]) expect(safeAdminPath(bad)).toBe("/admin");
  });
});

describe("admin Content-Security-Policy", () => {
  const csp = adminCsp("bm9uY2U=", { https: true, dev: false, supabaseUrl: "https://abcd.supabase.co/" });
  const dir = (name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

  it("runs only scripts with this request's nonce", () => {
    expect(dir("script-src")).toBe("script-src 'self' 'nonce-bm9uY2U=' 'strict-dynamic'");
    expect(dir("script-src")).not.toContain("unsafe-inline");
    expect(dir("object-src")).toBe("object-src 'none'");
    expect(dir("base-uri")).toBe("base-uri 'none'");
  });

  it("lets the page talk only to this site and Supabase, and never be framed", () => {
    expect(dir("connect-src")).toBe("connect-src 'self' https://abcd.supabase.co");
    expect(dir("form-action")).toBe("form-action 'self'");
    expect(dir("frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("allows what the dev server needs only in development, and http on localhost", () => {
    const dev = adminCsp("x", { https: false, dev: true });
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).not.toContain("upgrade-insecure-requests");
    expect(adminCsp("x", { https: false, dev: false, supabaseUrl: "bukan url" })).toContain("connect-src 'self'; ");
  });
});

describe("Brankas links", () => {
  it("opens only web addresses", () => {
    expect(safeHref("https://panel.klien.test/login")).toBe("https://panel.klien.test/login");
    expect(safeHref("panel.klien.test")).toBe("https://panel.klien.test/");
    expect(safeHref("http://192.168.1.1")).toBe("http://192.168.1.1/");
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "vbscript:x", "", "  "]) expect(safeHref(bad)).toBeNull();
  });
});
