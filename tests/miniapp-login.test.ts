// Regression (issue 2): miniapp pages must not stay on a 401 error screen after first login.
// Verifies both session bootstrap (H5 probes /api/auth/me once before settling) and that every
// reader page reloads automatically when session.kind transitions to "signed_in".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..", "apps", "miniapp", "src");

test("H5 bootstrap probes api.me() so signed-out state is settled before pages fetch", () => {
  const src = readFileSync(join(root, "lib", "session.ts"), "utf8");
  assert.match(src, /await api\.me\(\)/, "bootstrap must probe api.me() on H5 when no stored token exists");
  assert.match(src, /export function sessionNow\(\)/, "sessionNow() must be exported for useDidShow guards");
});

for (const page of ["today", "archive", "issue", "chat"]) {
  test("miniapp " + page + " page reloads automatically on transition to signed_in and skips fetch while signed_out", () => {
    const src = readFileSync(join(root, "pages", page, "index.tsx"), "utf8");
    assert.match(
      src,
      /useEffect\(\(\) => \{\s*if \(session\.kind === "signed_in"\) void load\(\);\s*\}, \[session\.kind, load\]\)/,
      page + " must trigger load() when session.kind transitions to signed_in",
    );
    assert.match(
      src,
      /useDidShow\(\(\) => \{\s*if \(sessionNow\(\)\.kind === "signed_in"\) void load\(\);\s*\}\)/,
      page + " useDidShow must not fire unauthenticated fetches while signed_out",
    );
  });
}
