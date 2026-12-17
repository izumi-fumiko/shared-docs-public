// Drizzle schema for this space.
//
// Data model: this space displays payloads produced by an external
// generator scan over the registry. The generator pushes them in through
// the import actions; the UI renders them verbatim and never recomputes
// counts. Each import fully replaces the previous payload of its kind.
//
// - home_payload:   single row (id = 1) holding the latest importdata
//                   payload as JSON, plus its generated_at.
// - search_import:  single row (id = 1) marking that the search index was
//                   imported, with its generated_at.
// - search_docs:    one row per imported search document.
// - today_payload:  single row (id = 1) holding the latest importtoday
//                   payload (today stored as JSON: a string or a string
//                   array), plus fetched_at and state.
// - items_import:   single row (id = 1) marking that the item payload was
//                   imported, with its generated_at.
// - items:          one row per imported item (importitems replaces the
//                   whole set; seq preserves registration order). Array
//                   fields (options / included_ops / excluded_ops) are
//                   stored as JSON text. summary / prerequisites /
//                   history / recommended_option are the item screen's
//                   section fields (何の作業か / 前提情報 / 経緯 / 推奨する
//                   選択肢の記号); imports that do not carry them store
//                   empty strings. responsibility / task_nature /
//                   display_policy / display_from / review_at /
//                   parent_item_id are the classification and display
//                   fields (主体 / 性質 / 表示方法 / 表示開始日 /
//                   次回確認日 / 親タスクID); imports that do not carry
//                   them store empty strings.
// - decisions:      one row per recorded decision operation
//                   (recorddecision appends; rows are never deleted —
//                   undo marks cancelled = 1, reflection marks
//                   reflected = 1 and stamps reflected_at with the
//                   reflection time (ISO). Rows reflected before the
//                   reflected_at column existed keep reflected_at null;
//                   the UI falls back to created_at for those.
// - refresh_record: single row (id = 1) holding the latest refresh /
//                   collation result recorded via recordrefresh by the
//                   scheduled refresh task. last_ok_collation_at keeps
//                   the recorded_at of the most recent record whose
//                   collation_result was 一致, separately from the
//                   latest record itself.
// - items_batch_state: single row (id = 1) holding the generation
//                   (generated_at / total_batches) currently being
//                   collected via importitemsbatch. Absent when no
//                   incomplete batch set is pending.
// - char_limits:    single row (id = 1) holding the character limits for
//                   the item fields decision_point / recommendation /
//                   option (per single option). Absent until setcharlimits
//                   is called; readers fall back to the defaults
//                   (300 / 150 / 80).
// - rejected_items: one row per field of an item that the latest
//                   completed item import (importitems, or the completing
//                   importitemsbatch) refused because the field exceeded
//                   its character limit. Fully replaced on every completed
//                   item import; empty when the latest import refused
//                   nothing (or no item import has completed yet).
// - items_staging:  one row per item received via importitemsbatch,
//                   tagged with its batch number and its position
//                   within that batch. When every batch for the state
//                   row's generated_at has arrived, the staged rows
//                   replace the items table (ordered by batch, then
//                   position) and the staging area is cleared. Until
//                   then the items table is untouched.
// - work_changes:   one row per change request for ordinary work items
//                   (通常作業の変更申請). Requests are submitted via
//                   submitworkchange and processed by the registry-side
//                   reflection flow; the items table (display data) is
//                   never written by these actions. registry_id is null
//                   for a 新規作業の登録 request until the reflection
//                   assigns one (recorded in applied_registry_id).
//                   base_updated is the target item's updated value at
//                   submission time, kept as collation material.
//                   status is one of 申請中 / 処理中 / 反映済み / 競合 /
//                   失敗 / 取消済み. new_responsibility /
//                   new_task_nature / new_display_policy /
//                   new_display_from / new_review_at /
//                   new_parent_item_id hold the requested new values
//                   of the classification and display fields; null
//                   means the request does not change that field, an
//                   empty string means it resets the field to unset.
//                   The item imports (importitems /
//                   importitemsbatch) never touch these rows, so a
//                   request in flight survives the scheduled refresh.
// - work_change_events: append-only history for work_changes (one row
//                   per operation / state change, with actor, detail
//                   and recorded_at). Rows are never updated or
//                   deleted.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const homePayload = sqliteTable("home_payload", {
  id: integer("id").primaryKey(),
  generatedAt: text("generated_at").notNull(),
  payload: text("payload").notNull(),
});

