ALTER TABLE projects ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
--> statement-breakpoint
CREATE TABLE phases_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  owner TEXT NOT NULL DEFAULT 'joint',
  start_date TEXT,
  end_date TEXT,
  progress INTEGER NOT NULL DEFAULT 0,
  work_amount REAL,
  unit TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'not_started',
  completed_at TEXT,
  depends_on_phase_id INTEGER
);
--> statement-breakpoint
INSERT INTO phases_new (id, project_id, name, owner, start_date, end_date, progress, work_amount, unit, sort_order, note, status, completed_at, depends_on_phase_id)
SELECT id, project_id, name, owner, start_date, end_date, progress, work_amount, unit, sort_order, note,
  CASE WHEN progress >= 100 THEN 'done' ELSE 'not_started' END,
  NULL,
  NULL
FROM phases;
--> statement-breakpoint
DROP TABLE phases;
--> statement-breakpoint
ALTER TABLE phases_new RENAME TO phases;
--> statement-breakpoint
UPDATE phases SET sort_order = (
  SELECT COUNT(*) FROM phases AS p2
  WHERE p2.project_id = phases.project_id
    AND (p2.sort_order < phases.sort_order OR (p2.sort_order = phases.sort_order AND p2.id < phases.id))
);
