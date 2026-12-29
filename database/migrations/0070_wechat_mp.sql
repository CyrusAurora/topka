-- WeChat mini-program login: an OpenID is bound to one account; one-time bind codes link a WeChat
-- user to an existing account; morning reminders record the subscribe-message grants a user gave.
CREATE TABLE user_identities (
  provider    text NOT NULL CHECK (provider IN ('wechat_mp')),
  subject     text NOT NULL,
  user_id     text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject)
);
CREATE INDEX user_identities_user ON user_identities (user_id);

CREATE TABLE wechat_bind_codes (
  code_hash   text PRIMARY KEY, -- SHA-256 of the 8-character code; the code itself is never stored.
  user_id     text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

-- One row per subscribe-message grant: WeChat lets a mini-program send one message per accepted
-- subscription. sent_at is set when the grant is used.
CREATE TABLE wechat_reminder_grants (
  id          bigserial PRIMARY KEY,
  user_id     text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  openid      text NOT NULL,
  template_id text NOT NULL,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  result      text
);
CREATE INDEX wechat_reminder_grants_pending ON wechat_reminder_grants (user_id) WHERE sent_at IS NULL;
