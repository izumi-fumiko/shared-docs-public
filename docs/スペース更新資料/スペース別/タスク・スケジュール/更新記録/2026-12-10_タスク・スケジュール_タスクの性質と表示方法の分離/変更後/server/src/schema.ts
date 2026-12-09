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
  deadline: text("deadline"),
  venue: text("venue").notNull().default(""),
  status: text("status", { enum: ["active", "done", "submitted"] })
    .notNull()
    .default("active"),
  note: text("note").notNull().default(""),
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
  /** Free-text grouping label; empty means テーマなし. */
  theme: text("theme").notNull().default(""),
  /** Small state: 検討中 / 保留 / 決まった. New ideas start at considering. */
  status: text("status", { enum: ["considering", "on_hold", "decided"] })
    .notNull()
    .default("considering"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  /** Last change to the idea itself or to any of its points, notes
   *  (追記), or links; drives the 更新順 sorting in the ideas tab. */
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Detail points of an idea （論点ごとの点）, same shape as task points. */
export const ideaPoints = sqliteTable("idea_points", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ideaId: integer("idea_id").notNull(),
  title: text("title").notNull(),
  status: text("status").notNull().default(""),
  body: text("body").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** Dated appends （追記） of an idea: stacked oldest-first, never
 *  overwriting the idea's memo. */
export const ideaNotes = sqliteTable("idea_notes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ideaId: integer("idea_id").notNull(),
  text: text("text").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** Tags attached to an idea. The candidate list is fixed in the
 *  client (IDEA_TAG_OPTIONS); the stored value is the tag text itself,
 *  one row per tag, so an idea can carry several tags. */
export const ideaTags = sqliteTable("idea_tags", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ideaId: integer("idea_id").notNull(),
  tag: text("tag").notNull(),
});

/** Links from an idea to another idea, a task, or a project （作品）.
 *  Target titles are resolved at display time, not stored. */
export const ideaLinks = sqliteTable("idea_links", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ideaId: integer("idea_id").notNull(),
  targetType: text("target_type", { enum: ["idea", "task", "project"] })
    .notNull(),
  targetId: integer("target_id").notNull(),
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
  /** The time block (区間) this entry sits inside, when it is a task in
   *  a block rather than a standalone entry. Only point entries can sit
   *  in a block; null means standalone. */
  blockId: integer("block_id"),
  /** The Habitica task (a daily or a todo) this entry is linked to,
   *  1-to-1, for the check sync. Null = not linked yet. */
  habiticaId: text("habitica_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** An approximate time block (区間) of a day: a loose span such as the
 *  morning that opens up (▽) to hold point day-events one by one, each
 *  with its own time and done check, so each task can link 1-to-1 to a
 *  Habitica task. A block has no done state of its own; its tasks do. */
export const dayBlocks = sqliteTable("day_blocks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  date: text("date").notNull(),
  /** Optional label such as 朝 or 夕飯の後; empty renders as the time
   *  range alone. */
  title: text("title").notNull().default(""),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** One Habitica sync run, started by requestHabiticaSync and closed by
 *  applyHabiticaSync when the background task reports back. started_at /
 *  finished_at are epoch milliseconds. */
export const habiticaSyncs = sqliteTable("habitica_syncs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  status: text("status", { enum: ["running", "done", "failed"] })
    .notNull()
    .default("running"),
  message: text("message").notNull().default(""),
  startedAt: integer("started_at").notNull(),
  finishedAt: integer("finished_at"),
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
  /** Server time (epoch ms) of this row's last content change.
   *  Unchanged rows keep their previous value across replace-all
   *  writes; only added / changed rows are re-stamped. Null only for
   *  rows written before this column existed. */
  updatedAt: integer("updated_at"),
});

/** Idempotency keys of the hardened collection writes: one row per
 *  (collection, key) holding the JSON of the result that the first
 *  call with that key returned, so a resend of the same key returns
 *  that result (marked duplicate) without writing again. Only the
 *  latest 100 keys per collection are kept. Currently used by the
 *  measurements writes. */
export const collectionIdempotencyKeys = sqliteTable(
  "collection_idempotency_keys",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    collection: text("collection").notNull(),
    key: text("key").notNull(),
    /** JSON of the first call's result for this key. */
    resultJson: text("result_json").notNull(),
    /** Server time (epoch ms) of the first call. */
    createdAt: integer("created_at").notNull(),
  },
);

/** Progress memos (進捗メモ) imported from the memo space. Each memo is
 *  one dated note about a work's progress; workId / phaseId are the
 *  string forms of the projects / phases numeric ids when the memo
 *  carries those marks, and progress is the marked progress value.
 *  Display only: importing a memo never changes a phase's progress.
 *  key is a hash of date/time/text/marks, unique, used to skip
 *  duplicates on re-import. */
export const memos = sqliteTable("memos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  date: text("date").notNull(),
  time: text("time").notNull(),
  text: text("text").notNull(),
  workId: text("work_id"),
  phaseId: text("phase_id"),
  progress: real("progress"),
  key: text("key").notNull().unique(),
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

/** One line of the shared status board (泉さんの状態 / 環境の状態 /
 *  作業と返事の状態). A single home for the status values that the home
 *  tab and the rest of the space read, so an update lands in one place. */
export const statusLines = sqliteTable("status_lines", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  groupName: text("group_name").notNull(),
  label: text("label").notNull(),
  value: text("value").notNull(),
  /** Free-text note, kept for special content only. The normal
   *  provenance shown for a line is its source (below) and its
   *  update time (updatedAt). */
  note: text("note").notNull().default(""),
  /** Auxiliary short label shown small and grey beside the value. On
   *  the 勤務 line this carries the 勤務形態 (リモート / 出勤); the
   *  line's value itself is the work state (勤務中 / 退勤済み / 休み).
   *  Empty when unused. */
  subValue: text("sub_value").notNull().default(""),
  /** Overtime mark for the 勤務 line: when true, a small red 残業 is
   *  shown beside the value, after the 勤務形態. */
  overtime: integer("overtime", { mode: "boolean" })
    .notNull()
    .default(false),
  /** Where the current value came from: "self" = 自己申告,
   *  "manual" = 手動入力, "auto" = 自動. Null = unset. */
  source: text("source", { enum: ["self", "manual", "auto"] }),
  /** When this line's value was last set; shown as いつの情報か. */
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** One entry of 今のおすすめ. groupName splits the list into the two
 *  home groups: "deadline" （締切のあること, 日課を含む) shown on top
 *  and "other" （その他のこと) below; sortOrder is the order inside
 *  the group (up to 3 shown per group). deadline is the entry's
 *  deadline as a local datetime string ("2026-12-04T12:00"), used for
 *  the urgency colouring in the deadline group; null when unset. */
export const recommendations = sqliteTable("recommendations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  badge: text("badge").notNull().default(""),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  groupName: text("group_name", { enum: ["deadline", "other"] })
    .notNull()
    .default("deadline"),
  deadline: text("deadline"),
  sortOrder: integer("sort_order").notNull().default(0),
  /** When this entry's content last changed (epoch ms), maintained by
   *  setRecommendations: an entry whose id and content are unchanged
   *  across a replace-all keeps its previous value; only changed (or
   *  new) entries are stamped with the server time. Null for rows
   *  written before this column existed. */
  updatedAt: integer("updated_at"),
});

/** Current version of one replace-all collection (recommendations /
 *  readingProgress / readingToday / measurements). Starts at 0 and is
 *  incremented by 1 on every actual replace (see the versioning
 *  helpers in actions.ts). */
export const collectionVersions = sqliteTable("collection_versions", {
  collection: text("collection").primaryKey(),
  version: integer("version").notNull().default(0),
});

/** Change history of the replace-all collections: one row per actual
 *  replace (including restores), holding the full before / after
 *  contents as JSON. Only the latest 50 rows per collection are kept. */
export const collectionHistory = sqliteTable("collection_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  collection: text("collection").notNull(),
  /** Name of the action that made the change. */
  action: text("action").notNull(),
  /** Caller name passed as the write action's actor argument. */
  actor: text("actor"),
  beforeJson: text("before_json").notNull(),
  afterJson: text("after_json").notNull(),
  /** Server time of the change (epoch ms). */
  createdAt: integer("created_at").notNull(),
});

/** Tombstones of deleted day events （削除の墓標）: when a day event is
 *  deleted via deleteDayEvent, its date / title / kind are recorded
 *  here so a later importDayEvents does not resurrect it. An explicit
 *  addDayEvent with the same date / title / kind clears the tombstone. */
export const deletedDayEvents = sqliteTable("deleted_day_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  date: text("date").notNull(),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  /** Server time of the deletion (epoch ms). */
  deletedAt: integer("deleted_at").notNull(),
});

