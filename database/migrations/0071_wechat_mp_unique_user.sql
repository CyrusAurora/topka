-- One WeChat mini-program identity per account: enforce at the database level so concurrent
-- bind-code redemptions can never attach two OpenIDs to the same account.
CREATE UNIQUE INDEX user_identities_provider_user ON user_identities (provider, user_id);
