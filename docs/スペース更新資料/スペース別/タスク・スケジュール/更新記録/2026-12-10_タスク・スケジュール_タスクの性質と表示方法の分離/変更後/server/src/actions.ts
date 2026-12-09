// Actions for the Gantt-style creative schedule manager.
//
// Data model: projects (作品) own phases (工程); reports (報告ログ) are
// free-text updates that can optionally set a phase's progress. All pace /
// slack judgement math is computed client-side from dates and progress so
// the numbers shown are a direct function of the stored rows.

import {
defineAction,
z,
type ActionsModule,
type Ctx,
} from "@hatch/space-sdk";
import { and, asc, desc, eq, lt, ne, sql } from "drizzle-orm";
import * as schema from "./schema";

const ownerEnum = z.enum(["izumi", "oshida", "joint"]);
const kindEnum = z.enum(["manga", "novel", "game", "other"]);
const phaseStatusEnum = z.enum([
  "not_started",
  "in_progress",
  "done",
  "on_hold",
]);
const projectStatusEnum = z.enum(["active", "done", "submitted"]);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDateStr = dateStr.nullable();

/** The seven display-classification fields synced onto tasks. The
 *  enum fields accept only the listed values or empty (unset); the
 *  date fields accept only "YYYY-MM-DD" or empty. Anything else is a
 *  validation error. */
const responsibilityEnum = z.enum(["self", "external", "shared", ""]);
const taskNatureEnum = z.enum(["regular", "long_term", "recurring", "reference", ""]);
const displayPolicyEnum = z.enum([
  "normal",
  "before_deadline",
  "on_review_date",
  "dedicated_only",
  "",
]);
const dateOrEmptyStr = z
  .string()
  .regex(/^(\d{4}-\d{2}-\d{2})?$/, "YYYY-MM-DD 形式か空にしてください");

const taskPointOut = z.object({
  id: z.number(),
  title: z.string(),
  status: z.string(),
  body: z.string(),
  sortOrder: z.number(),
});

const taskOut = z.object({
  id: z.number(),
  groupName: z.enum(["decide", "progress"]),
  category: z.string(),
  title: z.string(),
  summary: z.string(),
  intro: z.string(),
  axisDeadline: z.string(),
  axisEase: z.string(),
  axisBrain: z.string(),
  axisPractical: z.string(),
  sourceRef: z.string(),
  deadline: z.string().nullable(),
  registryId: z.string(),
  responsibility: z.string(),
  taskNature: z.string(),
  displayPolicy: z.string(),
  displayFrom: z.string(),
  reviewAt: z.string(),
  parentItemId: z.string(),
  waitingOn: z.string(),
  sortOrder: z.number(),
  points: z.array(taskPointOut),
});

type TaskRow = typeof schema.tasks.$inferSelect;
type TaskPointRow = typeof schema.taskPoints.$inferSelect;

function taskToOut(
  t: TaskRow,
  pointRows: TaskPointRow[],
): z.infer<typeof taskOut> {
  return {
    id: t.id,
    groupName: t.groupName,
    category: t.category,
    title: t.title,
    summary: t.summary,
    intro: t.intro,
    axisDeadline: t.axisDeadline,
    axisEase: t.axisEase,
    axisBrain: t.axisBrain,
    axisPractical: t.axisPractical,
    sourceRef: t.sourceRef,
    deadline: t.deadline,
    registryId: t.registryId,
    responsibility: t.responsibility,
    taskNature: t.taskNature,
    displayPolicy: t.displayPolicy,
    displayFrom: t.displayFrom,
    reviewAt: t.reviewAt,
    parentItemId: t.parentItemId,
    waitingOn: t.waitingOn,
    sortOrder: t.sortOrder,
    points: pointRows
      .filter((p) => p.taskId === t.id)
      .map((p) => ({
        id: p.id,
        title: p.title,
        status: p.status,
        body: p.body,
        sortOrder: p.sortOrder,
      })),
  };
}

const projectOut = z.object({
  id: z.number(),
  parentId: z.number().nullable(),
  title: z.string(),
  kind: kindEnum,
  owner: ownerEnum,
  startDate: z.string(),
  deadline: z.string().nullable(),
  venue: z.string(),
  status: projectStatusEnum,
  note: z.string(),
});

const phaseOut = z.object({
  id: z.number(),
  projectId: z.number(),
  name: z.string(),
  owner: ownerEnum,
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  progress: z.number(),
  workAmount: z.number().nullable(),
  unit: z.string(),
  sortOrder: z.number(),
  note: z.string(),
  status: phaseStatusEnum,
  completedAt: z.string().nullable(),
  dependsOnPhaseId: z.number().nullable(),
});

const phaseInput = z.object({
  name: z.string().min(1),
  owner: ownerEnum,
  startDate: optDateStr.default(null),
  endDate: optDateStr.default(null),
});

const reportOut = z.object({
  id: z.number(),
  text: z.string(),
  projectId: z.number().nullable(),
  phaseId: z.number().nullable(),
  progressAfter: z.number().nullable(),
  createdAt: z.string(),
});

const memoOut = z.object({
  id: z.number(),
  date: z.string(),
  time: z.string(),
  text: z.string(),
  workId: z.string().nullable(),
  phaseId: z.string().nullable(),
  progress: z.number().nullable(),
  key: z.string(),
});

const ideaKindEnum = z.enum(["manga", "novel", "game", "other"]);

const ideaStatusEnum = z.enum(["considering", "on_hold", "decided"]);

/** Tag values are free strings server-side; the fixed candidate list
 *  lives in the client (IDEA_TAG_OPTIONS). */
const ideaTagsInput = z.array(z.string().trim().min(1).max(100)).max(20);

const ideaPointOut = z.object({
  id: z.number(),
  title: z.string(),
  status: z.string(),
  body: z.string(),
});

const ideaNoteOut = z.object({
  id: z.number(),
  text: z.string(),
  createdAt: z.string(),
});

const ideaLinkTargetEnum = z.enum(["idea", "task", "project"]);

const ideaLinkOut = z.object({
  id: z.number(),
  targetType: ideaLinkTargetEnum,
  targetId: z.number(),
});

const ideaOut = z.object({
  id: z.number(),
  title: z.string(),
  kind: ideaKindEnum,
  owner: ownerEnum,
  memo: z.string(),
  theme: z.string(),
  status: ideaStatusEnum,
  tags: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
  points: z.array(ideaPointOut),
  notes: z.array(ideaNoteOut),
  links: z.array(ideaLinkOut),
});

const timeStr = z.string().regex(/^\d{2}:\d{2}$/);

const memoInput = z.object({
  date: dateStr,
  time: timeStr,
  text: z.string().min(1),
  workId: z.string().nullable(),
  phaseId: z.string().nullable(),
  progress: z.number().nullable(),
  key: z.string().min(1),
});

/** Full ISO timestamp for doneAt (済にした時刻), e.g. 2026-11-25T07:30:00Z. */
const isoDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/);

const dayEventKindEnum = z.enum(["range", "point", "all_day"]);

const dayEventOut = z.object({
  id: z.number(),
  title: z.string(),
  date: z.string(),
  kind: dayEventKindEnum,
  startTime: z.string(),
  endTime: z.string().nullable(),
  done: z.boolean(),
  doneAt: z.string().nullable(),
  priority: z.number(),
  carryOver: z.boolean(),
  blockId: z.number().nullable(),
  habiticaId: z.string().nullable(),
  createdAt: z.string(),
});

type DayEventRow = typeof schema.dayEvents.$inferSelect;

function dayEventToOut(e: DayEventRow): z.infer<typeof dayEventOut> {
  return {
    id: e.id,
    title: e.title,
    date: e.date,
    kind: e.kind,
    startTime: e.startTime,
    endTime: e.endTime,
    done: e.done,
    doneAt: e.doneAt,
    priority: e.priority,
    carryOver: e.carryOver,
    blockId: e.blockId,
    habiticaId: e.habiticaId,
    createdAt: e.createdAt.toISOString(),
  };
}

const dayBlockOut = z.object({
  id: z.number(),
  date: z.string(),
  title: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  sortOrder: z.number(),
});

const habiticaSyncOut = z.object({
  id: z.number(),
  status: z.enum(["running", "done", "failed"]),
  message: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});

type HabiticaSyncRow = typeof schema.habiticaSyncs.$inferSelect;

function habiticaSyncToOut(
  r: HabiticaSyncRow,
): z.infer<typeof habiticaSyncOut> {
  return {
    id: r.id,
    status: r.status,
    message: r.message,
    startedAt: new Date(r.startedAt).toISOString(),
    finishedAt: r.finishedAt != null ? new Date(r.finishedAt).toISOString() : null,
  };
}

const interruptionOut = z.object({
  id: z.number(),
  date: z.string(),
  title: z.string(),
  minutes: z.number().nullable(),
  createdAt: z.string(),
});

const personEnum = z.enum(["oshida", "izumi"]);

const measurementOut = z.object({
  id: z.number(),
  projectId: z.number(),
  person: personEnum,
  label: z.string(),
  arrivalDate: z.string(),
  calendarDays: z.number(),
  idleDays: z.number(),
  basis: z.string(),
  /** Server time (epoch ms) of this row's last content change. */
  updatedAt: z.number().nullable(),
});

const measurementInput = z.object({
  projectId: z.number(),
  person: personEnum,
  label: z.string(),
  arrivalDate: dateStr,
  calendarDays: z.number(),
  idleDays: z.number().default(0),
  basis: z.string().default(""),
});

/** A setMeasurements row: the measurement fields plus an optional id.
 *  A row whose id matches an existing row keeps that id across the
 *  replace (and keeps its updatedAt when its content is unchanged). */
const measurementReplaceInput = measurementInput.extend({
  id: z.number().int().min(1).optional(),
});

const readingProgressOut = z.object({
  id: z.number(),
  groupName: z.enum(["deadline", "free", "finished"]),
  title: z.string(),
  progressText: z.string(),
  todayGoalText: z.string(),
  deadlineText: z.string(),
  paceText: z.string(),
  note: z.string(),
  currentChapter: z.number().nullable(),
  goalChapter: z.number().nullable(),
  updatedAt: z.string(),
  sortOrder: z.number(),
});

const stateResponse = z.object({
  projects: z.array(projectOut),
  phases: z.array(phaseOut),
  reports: z.array(reportOut),
  memos: z.array(memoOut),
  ideas: z.array(ideaOut),
  dayEvents: z.array(dayEventOut),
  dayBlocks: z.array(dayBlockOut),
  habiticaSync: habiticaSyncOut.nullable(),
  interruptions: z.array(interruptionOut),
  measurements: z.array(measurementOut),
  /** Current version of the measurements collection (the same value
   *  getHome returns in versions.measurements). */
  measurementsVersion: z.number(),
  /** SHA-256 of the measurements rows' normalized JSON (id order). */
  measurementsHash: z.string(),
  readingProgress: z.array(readingProgressOut),
  /** The task lists （決めること / 進行中・待ち） with their detail
   *  points and the seven display-classification fields — the same
   *  task return getHome gives. */
  tasks: z.array(taskOut),
});

type StateOut = z.infer<typeof stateResponse>;

/** Stamps an idea's updatedAt (used by the 更新順 sorting). Called on
 *  every change to the idea itself and to its points, notes, links. */
async function touchIdea(ctx: Ctx, ideaId: number): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.ideas)
    .set({ updatedAt: new Date() })
    .where(eq(schema.ideas.id, ideaId));
}

/** Removes an idea together with its points, notes, its own links,
 *  and links from other ideas that point at it. */
async function deleteIdeaCascade(ctx: Ctx, ideaId: number): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.delete(schema.ideaPoints).where(eq(schema.ideaPoints.ideaId, ideaId));
  await db.delete(schema.ideaNotes).where(eq(schema.ideaNotes.ideaId, ideaId));
  await db.delete(schema.ideaTags).where(eq(schema.ideaTags.ideaId, ideaId));
  await db.delete(schema.ideaLinks).where(eq(schema.ideaLinks.ideaId, ideaId));
  await db
    .delete(schema.ideaLinks)
    .where(
      and(
        eq(schema.ideaLinks.targetType, "idea"),
        eq(schema.ideaLinks.targetId, ideaId),
      ),
    );
  await db.delete(schema.ideas).where(eq(schema.ideas.id, ideaId));
}

/** Validates a block assignment for a day event: only point entries
 *  can sit in a block, and the block must belong to the same date.
 *  Returns the blockId to store (null when standalone). */
async function resolveBlockId(
  ctx: Ctx,
  blockId: number | null,
  kind: "range" | "point" | "all_day",
  date: string,
): Promise<number | null> {
  if (blockId == null) return null;
  if (kind !== "point") {
    throw new Error("区間に入れられるのは「時刻だけ」の予定だけです");
  }
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.dayBlocks)
    .where(eq(schema.dayBlocks.id, blockId));
  const block = rows[0];
  if (!block) throw new Error("指定された区間がありません");
  if (block.date !== date) {
    throw new Error("区間は予定と同じ日付のものだけ選べます");
  }
  return block.id;
}

const JST_OFFSET_MS = 9 * 3600_000;
const DAY_MS = 24 * 3600_000;

/** Today's calendar date in JST as "YYYY-MM-DD". Day-event dates and
 *  project deadlines are JST calendar dates, so "today" for the home
 *  tab is computed in JST regardless of the server's own timezone. */
