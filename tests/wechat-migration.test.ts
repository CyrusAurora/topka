// Migration tracking is by file name only. 0071 resolves legacy duplicate WeChat bindings without
// losing data; 0072 brings databases that ran the original 0071 to the same schema.
import { tag } from "./setup.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import type postgres from "postgres";
import { pathToFileURL } from "node:url";
import { closeDb, sql } from "@topka/backend/db";

const run = promisify(execFile);
const require = createRequire(new URL("../packages/backend/package.json", import.meta.url));
const pg = ((await import(pathToFileURL(require.resolve("postgres")).href)) as { default: typeof postgres }).default;
const dbName = "topka_mig_" + tag().toLowerCase() + "_test";
const dbUrl = new URL(process.env.DATABASE_URL!);
dbUrl.pathname = "/" + dbName;
let db: postgres.Sql;
let created = false;

const M71 = "0071_wechat_mp_unique_user.sql";
const M72 = "0072_wechat_mp_archived_identities.sql";

const migrate = async () => {
  const out = await run(process.execPath, ["scripts/migrate.ts"], {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, DATABASE_URL: dbUrl.href },
    maxBuffer: 4 * 1024 * 1024,
  });
  return out;
};

before(async () => {
  await sql.unsafe('CREATE DATABASE "' + dbName + '"');
  created = true;
  db = pg(dbUrl.href, { max: 1, onnotice: () => {} });
});

after(async () => {
  if (db) await db.end();
  if (created) await sql.unsafe('DROP DATABASE IF EXISTS "' + dbName + '" WITH (FORCE)');
  await closeDb();
});

async function restorePre71(): Promise<void> {
  await db.unsafe(
    "DELETE FROM users; DROP TABLE user_identities_archive; DROP INDEX user_identities_provider_user;" +
    "DELETE FROM schema_migrations WHERE name IN ('" + M71 + "', '" + M72 + "');"
  );
}

async function user(id: string): Promise<void> {
  await db`INSERT INTO users (id, email, password_hash, locale) VALUES (${id}, ${id + "@example.com"}, '!', 'zh-CN')`;
}

const plain = (rows: unknown): unknown => JSON.parse(JSON.stringify(rows));

test("fresh database: 0071 and 0072 create the unique index and an empty archive", async () => {
  await migrate();
  const applied = await db<{ name: string }[]>`SELECT name FROM schema_migrations WHERE name IN (${M71}, ${M72}) ORDER BY name`;
  assert.deepEqual(applied.map((r) => r.name), [M71, M72]);
  assert.equal((await db`SELECT 1 FROM user_identities_archive`).length, 0);
  const [idx] = await db<{ indexdef: string }[]>`SELECT indexdef FROM pg_indexes WHERE indexname = 'user_identities_provider_user'`;
  assert.match(idx!.indexdef, /CREATE UNIQUE INDEX/);
  assert.match((await migrate()).stdout, /database is up to date/);
});

