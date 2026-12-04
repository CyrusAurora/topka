import assert from "node:assert/strict";
import { test } from "node:test";
import { securityHeaders } from "../security-headers.ts";

test("every web response gets the frame, CSP, type, referrer and permissions headers", () => {
  const headers = securityHeaders({});
  assert.equal(headers["X-Frame-Options"], "DENY");
  assert.equal(headers["Content-Security-Policy"], "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.equal(headers["Referrer-Policy"], "strict-origin-when-cross-origin");
  assert.equal(headers["Permissions-Policy"], "camera=(), microphone=(), geolocation=()");
  assert.equal(headers["Strict-Transport-Security"], undefined, "no HSTS on a local http address");
});

test("HSTS is sent only when the public address is https", () => {
  assert.equal(securityHeaders({ SITE_URL: "https://radar.example.com" })["Strict-Transport-Security"], "max-age=31536000");
  assert.equal(securityHeaders({ SITE_DOMAIN: "radar.example.com" })["Strict-Transport-Security"], "max-age=31536000");
  assert.equal(securityHeaders({ SITE_URL: "http://127.0.0.1:3300" })["Strict-Transport-Security"], undefined);
});
