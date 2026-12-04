-- Link, signup and reminder tables for an external client are not used by the published product;
-- drop them.
DROP TABLE IF EXISTS mp_reminders;
DROP TABLE IF EXISTS mp_signups;
DROP TABLE IF EXISTS mp_identities;
DROP TABLE IF EXISTS mp_bind_codes;
