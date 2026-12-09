DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'other',
  owner TEXT NOT NULL DEFAULT 'joint',
  start_date TEXT NOT NULL,
  deadline TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE phases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  owner TEXT NOT NULL DEFAULT 'joint',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  work_amount REAL,
  unit TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  project_id INTEGER,
  phase_id INTEGER,
  progress_after INTEGER,
  created_at INTEGER NOT NULL
);
