/* Content-Security-Policy for /admin: only scripts that Next.js itself marks with this request's nonce
   may run. Even if some text in the admin were turned into a script, the browser refuses to run it, and
   it could not send anything (e.g. a Brankas master password) anywhere but this site and Supabase. */
export function adminCsp(nonce: string, opts: { https: boolean; dev: boolean; supabaseUrl?: string }): string {
  let supabase = "";
  try { supabase = opts.supabaseUrl ? new URL(opts.supabaseUrl).origin : ""; } catch { /* not a URL: leave it out */ }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "font-src 'self' data:",
    `connect-src 'self'${supabase ? ` ${supabase}` : ""}${opts.dev ? " ws: wss:" : ""}`,
    "frame-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(opts.https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
