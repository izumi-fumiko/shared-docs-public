CREATE TABLE projects_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id INTEGER,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other',
  owner TEXT NOT NULL DEFAULT 'joint',
  start_date TEXT NOT NULL,
  deadline TEXT,
  venue TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO projects_new (id, parent_id, title, kind, owner, start_date, deadline, venue, status, note, created_at)
SELECT id, parent_id, title, kind, owner, start_date, deadline, venue, status, note, created_at FROM projects;
--> statement-breakpoint
DROP TABLE projects;
--> statement-breakpoint
ALTER TABLE projects_new RENAME TO projects;