function jstTodayStr(nowMs: number = Date.now()): string {
  const d = new Date(nowMs + JST_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** Whole calendar days from JST today to a "YYYY-MM-DD" date
 *  (negative when the date has passed). */
function jstDaysLeft(dateStr: string, nowMs: number = Date.now()): number {
  const [ty = 1970, tm = 1, td = 1] = jstTodayStr(nowMs).split("-").map(Number);
  const [y = 1970, m = 1, d = 1] = dateStr.split("-").map(Number);
  return Math.round(
    (Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / DAY_MS,
  );
}

/** The instant a deadline falls due, for the urgency colouring. A
 *  date-only deadline ("2026-12-10", the project form) is due at the
 *  end of that JST day; a local datetime string ("2026-12-04T12:00",
 *  the recommendation form) is read as JST wall time. */
function deadlineInstantMs(deadline: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
    return new Date(`${deadline}T23:59:59+09:00`).getTime();
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(deadline)) {
    const withSeconds =
      deadline.length === 16 ? `${deadline}:00` : deadline.slice(0, 19);
    return new Date(`${withSeconds}+09:00`).getTime();
  }
  return new Date(deadline).getTime();
}

/** Urgency band shared with the おすすめ「締切のあること」colouring:
 *  within 24 hours (or already past) is red, within 3 days orange. */
function deadlineUrgency(
  deadline: string,
  nowMs: number = Date.now(),
): "red" | "orange" | "normal" {
  const diff = deadlineInstantMs(deadline) - nowMs;
  if (diff <= DAY_MS) return "red";
  if (diff <= 3 * DAY_MS) return "orange";
  return "normal";
}

/* ---------- replace-all collections: versioning & history ----------
 *
 * The four replace-all collections (recommendations / readingProgress /
 * readingToday / measurements) share one hardening layer:
 * - each collection has a version, starting at 0, incremented by 1 on
 *   every actual replace; getHome returns the current versions;
 * - a write may pass expectedVersion: when it differs from the current
 *   version nothing is written and a version_conflict is returned;
 * - a write may pass actor (the caller's name), recorded in history;
 * - every actual replace appends one history row (collection, action,
 *   actor, full before / after contents as JSON, server time); only
 *   the latest 50 rows per collection are kept;
 * - a write whose content is substantively the same as the current
 *   content (item order aside) writes nothing and returns
 *   { ok: true, unchanged: true, version }.
 * listHistory reads the history; restoreHistory re-applies a history
 * row's "before" contents as the current contents (the restore itself
 * is recorded in history and bumps the version). */

const collectionNameEnum = z.enum([
  "recommendations",
  "readingProgress",
  "readingToday",
  "measurements",
]);
type CollectionName = z.infer<typeof collectionNameEnum>;

type RecItem = {
  id: number | null;
  badge: string;
  title: string;
  body: string;
  groupName: "deadline" | "other";
  deadline: string | null;
  /** Epoch ms of the entry's last content change (server-maintained). */
  updatedAt: number | null;
};

type ReadingItem = {
  id: number | null;
  groupName: "deadline" | "free" | "finished";
  title: string;
  progressText: string;
  todayGoalText: string;
  deadlineText: string;
  paceText: string;
  note: string;
  currentChapter: number | null;
  goalChapter: number | null;
  /** Display string for the row's update time, stored as given. */
  updatedAt: string;
};

type ReadingTodayItem = {
  id: number | null;
  title: string;
  text: string;
};

type MeasurementItem = {
  id: number | null;
  projectId: number;
  person: "oshida" | "izumi";
  label: string;
  arrivalDate: string;
  calendarDays: number;
  idleDays: number;
  basis: string;
  /** Server time (epoch ms) of the row's last content change. */
  updatedAt: number | null;
};

type CollectionItem =
  | RecItem
  | ReadingItem
  | ReadingTodayItem
  | MeasurementItem;

/** Shared response of the hardened replace-all write actions. A
 *  version conflict returns exactly { ok: false, error:
 *  "version_conflict", currentVersion }; an unchanged write returns
 *  { ok: true, unchanged: true, version }; a successful replace
 *  returns { ok: true, count, version } with the new version. */
const replaceResponse = z.object({
  ok: z.boolean(),
  count: z.number().optional(),
  version: z.number().optional(),
  unchanged: z.boolean().optional(),
  error: z.string().optional(),
  currentVersion: z.number().optional(),
  /** Measurements writes only: true when this call was a resend of an
   *  already-applied idempotencyKey and nothing was written again. */
  duplicate: z.boolean().optional(),
  /** Measurements writes only: SHA-256 of all measurement rows'
   *  normalized JSON (id order) after the write. */
  contentHash: z.string().optional(),
});
type ReplaceResponse = z.infer<typeof replaceResponse>;

/** Response of the item-level measurement writes (addMeasurement /
 *  updateMeasurement / deleteMeasurement). A version conflict returns
 *  { ok: false, error: "version_conflict", currentVersion }; an
 *  unknown id returns { ok: false, error: "not_found" }; a success
 *  returns { ok: true, id, version, contentHash } (id is the affected
 *  row's id). */
const measurementWriteResponse = z.object({
  ok: z.boolean(),
  id: z.number().optional(),
  version: z.number().optional(),
  contentHash: z.string().optional(),
  duplicate: z.boolean().optional(),
  error: z.string().optional(),
  currentVersion: z.number().optional(),
});
type MeasurementWriteResponse = z.infer<typeof measurementWriteResponse>;

/** Optional arguments every hardened replace-all write accepts. */
const replaceMeta = {
  expectedVersion: z.number().int().min(0).optional(),
  actor: z.string().trim().min(1).max(200).optional(),
};

/** Optional idempotency key accepted by the measurements writes: a
 *  resend with the same key returns the first call's result with
 *  duplicate: true and writes nothing again. */
const idempotencyMeta = {
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
};

async function getCollectionVersion(
  ctx: Ctx,
  collection: CollectionName,
): Promise<number> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.collectionVersions)
    .where(eq(schema.collectionVersions.collection, collection));
  return rows[0]?.version ?? 0;
}

async function bumpCollectionVersion(
  ctx: Ctx,
  collection: CollectionName,
): Promise<number> {
  const db = ctx.db<typeof schema>();
  const current = await getCollectionVersion(ctx, collection);
  const next = current + 1;
  const rows = await db
    .select()
    .from(schema.collectionVersions)
    .where(eq(schema.collectionVersions.collection, collection));
  if (rows[0]) {
    await db
      .update(schema.collectionVersions)
      .set({ version: next })
      .where(eq(schema.collectionVersions.collection, collection));
  } else {
    await db
      .insert(schema.collectionVersions)
      .values({ collection, version: next });
  }
  return next;
}

async function readCollectionItems(
  ctx: Ctx,
  collection: CollectionName,
): Promise<CollectionItem[]> {
  const db = ctx.db<typeof schema>();
  switch (collection) {
    case "recommendations": {
      const rows = await db
        .select()
        .from(schema.recommendations)
        .orderBy(
          asc(schema.recommendations.sortOrder),
          asc(schema.recommendations.id),
        );
      return rows.map((r) => ({
        id: r.id,
        badge: r.badge,
        title: r.title,
        body: r.body,
        groupName: r.groupName,
        deadline: r.deadline,
        updatedAt: r.updatedAt,
      }));
    }
    case "readingProgress": {
      const rows = await db
        .select()
        .from(schema.readingProgress)
        .orderBy(
          asc(schema.readingProgress.sortOrder),
          asc(schema.readingProgress.id),
        );
      return rows.map((r) => ({
        id: r.id,
        groupName: r.groupName,
        title: r.title,
        progressText: r.progressText,
        todayGoalText: r.todayGoalText,
        deadlineText: r.deadlineText,
        paceText: r.paceText,
        note: r.note,
        currentChapter: r.currentChapter,
        goalChapter: r.goalChapter,
        updatedAt: r.updatedAt,
      }));
    }
    case "readingToday": {
      const rows = await db
        .select()
        .from(schema.readingToday)
        .orderBy(
          asc(schema.readingToday.sortOrder),
          asc(schema.readingToday.id),
        );
      return rows.map((r) => ({ id: r.id, title: r.title, text: r.text }));
    }
    case "measurements": {
      const rows = await db
        .select()
        .from(schema.measurements)
        .orderBy(asc(schema.measurements.id));
      return rows.map((m) => ({
        id: m.id,
        projectId: m.projectId,
        person: m.person,
        label: m.label,
        arrivalDate: m.arrivalDate,
        calendarDays: m.calendarDays,
        idleDays: m.idleDays,
        basis: m.basis,
        updatedAt: m.updatedAt,
      }));
    }
  }
}

/** SHA-256 of the measurements rows' normalized JSON: the rows
 *  sorted by id, each serialized with a fixed key order. Used as the
 *  contentHash of the measurements writes and as getState's
 *  measurementsHash, so a writer can re-read after a write and check
 *  that the stored content matches what the write reported. */
async function measurementsContentHash(
  items: CollectionItem[],
): Promise<string> {
  const rows = (items as MeasurementItem[])
    .map((m) => ({
      id: m.id,
      projectId: m.projectId,
      person: m.person,
      label: m.label,
      arrivalDate: m.arrivalDate,
      calendarDays: m.calendarDays,
      idleDays: m.idleDays,
      basis: m.basis,
      updatedAt: m.updatedAt,
    }))
    .sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(rows)),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Returns the stored result of an earlier call that used this
 *  idempotency key for the collection, or null when the key is new. */
async function findIdempotentResult(
  ctx: Ctx,
  collection: CollectionName,
  key: string,
): Promise<Record<string, unknown> | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.collectionIdempotencyKeys)
    .where(
      and(
        eq(schema.collectionIdempotencyKeys.collection, collection),
        eq(schema.collectionIdempotencyKeys.key, key),
      ),
    )
    .orderBy(desc(schema.collectionIdempotencyKeys.id))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return JSON.parse(row.resultJson) as Record<string, unknown>;
}

/** Stores a write's result under its idempotency key and prunes the
 *  collection's keys to the latest 100. */
async function storeIdempotentResult(
  ctx: Ctx,
  collection: CollectionName,
  key: string,
  result: Record<string, unknown>,
  nowMs: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.insert(schema.collectionIdempotencyKeys).values({
    collection,
    key,
    resultJson: JSON.stringify(result),
    createdAt: nowMs,
  });
  const recent = await db
    .select({ id: schema.collectionIdempotencyKeys.id })
    .from(schema.collectionIdempotencyKeys)
    .where(eq(schema.collectionIdempotencyKeys.collection, collection))
    .orderBy(desc(schema.collectionIdempotencyKeys.id))
    .limit(101);
  if (recent.length > 100) {
    const threshold = recent[99]?.id;
    if (threshold != null) {
      await db
        .delete(schema.collectionIdempotencyKeys)
        .where(
          and(
            eq(schema.collectionIdempotencyKeys.collection, collection),
            lt(schema.collectionIdempotencyKeys.id, threshold),
          ),
        );
    }
  }
}

/** Content key of one item: the fields that make up its substance.
 *  Ids and per-item update times are excluded, so resending the same
 *  content (in any order) is recognised as unchanged. */
function collectionItemKey(collection: CollectionName, item: CollectionItem): string {
  switch (collection) {
    case "recommendations": {
      const i = item as RecItem;
      return JSON.stringify([i.badge, i.title, i.body, i.groupName, i.deadline]);
    }
    case "readingProgress": {
      const i = item as ReadingItem;
      return JSON.stringify([
        i.groupName,
        i.title,
        i.progressText,
        i.todayGoalText,
        i.deadlineText,
        i.paceText,
        i.note,
        i.currentChapter,
        i.goalChapter,
      ]);
    }
    case "readingToday": {
      const i = item as ReadingTodayItem;
      return JSON.stringify([i.title, i.text]);
    }
    case "measurements": {
      const i = item as MeasurementItem;
      return JSON.stringify([
        i.projectId,
        i.person,
        i.label,
        i.arrivalDate,
        i.calendarDays,
        i.idleDays,
        i.basis,
      ]);
    }
  }
}

function sameCollectionContent(
  collection: CollectionName,
  a: CollectionItem[],
  b: CollectionItem[],
): boolean {
  if (a.length !== b.length) return false;
  const ka = a.map((i) => collectionItemKey(collection, i)).sort();
  const kb = b.map((i) => collectionItemKey(collection, i)).sort();
  return ka.every((k, idx) => k === kb[idx]);
}

/** Replaces a collection's rows with the given items. When
 *  preserveUpdatedAt is false (a normal write), an item whose id
 *  matches an existing row with unchanged content keeps that row's
 *  update time and only changed / new items are stamped with the
 *  server time (nowMs); when true (a restore), each item's stored
 *  update time is applied verbatim. Items keep their given ids when
 *  they carry one. */
async function applyCollectionItems(
  ctx: Ctx,
  collection: CollectionName,
  items: CollectionItem[],
  nowMs: number,
  preserveUpdatedAt: boolean,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  switch (collection) {
    case "recommendations": {
      const prev = new Map(
        (await db.select().from(schema.recommendations)).map((r) => [r.id, r]),
      );
      await db.delete(schema.recommendations);
      const counters: Record<string, number> = {};
      for (const raw of items) {
        const item = raw as RecItem;
        const order = counters[item.groupName] ?? 0;
        counters[item.groupName] = order + 1;
        const old = item.id != null ? prev.get(item.id) : undefined;
        const unchanged =
          old != null &&
          collectionItemKey(collection, old) ===
            collectionItemKey(collection, item);
        await db.insert(schema.recommendations).values({
          ...(item.id != null ? { id: item.id } : {}),
          badge: item.badge,
          title: item.title,
          body: item.body,
          groupName: item.groupName,
          deadline: item.deadline,
          sortOrder: order,
          updatedAt: preserveUpdatedAt
            ? item.updatedAt
            : unchanged
              ? (old?.updatedAt ?? null)
              : nowMs,
        });
      }
      return;
    }
    case "readingProgress": {
      const prev = new Map(
        (await db.select().from(schema.readingProgress)).map((r) => [r.id, r]),
      );
      await db.delete(schema.readingProgress);
      const counters: Record<string, number> = {};
      for (const raw of items) {
        const item = raw as ReadingItem;
        const order = counters[item.groupName] ?? 0;
        counters[item.groupName] = order + 1;
        const old = item.id != null ? prev.get(item.id) : undefined;
        const unchanged =
          old != null &&
          collectionItemKey(collection, old) ===
            collectionItemKey(collection, item);
        await db.insert(schema.readingProgress).values({
          ...(item.id != null ? { id: item.id } : {}),
          groupName: item.groupName,
          title: item.title,
          progressText: item.progressText,
          todayGoalText: item.todayGoalText,
          deadlineText: item.deadlineText,
          paceText: item.paceText,
          note: item.note,
          currentChapter: item.currentChapter,
          goalChapter: item.goalChapter,
          updatedAt: preserveUpdatedAt
            ? item.updatedAt
            : unchanged
              ? (old?.updatedAt ?? item.updatedAt)
              : item.updatedAt !== ""
                ? item.updatedAt
                : (old?.updatedAt ?? ""),
          sortOrder: order,
        });
      }
      return;
    }
    case "readingToday": {
      await db.delete(schema.readingToday);
      for (const [idx, raw] of items.entries()) {
        const item = raw as ReadingTodayItem;
        await db.insert(schema.readingToday).values({
          ...(item.id != null ? { id: item.id } : {}),
          title: item.title,
          text: item.text,
          sortOrder: idx,
        });
      }
      return;
    }
    case "measurements": {
      // Row ids stay stable across a replace: an item whose id
      // matches an existing row keeps that id; an item without an id
      // is matched to an existing row by its identity tuple
      // (projectId / person / label / arrivalDate) and keeps that
      // row's id. A kept row whose content is unchanged also keeps
      // its updatedAt; a changed or new row is stamped with nowMs
      // (or, on a restore, with the item's stored updatedAt).
      const prevRows = await db
        .select()
        .from(schema.measurements)
        .orderBy(asc(schema.measurements.id));
      const prevById = new Map(prevRows.map((r) => [r.id, r]));
      const claimed = new Set<number>();
      await db.delete(schema.measurements);
      for (const raw of items) {
        const item = raw as MeasurementItem;
        let old =
          item.id != null && !claimed.has(item.id)
            ? prevById.get(item.id)
            : undefined;
        if (!old && item.id == null) {
          old = prevRows.find(
            (r) =>
              !claimed.has(r.id) &&
              r.projectId === item.projectId &&
              r.person === item.person &&
              r.label === item.label &&
              r.arrivalDate === item.arrivalDate,
          );
        }
        const keepId = old?.id ?? item.id;
        if (old) claimed.add(old.id);
        const unchanged =
          old != null &&
          collectionItemKey(collection, old) ===
            collectionItemKey(collection, item);
        await db.insert(schema.measurements).values({
          ...(keepId != null ? { id: keepId } : {}),
          projectId: item.projectId,
          person: item.person,
          label: item.label,
          arrivalDate: item.arrivalDate,
          calendarDays: item.calendarDays,
          idleDays: item.idleDays,
          basis: item.basis,
          updatedAt: preserveUpdatedAt
            ? item.updatedAt
            : unchanged
              ? (old?.updatedAt ?? null)
              : nowMs,
        });
      }
      return;
    }
  }
}

