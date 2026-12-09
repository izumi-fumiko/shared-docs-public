DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE home_payload (
  id INTEGER PRIMARY KEY,
  generated_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE search_import (
  id INTEGER PRIMARY KEY,
  generated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE search_docs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  path TEXT NOT NULL,
  category TEXT NOT NULL,
  state TEXT NOT NULL,
  assignee TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE today_payload (
  id INTEGER PRIMARY KEY,
  fetched_at TEXT NOT NULL,
  today TEXT NOT NULL,
  state TEXT NOT NULL
);
