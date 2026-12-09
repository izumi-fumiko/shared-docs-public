ALTER TABLE projects ADD COLUMN venue TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE ideas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other',
  owner TEXT NOT NULL DEFAULT 'joint',
  memo TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
