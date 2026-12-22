CREATE TABLE notes (
  owner_id TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  board TEXT NOT NULL,
  attachment_key TEXT,
  attachment_name TEXT,
  attachment_type TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, id)
);
--> statement-breakpoint
CREATE INDEX notes_by_owner_updated ON notes (owner_id, updated_at DESC);