export const searchImport = sqliteTable("search_import", {
  id: integer("id").primaryKey(),
  generatedAt: text("generated_at").notNull(),
});

export const searchDocs = sqliteTable("search_docs", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  path: text("path").notNull(),
  category: text("category").notNull(),
  state: text("state").notNull(),
  assignee: text("assignee").notNull().default(""),
});

export const todayPayload = sqliteTable("today_payload", {
  id: integer("id").primaryKey(),
  fetchedAt: text("fetched_at").notNull(),
  today: text("today").notNull(),
  state: text("state").notNull(),
});

export const itemsImport = sqliteTable("items_import", {
  id: integer("id").primaryKey(),
  generatedAt: text("generated_at").notNull(),
});

export const items = sqliteTable("items", {
  seq: integer("seq").primaryKey({ autoIncrement: true }),
  id: text("id").notNull().unique(),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  category: text("category").notNull(),
  subcategory: text("subcategory").notNull(),
  state: text("state").notNull(),
  assignee: text("assignee").notNull(),
  assigneeChatUuid: text("assignee_chat_uuid").notNull(),
  waitingOn: text("waiting_on").notNull(),
  deadline: text("deadline").notNull(),
  updated: text("updated").notNull(),
  completedOn: text("completed_on").notNull(),
  decisionPoint: text("decision_point").notNull(),
  recommendation: text("recommendation").notNull(),
  options: text("options").notNull(),
  blockedBy: text("blocked_by").notNull(),
  recordPath: text("record_path").notNull(),
  recordUrl: text("record_url").notNull(),
  includedOps: text("included_ops").notNull(),
  excludedOps: text("excluded_ops").notNull(),
  summary: text("summary").notNull().default(""),
  prerequisites: text("prerequisites").notNull().default(""),
  history: text("history").notNull().default(""),
  recommendedOption: text("recommended_option").notNull().default(""),
  responsibility: text("responsibility").notNull().default(""),
  taskNature: text("task_nature").notNull().default(""),
  displayPolicy: text("display_policy").notNull().default(""),
  displayFrom: text("display_from").notNull().default(""),
  reviewAt: text("review_at").notNull().default(""),
  parentItemId: text("parent_item_id").notNull().default(""),
});

export const itemsBatchState = sqliteTable("items_batch_state", {
  id: integer("id").primaryKey(),
  generatedAt: text("generated_at").notNull(),
  totalBatches: integer("total_batches").notNull(),
});

export const itemsBatchReceived = sqliteTable("items_batch_received", {
  batch: integer("batch").primaryKey(),
});

export const itemsStaging = sqliteTable("items_staging", {
  seq: integer("seq").primaryKey({ autoIncrement: true }),
  batch: integer("batch").notNull(),
  position: integer("position").notNull(),
  id: text("id").notNull(),
  title: text("title").notNull(),
  kind: text("kind").notNull(),
  category: text("category").notNull(),
  subcategory: text("subcategory").notNull(),
  state: text("state").notNull(),
  assignee: text("assignee").notNull(),
  assigneeChatUuid: text("assignee_chat_uuid").notNull(),
  waitingOn: text("waiting_on").notNull(),
  deadline: text("deadline").notNull(),
  updated: text("updated").notNull(),
  completedOn: text("completed_on").notNull(),
  decisionPoint: text("decision_point").notNull(),
  recommendation: text("recommendation").notNull(),
  options: text("options").notNull(),
  blockedBy: text("blocked_by").notNull(),
  recordPath: text("record_path").notNull(),
  recordUrl: text("record_url").notNull(),
  includedOps: text("included_ops").notNull(),
  excludedOps: text("excluded_ops").notNull(),
  summary: text("summary").notNull().default(""),
  prerequisites: text("prerequisites").notNull().default(""),
  history: text("history").notNull().default(""),
  recommendedOption: text("recommended_option").notNull().default(""),
  responsibility: text("responsibility").notNull().default(""),
  taskNature: text("task_nature").notNull().default(""),
  displayPolicy: text("display_policy").notNull().default(""),
  displayFrom: text("display_from").notNull().default(""),
  reviewAt: text("review_at").notNull().default(""),
  parentItemId: text("parent_item_id").notNull().default(""),
});

