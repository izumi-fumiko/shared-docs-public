import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  parentId: integer("parent_id"),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["manga", "novel", "game", "other"] })
    .notNull()
    .default("other"),
  owner: text("owner", { enum: ["izumi", "oshida", "joint"] })
    .notNull()
    .default("joint"),
  startDate: text("start_date").notNull(),
  deadline: text("deadline").notNull(),
  venue: text("venue").notNull().default(""),
  status: text("status", { enum: ["active", "done", "submitted"] })
    .notNull()
    .default("active"),
  note: text("note").notNull().default(""),
  /** Server-recorded update time (ISO timestamp); null for rows that
   *  predate this column and have not been touched since. */
  updatedAt: text("updated_at"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const phases = sqliteTable("phases", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull(),
  name: text("name").notNull(),
  owner: text("owner", { enum: ["izumi", "oshida", "joint"] })
    .notNull()
    .default("joint"),
  startDate: text("start_date"),
  endDate: text("end_date"),
  progress: integer("progress").notNull().default(0),
  workAmount: real("work_amount"),
  unit: text("unit").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
  note: text("note").notNull().default(""),
  status: text("status", {
    enum: ["not_started", "in_progress", "done", "on_hold"],
  })
    .notNull()
    .default("not_started"),
  completedAt: text("completed_at"),
  dependsOnPhaseId: integer("depends_on_phase_id"),
  /** Server-recorded update time (ISO timestamp); null for rows that
   *  predate this column and have not been touched since. */
  updatedAt: text("updated_at"),
});

export const ideas = sqliteTable("ideas", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  kind: text("kind", { enum: ["manga", "novel", "game", "other"] })
    .notNull()
    .default("other"),
  owner: text("owner", { enum: ["izumi", "oshida", "joint"] })
    .notNull()
    .default("joint"),
  memo: text("memo").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const reports = sqliteTable("reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  text: text("text").notNull(),
  projectId: integer("project_id"),
  phaseId: integer("phase_id"),
  progressAfter: integer("progress_after"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const dayEvents = sqliteTable("day_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  date: text("date").notNull(),
  kind: text("kind", { enum: ["range", "point", "all_day"] })
    .notNull()
    .default("range"),
  startTime: text("start_time").notNull(),
  endTime: text("end_time"),
  done: integer("done", { mode: "boolean" }).notNull().default(false),
  /** When the entry was marked done (ISO timestamp); null while open. */
  doneAt: text("done_at"),
  /** Priority within the day: 1 is highest, 0 means unset (lowest). */
  priority: integer("priority").notNull().default(0),
  /** Carry-over mark (繰り越しの印): when set and the entry is still not
   *  done after its date has passed, opening 今日の予定 moves it to today
   *  at the same time. All-day entries never carry over. */
  carryOver: integer("carry_over", { mode: "boolean" })
    .notNull()
    .default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Measured production records (実測): how long one draft (稿) actually
 *  took, per person. calendarDays is the calendar days per draft;
 *  idleDays is the days inside that span when nothing was written.
 *  The verdict tab derives each project's ruler (物差し) from these. */
export const measurements = sqliteTable("measurements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull(),
  person: text("person", { enum: ["oshida", "izumi"] }).notNull(),
  label: text("label").notNull(),
  arrivalDate: text("arrival_date").notNull(),
  calendarDays: real("calendar_days").notNull(),
  idleDays: real("idle_days").notNull().default(0),
  basis: text("basis").notNull().default(""),
});

/** Singleton (id = 1) guard state for the measurements list: its
 *  version, the server time of the last replacement, and the SHA-256
 *  hash of the list (rows sorted by id, as JSON). */
export const measurementsMeta = sqliteTable("measurements_meta", {
  id: integer("id").primaryKey(),
  version: integer("version").notNull().default(0),
  updatedAt: text("updated_at"),
  hash: text("hash").notNull().default(""),
});

/** One stored snapshot of the whole measurements list per version, so
 *  any earlier version can be restored (restoremeasurements). */
export const measurementsSnapshots = sqliteTable("measurements_snapshots", {
  version: integer("version").primaryKey(),
  snapshot: text("snapshot").notNull().default("[]"),
  hash: text("hash").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Change history for guarded writes (measurements replacements and
 *  per-row updates, project deletions and restores). beforeSnapshot
 *  keeps the measurements list as it was before the change so the
 *  change can be undone. */
export const changeLog = sqliteTable("change_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  version: integer("version"),
  operation: text("operation").notNull(),
  caller: text("caller").notNull().default(""),
  assignee: text("assignee").notNull().default(""),
  requestId: text("request_id"),
  beforeHash: text("before_hash").notNull().default(""),
  afterHash: text("after_hash").notNull().default(""),
  rowCount: integer("row_count").notNull().default(0),
  beforeSnapshot: text("before_snapshot").notNull().default("[]"),
  afterSnapshot: text("after_snapshot").notNull().default("[]"),
  sourceVersion: integer("source_version"),
  trashId: integer("trash_id"),
  createdAt: text("created_at").notNull(),
});

/** Completed guarded executions, keyed by the caller's requestId, so a
 *  repeated requestId returns the first result instead of applying
 *  the change twice. result holds the JSON response of the first run. */
export const executedRequests = sqliteTable("executed_requests", {
  requestId: text("request_id").primaryKey(),
  operation: text("operation").notNull(),
  result: text("result").notNull().default("{}"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One-time confirmation tokens for project deletion: issued by a
 *  deleteproject call without a token, required (and consumed) by the
 *  confirming call. */
export const confirmTokens = sqliteTable("confirm_tokens", {
  token: text("token").primaryKey(),
  projectId: integer("project_id").notNull(),
  expiresAt: text("expires_at").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Trash (復元用の置き場): full backups of deleted projects — the
 *  project, its phases, sub-projects and their phases, and the related
 *  measurements and reports — stored as one JSON snapshot per entry. */
export const trashEntries = sqliteTable("trash_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull(),
  projectTitle: text("project_title").notNull().default(""),
  caller: text("caller").notNull().default(""),
  assignee: text("assignee").notNull().default(""),
  deletedAt: text("deleted_at").notNull(),
  phaseCount: integer("phase_count").notNull().default(0),
  childCount: integer("child_count").notNull().default(0),
  childPhaseCount: integer("child_phase_count").notNull().default(0),
  measurementCount: integer("measurement_count").notNull().default(0),
  reportCount: integer("report_count").notNull().default(0),
  snapshot: text("snapshot").notNull().default("{}"),
});

/** Unplanned work that interrupted a day's schedule, recorded after the
 *  fact so the reason a day slipped stays on record. */
export const interruptions = sqliteTable("interruptions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  date: text("date").notNull(),
  title: text("title").notNull(),
  minutes: integer("minutes"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