/** One row of the 趣味 (reading) tab: a work's reading progress as
 *  display texts (current progress, today's goal, deadline, pace,
 *  note) plus the current / goal chapter numbers used only for the
 *  progress bar. groupName splits the rows into the three groups:
 *  "deadline" （締切のある作品）, "free" （締切の確定しない無料分）, and
 *  "finished" （読了した作品）. updatedAt is the display string for when
 *  the row's values were last set, shown as given. All values are
 *  computed outside this space (from the desktop tool's reading-count
 *  data) and stored as given via setReadingProgress; this space does
 *  no reading calculation itself. */
export const readingProgress = sqliteTable("reading_progress", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  groupName: text("group_name", { enum: ["deadline", "free", "finished"] })
    .notNull()
    .default("deadline"),
  title: text("title").notNull(),
  progressText: text("progress_text").notNull().default(""),
  todayGoalText: text("today_goal_text").notNull().default(""),
  deadlineText: text("deadline_text").notNull().default(""),
  paceText: text("pace_text").notNull().default(""),
  note: text("note").notNull().default(""),
  /** Current chapter number; null when the row carries no number. */
  currentChapter: real("current_chapter"),
  /** Goal chapter number; the progress bar shows only when both
   *  currentChapter and goalChapter are set. */
  goalChapter: real("goal_chapter"),
  /** Display string for the row's update time, shown as given. */
  updatedAt: text("updated_at").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** One row of 読書の今日の分 on the home tab: a work title and the
 *  display text for today (e.g. 今日は343話まで（残り49話）). The text
 *  is computed by an external job and stored as given via
 *  setReadingToday; this space does no reading calculation itself. */
export const readingToday = sqliteTable("reading_today", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  text: text("text").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
});