export const charLimits = sqliteTable("char_limits", {
  id: integer("id").primaryKey(),
  decisionPoint: integer("decision_point").notNull(),
  recommendation: integer("recommendation").notNull(),
  optionValue: integer("option_value").notNull(),
});

export const rejectedItems = sqliteTable("rejected_items", {
  seq: integer("seq").primaryKey({ autoIncrement: true }),
  registryId: text("registry_id").notNull(),
  field: text("field").notNull(),
  charCount: integer("char_count").notNull(),
  limitValue: integer("limit_value").notNull(),
  generatedAt: text("generated_at").notNull(),
});

export const refreshRecord = sqliteTable("refresh_record", {
  id: integer("id").primaryKey(),
  generatedAt: text("generated_at").notNull(),
  importResult: text("import_result").notNull(),
  collationResult: text("collation_result").notNull(),
  detail: text("detail").notNull().default(""),
  recordedAt: text("recorded_at").notNull(),
  lastOkCollationAt: text("last_ok_collation_at"),
});

export const workChanges = sqliteTable("work_changes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  registryId: text("registry_id"),
  op: text("op").notNull(),
  changeContent: text("change_content").notNull(),
  reason: text("reason").notNull().default(""),
  source: text("source").notNull(),
  applicant: text("applicant").notNull(),
  submittedAt: text("submitted_at").notNull(),
  baseUpdated: text("base_updated").notNull().default(""),
  status: text("status", {
    enum: ["申請中", "処理中", "反映済み", "競合", "失敗", "取消済み"],
  })
    .notNull()
    .default("申請中"),
  processingStartedAt: text("processing_started_at"),
  appliedAt: text("applied_at"),
  appliedRegistryId: text("applied_registry_id").notNull().default(""),
  collationResult: text("collation_result").notNull().default(""),
  failureDetail: text("failure_detail").notNull().default(""),
  completionContent: text("completion_content").notNull().default(""),
  completionCondition: text("completion_condition").notNull().default(""),
  completionEvidence: text("completion_evidence").notNull().default(""),
  completionMethod: text("completion_method").notNull().default(""),
  newResponsibility: text("new_responsibility"),
  newTaskNature: text("new_task_nature"),
  newDisplayPolicy: text("new_display_policy"),
  newDisplayFrom: text("new_display_from"),
  newReviewAt: text("new_review_at"),
  newParentItemId: text("new_parent_item_id"),
});

export const workChangeEvents = sqliteTable("work_change_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  changeId: integer("change_id").notNull(),
  eventType: text("event_type").notNull(),
  actor: text("actor").notNull().default(""),
  detail: text("detail").notNull().default(""),
  recordedAt: text("recorded_at").notNull(),
});

export const decisions = sqliteTable("decisions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  registryId: text("registry_id").notNull(),
  op: text("op").notNull(),
  reason: text("reason").notNull().default(""),
  choice: text("choice").notNull().default(""),
  createdAt: text("created_at").notNull(),
  reflectedAt: text("reflected_at"),
  reflected: integer("reflected").notNull().default(0),
  cancelled: integer("cancelled").notNull().default(0),
});
