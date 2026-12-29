-- Ensure the archive exists on databases that applied the original 0071 (which did not create it).
-- Databases that applied the corrected 0071 already have this table; this leaves its data unchanged.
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