test("upgrade to 0071 keeps the earliest binding and archives duplicates and their pending reminders", async () => {
  await restorePre71();
  for (const id of ["dup", "tie", "single", "none"]) await user(id);
  // Insert the later binding first so insertion order cannot decide which one is kept.
  await db`INSERT INTO user_identities (provider, subject, user_id, created_at) VALUES
    ('wechat_mp', 'dup-later', 'dup', '2026-01-02T00:00:00Z'),
    ('wechat_mp', 'dup-first', 'dup', '2026-01-01T00:00:00Z'),
    ('wechat_mp', 'dup-third', 'dup', '2026-01-03T00:00:00Z'),
    ('wechat_mp', 'tie-b', 'tie', '2026-01-01T00:00:00Z'),
    ('wechat_mp', 'tie-a', 'tie', '2026-01-01T00:00:00Z'),
    ('wechat_mp', 'single-one', 'single', '2026-01-01T00:00:00Z')`;
  await db`INSERT INTO wechat_reminder_grants (user_id, openid, template_id, sent_at, result) VALUES
    ('dup', 'dup-later', 'tmpl', NULL, NULL),
    ('dup', 'dup-later', 'tmpl', '2026-01-04T00:00:00Z', 'sent'),
    ('dup', 'dup-first', 'tmpl', NULL, NULL),
    ('single', 'single-one', 'tmpl', NULL, NULL)`;
  const initial = plain(await db`SELECT provider, subject, user_id, created_at FROM user_identities ORDER BY subject`) as unknown[];
  const [pendingLater] = await db`SELECT * FROM wechat_reminder_grants WHERE user_id = 'dup' AND openid = 'dup-later' AND sent_at IS NULL`;

  await db`INSERT INTO sessions (id, user_id, expires_at) VALUES
    ('session-dup', 'dup', now() + interval '1 day'),
    ('session-single', 'single', now() + interval '1 day')`;

  const out = await migrate();
  assert.match(out.stdout, /applied 0071_wechat_mp_unique_user.sql/);
  assert.match(out.stderr, /archived 3 duplicate WeChat binding/);
  assert.doesNotMatch(out.stderr, /dup-later|dup-third|tie-b/);

  const active = await db<{ subject: string }[]>`SELECT subject FROM user_identities ORDER BY subject`;
  assert.deepEqual(active.map((r) => r.subject), ["dup-first", "single-one", "tie-a"]);
  const archived = await db<{ subject: string; kept_subject: string; cancelled_reminders: Record<string, unknown>[] }[]>`
    SELECT subject, kept_subject, cancelled_reminders FROM user_identities_archive ORDER BY subject`;
  assert.deepEqual(archived.map((r) => [r.subject, r.kept_subject]), [
    ["dup-later", "dup-first"], ["dup-third", "dup-first"], ["tie-b", "tie-a"],
  ]);
  assert.equal(archived[0]!.cancelled_reminders.length, 1);
  assert.equal(archived[0]!.cancelled_reminders[0]!.id, Number(pendingLater!.id));
  assert.equal(archived[0]!.cancelled_reminders[0]!.sent_at, null);
  const combined = plain(await db`
    SELECT provider, subject, user_id, created_at FROM user_identities
    UNION ALL SELECT provider, subject, user_id, created_at FROM user_identities_archive
    ORDER BY subject`);
  assert.deepEqual(combined, initial, "every original binding is still stored");

  const grants = await db<{ openid: string; pending: boolean; result: string | null }[]>`
    SELECT openid, sent_at IS NULL AS pending, result FROM wechat_reminder_grants ORDER BY id`;
  assert.deepEqual(plain(grants), [
    { openid: "dup-later", pending: false, result: "cancelled_duplicate_binding" },
    { openid: "dup-later", pending: false, result: "sent" },
    { openid: "dup-first", pending: true, result: null },
    { openid: "single-one", pending: true, result: null },
  ]);
  assert.equal((await db`SELECT 1 FROM users`).length, 4);
  assert.deepEqual((await db<{ id: string }[]>`SELECT id FROM sessions ORDER BY id`).map((r) => r.id), ["session-single"]);

  await assert.rejects(
    db`INSERT INTO user_identities (provider, subject, user_id) VALUES ('wechat_mp', 'another', 'dup')`,
    (e: { code?: string }) => e.code === "23505",
  );
  assert.match((await migrate()).stdout, /database is up to date/);
  assert.equal((await db`SELECT 1 FROM user_identities_archive`).length, 3);

  await db`DELETE FROM users WHERE id = 'dup'`;
  assert.deepEqual((await db<{ subject: string }[]>`SELECT subject FROM user_identities_archive`).map((r) => r.subject), ["tie-b"],
    "deleting a user also deletes that user's archived bindings");
});

test("a database that ran the original 0071 skips 0071 and gets the archive from 0072", async () => {
  await restorePre71();
  await user("existing");
  await db`INSERT INTO user_identities (provider, subject, user_id) VALUES ('wechat_mp', 'existing-one', 'existing')`;
  // The original 0071, as applied before this correction.
  await db.begin(async (tx) => {
    await tx.unsafe("CREATE UNIQUE INDEX user_identities_provider_user ON user_identities (provider, user_id)");
    await tx`INSERT INTO schema_migrations (name) VALUES (${M71})`;
  });

  const out = await migrate();
  assert.doesNotMatch(out.stdout, /applied 0071_wechat_mp_unique_user.sql/);
  assert.match(out.stdout, /applied 0072_wechat_mp_archived_identities.sql/);
  assert.doesNotMatch(out.stderr, /archived/);
  assert.deepEqual((await db<{ subject: string }[]>`SELECT subject FROM user_identities`).map((r) => r.subject), ["existing-one"]);

  const columns = `SELECT column_name, data_type, is_nullable, column_default
    FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'user_identities_archive'
    ORDER BY ordinal_position`;
  const upgraded = plain(await db.unsafe(columns));
  assert.ok((upgraded as unknown[]).length > 0);
  assert.deepEqual(upgraded, plain(await sql.unsafe(columns)), "same archive schema as a fresh database");
});