/** The pace of today's schedule （今日の予定のペース） as stored by an
 *  external job via setPaceToday: when it was computed, how many of
 *  today's events are done / total / remaining, and a display text.
 *  Kept for compatibility only: the home tab's pace line is computed
 *  by the space itself at display time, and this stored row is not
 *  used for display. At most one row is kept. */
export const paceToday = sqliteTable("pace_today", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  computedAt: text("computed_at").notNull(),
  doneCount: integer("done_count").notNull().default(0),
  totalCount: integer("total_count").notNull().default(0),
  remainingCount: integer("remaining_count").notNull().default(0),
  text: text("text").notNull().default(""),
});

/** A task from the task-visualization side: group_name is "decide"
 *  (泉さんが決めること, with the four axis texts) or "progress"
 *  (進行中・待ち). Points hang under it in taskPoints. */
export const tasks = sqliteTable("tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  groupName: text("group_name", { enum: ["decide", "progress"] }).notNull(),
  /** Display category inside the group (e.g. 継之の細かい作業 in the
   *  progress group). Empty = no category, shown in the plain list. */
  category: text("category").notNull().default(""),
  title: text("title").notNull(),
  summary: text("summary").notNull().default(""),
  intro: text("intro").notNull().default(""),
  axisDeadline: text("axis_deadline").notNull().default(""),
  axisEase: text("axis_ease").notNull().default(""),
  axisBrain: text("axis_brain").notNull().default(""),
  axisPractical: text("axis_practical").notNull().default(""),
  /** Reference to the task's source in an external system, e.g.
   *  "habitica:xxxx" or "gtasks:xxxx". Empty when unset. Not shown in
   *  the UI. */
  sourceRef: text("source_ref").notNull().default(""),
  /** The task's deadline as a "YYYY-MM-DD" date, or null. Shown small
   *  on the task list surface when set. */
  deadline: text("deadline"),
  /** The task's id in the external task registry, e.g. "R000007".
   *  Empty when unset. Not shown in the UI. */
  registryId: text("registry_id").notNull().default(""),
  /** Who carries the task: "self" / "external" / "shared"; empty =
   *  unset (treated as self for display decisions only). */
  responsibility: text("responsibility").notNull().default(""),
  /** The task's nature: "regular" / "long_term" / "recurring" /
   *  "reference"; empty = unset (treated as regular for display
   *  decisions only). */
  taskNature: text("task_nature").notNull().default(""),
  /** How the task is shown: "normal" / "before_deadline" /
   *  "on_review_date" / "dedicated_only"; empty = unset (treated as
   *  normal for display decisions only). */
  displayPolicy: text("display_policy").notNull().default(""),
  /** First date ("YYYY-MM-DD") the task may appear in the normal
   *  list; empty = no start restriction. */
  displayFrom: text("display_from").notNull().default(""),
  /** Next review date ("YYYY-MM-DD"); empty = unset. */
  reviewAt: text("review_at").notNull().default(""),
  /** The parent task's registry id (R番号); empty = unset. */
  parentItemId: text("parent_item_id").notNull().default(""),
  /** Who the task is waiting on (a name); empty = not waiting.
   *  Tasks with a waiting_on value are kept out of the normal list. */
  waitingOn: text("waiting_on").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const taskPoints = sqliteTable("task_points", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: integer("task_id").notNull(),
  title: text("title").notNull(),
  status: text("status").notNull().default(""),
  body: text("body").notNull().default(""),
  sortOrder: integer("sort_order").notNull().default(0),
});
