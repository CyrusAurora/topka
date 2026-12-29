-- One WeChat mini-program identity per account: enforce at the database level so concurrent
-- bind-code redemptions can never attach two OpenIDs to the same account.
-- For existing duplicates, keep the earliest binding (ties: smallest subject) and move the others
-- to user_identities_archive without losing their data. Pending reminders for archived identities
-- are cancelled, with their original rows saved alongside the archived binding.
-- Accounts with duplicates are signed out so an archived identity cannot keep using an old session.
-- This file was corrected after landing because a later migration cannot run if this one fails.
-- Databases that applied the original 0071 skip it; 0072 gives them the same archive table.

LOCK TABLE user_identities, wechat_reminder_grants IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS user_identities_archive (
  id                  bigserial PRIMARY KEY,
  provider            text NOT NULL,
  subject             text NOT NULL,
  user_id             text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at          timestamptz NOT NULL,
  kept_subject        text NOT NULL,
  archived_at         timestamptz NOT NULL DEFAULT now(),
  cancelled_reminders jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS user_identities_archive_user ON user_identities_archive (user_id);

WITH kept AS (
  SELECT DISTINCT ON (provider, user_id) provider, user_id, subject
  FROM user_identities
  ORDER BY provider, user_id, created_at, subject
)
INSERT INTO user_identities_archive (provider, subject, user_id, created_at, kept_subject, cancelled_reminders)
SELECT i.provider, i.subject, i.user_id, i.created_at, k.subject,
       COALESCE((
         SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id)
         FROM wechat_reminder_grants g
         WHERE i.provider = 'wechat_mp' AND g.user_id = i.user_id AND g.openid = i.subject AND g.sent_at IS NULL
       ), '[]'::jsonb)
FROM user_identities i
JOIN kept k ON k.provider = i.provider AND k.user_id = i.user_id
WHERE i.subject <> k.subject;

UPDATE wechat_reminder_grants g
SET sent_at = now(), result = 'cancelled_duplicate_binding'
FROM user_identities_archive a
WHERE a.provider = 'wechat_mp' AND g.user_id = a.user_id AND g.openid = a.subject AND g.sent_at IS NULL;

DELETE FROM user_identities i
USING user_identities_archive a
WHERE i.provider = a.provider AND i.subject = a.subject AND i.user_id = a.user_id;

DELETE FROM sessions
WHERE user_id IN (SELECT user_id FROM user_identities_archive);

CREATE UNIQUE INDEX user_identities_provider_user ON user_identities (provider, user_id);
