-- Source kinds come from plugins (the built-in ones and any added through TOPKA_PLUGINS), so the
-- database no longer lists them. A kind is still a short lower-case name; a source whose kind no
-- loaded plugin reads fails its runs, with the reason.
ALTER TABLE sources DROP CONSTRAINT IF EXISTS sources_kind_check;
ALTER TABLE sources ADD CONSTRAINT sources_kind_check CHECK (kind ~ '^[a-z][a-z0-9_-]{0,62}$');
