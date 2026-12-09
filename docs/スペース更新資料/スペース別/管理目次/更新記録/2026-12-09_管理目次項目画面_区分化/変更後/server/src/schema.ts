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
//                   empty strings.
// - decisions:      one row per recorded decision operation
//                   (recorddecision appends; rows are never deleted —
//                   undo marks cancelled = 1, reflection marks
//                   reflected = 1).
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

export const decisions = sqliteTable("decisions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  registryId: text("registry_id").notNull(),
  op: text("op").notNull(),
  reason: text("reason").notNull().default(""),
  choice: text("choice").notNull().default(""),
  createdAt: text("created_at").notNull(),
  reflected: integer("reflected").notNull().default(0),
  cancelled: integer("cancelled").notNull().default(0),
});
