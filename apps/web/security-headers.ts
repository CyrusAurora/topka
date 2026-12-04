// Headers every web response carries: the SSR page, a static asset and the api proxy. Later handlers
// (the image proxy's own CSP, a route's headers) may override them.
import { siteAddress } from "@topka/contracts/address";
import { SITE } from "@topka/industry/site";

const CSP = "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";

export function securityHeaders(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
  if (siteAddress(env, SITE.defaultUrl).startsWith("https://")) headers["Strict-Transport-Security"] = "max-age=31536000";
  return headers;
}
