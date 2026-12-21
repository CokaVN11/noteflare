-- End-to-end encryption is gone: the server stores note content as plain text so
-- it can search and read it. Notes used to be one opaque ciphertext per row, and
-- ciphertext cannot be converted without the user's key, so this migration
-- DROPS the old tables and every note and vault in them. Only run it on data
-- you can throw away.
--
-- Dropped with the vault, because they only existed to unlock or share the
-- encrypted data: vaults (0001), passkeys (0004, WebAuthn PRF unlock) and shares
-- (0005, links whose key lived in the URL fragment).
--
-- Untouched: api_tokens (0002), settings (0003) and push_subscriptions (0006).
-- api_tokens had a comment saying a token never reaches note content; that no
-- longer holds: a token can now read and write plain notes. The reminders rows
-- (0006) pointed at notes that are gone, so they are emptied; each device sends
-- its reminders again the next time the app opens.
-- Attachments live in R2 as plain objects, so they need no table here.
DROP TABLE IF EXISTS vaults;
DROP TABLE IF EXISTS passkeys;
DROP TABLE IF EXISTS shares;
DROP TABLE IF EXISTS notes;
DELETE FROM reminders;

CREATE TABLE notes (
  id          TEXT NOT NULL,               -- UUID generated on the client
  user_id     TEXT NOT NULL,               -- email from Cloudflare Access
  title       TEXT NOT NULL DEFAULT '',
  body        TEXT NOT NULL DEFAULT '',    -- Markdown
  color       TEXT NOT NULL DEFAULT 'default',
  labels      TEXT NOT NULL DEFAULT '[]',  -- JSON array of strings
  pinned      INTEGER NOT NULL DEFAULT 0,
  archived    INTEGER NOT NULL DEFAULT 0,
  trashed_at  INTEGER,                     -- epoch ms, NULL = not in trash
  position    REAL NOT NULL DEFAULT 0,
  reminder    INTEGER,                     -- epoch ms, NULL = no reminder
  imported_created_at INTEGER,             -- original dates of a note imported from another app
  imported_updated_at INTEGER,
  extra       TEXT,                        -- JSON object: fields a newer app wrote, kept so saving doesn't delete them
  version     INTEGER NOT NULL DEFAULT 1,  -- optimistic concurrency
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE INDEX idx_notes_user_updated ON notes (user_id, updated_at);
CREATE INDEX idx_notes_trashed ON notes (trashed_at) WHERE trashed_at IS NOT NULL;
