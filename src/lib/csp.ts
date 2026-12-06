/**
 * Content-Security-Policy for every page. Scripts need this request's nonce
 * (Next.js adds it to its own scripts and to next/script, e.g. Turnstile);
 * 'strict-dynamic' lets those nonced scripts load what they need. The only
 * third party is Cloudflare Turnstile (script + its iframe). Inline style
 * attributes are allowed because React `style={{…}}` (seat dots) needs them.
 */
export function contentSecurityPolicy(nonce: string, dev = false, https = !dev): string {
  const turnstile = "https://challenges.cloudflare.com";
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", turnstile, ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...(dev ? ["ws:"] : [])],
    "frame-src": [turnstile],
    "frame-ancestors": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "object-src": ["'none'"],
  };
  const policy = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`);
  // Only over https: on plain-http localhost it would turn redirects into https://localhost.
  if (https) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

export type CspMode = "enforce" | "report-only" | "off";

/**
 * `CSP_MODE` env (read per request, no rebuild needed): "enforce" (default),
 * "report-only" (browser only logs violations) or "off" — an escape hatch if
 * the policy ever blocks something in production.
 */
export function cspMode(value: string | undefined): CspMode {
  return value === "off" || value === "report-only" ? value : "enforce";
}

/** A fresh random nonce (base64 of 16 random bytes) for one response. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