/** Appends one history row for a replace and prunes the collection's
 *  history to its latest 50 rows. */
async function recordCollectionHistory(
  ctx: Ctx,
  collection: CollectionName,
  action: string,
  actor: string | null,
  before: CollectionItem[],
  after: CollectionItem[],
  nowMs: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.insert(schema.collectionHistory).values({
    collection,
    action,
    actor,
    beforeJson: JSON.stringify(before),
    afterJson: JSON.stringify(after),
    createdAt: nowMs,
  });
  const recent = await db
    .select({ id: schema.collectionHistory.id })
    .from(schema.collectionHistory)
    .where(eq(schema.collectionHistory.collection, collection))
    .orderBy(desc(schema.collectionHistory.id))
    .limit(51);
  if (recent.length > 50) {
    const threshold = recent[49]?.id;
    if (threshold != null) {
      await db
        .delete(schema.collectionHistory)
        .where(
          and(
            eq(schema.collectionHistory.collection, collection),
            lt(schema.collectionHistory.id, threshold),
          ),
        );
    }
  }
}

/** The shared flow of the hardened replace-all writes: version check,
 *  unchanged detection, apply, version bump, history record. The
 *  measurements write additionally passes opts: an idempotencyKey
 *  (a resend returns the stored first result with duplicate: true
 *  and writes nothing) and withContentHash (the result carries the
 *  contentHash of the collection after the write). Other collections
 *  pass no opts and behave exactly as before. */
async function replaceCollection(
  ctx: Ctx,
  collection: CollectionName,
  action: string,
  actor: string | undefined,
  expectedVersion: number | undefined,
  newItems: CollectionItem[],
  opts?: { idempotencyKey?: string; withContentHash?: boolean },
): Promise<ReplaceResponse> {
  const idempotencyKey = opts?.idempotencyKey;
  if (idempotencyKey !== undefined) {
    const stored = await findIdempotentResult(ctx, collection, idempotencyKey);
    if (stored) {
      return { ...(stored as unknown as ReplaceResponse), duplicate: true };
    }
  }
  const finish = async (
    result: ReplaceResponse,
    nowMs: number,
  ): Promise<ReplaceResponse> => {
    if (idempotencyKey !== undefined && result.ok) {
      await storeIdempotentResult(
        ctx,
        collection,
        idempotencyKey,
        result as Record<string, unknown>,
        nowMs,
      );
    }
    return result;
  };
  const currentVersion = await getCollectionVersion(ctx, collection);
  if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
    return { ok: false, error: "version_conflict", currentVersion };
  }
  const beforeItems = await readCollectionItems(ctx, collection);
  if (sameCollectionContent(collection, beforeItems, newItems)) {
    const result: ReplaceResponse = {
      ok: true,
      unchanged: true,
      version: currentVersion,
      ...(opts?.withContentHash
        ? { contentHash: await measurementsContentHash(beforeItems) }
        : {}),
    };
    return await finish(result, Date.now());
  }
  const nowMs = Date.now();
  await applyCollectionItems(ctx, collection, newItems, nowMs, false);
  const afterItems = await readCollectionItems(ctx, collection);
  const version = await bumpCollectionVersion(ctx, collection);
  await recordCollectionHistory(
    ctx,
    collection,
    action,
    actor ?? null,
    beforeItems,
    afterItems,
    nowMs,
  );
  ctx.invalidateQueries();
  const result: ReplaceResponse = {
    ok: true,
    count: afterItems.length,
    version,
    ...(opts?.withContentHash
      ? { contentHash: await measurementsContentHash(afterItems) }
      : {}),
  };
  return await finish(result, nowMs);
}

/** The shared flow of the item-level measurement writes
 *  (addMeasurement / updateMeasurement / deleteMeasurement):
 *  idempotency replay, version check, the single-row mutation
 *  (returning the affected row's id, or null when the target row
 *  does not exist), version bump, history record, contentHash.
 *  A missing row returns { ok: false, error: "not_found" } and
 *  writes nothing. */
async function writeMeasurementItem(
  ctx: Ctx,
  action: string,
  args: {
    expectedVersion?: number;
    actor?: string;
    idempotencyKey?: string;
  },
  mutate: (nowMs: number) => Promise<number | null>,
): Promise<MeasurementWriteResponse> {
  const collection: CollectionName = "measurements";
  if (args.idempotencyKey !== undefined) {
    const stored = await findIdempotentResult(
      ctx,
      collection,
      args.idempotencyKey,
    );
    if (stored) {
      return {
        ...(stored as unknown as MeasurementWriteResponse),
        duplicate: true,
      };
    }
  }
  const currentVersion = await getCollectionVersion(ctx, collection);
  if (
    args.expectedVersion !== undefined &&
    args.expectedVersion !== currentVersion
  ) {
    return { ok: false, error: "version_conflict", currentVersion };
  }
  const beforeItems = await readCollectionItems(ctx, collection);
  const nowMs = Date.now();
  const affectedId = await mutate(nowMs);
  if (affectedId == null) {
    return { ok: false, error: "not_found" };
  }
  const afterItems = await readCollectionItems(ctx, collection);
  const version = await bumpCollectionVersion(ctx, collection);
  await recordCollectionHistory(
    ctx,
    collection,
    action,
    args.actor ?? null,
    beforeItems,
    afterItems,
    nowMs,
  );
  ctx.invalidateQueries();
  const result: MeasurementWriteResponse = {
    ok: true,
    id: affectedId,
    version,
    contentHash: await measurementsContentHash(afterItems),
  };
  if (args.idempotencyKey !== undefined) {
    await storeIdempotentResult(
      ctx,
      collection,
      args.idempotencyKey,
      result as Record<string, unknown>,
      nowMs,
    );
  }
  return result;
}

export const Actions = {
  getState: defineAction({
    description:
      "Returns the full state for the schedule tabs: all projects, phases, reports (latest 100), imported progress memos, ideas (each with its tags, detail points, notes （追記）, and links), all day events, all day blocks (区間), the latest Habitica sync status (or null), interruptions, measurements (実測, each row with its updatedAt server time), measurementsVersion (the measurements collection's current version) and measurementsHash (SHA-256 of the measurements rows' normalized JSON in id order), the reading-progress rows shown on the 趣味 tab, and the task lists （決めること / 進行中・待ち） with their detail points and each task's seven display-classification fields (responsibility, taskNature, displayPolicy, displayFrom, reviewAt, parentItemId, waitingOn).",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx): Promise<StateOut> {
      const db = ctx.db<typeof schema>();
      const [
        projectRows,
        phaseRows,
        reportRows,
        memoRows,
        ideaRows,
        ideaPointRows,
        ideaNoteRows,
        ideaTagRows,
        ideaLinkRows,
        dayEventRows,
        dayBlockRows,
        habiticaSyncRows,
        interruptionRows,
        measurementRows,
        readingProgressRows,
        taskRows,
        taskPointRows,
      ] = await Promise.all([
          db
            .select()
            .from(schema.projects)
            .orderBy(
              asc(sql`${schema.projects.deadline} is null`),
              asc(schema.projects.deadline),
            ),
          db
            .select()
            .from(schema.phases)
            .orderBy(asc(schema.phases.sortOrder), asc(schema.phases.id)),
          db
            .select()
            .from(schema.reports)
            .orderBy(desc(schema.reports.id))
            .limit(100),
          db
            .select()
            .from(schema.memos)
            .orderBy(
              desc(schema.memos.date),
              desc(schema.memos.time),
              desc(schema.memos.id),
            ),
          db.select().from(schema.ideas).orderBy(desc(schema.ideas.id)),
          db
            .select()
            .from(schema.ideaPoints)
            .orderBy(asc(schema.ideaPoints.sortOrder), asc(schema.ideaPoints.id)),
          db
            .select()
            .from(schema.ideaNotes)
            .orderBy(asc(schema.ideaNotes.createdAt), asc(schema.ideaNotes.id)),
          db.select().from(schema.ideaTags).orderBy(asc(schema.ideaTags.id)),
          db.select().from(schema.ideaLinks).orderBy(asc(schema.ideaLinks.id)),
          db
            .select()
            .from(schema.dayEvents)
            .orderBy(asc(schema.dayEvents.date), asc(schema.dayEvents.startTime)),
          db
            .select()
            .from(schema.dayBlocks)
            .orderBy(
              asc(schema.dayBlocks.date),
              asc(schema.dayBlocks.startTime),
              asc(schema.dayBlocks.sortOrder),
              asc(schema.dayBlocks.id),
            ),
          db
            .select()
            .from(schema.habiticaSyncs)
            .orderBy(desc(schema.habiticaSyncs.id))
            .limit(1),
          db
            .select()
            .from(schema.interruptions)
            .orderBy(asc(schema.interruptions.date), asc(schema.interruptions.id)),
          db
            .select()
            .from(schema.measurements)
            .orderBy(
              asc(schema.measurements.projectId),
              asc(schema.measurements.arrivalDate),
              asc(schema.measurements.id),
            ),
          db
            .select()
            .from(schema.readingProgress)
            .orderBy(
              asc(schema.readingProgress.sortOrder),
              asc(schema.readingProgress.id),
            ),
          db
            .select()
            .from(schema.tasks)
            .orderBy(asc(schema.tasks.sortOrder), asc(schema.tasks.id)),
          db
            .select()
            .from(schema.taskPoints)
            .orderBy(
              asc(schema.taskPoints.sortOrder),
              asc(schema.taskPoints.id),
            ),
        ]);
      return {
        projects: projectRows.map((p) => ({
          id: p.id,
          parentId: p.parentId,
          title: p.title,
          kind: p.kind,
          owner: p.owner,
          startDate: p.startDate,
          deadline: p.deadline,
          venue: p.venue,
          status: p.status,
          note: p.note,
        })),
        phases: phaseRows.map((p) => ({
          id: p.id,
          projectId: p.projectId,
          name: p.name,
          owner: p.owner,
          startDate: p.startDate,
          endDate: p.endDate,
          progress: p.progress,
          workAmount: p.workAmount,
          unit: p.unit,
          sortOrder: p.sortOrder,
          note: p.note,
          status: p.status,
          completedAt: p.completedAt,
          dependsOnPhaseId: p.dependsOnPhaseId,
        })),
        reports: reportRows.map((r) => ({
          id: r.id,
          text: r.text,
          projectId: r.projectId,
          phaseId: r.phaseId,
          progressAfter: r.progressAfter,
          createdAt: r.createdAt.toISOString(),
        })),
        memos: memoRows.map((m) => ({
          id: m.id,
          date: m.date,
          time: m.time,
          text: m.text,
          workId: m.workId,
          phaseId: m.phaseId,
          progress: m.progress,
          key: m.key,
        })),
        ideas: ideaRows.map((i) => ({
          id: i.id,
          title: i.title,
          kind: i.kind,
          owner: i.owner,
          memo: i.memo,
          theme: i.theme,
          status: i.status,
          tags: ideaTagRows
            .filter((t) => t.ideaId === i.id)
            .map((t) => t.tag),
          createdAt: i.createdAt.toISOString(),
          updatedAt: (i.updatedAt ?? i.createdAt).toISOString(),
          points: ideaPointRows
            .filter((p) => p.ideaId === i.id)
            .map((p) => ({
              id: p.id,
              title: p.title,
              status: p.status,
              body: p.body,
            })),
          notes: ideaNoteRows
            .filter((n) => n.ideaId === i.id)
            .map((n) => ({
              id: n.id,
              text: n.text,
              createdAt: n.createdAt.toISOString(),
            })),
          links: ideaLinkRows
            .filter((l) => l.ideaId === i.id)
            .map((l) => ({
              id: l.id,
              targetType: l.targetType,
              targetId: l.targetId,
            })),
        })),
        dayEvents: dayEventRows.map(dayEventToOut),
        dayBlocks: dayBlockRows.map((b) => ({
          id: b.id,
          date: b.date,
          title: b.title,
          startTime: b.startTime,
          endTime: b.endTime,
          sortOrder: b.sortOrder,
        })),
        habiticaSync: habiticaSyncRows[0]
          ? habiticaSyncToOut(habiticaSyncRows[0])
          : null,
        interruptions: interruptionRows.map((r) => ({
          id: r.id,
          date: r.date,
          title: r.title,
          minutes: r.minutes,
          createdAt: r.createdAt.toISOString(),
        })),
        measurements: measurementRows.map((m) => ({
          id: m.id,
          projectId: m.projectId,
          person: m.person,
          label: m.label,
          arrivalDate: m.arrivalDate,
          calendarDays: m.calendarDays,
          idleDays: m.idleDays,
          basis: m.basis,
          updatedAt: m.updatedAt,
        })),
        measurementsVersion: await getCollectionVersion(ctx, "measurements"),
        measurementsHash: await measurementsContentHash(
          measurementRows.map((m) => ({
            id: m.id,
            projectId: m.projectId,
            person: m.person,
            label: m.label,
            arrivalDate: m.arrivalDate,
            calendarDays: m.calendarDays,
            idleDays: m.idleDays,
            basis: m.basis,
            updatedAt: m.updatedAt,
          })),
        ),
        readingProgress: readingProgressRows.map((r) => ({
          id: r.id,
          groupName: r.groupName,
          title: r.title,
          progressText: r.progressText,
          todayGoalText: r.todayGoalText,
          deadlineText: r.deadlineText,
          paceText: r.paceText,
          note: r.note,
          currentChapter: r.currentChapter,
          goalChapter: r.goalChapter,
          updatedAt: r.updatedAt,
          sortOrder: r.sortOrder,
        })),
        tasks: taskRows.map((t) => taskToOut(t, taskPointRows)),
      };
    },
  }),

  setMeasurements: defineAction({
    description:
      "Replaces the whole measurements (実測) list with the given rows. Each row records how long one draft of a project actually took: who wrote it, the draft label, the arrival date, calendar days per draft, days not written inside that span, and the basis for the arrival date. A row may carry its id: a row whose id matches an existing row keeps that id across the replace; a row without an id that matches an existing row on projectId / person / label / arrivalDate also keeps that row's id. Each row carries an updatedAt server time (returned by getState): rows whose content is unchanged keep their previous updatedAt, and only added or changed rows are stamped with the current server time. This is a hardened replace-all write: the measurements collection has a version (returned by getHome and getState, incremented on every actual replace); passing expectedVersion rejects the write with { ok: false, error: \"version_conflict\", currentVersion } when it differs from the current version, and passing actor records the caller's name in the change history. Passing idempotencyKey makes the write idempotent: resending the same key writes nothing again and returns the first call's result with duplicate: true (keys are kept for the latest 100 writes). Resending substantively identical content (item order aside) writes nothing and returns { ok: true, unchanged: true, version, contentHash }. A successful replace returns { ok: true, count, version, contentHash } with the new version and the SHA-256 of all measurement rows' normalized JSON in id order after the write.",
    request: z.object({
      measurements: z.array(measurementReplaceInput),
      ...replaceMeta,
      ...idempotencyMeta,
    }),
    response: replaceResponse,
    async handler(ctx, args): Promise<ReplaceResponse> {
      return await replaceCollection(
        ctx,
        "measurements",
        "setMeasurements",
        args.actor,
        args.expectedVersion,
        args.measurements.map((m) => ({
          id: m.id ?? null,
          projectId: m.projectId,
          person: m.person,
          label: m.label,
          arrivalDate: m.arrivalDate,
          calendarDays: m.calendarDays,
          idleDays: m.idleDays,
          basis: m.basis,
          updatedAt: null,
        })),
        { idempotencyKey: args.idempotencyKey, withContentHash: true },
      );
    },
  }),

  addMeasurement: defineAction({
    description:
      "Adds one measurement (実測) row: how long one draft of a project actually took (who wrote it, the draft label, the arrival date, calendar days per draft, days not written inside that span, and the basis for the arrival date). The new row is stamped with the server time as its updatedAt. This is a hardened write on the measurements collection: passing expectedVersion rejects the write with { ok: false, error: \"version_conflict\", currentVersion } when it differs from the collection's current version, and passing actor records the caller's name in the change history. Passing idempotencyKey makes the write idempotent: resending the same key writes nothing again and returns the first call's result with duplicate: true. On success the collection's version is incremented, the change is recorded in history, and the result is { ok: true, id, version, contentHash } with the new row's id, the new version, and the SHA-256 of all measurement rows' normalized JSON in id order after the write.",
    request: z.object({
      ...measurementInput.shape,
      ...replaceMeta,
      ...idempotencyMeta,
    }),
    response: measurementWriteResponse,
    async handler(ctx, args): Promise<MeasurementWriteResponse> {
      const db = ctx.db<typeof schema>();
      return await writeMeasurementItem(ctx, "addMeasurement", args, async (nowMs) => {
        const inserted = await db
          .insert(schema.measurements)
          .values({
            projectId: args.projectId,
            person: args.person,
            label: args.label,
            arrivalDate: args.arrivalDate,
            calendarDays: args.calendarDays,
            idleDays: args.idleDays,
            basis: args.basis,
            updatedAt: nowMs,
          })
          .returning({ id: schema.measurements.id });
        return inserted[0]?.id ?? null;
      });
    },
  }),

  updateMeasurement: defineAction({
    description:
      "Updates one measurement (実測) row, chosen by id, replacing all of its fields (project, person, draft label, arrival date, calendar days, idle days, basis) and stamping it with the server time as its updatedAt. This is a hardened write on the measurements collection: passing expectedVersion rejects the write with { ok: false, error: \"version_conflict\", currentVersion } when it differs from the collection's current version, and passing actor records the caller's name in the change history. Passing idempotencyKey makes the write idempotent: resending the same key writes nothing again and returns the first call's result with duplicate: true. A nonexistent id writes nothing and returns { ok: false, error: \"not_found\" }. On success the collection's version is incremented, the change is recorded in history, and the result is { ok: true, id, version, contentHash } with the new version and the SHA-256 of all measurement rows' normalized JSON in id order after the write.",
    request: z.object({
      id: z.number().int().min(1),
      ...measurementInput.shape,
      ...replaceMeta,
      ...idempotencyMeta,
    }),
    response: measurementWriteResponse,
    async handler(ctx, args): Promise<MeasurementWriteResponse> {
      const db = ctx.db<typeof schema>();
      return await writeMeasurementItem(ctx, "updateMeasurement", args, async (nowMs) => {
        const existing = await db
          .select({ id: schema.measurements.id })
          .from(schema.measurements)
          .where(eq(schema.measurements.id, args.id));
        if (!existing[0]) return null;
        await db
          .update(schema.measurements)
          .set({
            projectId: args.projectId,
            person: args.person,
            label: args.label,
            arrivalDate: args.arrivalDate,
            calendarDays: args.calendarDays,
            idleDays: args.idleDays,
            basis: args.basis,
            updatedAt: nowMs,
          })
          .where(eq(schema.measurements.id, args.id));
        return args.id;
      });
    },
  }),

  deleteMeasurement: defineAction({
    description:
      "Deletes one measurement (実測) row, chosen by id. This is a hardened write on the measurements collection: passing expectedVersion rejects the write with { ok: false, error: \"version_conflict\", currentVersion } when it differs from the collection's current version, and passing actor records the caller's name in the change history. Passing idempotencyKey makes the write idempotent: resending the same key writes nothing again and returns the first call's result with duplicate: true. A nonexistent id writes nothing and returns { ok: false, error: \"not_found\" }. On success the collection's version is incremented, the change is recorded in history, and the result is { ok: true, id, version, contentHash } with the deleted row's id, the new version, and the SHA-256 of all measurement rows' normalized JSON in id order after the write.",
    request: z.object({
      id: z.number().int().min(1),
      ...replaceMeta,
      ...idempotencyMeta,
    }),
    response: measurementWriteResponse,
    async handler(ctx, args): Promise<MeasurementWriteResponse> {
      const db = ctx.db<typeof schema>();
      return await writeMeasurementItem(ctx, "deleteMeasurement", args, async () => {
        const existing = await db
          .select({ id: schema.measurements.id })
          .from(schema.measurements)
          .where(eq(schema.measurements.id, args.id));
        if (!existing[0]) return null;
        await db
          .delete(schema.measurements)
          .where(eq(schema.measurements.id, args.id));
        return args.id;
      });
    },
  }),

  listHistory: defineAction({
    description:
      "Returns the change history of one replace-all collection (\"recommendations\", \"readingProgress\", \"readingToday\", or \"measurements\"), newest first, up to limit entries (at most the latest 50 are kept per collection). Each entry carries its id, the collection, the action that made the change, the actor recorded for it, the full before / after contents, and the server time of the change.",
    request: z.object({
      collection: collectionNameEnum,
      limit: z.number().int().min(1).max(50).default(50),
    }),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          collection: z.string(),
          action: z.string(),
          actor: z.string().nullable(),
          before: z.unknown(),
          after: z.unknown(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.collectionHistory)
        .where(eq(schema.collectionHistory.collection, args.collection))
        .orderBy(desc(schema.collectionHistory.id))
        .limit(args.limit);
      return {
        entries: rows.map((r) => ({
          id: r.id,
          collection: r.collection,
          action: r.action,
          actor: r.actor,
          before: JSON.parse(r.beforeJson) as unknown,
          after: JSON.parse(r.afterJson) as unknown,
          createdAt: new Date(r.createdAt).toISOString(),
        })),
      };
    },
  }),

  restoreHistory: defineAction({
    description:
      "Restores one history entry: the entry's \"before\" contents become the collection's current contents. The restore itself bumps the collection's version and is recorded in history (action \"restoreHistory\"); actor optionally names the caller. Returns { ok: true, collection, version } with the new version.",
    request: z.object({
      historyId: z.number().int().min(1),
      actor: z.string().trim().min(1).max(200).optional(),
    }),
    response: z.object({
      ok: z.literal(true),
      collection: z.string(),
      version: z.number(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; collection: string; version: number }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.collectionHistory)
        .where(eq(schema.collectionHistory.id, args.historyId));
      const row = rows[0];
      if (!row) {
        throw new Error("restoreHistory: 指定された履歴がありません");
      }
      const parsed = collectionNameEnum.safeParse(row.collection);
      if (!parsed.success) {
        throw new Error("restoreHistory: 履歴のコレクションが不正です");
      }
      const collection = parsed.data;
      const beforeItems = await readCollectionItems(ctx, collection);
      const restoreItems = JSON.parse(row.beforeJson) as CollectionItem[];
      const nowMs = Date.now();
      await applyCollectionItems(ctx, collection, restoreItems, nowMs, true);
      const afterItems = await readCollectionItems(ctx, collection);
      const version = await bumpCollectionVersion(ctx, collection);
      await recordCollectionHistory(
        ctx,
        collection,
        "restoreHistory",
        args.actor ?? null,
        beforeItems,
        afterItems,
        nowMs,
      );
      ctx.invalidateQueries();
      return { ok: true, collection, version };
    },
  }),

  createProject: defineAction({
    description:
      "Creates a project (work) together with its initial phases, e.g. from a manga or novel-prize template.",
    request: z.object({
      title: z.string().min(1),
      kind: kindEnum,
      owner: ownerEnum,
      startDate: dateStr,
      deadline: optDateStr,
      venue: z.string().default(""),
      note: z.string().default(""),
      parentId: z.number().nullable().default(null),
      phases: z.array(phaseInput).default([]),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.projects)
        .values({
          title: args.title,
          kind: args.kind,
          owner: args.owner,
          startDate: args.startDate,
          deadline: args.deadline,
          venue: args.venue,
          note: args.note,
          parentId: args.parentId,
        })
        .returning({ id: schema.projects.id });
      const project = inserted[0];
      if (!project) throw new Error("createProject: insert returned no rows");
      for (const [i, ph] of args.phases.entries()) {
        await db.insert(schema.phases).values({
          projectId: project.id,
          name: ph.name,
          owner: ph.owner,
          startDate: ph.startDate,
          endDate: ph.endDate,
          progress: 0,
          sortOrder: i,
        });
      }
      ctx.invalidateQueries();
      return { id: project.id };
    },
  }),

  updateProject: defineAction({
    description: "Updates a project's title, kind, owner, dates, or note.",
    request: z.object({
      id: z.number(),
      title: z.string().min(1),
      kind: kindEnum,
      owner: ownerEnum,
      startDate: dateStr,
      deadline: optDateStr,
      venue: z.string(),
      status: projectStatusEnum.default("active"),
      note: z.string(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.projects)
        .set({
          title: args.title,
          kind: args.kind,
          owner: args.owner,
          startDate: args.startDate,
          deadline: args.deadline,
          venue: args.venue,
          status: args.status,
          note: args.note,
        })
        .where(eq(schema.projects.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setProjectStatus: defineAction({
    description:
      "Sets a project's status: active (進行中), done (完了), or submitted (応募済み).",
    request: z.object({ id: z.number(), status: projectStatusEnum }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.projects)
        .set({ status: args.status })
        .where(eq(schema.projects.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteProject: defineAction({
    description:
      "Deletes a project, all of its phases, and any sub-projects (小項目) hanging under it, together with their phases.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const children = await db
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(eq(schema.projects.parentId, args.id));
      const ids = [args.id, ...children.map((c) => c.id)];
      for (const pid of ids) {
        await db
          .delete(schema.phases)
          .where(eq(schema.phases.projectId, pid));
        await db
          .update(schema.reports)
          .set({ projectId: null, phaseId: null })
          .where(eq(schema.reports.projectId, pid));
        await db
          .delete(schema.projects)
          .where(eq(schema.projects.id, pid));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addPhase: defineAction({
    description:
      "Adds one phase (工程) to a project. Dates may be null (日付未定). sortOrder is always max+1 so it never collides.",
    request: z.object({
      projectId: z.number(),
      name: z.string().min(1),
      owner: ownerEnum,
      startDate: optDateStr.default(null),
      endDate: optDateStr.default(null),
      progress: z.number().int().min(0).max(100).default(0),
      workAmount: z.number().positive().nullable().default(null),
      unit: z.string().default(""),
      note: z.string().default(""),
      status: phaseStatusEnum.default("not_started"),
      completedAt: optDateStr.default(null),
      dependsOnPhaseId: z.number().nullable().default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const siblings = await db
        .select({ sortOrder: schema.phases.sortOrder })
        .from(schema.phases)
        .where(eq(schema.phases.projectId, args.projectId));
      const nextOrder =
        siblings.reduce((max, s) => Math.max(max, s.sortOrder), -1) + 1;
      const done = args.status === "done";
      const inserted = await db
        .insert(schema.phases)
        .values({
          projectId: args.projectId,
          name: args.name,
          owner: args.owner,
          startDate: args.startDate,
          endDate: args.endDate,
          progress: done ? 100 : args.progress,
          workAmount: args.workAmount,
          unit: args.unit,
          note: args.note,
          status: args.status,
          completedAt: done ? args.completedAt : null,
          dependsOnPhaseId: args.dependsOnPhaseId,
          sortOrder: nextOrder,
        })
        .returning({ id: schema.phases.id });
      const row = inserted[0];
      if (!row) throw new Error("addPhase: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updatePhase: defineAction({
    description:
      "Updates a phase's name, owner, planned dates (nullable), progress, status, completion date, predecessor, work amount, or note.",
    request: z.object({
      id: z.number(),
      name: z.string().min(1),
      owner: ownerEnum,
      startDate: optDateStr,
      endDate: optDateStr,
      progress: z.number().int().min(0).max(100),
      workAmount: z.number().positive().nullable(),
      unit: z.string(),
      note: z.string(),
      status: phaseStatusEnum.default("not_started"),
      completedAt: optDateStr.default(null),
      dependsOnPhaseId: z.number().nullable().default(null),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const done = args.status === "done";
      await db
        .update(schema.phases)
        .set({
          name: args.name,
          owner: args.owner,
          startDate: args.startDate,
          endDate: args.endDate,
          progress: done ? 100 : args.progress,
          workAmount: args.workAmount,
          unit: args.unit,
          note: args.note,
          status: args.status,
          completedAt: done ? args.completedAt : null,
          dependsOnPhaseId:
            args.dependsOnPhaseId === args.id ? null : args.dependsOnPhaseId,
        })
        .where(eq(schema.phases.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setPhaseStatus: defineAction({
    description:
      "Sets a phase's status. Marking done also sets progress to 100 and records the completion date; undoing completion clears the date.",
    request: z.object({
      id: z.number(),
      status: phaseStatusEnum,
      completedAt: optDateStr.default(null),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      if (args.status === "done") {
        await db
          .update(schema.phases)
          .set({
            status: "done",
            progress: 100,
            completedAt: args.completedAt,
          })
          .where(eq(schema.phases.id, args.id));
      } else {
        await db
          .update(schema.phases)
          .set({ status: args.status, completedAt: null })
          .where(eq(schema.phases.id, args.id));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  movePhase: defineAction({
    description:
      "Moves a phase one step up or down within its project, renumbering all sibling sortOrders sequentially so duplicates are repaired.",
    request: z.object({
      id: z.number(),
      direction: z.enum(["up", "down"]),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const target = await db
        .select()
        .from(schema.phases)
        .where(eq(schema.phases.id, args.id));
      const row = target[0];
      if (!row) return { ok: true };
      const siblings = await db
        .select()
        .from(schema.phases)
        .where(eq(schema.phases.projectId, row.projectId))
        .orderBy(asc(schema.phases.sortOrder), asc(schema.phases.id));
      const idx = siblings.findIndex((s) => s.id === args.id);
      const swapIdx = args.direction === "up" ? idx - 1 : idx + 1;
      if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) {
        // Already at the edge: still renumber sequentially to repair duplicates.
        for (const [i, s] of siblings.entries()) {
          if (s.sortOrder !== i) {
            await db
              .update(schema.phases)
              .set({ sortOrder: i })
              .where(eq(schema.phases.id, s.id));
          }
        }
        ctx.invalidateQueries();
        return { ok: true };
      }
      const reordered = [...siblings];
      const [moved] = reordered.splice(idx, 1);
      if (moved) reordered.splice(swapIdx, 0, moved);
      for (const [i, s] of reordered.entries()) {
        if (s.sortOrder !== i) {
          await db
            .update(schema.phases)
            .set({ sortOrder: i })
            .where(eq(schema.phases.id, s.id));
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deletePhase: defineAction({
    description: "Deletes one phase from a project.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.reports)
        .set({ phaseId: null })
        .where(eq(schema.reports.phaseId, args.id));
      await db.delete(schema.phases).where(eq(schema.phases.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addReport: defineAction({
    description:
      "Records a free-text progress report; when a phase and progress are given, also sets that phase's progress.",
    request: z.object({
      text: z.string().min(1),
      projectId: z.number().nullable().default(null),
      phaseId: z.number().nullable().default(null),
      progress: z.number().int().min(0).max(100).nullable().default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.phaseId != null && args.progress != null) {
        const rows = await db
          .select({ status: schema.phases.status })
          .from(schema.phases)
          .where(eq(schema.phases.id, args.phaseId));
        const cur = rows[0]?.status;
        if (args.progress >= 100) {
          const now = new Date();
          const mm = String(now.getMonth() + 1).padStart(2, "0");
          const dd = String(now.getDate()).padStart(2, "0");
          await db
            .update(schema.phases)
            .set({
              progress: 100,
              status: "done",
              completedAt: `${now.getFullYear()}-${mm}-${dd}`,
            })
            .where(eq(schema.phases.id, args.phaseId));
        } else if (cur === "done") {
          await db
            .update(schema.phases)
            .set({
              progress: args.progress,
              status: args.progress === 0 ? "not_started" : "in_progress",
              completedAt: null,
            })
            .where(eq(schema.phases.id, args.phaseId));
        } else if (
          args.progress > 0 &&
          (cur === "not_started" || cur === "on_hold")
        ) {
          // Reporting progress on an untouched or held phase means work
          // has started: move it to in_progress automatically.
          await db
            .update(schema.phases)
            .set({ progress: args.progress, status: "in_progress" })
            .where(eq(schema.phases.id, args.phaseId));
        } else {
          await db
            .update(schema.phases)
            .set({ progress: args.progress })
            .where(eq(schema.phases.id, args.phaseId));
        }
      }
      const inserted = await db
        .insert(schema.reports)
        .values({
          text: args.text,
          projectId: args.projectId,
          phaseId: args.phaseId,
          progressAfter:
            args.phaseId != null ? args.progress : null,
        })
        .returning({ id: schema.reports.id });
      const row = inserted[0];
      if (!row) throw new Error("addReport: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteReport: defineAction({
    description: "Deletes one report log entry.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.reports).where(eq(schema.reports.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  importMemos: defineAction({
    description:
      "Imports progress memos (進捗メモ) in bulk. Memos whose key already exists are skipped; only new memos are added. Importing never changes any phase's progress — memos are display only.",
    request: z.object({
      memos: z.array(memoInput).max(1000),
    }),
    response: z.object({ added: z.number(), skipped: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ key: schema.memos.key })
        .from(schema.memos);
      const seen = new Set(existing.map((r) => r.key));
      let added = 0;
      let skipped = 0;
      for (const m of args.memos) {
        if (seen.has(m.key)) {
          skipped += 1;
          continue;
        }
        seen.add(m.key);
        await db.insert(schema.memos).values({
          date: m.date,
          time: m.time,
          text: m.text,
          workId: m.workId,
          phaseId: m.phaseId,
          progress: m.progress,
          key: m.key,
        });
        added += 1;
      }
      if (added > 0) ctx.invalidateQueries();
      return { added, skipped };
    },
  }),

  deleteMemo: defineAction({
    description: "Deletes one imported progress memo, by id or by key.",
    request: z.object({
      id: z.number().optional(),
      key: z.string().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      if (args.id != null) {
        await db.delete(schema.memos).where(eq(schema.memos.id, args.id));
      } else if (args.key != null) {
        await db.delete(schema.memos).where(eq(schema.memos.key, args.key));
      } else {
        throw new Error("deleteMemo: id か key のどちらかを指定してください");
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addIdea: defineAction({
    description:
      "Records a creative idea with no deadline or venue yet (アイデア置き場). New ideas start at status 検討中 (considering).",
    request: z.object({
      title: z.string().trim().min(1).max(300),
      kind: ideaKindEnum,
      owner: ownerEnum,
      memo: z.string().max(5000).default(""),
      theme: z.string().trim().max(100).default(""),
      status: ideaStatusEnum.default("considering"),
      tags: ideaTagsInput.default([]),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.ideas)
        .values({
          title: args.title,
          kind: args.kind,
          owner: args.owner,
          memo: args.memo,
          theme: args.theme,
          status: args.status,
        })
        .returning({ id: schema.ideas.id });
      const row = inserted[0];
      if (!row) throw new Error("addIdea: insert returned no rows");
      for (const tag of [...new Set(args.tags)]) {
        await db
          .insert(schema.ideaTags)
          .values({ ideaId: row.id, tag });
      }
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateIdea: defineAction({
    description:
      "Updates an idea's title, kind, owner, memo, theme, status, and tags (the tag list replaces the idea's current tags), and stamps its update time.",
    request: z.object({
      id: z.number(),
      title: z.string().trim().min(1).max(300),
      kind: ideaKindEnum,
      owner: ownerEnum,
      memo: z.string().max(5000),
      theme: z.string().trim().max(100),
      status: ideaStatusEnum,
      tags: ideaTagsInput,
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.ideas)
        .set({
          title: args.title,
          kind: args.kind,
          owner: args.owner,
          memo: args.memo,
          theme: args.theme,
          status: args.status,
          updatedAt: new Date(),
        })
        .where(eq(schema.ideas.id, args.id));
      await db
        .delete(schema.ideaTags)
        .where(eq(schema.ideaTags.ideaId, args.id));
      for (const tag of [...new Set(args.tags)]) {
        await db
          .insert(schema.ideaTags)
          .values({ ideaId: args.id, tag });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteIdea: defineAction({
    description:
      "Deletes one idea, together with its points, notes （追記）, and links (including links from other ideas that point at it).",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await deleteIdeaCascade(ctx, args.id);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addIdeaPoint: defineAction({
    description:
      "Adds one detail point （論点ごとの点： title, status, and body) to an idea and stamps the idea's update time.",
    request: z.object({
      ideaId: z.number(),
      title: z.string().trim().min(1).max(300),
      status: z.string().max(100).default(""),
      body: z.string().max(5000).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const siblings = await db
        .select()
        .from(schema.ideaPoints)
        .where(eq(schema.ideaPoints.ideaId, args.ideaId));
      const sortOrder =
        siblings.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
      const inserted = await db
        .insert(schema.ideaPoints)
        .values({
          ideaId: args.ideaId,
          title: args.title,
          status: args.status,
          body: args.body,
          sortOrder,
        })
        .returning({ id: schema.ideaPoints.id });
      const row = inserted[0];
      if (!row) throw new Error("addIdeaPoint: insert returned no rows");
      await touchIdea(ctx, args.ideaId);
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateIdeaPoint: defineAction({
    description:
      "Updates one idea point's title, status, and body, and stamps the idea's update time.",
    request: z.object({
      id: z.number(),
      title: z.string().trim().min(1).max(300),
      status: z.string().max(100),
      body: z.string().max(5000),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.ideaPoints)
        .where(eq(schema.ideaPoints.id, args.id));
      const point = rows[0];
      if (!point) throw new Error("updateIdeaPoint: 点が見つかりません");
      await db
        .update(schema.ideaPoints)
        .set({ title: args.title, status: args.status, body: args.body })
        .where(eq(schema.ideaPoints.id, args.id));
      await touchIdea(ctx, point.ideaId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteIdeaPoint: defineAction({
    description:
      "Deletes one idea point and stamps the idea's update time.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.ideaPoints)
        .where(eq(schema.ideaPoints.id, args.id));
      const point = rows[0];
      if (!point) throw new Error("deleteIdeaPoint: 点が見つかりません");
      await db
        .delete(schema.ideaPoints)
        .where(eq(schema.ideaPoints.id, args.id));
      await touchIdea(ctx, point.ideaId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addIdeaNote: defineAction({
    description:
      "Appends one dated note （追記） to an idea; notes stack oldest-first and never overwrite the memo. Stamps the idea's update time.",
    request: z.object({
      ideaId: z.number(),
      text: z.string().trim().min(1).max(5000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.ideaNotes)
        .values({ ideaId: args.ideaId, text: args.text })
        .returning({ id: schema.ideaNotes.id });
      const row = inserted[0];
      if (!row) throw new Error("addIdeaNote: insert returned no rows");
      await touchIdea(ctx, args.ideaId);
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  addIdeaLink: defineAction({
    description:
      "Links an idea to another idea, a task, or a project （作品）. Self-links and duplicates are rejected; the target's current title is resolved at display time.",
    request: z.object({
      ideaId: z.number(),
      targetType: ideaLinkTargetEnum,
      targetId: z.number(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.targetType === "idea" && args.targetId === args.ideaId) {
        throw new Error("自分自身への関連付けはできません");
      }
      const ideaRows = await db
        .select()
        .from(schema.ideas)
        .where(eq(schema.ideas.id, args.ideaId));
      if (!ideaRows[0]) throw new Error("addIdeaLink: アイデアが見つかりません");
      const targetExists =
        args.targetType === "idea"
          ? (await db.select().from(schema.ideas).where(eq(schema.ideas.id, args.targetId)))[0]
          : args.targetType === "task"
            ? (await db.select().from(schema.tasks).where(eq(schema.tasks.id, args.targetId)))[0]
            : (await db.select().from(schema.projects).where(eq(schema.projects.id, args.targetId)))[0];
      if (!targetExists) throw new Error("addIdeaLink: 関連付けの対象が見つかりません");
      const dup = await db
        .select()
        .from(schema.ideaLinks)
        .where(
          and(
            eq(schema.ideaLinks.ideaId, args.ideaId),
            eq(schema.ideaLinks.targetType, args.targetType),
            eq(schema.ideaLinks.targetId, args.targetId),
          ),
        );
      if (dup[0]) throw new Error("その関連付けはすでに追加されています");
      const inserted = await db
        .insert(schema.ideaLinks)
        .values({
          ideaId: args.ideaId,
          targetType: args.targetType,
          targetId: args.targetId,
        })
        .returning({ id: schema.ideaLinks.id });
      const row = inserted[0];
      if (!row) throw new Error("addIdeaLink: insert returned no rows");
      await touchIdea(ctx, args.ideaId);
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteIdeaLink: defineAction({
    description:
      "Removes one idea link and stamps the idea's update time.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.ideaLinks)
        .where(eq(schema.ideaLinks.id, args.id));
      const link = rows[0];
      if (!link) throw new Error("deleteIdeaLink: 関連付けが見つかりません");
      await db.delete(schema.ideaLinks).where(eq(schema.ideaLinks.id, args.id));
      await touchIdea(ctx, link.ideaId);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  convertIdeaToTask: defineAction({
    description:
      "Turns an idea into one task in the 泉さんが決めること (decide) group, carrying over the title and memo (as the task summary) and the idea's points (as the task's detail points, with their title, status, and body), and removes the idea with its notes and links.",
    request: z.object({ ideaId: z.number() }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.ideas)
        .where(eq(schema.ideas.id, args.ideaId));
      const idea = rows[0];
      if (!idea) throw new Error("convertIdeaToTask: アイデアが見つかりません");
      const siblings = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.groupName, "decide"));
      const sortOrder =
        siblings.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
      const inserted = await db
        .insert(schema.tasks)
        .values({
          groupName: "decide",
          category: "",
          title: idea.title,
          summary: idea.memo,
          intro: "",
          axisDeadline: "",
          axisEase: "",
          axisBrain: "",
          axisPractical: "",
          sortOrder,
        })
        .returning({ id: schema.tasks.id });
      const task = inserted[0];
      if (!task) throw new Error("convertIdeaToTask: task insert failed");
      const ideaPointRows = await db
        .select()
        .from(schema.ideaPoints)
        .where(eq(schema.ideaPoints.ideaId, args.ideaId))
        .orderBy(asc(schema.ideaPoints.sortOrder), asc(schema.ideaPoints.id));
      for (const [i, p] of ideaPointRows.entries()) {
        await db.insert(schema.taskPoints).values({
          taskId: task.id,
          title: p.title,
          status: p.status,
          body: p.body,
          sortOrder: i,
        });
      }
      await deleteIdeaCascade(ctx, args.ideaId);
      ctx.invalidateQueries();
      return { id: task.id };
    },
  }),

  convertIdea: defineAction({
    description:
      "Turns an idea into a project with the given dates, venue, and initial phases, and removes the idea.",
    request: z.object({
      ideaId: z.number(),
      title: z.string().min(1),
      kind: kindEnum,
      owner: ownerEnum,
      startDate: dateStr,
      deadline: optDateStr,
      venue: z.string().default(""),
      note: z.string().default(""),
      phases: z.array(phaseInput).default([]),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.projects)
        .values({
          title: args.title,
          kind: args.kind,
          owner: args.owner,
          startDate: args.startDate,
          deadline: args.deadline,
          venue: args.venue,
          note: args.note,
        })
        .returning({ id: schema.projects.id });
      const project = inserted[0];
      if (!project) throw new Error("convertIdea: insert returned no rows");
      for (const [i, ph] of args.phases.entries()) {
        await db.insert(schema.phases).values({
          projectId: project.id,
          name: ph.name,
          owner: ph.owner,
          startDate: ph.startDate,
          endDate: ph.endDate,
          progress: 0,
          sortOrder: i,
        });
      }
      await deleteIdeaCascade(ctx, args.ideaId);
      ctx.invalidateQueries();
      return { id: project.id };
    },
  }),

  /* ---------- day blocks (区間) and Habitica link ---------- */

  addDayBlock: defineAction({
    description:
      "Adds a time block (区間) to one day of the 今日の予定 tab: an approximate span that opens up to hold point schedule entries one by one, each with its own done check.",
    request: z.object({
      date: dateStr,
      title: z.string().trim().max(100).default(""),
      startTime: timeStr,
      endTime: timeStr,
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      if (args.endTime <= args.startTime) {
        throw new Error("区間の終了時刻は開始時刻より後にしてください");
      }
      const db = ctx.db<typeof schema>();
      const sameDay = await db
        .select({ sortOrder: schema.dayBlocks.sortOrder })
        .from(schema.dayBlocks)
        .where(eq(schema.dayBlocks.date, args.date));
      const sortOrder =
        sameDay.reduce((max, b) => Math.max(max, b.sortOrder), -1) + 1;
      const inserted = await db
        .insert(schema.dayBlocks)
        .values({
          date: args.date,
          title: args.title,
          startTime: args.startTime,
          endTime: args.endTime,
          sortOrder,
        })
        .returning({ id: schema.dayBlocks.id });
      const row = inserted[0];
      if (!row) throw new Error("addDayBlock: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateDayBlock: defineAction({
    description:
      "Updates a time block's (区間) label and span. The block's date does not change.",
    request: z.object({
      id: z.number(),
      title: z.string().trim().max(100).default(""),
      startTime: timeStr,
      endTime: timeStr,
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      if (args.endTime <= args.startTime) {
        throw new Error("区間の終了時刻は開始時刻より後にしてください");
      }
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.dayBlocks)
        .set({
          title: args.title,
          startTime: args.startTime,
          endTime: args.endTime,
        })
        .where(eq(schema.dayBlocks.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteDayBlock: defineAction({
    description:
      "Deletes a time block (区間). Entries that were inside it are kept and become standalone entries at their own times.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.dayEvents)
        .set({ blockId: null })
        .where(eq(schema.dayEvents.blockId, args.id));
      await db
        .delete(schema.dayBlocks)
        .where(eq(schema.dayBlocks.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  requestHabiticaSync: defineAction({
    description:
      "Starts a Habitica sync for the day schedule entries: a background task matches entries that sit in time blocks (and standalone entries) to Habitica dailies/todos by exact title, stores the link, and scores the linked Habitica task up for every entry checked done here. It never creates or deletes Habitica tasks. The outcome is stored by applyHabiticaSync and shown as the latest sync status.",
    request: z.object({}),
    response: z.object({ ok: z.literal(true), started: z.boolean() }),
    async handler(ctx): Promise<{ ok: true; started: boolean }> {
      const db = ctx.db<typeof schema>();
      const events = await db
        .select()
        .from(schema.dayEvents)
        .orderBy(asc(schema.dayEvents.date), asc(schema.dayEvents.id));
      const linked = events
        .filter((e) => e.habiticaId != null)
        .map((e) => ({
          eventId: e.id,
          title: e.title,
          date: e.date,
          done: e.done,
          habiticaId: e.habiticaId,
        }));
      const unlinked = events
        .filter((e) => e.habiticaId == null)
        .map((e) => ({
          eventId: e.id,
          title: e.title,
          date: e.date,
          done: e.done,
        }));
      const closeLatest = async (
        status: "done" | "failed",
        message: string,
      ) => {
        const now = Date.now();
        await db.insert(schema.habiticaSyncs).values({
          status,
          message,
          startedAt: now,
          finishedAt: now,
        });
      };
      if (linked.length === 0 && unlinked.length === 0) {
        await closeLatest("done", "連動できる予定がありませんでした");
        ctx.invalidateQueries();
        return { ok: true, started: false };
      }
      const running = await db
        .select()
        .from(schema.habiticaSyncs)
        .where(eq(schema.habiticaSyncs.status, "running"))
        .orderBy(desc(schema.habiticaSyncs.id))
        .limit(1);
      if (running[0]) {
        return { ok: true, started: false };
      }
      const insertedSync = await db
        .insert(schema.habiticaSyncs)
        .values({
          status: "running",
          message: "",
          startedAt: Date.now(),
          finishedAt: null,
        })
        .returning({ id: schema.habiticaSyncs.id });
      const syncRow = insertedSync[0];
      const failStart = async () => {
        if (!syncRow) return;
        await db
          .update(schema.habiticaSyncs)
          .set({
            status: "failed",
            message: "同期の担当を起動できませんでした",
            finishedAt: Date.now(),
          })
          .where(eq(schema.habiticaSyncs.id, syncRow.id));
      };
      const message = [
        "タスク・スケジュールスペースの「今日の予定」と Habitica の連動を行ってください。",
        "",
        "手順:",
        "1. Habiticaコネクタの説明書 ~/workspace/custom-connectors/custom.habitica/CONNECTOR.md を読み、その手順に従ってください。最初に読み取り専用の確認（user の読み取り）で接続を確かめてください。",
        "2. ヘルパーで dailys と todos の両方を読み取ってください（habitica.py tasks --type dailys と habitica.py tasks --type todos）。",
        "3. 「対応付け済み」の各項目について: habiticaId に対応するタスクが Habitica 側にあり、こちらの done が true で、Habitica 側の completed が false なら、そのタスクを score --direction up で済にしてください。こちらが未完了のものは Habitica 側を変更しないでください（チェックを外す方向の同期はしません）。",
        "4. 「未対応」の各項目について: dailys と todos の中に、text が題名と完全一致するタスクがちょうど1件だけあれば対応付けの対象にします。0件、または同名が2件以上ある場合は対応付けしないでください。対応付けできて、こちらが done なら、そのタスクも score --direction up で済にしてください。",
        "5. Habitica のタスクの作成・削除・題名やメモの変更はしないでください。読み取りと、済にする score だけを行ってください。",
        "6. 終わったら、スペースのアクション applyHabiticaSync を必ず呼んで結果を保存してください（成功・失敗どちらの場合も）。links には今回新しく対応付けできた項目だけを {eventId, habiticaId} で入れ、scores には今回 Habitica 側を済にした項目を {eventId, habiticaId} で入れてください。message には、対応付けできた件数・済にした件数・できなかった項目とその理由を、短い日本語で書いてください。接続できない等の理由で何もできなかった場合は ok を false にして、その理由を message に書いてください。",
        "",
        `対応付け済み（JSON）: ${JSON.stringify(linked)}`,
        `未対応（JSON）: ${JSON.stringify(unlinked)}`,
      ].join("\n");
      try {
        const res = await ctx.agent.spawnTask(message, {
          expectsAction: "applyHabiticaSync",
          dedupeKey: "habitica-sync",
        });
        if (!res.ok) await failStart();
      } catch {
        await failStart();
      }
      ctx.invalidateQueries();
      return { ok: true, started: true };
    },
  }),

  applyHabiticaSync: defineAction({
    description:
      "Stores the result of a Habitica sync run: saves the title-matched links (eventId → habiticaId) onto the day schedule entries and closes the latest running sync record with the given status and message. Called by the background sync task; also safe to call with ok=false to record a failure.",
    request: z.object({
      ok: z.boolean(),
      message: z.string().max(500).default(""),
      links: z
        .array(
          z.object({
            eventId: z.number(),
            habiticaId: z.string().min(1).max(100),
          }),
        )
        .max(200)
        .default([]),
      scores: z
        .array(
          z.object({
            eventId: z.number(),
            habiticaId: z.string().min(1).max(100),
          }),
        )
        .max(200)
        .default([]),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const byId = new Map(
        (await db.select().from(schema.dayEvents)).map((e) => [e.id, e]),
      );
      for (const link of args.links) {
        const ev = byId.get(link.eventId);
        if (!ev) continue;
        if (ev.habiticaId != null && ev.habiticaId !== link.habiticaId) {
          continue;
        }
        await db
          .update(schema.dayEvents)
          .set({ habiticaId: link.habiticaId })
          .where(eq(schema.dayEvents.id, link.eventId));
      }
      for (const s of args.scores) {
        const ev = byId.get(s.eventId);
        if (!ev || ev.habiticaId !== s.habiticaId) continue;
        if (!ev.done) {
          await db
            .update(schema.dayEvents)
            .set({ done: true, doneAt: new Date().toISOString() })
            .where(eq(schema.dayEvents.id, s.eventId));
        }
      }
      const now = Date.now();
      const running = await db
        .select()
        .from(schema.habiticaSyncs)
        .where(eq(schema.habiticaSyncs.status, "running"))
        .orderBy(desc(schema.habiticaSyncs.id))
        .limit(1);
      const status = args.ok ? "done" : "failed";
      if (running[0]) {
        await db
          .update(schema.habiticaSyncs)
          .set({ status, message: args.message, finishedAt: now })
          .where(eq(schema.habiticaSyncs.id, running[0].id));
      } else {
        await db.insert(schema.habiticaSyncs).values({
          status,
          message: args.message,
          startedAt: now,
          finishedAt: now,
        });
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addDayEvent: defineAction({
    description:
      "Adds one schedule entry for a single day (今日の予定タブ). kind=range takes a start and end time; kind=point takes only a time (a momentary task); kind=all_day takes no time (done in spare moments). A point entry can sit inside a time block (区間) of the same date via blockId, and can carry a Habitica task id (habiticaId) it is linked to. Adding an entry explicitly clears any deletion tombstone with the same date, title, and kind, so the entry can be imported again afterwards.",
    request: z.object({
      title: z.string().trim().min(1),
      date: dateStr,
      kind: dayEventKindEnum.default("range"),
      startTime: timeStr.default("00:00"),
      endTime: timeStr.nullable().default(null),
      priority: z.number().int().min(0).max(99).default(0),
      carryOver: z.boolean().default(false),
      blockId: z.number().nullable().default(null),
      habiticaId: z.string().trim().min(1).max(100).nullable().default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      if (args.kind === "range") {
        if (args.endTime == null) {
          throw new Error("時間の予定には終了時刻が必要です");
        }
        if (args.endTime <= args.startTime) {
          throw new Error("終了時刻は開始時刻より後にしてください");
        }
      }
      const blockId = await resolveBlockId(
        ctx,
        args.blockId,
        args.kind,
        args.date,
      );
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.dayEvents)
        .values({
          title: args.title,
          date: args.date,
          kind: args.kind,
          startTime: args.kind === "all_day" ? "00:00" : args.startTime,
          endTime: args.kind === "range" ? args.endTime : null,
          priority: args.priority,
          carryOver: args.kind === "all_day" ? false : args.carryOver,
          blockId,
          habiticaId: args.habiticaId,
        })
        .returning({ id: schema.dayEvents.id });
      const row = inserted[0];
      if (!row) throw new Error("addDayEvent: insert returned no rows");
      // An explicit add clears the deletion tombstone for the same
      // date / title / kind, so future imports accept it again.
      await db
        .delete(schema.deletedDayEvents)
        .where(
          and(
            eq(schema.deletedDayEvents.date, args.date),
            eq(schema.deletedDayEvents.title, args.title),
            eq(schema.deletedDayEvents.kind, args.kind),
          ),
        );
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateDayEvent: defineAction({
    description:
      "Updates a single-day schedule entry, including its kind (range / point / all_day). When blockId is passed, the entry's time block (区間) membership changes with it (null takes it out of its block); when blockId is omitted, membership is kept. When habiticaId is passed, the Habitica link changes; when omitted, it is kept. When doneAt is passed, the recorded completion time (済にした時刻) is also rewritten; when omitted, it is left as is.",
    request: z.object({
      id: z.number(),
      title: z.string().trim().min(1),
      date: dateStr,
      kind: dayEventKindEnum.default("range"),
      startTime: timeStr.default("00:00"),
      endTime: timeStr.nullable().default(null),
      priority: z.number().int().min(0).max(99).default(0),
      carryOver: z.boolean().default(false),
      blockId: z.number().nullable().optional(),
      habiticaId: z.string().trim().min(1).max(100).nullable().optional(),
      doneAt: isoDateTime.nullable().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      if (args.kind === "range") {
        if (args.endTime == null) {
          throw new Error("時間の予定には終了時刻が必要です");
        }
        if (args.endTime <= args.startTime) {
          throw new Error("終了時刻は開始時刻より後にしてください");
        }
      }
      const db = ctx.db<typeof schema>();
      const patch: {
        title: string;
        date: string;
        kind: "range" | "point" | "all_day";
        startTime: string;
        endTime: string | null;
        priority: number;
        carryOver: boolean;
        blockId?: number | null;
        habiticaId?: string | null;
        doneAt?: string | null;
      } = {
        title: args.title,
        date: args.date,
        kind: args.kind,
        startTime: args.kind === "all_day" ? "00:00" : args.startTime,
        endTime: args.kind === "range" ? args.endTime : null,
        priority: args.priority,
        carryOver: args.kind === "all_day" ? false : args.carryOver,
      };
      if (args.blockId !== undefined) {
        patch.blockId = await resolveBlockId(
          ctx,
          args.blockId,
          args.kind,
          args.date,
        );
      }
      if (args.habiticaId !== undefined) patch.habiticaId = args.habiticaId;
      if (args.doneAt !== undefined) patch.doneAt = args.doneAt;
      await db
        .update(schema.dayEvents)
        .set(patch)
        .where(eq(schema.dayEvents.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setDayEventDone: defineAction({
    description:
      "Marks a day schedule entry done or not done (済チェック). Marking done also records the time it was finished (doneAt); undoing clears it.",
    request: z.object({ id: z.number(), done: z.boolean() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.dayEvents)
        .set({
          done: args.done,
          doneAt: args.done ? new Date().toISOString() : null,
        })
        .where(eq(schema.dayEvents.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setDayEventDoneAt: defineAction({
    description:
      "Rewrites a day schedule entry's completion time (済にした時刻) to the given timestamp, keeping the entry marked done. Used to correct a doneAt that was recorded at the wrong time.",
    request: z.object({ id: z.number(), doneAt: isoDateTime }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.dayEvents)
        .set({ done: true, doneAt: args.doneAt })
        .where(eq(schema.dayEvents.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  carryOverDayEvents: defineAction({
    description:
      "Moves unfinished day schedule entries that carry the carry-over mark (繰り越しの印) and whose date is before the given today onto today, keeping their times unchanged. Entries without the mark and all-day entries are not moved. An entry that sits in a time block (区間) moves into the block on today that matches its old block (same start time, end time, and title) when one exists, and becomes a standalone entry otherwise.",
    request: z.object({ today: dateStr }),
    response: z.object({ moved: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const stale = await db
        .select({
          id: schema.dayEvents.id,
          blockId: schema.dayEvents.blockId,
        })
        .from(schema.dayEvents)
        .where(
          and(
            lt(schema.dayEvents.date, args.today),
            eq(schema.dayEvents.carryOver, true),
            eq(schema.dayEvents.done, false),
            ne(schema.dayEvents.kind, "all_day"),
          ),
        );
      const todayBlocks = await db
        .select()
        .from(schema.dayBlocks)
        .where(eq(schema.dayBlocks.date, args.today));
      const allBlocks = await db.select().from(schema.dayBlocks);
      for (const row of stale) {
        let blockId: number | null = row.blockId;
        if (blockId != null) {
          const origin = allBlocks.find((b) => b.id === blockId);
          const match = origin
            ? todayBlocks.find(
                (b) =>
                  b.startTime === origin.startTime &&
                  b.endTime === origin.endTime &&
                  b.title === origin.title,
              )
            : undefined;
          blockId = match?.id ?? null;
        }
        await db
          .update(schema.dayEvents)
          .set({ date: args.today, blockId })
          .where(eq(schema.dayEvents.id, row.id));
      }
      if (stale.length > 0) ctx.invalidateQueries();
      return { moved: stale.length };
    },
  }),

  addInterruption: defineAction({
    description:
      "Records unplanned work that interrupted a day's schedule (割り込みの記録), with an optional duration in minutes.",
    request: z.object({
      date: dateStr,
      title: z.string().trim().min(1),
      minutes: z.number().int().min(1).max(1440).nullable().default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.interruptions)
        .values({ date: args.date, title: args.title, minutes: args.minutes })
        .returning({ id: schema.interruptions.id });
      const row = inserted[0];
      if (!row) throw new Error("addInterruption: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteInterruption: defineAction({
    description: "Deletes one interruption record.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.interruptions)
        .where(eq(schema.interruptions.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteDayEvent: defineAction({
    description:
      "Deletes one single-day schedule entry and records a deletion tombstone (date, title, kind, deletion time) so a later importDayEvents does not resurrect it.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.dayEvents)
        .where(eq(schema.dayEvents.id, args.id));
      const row = rows[0];
      if (row) {
        await db.insert(schema.deletedDayEvents).values({
          date: row.date,
          title: row.title,
          kind: row.kind,
          deletedAt: Date.now(),
        });
      }
      await db
        .delete(schema.dayEvents)
        .where(eq(schema.dayEvents.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  importDayEvents: defineAction({
    description:
      "Imports day schedule entries (range / point / all_day), skipping any entry whose title, date, and kind already exist so re-running never duplicates, and skipping any entry that matches a deletion tombstone left by deleteDayEvent so a deleted entry is not resurrected. Each entry may carry a habiticaId, stored as the entry's Habitica link. Returns the inserted count plus the tombstone-skipped count and their titles (skippedDeleted / skippedTitles).",
    request: z.object({
      events: z
        .array(
          z.object({
            title: z.string().trim().min(1),
            date: dateStr,
            kind: dayEventKindEnum,
            startTime: timeStr.default("00:00"),
            endTime: timeStr.nullable().default(null),
            habiticaId: z
              .string()
              .trim()
              .min(1)
              .max(100)
              .nullable()
              .default(null),
          }),
        )
        .min(1),
    }),
    response: z.object({
      inserted: z.number(),
      skippedDeleted: z.number(),
      skippedTitles: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.dayEvents);
      const tombstones = await db.select().from(schema.deletedDayEvents);
      const tombKey = (date: string, title: string, kind: string) =>
        `${date}\u0000${title}\u0000${kind}`;
      const tombSet = new Set(
        tombstones.map((t) => tombKey(t.date, t.title, t.kind)),
      );
      let inserted = 0;
      const skippedTitles: string[] = [];
      for (const ev of args.events) {
        if (ev.kind === "range") {
          if (ev.endTime == null || ev.endTime <= ev.startTime) continue;
        }
        const dup = existing.some(
          (e) =>
            e.title === ev.title && e.date === ev.date && e.kind === ev.kind,
        );
        if (dup) continue;
        if (tombSet.has(tombKey(ev.date, ev.title, ev.kind))) {
          skippedTitles.push(ev.title);
          continue;
        }
        await db.insert(schema.dayEvents).values({
          title: ev.title,
          date: ev.date,
          kind: ev.kind,
          startTime: ev.kind === "all_day" ? "00:00" : ev.startTime,
          endTime: ev.kind === "range" ? ev.endTime : null,
          habiticaId: ev.habiticaId,
        });
        inserted += 1;
      }
      if (inserted > 0) ctx.invalidateQueries();
      return {
        inserted,
        skippedDeleted: skippedTitles.length,
        skippedTitles,
      };
    },
  }),

  /* ---------- home / task-visualization side ---------- */

  getHome: defineAction({
    description:
      "Returns everything the home tab shows: todayEvents — today's (JST) day events for 今日の予定の残り (each with its time block id, blockId, when it sits in a 区間， and its Habitica link id); todayBlocks — today's time blocks (区間) those events sit in; versions — the current version of each replace-all collection (recommendations / readingProgress / readingToday / measurements); paceToday — the pace of today's schedule computed on the server at read time in JST from today's events (totalCount = today's event count, doneCount = events whose end time — endTime for range, startTime for point — is at or before now, remainingCount = totalCount − doneCount, text in the form 「{時}時時点：終わった時間帯{doneCount}件、残り{remainingCount}件（全{totalCount}件）」, computedAt = the computation time; not the row stored by setPaceToday); readingToday — the 読書の今日の分 rows stored by setReadingToday; nearDeadlines — the 近い締切 (active projects' deadlines and the deadline-group recommendations' deadlines within 3 days of today, merged by title, earliest first, each with its days left and urgency band); statusLines — the shared status lines; recommendations — the current 今のおすすめ entries split into the 締切のあること (deadline) and その他のこと (other) groups, each with its per-entry update time (updatedAt); and tasks — the task lists （決めること / 進行中・待ち） with their detail points and each task's sourceRef, deadline, registryId, and seven display-classification fields (responsibility, taskNature, displayPolicy, displayFrom, reviewAt, parentItemId, waitingOn), for the home and task tabs.",
    request: z.object({}),
    response: z.object({
      todayEvents: z.array(dayEventOut),
      todayBlocks: z.array(dayBlockOut),
      versions: z.object({
        recommendations: z.number(),
        readingProgress: z.number(),
        readingToday: z.number(),
        measurements: z.number(),
      }),
      paceToday: z
        .object({
          computedAt: z.string(),
          doneCount: z.number(),
          totalCount: z.number(),
          remainingCount: z.number(),
          text: z.string(),
        })
        .nullable(),
      readingToday: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          text: z.string(),
          sortOrder: z.number(),
        }),
      ),
      nearDeadlines: z.array(
        z.object({
          title: z.string(),
          deadline: z.string(),
          daysLeft: z.number(),
          urgency: z.enum(["red", "orange", "normal"]),
        }),
      ),
      statusLines: z.array(
        z.object({
          id: z.number(),
          groupName: z.string(),
          label: z.string(),
          value: z.string(),
          subValue: z.string(),
          overtime: z.boolean(),
          source: z.enum(["self", "manual", "auto"]).nullable(),
          note: z.string(),
          updatedAt: z.string().nullable(),
          sortOrder: z.number(),
        }),
      ),
      recommendations: z.array(
        z.object({
          id: z.number(),
          badge: z.string(),
          title: z.string(),
          body: z.string(),
          groupName: z.enum(["deadline", "other"]),
          deadline: z.string().nullable(),
          updatedAt: z.string().nullable(),
          sortOrder: z.number(),
        }),
      ),
      tasks: z.array(taskOut),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const todayStr = jstTodayStr();
      const [
        todayEventRows,
        todayBlockRows,
        versionRows,
        readingRows,
        projectRows,
        statusRows,
        recRows,
        taskRows,
        pointRows,
      ] = await Promise.all([
        db
          .select()
          .from(schema.dayEvents)
          .where(eq(schema.dayEvents.date, todayStr))
          .orderBy(
            asc(schema.dayEvents.startTime),
            asc(schema.dayEvents.id),
          ),
        db
          .select()
          .from(schema.dayBlocks)
          .where(eq(schema.dayBlocks.date, todayStr))
          .orderBy(
            asc(schema.dayBlocks.startTime),
            asc(schema.dayBlocks.sortOrder),
            asc(schema.dayBlocks.id),
          ),
        db.select().from(schema.collectionVersions),
        db
          .select()
          .from(schema.readingToday)
          .orderBy(
            asc(schema.readingToday.sortOrder),
            asc(schema.readingToday.id),
          ),
        db
          .select()
          .from(schema.projects)
          .where(eq(schema.projects.status, "active")),
        db
          .select()
          .from(schema.statusLines)
          .orderBy(asc(schema.statusLines.sortOrder), asc(schema.statusLines.id)),
        db
          .select()
          .from(schema.recommendations)
          .orderBy(
            asc(schema.recommendations.sortOrder),
            asc(schema.recommendations.id),
          ),
        db
          .select()
          .from(schema.tasks)
          .orderBy(asc(schema.tasks.sortOrder), asc(schema.tasks.id)),
        db
          .select()
          .from(schema.taskPoints)
          .orderBy(asc(schema.taskPoints.sortOrder), asc(schema.taskPoints.id)),
      ]);
      // 近い締切: active projects' deadlines plus the deadline-group
      // recommendations' deadlines, kept when the deadline date is at
      // most 3 days from JST today (overdue ones included), merged by
      // title keeping the earlier deadline, earliest first.
      const nearByTitle = new Map<
        string,
        { title: string; deadline: string; daysLeft: number }
      >();
      const considerDeadline = (title: string, deadline: string) => {
        const daysLeft = jstDaysLeft(deadline.slice(0, 10));
        if (daysLeft > 3) return;
        const prev = nearByTitle.get(title);
        if (!prev || deadlineInstantMs(deadline) < deadlineInstantMs(prev.deadline)) {
          nearByTitle.set(title, { title, deadline, daysLeft });
        }
      };
      for (const p of projectRows) {
        if (p.deadline != null) considerDeadline(p.title, p.deadline);
      }
      for (const r of recRows) {
        if (r.groupName === "deadline" && r.deadline) {
          considerDeadline(r.title, r.deadline);
        }
      }
      const nearDeadlines = [...nearByTitle.values()]
        .sort(
          (a, b) =>
            deadlineInstantMs(a.deadline) - deadlineInstantMs(b.deadline) ||
            a.title.localeCompare(b.title),
        )
        .map((n) => ({ ...n, urgency: deadlineUrgency(n.deadline) }));
      // paceToday is computed here, at read time, from today's events
      // in JST (the stored pace_today row written by setPaceToday is
      // kept for compatibility but no longer returned): totalCount is
      // the number of today's events; doneCount counts the events
      // whose end time (endTime for range entries, startTime for point
      // entries) is at or before the current JST time — all-day
      // entries are never counted as done; remainingCount is the rest.
      const nowMs = Date.now();
      const jstNow = new Date(nowMs + JST_OFFSET_MS);
      const nowMin = jstNow.getUTCHours() * 60 + jstNow.getUTCMinutes();
      const timeToMin = (t: string) => {
        const [h = 0, m = 0] = t.split(":").map(Number);
        return h * 60 + m;
      };
      const paceDoneCount = todayEventRows.filter((e) => {
        if (e.kind === "range") {
          return timeToMin(e.endTime ?? e.startTime) <= nowMin;
        }
        if (e.kind === "point") {
          return timeToMin(e.startTime) <= nowMin;
        }
        return false;
      }).length;
      const paceTotalCount = todayEventRows.length;
      const versionOf = (name: string) =>
        versionRows.find((v) => v.collection === name)?.version ?? 0;
      return {
        todayEvents: todayEventRows.map(dayEventToOut),
        todayBlocks: todayBlockRows.map((b) => ({
          id: b.id,
          date: b.date,
          title: b.title,
          startTime: b.startTime,
          endTime: b.endTime,
          sortOrder: b.sortOrder,
        })),
        versions: {
          recommendations: versionOf("recommendations"),
          readingProgress: versionOf("readingProgress"),
          readingToday: versionOf("readingToday"),
          measurements: versionOf("measurements"),
        },
        paceToday: {
          computedAt: new Date(nowMs).toISOString(),
          doneCount: paceDoneCount,
          totalCount: paceTotalCount,
          remainingCount: paceTotalCount - paceDoneCount,
          text: `${jstNow.getUTCHours()}時時点：終わった時間帯${paceDoneCount}件、残り${paceTotalCount - paceDoneCount}件（全${paceTotalCount}件）`,
        },
        readingToday: readingRows.map((r) => ({
          id: r.id,
          title: r.title,
          text: r.text,
          sortOrder: r.sortOrder,
        })),
        nearDeadlines,
        statusLines: statusRows.map((r) => ({
          id: r.id,
          groupName: r.groupName,
          label: r.label,
          value: r.value,
          subValue: r.subValue,
          overtime: r.overtime,
          source: r.source,
          note: r.note,
          updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
          sortOrder: r.sortOrder,
        })),
        recommendations: recRows.map((r) => ({
          id: r.id,
          badge: r.badge,
          title: r.title,
          body: r.body,
          groupName: r.groupName,
          deadline: r.deadline,
          updatedAt:
            r.updatedAt != null ? new Date(r.updatedAt).toISOString() : null,
          sortOrder: r.sortOrder,
        })),
        tasks: taskRows.map((t) => taskToOut(t, pointRows)),
      };
    },
  }),

  updateStatusLine: defineAction({
    description:
      "Updates one shared status line's label and current value on the home tab, and stamps it with the update time. On the 勤務 line the value is the work state （勤務中 / 退勤済み / 休み）, subValue carries the 勤務形態 （リモート / 出勤） shown small and grey beside it, and overtime adds a small red 残業 beside that; a combined value on that line (e.g. 「勤務中（リモート）」, 「勤務中（出勤）」, 「勤務中（リモート）・残業」) is normalised into value 「勤務中」, the matching subValue, and the overtime mark before saving, while 「勤務中」/「退勤済み」/「休み」 and any other free text are saved as given. source records where the update came from (self = 自己申告, manual = 手動入力, auto = 自動); note is free text for special content only. Fixed rules for a status are not stored here; they live in the client's read-only detail view.",
    request: z.object({
      id: z.number(),
      label: z.string().trim().min(1).max(200),
      value: z.string().trim().min(1).max(2000),
      subValue: z.string().trim().max(100).default(""),
      overtime: z.boolean().default(false),
      source: z.enum(["self", "manual", "auto"]).nullable().default(null),
      note: z.string().max(500).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      let { value, subValue, overtime } = args;
      if (args.label === "勤務") {
        // Normalise a combined work value: 「勤務中（リモート）」 /
        // 「勤務中（出勤）」 / 「勤務中（リモート）・残業」 and the
        // like split into value / subValue / overtime. The plain
        // states （勤務中 / 退勤済み / 休み） and any other free text
        // are saved exactly as given.
        const combined =
          /^勤務中[（(](リモート|出勤)[）)](・残業)?$/.exec(value);
        if (combined) {
          value = "勤務中";
          subValue = combined[1] ?? subValue;
          overtime = combined[2] != null;
        }
      }
      await db
        .update(schema.statusLines)
        .set({
          label: args.label,
          value,
          subValue,
          overtime,
          source: args.source,
          note: args.note,
          updatedAt: new Date(),
        })
        .where(eq(schema.statusLines.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addStatusLine: defineAction({
    description: "Adds one status line to a status group on the home tab.",
    request: z.object({
      groupName: z.string().trim().min(1).max(100),
      label: z.string().trim().min(1).max(200),
      value: z.string().trim().min(1).max(2000),
      subValue: z.string().trim().max(100).default(""),
      overtime: z.boolean().default(false),
      source: z.enum(["self", "manual", "auto"]).nullable().default(null),
      note: z.string().max(500).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const siblings = await db
        .select()
        .from(schema.statusLines)
        .where(eq(schema.statusLines.groupName, args.groupName));
      const sortOrder =
        siblings.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
      const result = await db
        .insert(schema.statusLines)
        .values({
          groupName: args.groupName,
          label: args.label,
          value: args.value,
          subValue: args.subValue,
          overtime: args.overtime,
          source: args.source,
          note: args.note,
          updatedAt: new Date(),
          sortOrder,
        })
        .returning({ id: schema.statusLines.id });
      const inserted = result[0];
      if (!inserted) throw new Error("addStatusLine: insert returned no rows");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  deleteStatusLine: defineAction({
    description: "Deletes one status line from the home tab.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.statusLines)
        .where(eq(schema.statusLines.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setRecommendations: defineAction({
    description:
      "Replaces the whole 今のおすすめ list with the given entries. Each entry belongs to a group — \"deadline\" （締切のあること, shown on top) or \"other\" （その他のこと) — and its position in the array is its order inside that group (up to 3 per group are shown). Entries in the deadline group may carry a deadline (local datetime string) used for urgency colouring. An entry may carry its id: an entry whose id and content are unchanged keeps its per-entry update time (updatedAt, returned by getHome); only changed or new entries are stamped with the server time. This is a hardened replace-all write: the recommendations collection has a version (returned by getHome, incremented on every actual replace); passing expectedVersion rejects the write with { ok: false, error: \"version_conflict\", currentVersion } when it differs from the current version, and passing actor records the caller's name in the change history. Resending substantively identical content (item order aside) writes nothing and returns { ok: true, unchanged: true, version }. A successful replace returns { ok: true, count, version } with the new version.",
    request: z.object({
      recommendations: z
        .array(
          z.object({
            id: z.number().int().positive().nullable().default(null),
            badge: z.string().max(50),
            title: z.string().trim().min(1).max(300),
            body: z.string().max(3000),
            groupName: z.enum(["deadline", "other"]).default("deadline"),
            deadline: z.string().max(40).nullable().default(null),
          }),
        )
        .max(20),
      ...replaceMeta,
    }),
    response: replaceResponse,
    async handler(ctx, args): Promise<ReplaceResponse> {
      return await replaceCollection(
        ctx,
        "recommendations",
        "setRecommendations",
        args.actor,
        args.expectedVersion,
        args.recommendations.map((r) => ({
          id: r.id,
          badge: r.badge,
          title: r.title,
          body: r.body,
          groupName: r.groupName,
          deadline: r.deadline ? r.deadline : null,
          updatedAt: null,
        })),
      );
    },
  }),

  setReadingToday: defineAction({
    description:
      "Replaces the whole 読書の今日の分 list shown on the home tab. Each entry is a work title plus the display text for today (e.g. 今日は343話まで（残り49話）), computed by an external job; this space stores and shows the text as given and does no reading calculation itself. An empty array clears the list. This is a hardened replace-all write: the readingToday collection has a version (returned by getHome, incremented on every actual replace); passing expectedVersion rejects the write with { ok: false, error: \"version_conflict\", currentVersion } when it differs from the current version, and passing actor records the caller's name in the change history. Resending substantively identical content (item order aside) writes nothing and returns { ok: true, unchanged: true, version }. A successful replace returns { ok: true, count, version } with the new version.",
    request: z.object({
      entries: z
        .array(
          z.object({
            id: z.number().int().positive().nullable().default(null),
            title: z.string().trim().min(1).max(300),
            text: z.string().max(2000),
          }),
        )
        .max(50),
      ...replaceMeta,
    }),
    response: replaceResponse,
    async handler(ctx, args): Promise<ReplaceResponse> {
      return await replaceCollection(
        ctx,
        "readingToday",
        "setReadingToday",
        args.actor,
        args.expectedVersion,
        args.entries.map((e) => ({ id: e.id, title: e.title, text: e.text })),
      );
    },
  }),

  setReadingProgress: defineAction({
    description:
      "Replaces the whole reading-progress list shown on the 趣味 (reading) tab. Each entry is one work: its group (\"deadline\" = 締切のある作品, \"free\" = 締切の確定しない無料分, \"finished\" = 読了した作品）, title, and the display texts for its current progress, today's goal, deadline, pace, and note, plus the current / goal chapter numbers (used only for the progress bar, shown when both are set) and the update-time display string. The values are computed outside this space from the desktop tool's reading-count data; this space stores and shows them as given and does no reading calculation itself. An empty array clears the tab. An entry may carry its id: an entry whose id and content are unchanged keeps its stored update-time string; only changed or new entries take the given updatedAt. This is a hardened replace-all write: the readingProgress collection has a version (returned by getHome, incremented on every actual replace); passing expectedVersion rejects the write with { ok: false, error: \"version_conflict\", currentVersion } when it differs from the current version, and passing actor records the caller's name in the change history. Resending substantively identical content (item order aside) writes nothing and returns { ok: true, unchanged: true, version }. A successful replace returns { ok: true, count, version } with the new version.",
    request: z.object({
      entries: z
        .array(
          z.object({
            id: z.number().int().positive().nullable().default(null),
            groupName: z.enum(["deadline", "free", "finished"]),
            title: z.string().trim().min(1).max(300),
            progressText: z.string().max(2000).default(""),
            todayGoalText: z.string().max(2000).default(""),
            deadlineText: z.string().max(2000).default(""),
            paceText: z.string().max(2000).default(""),
            note: z.string().max(3000).default(""),
            currentChapter: z.number().min(0).nullable().default(null),
            goalChapter: z.number().min(0).nullable().default(null),
            updatedAt: z.string().max(100).default(""),
          }),
        )
        .max(200),
      ...replaceMeta,
    }),
    response: replaceResponse,
    async handler(ctx, args): Promise<ReplaceResponse> {
      return await replaceCollection(
        ctx,
        "readingProgress",
        "setReadingProgress",
        args.actor,
        args.expectedVersion,
        args.entries.map((e) => ({ ...e })),
      );
    },
  }),

  setPaceToday: defineAction({
    description:
      "Stores a pace row for today's schedule （今日の予定のペース： when it was computed, how many of today's events are done / total / remaining, and a display text), replacing any previous row. Kept for compatibility with the external job that writes it: getHome does NOT return this stored value — its paceToday is computed on the server at read time from today's events and the current JST time, so the stored row is not used for display.",
    request: z.object({
      computedAt: z.string().trim().min(1).max(100),
      doneCount: z.number().int().min(0),
      totalCount: z.number().int().min(0),
      remainingCount: z.number().int().min(0),
      text: z.string().max(2000),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.paceToday);
      await db.insert(schema.paceToday).values({
        computedAt: args.computedAt,
        doneCount: args.doneCount,
        totalCount: args.totalCount,
        remainingCount: args.remainingCount,
        text: args.text,
      });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addTask: defineAction({
    description:
      "Adds a task to the 決めること (decide) or 進行中・待ち (progress) list, with its summary, intro, four axis texts (decide only), and an optional display category (e.g. 継之の細かい作業） that groups it under a subheading inside its group. Also accepts the task's sourceRef (its reference in an external system, e.g. \"habitica:xxxx\" / \"gtasks:xxxx\"; default empty), deadline (\"YYYY-MM-DD\" or null), and registryId (its id in the external task registry, e.g. \"R000007\"; default empty). Also accepts the seven display-classification fields (responsibility: self/external/shared, taskNature: regular/long_term/recurring/reference, displayPolicy: normal/before_deadline/on_review_date/dedicated_only, displayFrom and reviewAt as \"YYYY-MM-DD\", parentItemId as an R番号， waitingOn as a name); each is optional, defaults to empty when omitted, and a value outside the listed set or date format is an error.",
    request: z.object({
      groupName: z.enum(["decide", "progress"]),
      category: z.string().trim().max(100).default(""),
      title: z.string().trim().min(1).max(300),
      summary: z.string().max(3000).default(""),
      intro: z.string().max(3000).default(""),
      axisDeadline: z.string().max(1000).default(""),
      axisEase: z.string().max(1000).default(""),
      axisBrain: z.string().max(1000).default(""),
      axisPractical: z.string().max(1000).default(""),
      sourceRef: z.string().trim().max(200).default(""),
      deadline: dateStr.nullable().default(null),
      registryId: z.string().trim().max(100).default(""),
      responsibility: responsibilityEnum.default(""),
      taskNature: taskNatureEnum.default(""),
      displayPolicy: displayPolicyEnum.default(""),
      displayFrom: dateOrEmptyStr.default(""),
      reviewAt: dateOrEmptyStr.default(""),
      parentItemId: z.string().trim().max(100).default(""),
      waitingOn: z.string().trim().max(200).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const siblings = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.groupName, args.groupName));
      const sortOrder =
        siblings.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
      const result = await db
        .insert(schema.tasks)
        .values({ ...args, sortOrder })
        .returning({ id: schema.tasks.id });
      const inserted = result[0];
      if (!inserted) throw new Error("addTask: insert returned no rows");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  updateTask: defineAction({
    description:
      "Updates a task's title, summary, intro, four axis texts, and display category (empty category = shown in the plain list of its group). Also accepts the task's sourceRef, deadline (\"YYYY-MM-DD\" or null), registryId, and the seven display-classification fields (responsibility: self/external/shared, taskNature: regular/long_term/recurring/reference, displayPolicy: normal/before_deadline/on_review_date/dedicated_only, displayFrom and reviewAt as \"YYYY-MM-DD\", parentItemId as an R番号， waitingOn as a name); each of these is optional — when omitted, the stored value is kept, and a value outside the listed set or date format is an error.",
    request: z.object({
      id: z.number(),
      category: z.string().trim().max(100).default(""),
      title: z.string().trim().min(1).max(300),
      summary: z.string().max(3000),
      intro: z.string().max(3000),
      axisDeadline: z.string().max(1000),
      axisEase: z.string().max(1000),
      axisBrain: z.string().max(1000),
      axisPractical: z.string().max(1000),
      sourceRef: z.string().trim().max(200).optional(),
      deadline: dateStr.nullable().optional(),
      registryId: z.string().trim().max(100).optional(),
      responsibility: responsibilityEnum.optional(),
      taskNature: taskNatureEnum.optional(),
      displayPolicy: displayPolicyEnum.optional(),
      displayFrom: dateOrEmptyStr.optional(),
      reviewAt: dateOrEmptyStr.optional(),
      parentItemId: z.string().trim().max(100).optional(),
      waitingOn: z.string().trim().max(200).optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const { id, ...fields } = args;
      const patch: Partial<typeof fields> = { ...fields };
      if (patch.sourceRef === undefined) delete patch.sourceRef;
      if (patch.deadline === undefined) delete patch.deadline;
      if (patch.registryId === undefined) delete patch.registryId;
      if (patch.responsibility === undefined) delete patch.responsibility;
      if (patch.taskNature === undefined) delete patch.taskNature;
      if (patch.displayPolicy === undefined) delete patch.displayPolicy;
      if (patch.displayFrom === undefined) delete patch.displayFrom;
      if (patch.reviewAt === undefined) delete patch.reviewAt;
      if (patch.parentItemId === undefined) delete patch.parentItemId;
      if (patch.waitingOn === undefined) delete patch.waitingOn;
      await db.update(schema.tasks).set(patch).where(eq(schema.tasks.id, id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteTask: defineAction({
    description: "Deletes a task and all of its detail points.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.taskPoints)
        .where(eq(schema.taskPoints.taskId, args.id));
      await db.delete(schema.tasks).where(eq(schema.tasks.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addTaskPoint: defineAction({
    description: "Adds one detail point under a task.",
    request: z.object({
      taskId: z.number(),
      title: z.string().trim().min(1).max(300),
      status: z.string().max(100).default(""),
      body: z.string().max(5000).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const siblings = await db
        .select()
        .from(schema.taskPoints)
        .where(eq(schema.taskPoints.taskId, args.taskId));
      const sortOrder =
        siblings.reduce((max, r) => Math.max(max, r.sortOrder), -1) + 1;
      const result = await db
        .insert(schema.taskPoints)
        .values({ ...args, sortOrder })
        .returning({ id: schema.taskPoints.id });
      const inserted = result[0];
      if (!inserted) throw new Error("addTaskPoint: insert returned no rows");
      ctx.invalidateQueries();
      return { id: inserted.id };
    },
  }),

  updateTaskPoint: defineAction({
    description: "Updates one detail point's title, status, and body.",
    request: z.object({
      id: z.number(),
      title: z.string().trim().min(1).max(300),
      status: z.string().max(100),
      body: z.string().max(5000),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const { id, ...fields } = args;
      await db
        .update(schema.taskPoints)
        .set(fields)
        .where(eq(schema.taskPoints.id, id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteTaskPoint: defineAction({
    description: "Deletes one detail point from a task.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.taskPoints)
        .where(eq(schema.taskPoints.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;
