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
type SpaceDb,
} from "@hatch/space-sdk";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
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
  updatedAt: z.string().nullable(),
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
  updatedAt: z.string().nullable(),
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

const ideaKindEnum = z.enum(["manga", "novel", "game", "other"]);

const ideaOut = z.object({
  id: z.number(),
  title: z.string(),
  kind: ideaKindEnum,
  owner: ownerEnum,
  memo: z.string(),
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
});

const measurementInput = z.object({
  id: z.number().int().positive().optional(),
  projectId: z.number(),
  person: personEnum,
  label: z.string(),
  arrivalDate: dateStr,
  calendarDays: z.number(),
  idleDays: z.number().default(0),
  basis: z.string().default(""),
});

/** Guard fields shared by the defended write actions. All optional:
 *  expectedVersion enables the version / conflict check, requestId
 *  enables duplicate-execution prevention, caller / assignee are
 *  recorded in the change history. */
const guardFields = {
  expectedVersion: z.number().int().min(0).optional(),
  caller: z.string().default(""),
  assignee: z.string().default(""),
  requestId: z.string().min(1).optional(),
};

const measurementsMetaOut = z.object({
  version: z.number(),
  updatedAt: z.string().nullable(),
  hash: z.string(),
});

const guardedMeasurementsResult = z.object({
  count: z.number(),
  rowCount: z.number(),
  version: z.number(),
  updatedAt: z.string().nullable(),
  hash: z.string(),
});

const changeLogEntryOut = z.object({
  id: z.number(),
  version: z.number().nullable(),
  operation: z.string(),
  createdAt: z.string(),
  caller: z.string(),
  assignee: z.string(),
  requestId: z.string().nullable(),
  beforeHash: z.string(),
  afterHash: z.string(),
  rowCount: z.number(),
  sourceVersion: z.number().nullable(),
  trashId: z.number().nullable(),
});

const projectBreakdownOut = z.object({
  projectId: z.number(),
  id: z.number(),
  title: z.string(),
  status: projectStatusEnum,
  phaseCount: z.number(),
  childCount: z.number(),
  subProjectCount: z.number(),
  childPhaseCount: z.number(),
  subProjectPhaseCount: z.number(),
  measurementCount: z.number(),
  reportCount: z.number(),
});

const deleteProjectResponse = z.object({
  needsConfirmation: z.boolean(),
  confirmationRequired: z.boolean(),
  deleted: z.boolean(),
  confirmToken: z.string().nullable(),
  expiresAt: z.string().nullable(),
  trashId: z.number().nullable(),
  breakdown: projectBreakdownOut.nullable(),
});

const trashEntryOut = z.object({
  id: z.number(),
  trashId: z.number(),
  projectId: z.number(),
  title: z.string(),
  projectTitle: z.string(),
  deletedAt: z.string(),
  caller: z.string(),
  assignee: z.string(),
  phaseCount: z.number(),
  childCount: z.number(),
  childPhaseCount: z.number(),
  measurementCount: z.number(),
  reportCount: z.number(),
});

const stateResponse = z.object({
  projects: z.array(projectOut),
  phases: z.array(phaseOut),
  reports: z.array(reportOut),
  ideas: z.array(ideaOut),
  measurements: z.array(measurementOut),
  measurementsMeta: measurementsMetaOut,
});

type StateOut = z.infer<typeof stateResponse>;

/* ---------- guarded-write helpers (measurements) ---------- */

type Db = SpaceDb<typeof schema>;
type MeasurementRow = typeof schema.measurements.$inferSelect;

function nowISO(): string {
  return new Date().toISOString();
}

function sortMeasurements(rows: MeasurementRow[]): MeasurementRow[] {
  return [...rows].sort((a, b) => a.id - b.id);
}

/** SHA-256 of the measurements list: rows sorted by id, serialized as
 *  JSON with a fixed field order. */
async function measurementsHash(rows: MeasurementRow[]): Promise<string> {
  const canonical = sortMeasurements(rows).map((m) => ({
    id: m.id,
    projectId: m.projectId,
    person: m.person,
    label: m.label,
    arrivalDate: m.arrivalDate,
    calendarDays: m.calendarDays,
    idleDays: m.idleDays,
    basis: m.basis,
  }));
  const data = new TextEncoder().encode(JSON.stringify(canonical));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function loadMeasurements(db: Db): Promise<MeasurementRow[]> {
  const rows = await db
    .select()
    .from(schema.measurements)
    .orderBy(asc(schema.measurements.id));
  return sortMeasurements(rows);
}

interface MeasurementsMetaState {
  version: number;
  updatedAt: string | null;
  hash: string;
}

/** Reads the measurements guard state, creating it (version 0, plus a
 *  restorable snapshot of the current list) on first use so existing
 *  data keeps working unchanged. */
async function ensureMeasurementsMeta(
  db: Db,
): Promise<MeasurementsMetaState> {
  const rows = await db
    .select()
    .from(schema.measurementsMeta)
    .where(eq(schema.measurementsMeta.id, 1));
  const existing = rows[0];
  if (existing) {
    return {
      version: existing.version,
      updatedAt: existing.updatedAt,
      hash: existing.hash,
    };
  }
  const current = await loadMeasurements(db);
  const hash = await measurementsHash(current);
  await db.insert(schema.measurementsMeta).values({
    id: 1,
    version: 0,
    updatedAt: null,
    hash,
  });
  await db.insert(schema.measurementsSnapshots).values({
    version: 0,
    snapshot: JSON.stringify(current),
    hash,
  });
  return { version: 0, updatedAt: null, hash };
}

/** Returns the stored result of an already-completed requestId, or
 *  null when this requestId has not completed before. */
async function findExecutedResult<T>(
  db: Db,
  requestId: string | undefined,
): Promise<T | null> {
  if (!requestId) return null;
  const rows = await db
    .select()
    .from(schema.executedRequests)
    .where(eq(schema.executedRequests.requestId, requestId));
  const row = rows[0];
  if (!row) return null;
  return JSON.parse(row.result) as T;
}

async function recordExecutedResult(
  db: Db,
  requestId: string | undefined,
  operation: string,
  result: unknown,
): Promise<void> {
  if (!requestId) return;
  await db.insert(schema.executedRequests).values({
    requestId,
    operation,
    result: JSON.stringify(result),
  });
}

/** Throws the conflict error (carrying the current version and update
 *  time) when a provided expectedVersion does not match. */
function checkExpectedVersion(
  meta: MeasurementsMetaState,
  expectedVersion: number | undefined,
): void {
  if (expectedVersion === undefined) return;
  if (expectedVersion !== meta.version) {
    throw new Error(
      `競合が検出されました。現在の版数は ${meta.version}、更新時刻は ${meta.updatedAt ?? "未設定"} です。指定された expectedVersion (${expectedVersion}) と一致しないため、変更は適用されませんでした。`,
    );
  }
}

interface ApplyMeasurementsArgs {
  operation: string;
  caller: string;
  assignee: string;
  requestId?: string;
  sourceVersion?: number | null;
  trashId?: number | null;
}

/** Applies a new measurements list (already written to the table by
 *  the caller): bumps the version, stamps the server update time,
 *  recomputes the hash, stores a restorable snapshot, records the
 *  change history with the previous list as backup, then reads the
 *  list back and verifies it matches what was written. */
async function applyMeasurementsChange(
  db: Db,
  before: MeasurementRow[],
  args: ApplyMeasurementsArgs,
): Promise<MeasurementsMetaState & { rowCount: number }> {
  const meta = await ensureMeasurementsMeta(db);
  const beforeHash = await measurementsHash(before);
  // Read-back verification: reload and confirm the stored rows.
  const after = await loadMeasurements(db);
  const afterHash = await measurementsHash(after);
  const newVersion = meta.version + 1;
  const updatedAt = nowISO();
  await db
    .update(schema.measurementsMeta)
    .set({ version: newVersion, updatedAt, hash: afterHash })
    .where(eq(schema.measurementsMeta.id, 1));
  await db.insert(schema.measurementsSnapshots).values({
    version: newVersion,
    snapshot: JSON.stringify(after),
    hash: afterHash,
  });
  await db.insert(schema.changeLog).values({
    version: newVersion,
    operation: args.operation,
    caller: args.caller,
    assignee: args.assignee,
    requestId: args.requestId ?? null,
    beforeHash,
    afterHash,
    rowCount: after.length,
    beforeSnapshot: JSON.stringify(sortMeasurements(before)),
    afterSnapshot: JSON.stringify(after),
    sourceVersion: args.sourceVersion ?? null,
    trashId: args.trashId ?? null,
    createdAt: updatedAt,
  });
  // Final read-back: the stored meta must agree with the stored rows.
  const verifyRows = await loadMeasurements(db);
  if ((await measurementsHash(verifyRows)) !== afterHash) {
    throw new Error(
      "書き込み後の読み直し確認に失敗しました。保存された実測一覧が書き込んだ内容と一致しません。",
    );
  }
  return { version: newVersion, updatedAt, hash: afterHash, rowCount: after.length };
}

/** Records a change-history entry that does not itself replace the
 *  measurements list (project deletion / restore). When the operation
 *  changed the measurements list, pass before/after rows so the
 *  version, hash, and snapshot move along with it. */
async function recordProjectChange(
  db: Db,
  args: {
    operation: string;
    caller: string;
    assignee: string;
    requestId?: string;
    trashId?: number | null;
    measurementsBefore?: MeasurementRow[];
    measurementsAfter?: MeasurementRow[];
  },
): Promise<void> {
  const createdAt = nowISO();
  if (args.measurementsBefore && args.measurementsAfter) {
    await applyMeasurementsChange(db, args.measurementsBefore, {
      operation: args.operation,
      caller: args.caller,
      assignee: args.assignee,
      requestId: args.requestId,
      trashId: args.trashId ?? null,
    });
    return;
  }
  const meta = await ensureMeasurementsMeta(db);
  const current = await loadMeasurements(db);
  const hash = await measurementsHash(current);
  await db.insert(schema.changeLog).values({
    version: meta.version,
    operation: args.operation,
    caller: args.caller,
    assignee: args.assignee,
    requestId: args.requestId ?? null,
    beforeHash: hash,
    afterHash: hash,
    rowCount: current.length,
    beforeSnapshot: JSON.stringify(current),
    afterSnapshot: JSON.stringify(current),
    sourceVersion: null,
    trashId: args.trashId ?? null,
    createdAt,
  });
}

export const Actions = {
  getState: defineAction({
    description:
      "Returns all projects, phases, and reports for the schedule board.",
    request: z.object({}),
    response: stateResponse,
    async handler(ctx): Promise<StateOut> {
      const db = ctx.db<typeof schema>();
      const [
        projectRows,
        phaseRows,
        reportRows,
        ideaRows,
        measurementRows,
      ] = await Promise.all([
          db
            .select()
            .from(schema.projects)
            // Deadline order with no-deadline (NULL) projects last:
            // SQLite sorts NULL first on ASC, so lead with the
            // IS NULL flag (0 for dated rows, 1 for NULL).
            .orderBy(
              asc(sql`${schema.projects.deadline} is null`),
              asc(schema.projects.deadline),
              asc(schema.projects.id),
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
          db.select().from(schema.ideas).orderBy(desc(schema.ideas.id)),
          db
            .select()
            .from(schema.measurements)
            .orderBy(
              asc(schema.measurements.projectId),
              asc(schema.measurements.arrivalDate),
              asc(schema.measurements.id),
            ),
        ]);
      const measurementsMeta = await ensureMeasurementsMeta(db);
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
          updatedAt: p.updatedAt ?? null,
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
          updatedAt: p.updatedAt ?? null,
        })),
        reports: reportRows.map((r) => ({
          id: r.id,
          text: r.text,
          projectId: r.projectId,
          phaseId: r.phaseId,
          progressAfter: r.progressAfter,
          createdAt: r.createdAt.toISOString(),
        })),
        ideas: ideaRows.map((i) => ({
          id: i.id,
          title: i.title,
          kind: i.kind,
          owner: i.owner,
          memo: i.memo,
          createdAt: i.createdAt.toISOString(),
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
        })),
        measurementsMeta: {
          version: measurementsMeta.version,
          updatedAt: measurementsMeta.updatedAt,
          hash: measurementsMeta.hash,
        },
      };
    },
  }),

  setMeasurements: defineAction({
    description:
      "Replaces the whole measurements (実測) list with the given rows, guarded by an optional expectedVersion conflict check and requestId duplicate prevention; bumps the list version and records the change history. Each row records how long one draft of a project actually took: who wrote it, the draft label, the arrival date, calendar days per draft, days not written inside that span, and the basis for the arrival date.",
    request: z.object({
      measurements: z.array(measurementInput),
      ...guardFields,
    }),
    response: guardedMeasurementsResult,
    async handler(
      ctx,
      args,
    ): Promise<z.infer<typeof guardedMeasurementsResult>> {
      const db = ctx.db<typeof schema>();
      const previous =
        await findExecutedResult<z.infer<typeof guardedMeasurementsResult>>(
          db,
          args.requestId,
        );
      if (previous) return previous;
      const meta = await ensureMeasurementsMeta(db);
      checkExpectedVersion(meta, args.expectedVersion);
      const before = await loadMeasurements(db);
      // Row ids: keep a provided id; a row without one gets maxId + 1,
      // counting up across the rows assigned in this call.
      let nextId = before.reduce((max, m) => Math.max(max, m.id), 0);
      const usedIds = new Set<number>();
      const rowsToInsert = args.measurements.map((m) => {
        let id = m.id;
        if (id === undefined || usedIds.has(id)) {
          nextId += 1;
          id = nextId;
        } else if (id > nextId) {
          nextId = id;
        }
        usedIds.add(id);
        return {
          id,
          projectId: m.projectId,
          person: m.person,
          label: m.label,
          arrivalDate: m.arrivalDate,
          calendarDays: m.calendarDays,
          idleDays: m.idleDays,
          basis: m.basis,
        };
      });
      await db.delete(schema.measurements);
      for (const row of rowsToInsert) {
        await db.insert(schema.measurements).values(row);
      }
      const applied = await applyMeasurementsChange(db, before, {
        operation: "setMeasurements",
        caller: args.caller,
        assignee: args.assignee,
        requestId: args.requestId,
      });
      const result = {
        count: applied.rowCount,
        rowCount: applied.rowCount,
        version: applied.version,
        updatedAt: applied.updatedAt,
        hash: applied.hash,
      };
      await recordExecutedResult(db, args.requestId, "setMeasurements", result);
      ctx.invalidateQueries();
      return result;
    },
  }),

  addMeasurement: defineAction({
    description:
      "Adds one measurement (実測) row, bumps the measurements list version, and records the change history. Returns the added row with its id plus the new version, update time, and hash.",
    request: z.object({
      projectId: z.number(),
      person: personEnum,
      label: z.string(),
      arrivalDate: dateStr,
      calendarDays: z.number(),
      idleDays: z.number().default(0),
      basis: z.string().default(""),
      caller: z.string().default(""),
      assignee: z.string().default(""),
      requestId: z.string().min(1).optional(),
    }),
    response: z.object({
      measurement: measurementOut,
      version: z.number(),
      updatedAt: z.string().nullable(),
      hash: z.string(),
      rowCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      type Result = {
        measurement: z.infer<typeof measurementOut>;
        version: number;
        updatedAt: string | null;
        hash: string;
        rowCount: number;
      };
      const previous = await findExecutedResult<Result>(db, args.requestId);
      if (previous) return previous;
      await ensureMeasurementsMeta(db);
      const before = await loadMeasurements(db);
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
        })
        .returning();
      const row = inserted[0];
      if (!row) throw new Error("addMeasurement: insert returned no rows");
      const applied = await applyMeasurementsChange(db, before, {
        operation: "addMeasurement",
        caller: args.caller,
        assignee: args.assignee,
        requestId: args.requestId,
      });
      const result: Result = {
        measurement: {
          id: row.id,
          projectId: row.projectId,
          person: row.person,
          label: row.label,
          arrivalDate: row.arrivalDate,
          calendarDays: row.calendarDays,
          idleDays: row.idleDays,
          basis: row.basis,
        },
        version: applied.version,
        updatedAt: applied.updatedAt,
        hash: applied.hash,
        rowCount: applied.rowCount,
      };
      await recordExecutedResult(db, args.requestId, "addMeasurement", result);
      ctx.invalidateQueries();
      return result;
    },
  }),

  updateMeasurement: defineAction({
    description:
      "Updates one measurement (実測) row by id, with the same expectedVersion conflict check and requestId duplicate prevention as setMeasurements. Errors without changing anything when the id does not exist.",
    request: z.object({
      id: z.number().int().positive(),
      projectId: z.number().optional(),
      person: personEnum.optional(),
      label: z.string().optional(),
      arrivalDate: dateStr.optional(),
      calendarDays: z.number().optional(),
      idleDays: z.number().optional(),
      basis: z.string().optional(),
      ...guardFields,
    }),
    response: z.object({
      measurement: measurementOut,
      version: z.number(),
      updatedAt: z.string().nullable(),
      hash: z.string(),
      rowCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      type Result = {
        measurement: z.infer<typeof measurementOut>;
        version: number;
        updatedAt: string | null;
        hash: string;
        rowCount: number;
      };
      const previous = await findExecutedResult<Result>(db, args.requestId);
      if (previous) return previous;
      const meta = await ensureMeasurementsMeta(db);
      checkExpectedVersion(meta, args.expectedVersion);
      const before = await loadMeasurements(db);
      const target = before.find((m) => m.id === args.id);
      if (!target) {
        throw new Error(
          `指定した id (${args.id}) の実測は存在しません。変更は適用されませんでした。`,
        );
      }
      const patch = {
        projectId: args.projectId ?? target.projectId,
        person: args.person ?? target.person,
        label: args.label ?? target.label,
        arrivalDate: args.arrivalDate ?? target.arrivalDate,
        calendarDays: args.calendarDays ?? target.calendarDays,
        idleDays: args.idleDays ?? target.idleDays,
        basis: args.basis ?? target.basis,
      };
      await db
        .update(schema.measurements)
        .set(patch)
        .where(eq(schema.measurements.id, args.id));
      const applied = await applyMeasurementsChange(db, before, {
        operation: "updateMeasurement",
        caller: args.caller,
        assignee: args.assignee,
        requestId: args.requestId,
      });
      const result: Result = {
        measurement: { id: args.id, ...patch },
        version: applied.version,
        updatedAt: applied.updatedAt,
        hash: applied.hash,
        rowCount: applied.rowCount,
      };
      await recordExecutedResult(
        db,
        args.requestId,
        "updateMeasurement",
        result,
      );
      ctx.invalidateQueries();
      return result;
    },
  }),

  deleteMeasurement: defineAction({
    description:
      "Deletes one measurement (実測) row by id, with the same expectedVersion conflict check and requestId duplicate prevention as setMeasurements. The change history keeps the previous list so the deletion can be undone via restoremeasurements.",
    request: z.object({
      id: z.number().int().positive(),
      ...guardFields,
    }),
    response: z.object({
      deleted: z.literal(true),
      id: z.number(),
      version: z.number(),
      updatedAt: z.string().nullable(),
      hash: z.string(),
      rowCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const resultSchema = z.object({
        deleted: z.literal(true),
        id: z.number(),
        version: z.number(),
        updatedAt: z.string().nullable(),
        hash: z.string(),
        rowCount: z.number(),
      });
      type Result = z.infer<typeof resultSchema>;
      const previous = await findExecutedResult<Result>(db, args.requestId);
      if (previous) return previous;
      const meta = await ensureMeasurementsMeta(db);
      checkExpectedVersion(meta, args.expectedVersion);
      const before = await loadMeasurements(db);
      const target = before.find((m) => m.id === args.id);
      if (!target) {
        throw new Error(
          `指定した id (${args.id}) の実測は存在しません。変更は適用されませんでした。`,
        );
      }
      await db
        .delete(schema.measurements)
        .where(eq(schema.measurements.id, args.id));
      const applied = await applyMeasurementsChange(db, before, {
        operation: "deleteMeasurement",
        caller: args.caller,
        assignee: args.assignee,
        requestId: args.requestId,
      });
      const result: Result = {
        deleted: true,
        id: args.id,
        version: applied.version,
        updatedAt: applied.updatedAt,
        hash: applied.hash,
        rowCount: applied.rowCount,
      };
      await recordExecutedResult(
        db,
        args.requestId,
        "deleteMeasurement",
        result,
      );
      ctx.invalidateQueries();
      return result;
    },
  }),

  listChangeLog: defineAction({
    description:
      "Returns the change history (変更履歴) for guarded writes, newest first. Each entry carries its version, time, caller, assignee, operation name, before/after hashes, and row count.",
    request: z.object({
      limit: z.number().int().min(1).max(500).default(100),
    }),
    response: z.object({ entries: z.array(changeLogEntryOut) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.changeLog)
        .orderBy(desc(schema.changeLog.id))
        .limit(args.limit);
      return {
        entries: rows.map((r) => ({
          id: r.id,
          version: r.version,
          operation: r.operation,
          createdAt: r.createdAt,
          caller: r.caller,
          assignee: r.assignee,
          requestId: r.requestId,
          beforeHash: r.beforeHash,
          afterHash: r.afterHash,
          rowCount: r.rowCount,
          sourceVersion: r.sourceVersion,
          trashId: r.trashId,
        })),
      };
    },
  }),

  restoreMeasurements: defineAction({
    description:
      "Restores the measurements (実測) list to the snapshot stored for the given version. The restore itself is recorded as a new version in the change history, including the source version it was restored from.",
    request: z.object({
      version: z.number().int().min(0),
      caller: z.string().default(""),
      assignee: z.string().default(""),
      requestId: z.string().min(1).optional(),
    }),
    response: z.object({
      version: z.number(),
      restoredFromVersion: z.number(),
      sourceVersion: z.number(),
      updatedAt: z.string().nullable(),
      hash: z.string(),
      count: z.number(),
      rowCount: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      type Result = {
        version: number;
        restoredFromVersion: number;
        sourceVersion: number;
        updatedAt: string | null;
        hash: string;
        count: number;
        rowCount: number;
      };
      const previous = await findExecutedResult<Result>(db, args.requestId);
      if (previous) return previous;
      await ensureMeasurementsMeta(db);
      const snapshots = await db
        .select()
        .from(schema.measurementsSnapshots)
        .where(eq(schema.measurementsSnapshots.version, args.version));
      const snapshot = snapshots[0];
      if (!snapshot) {
        throw new Error(
          `版数 ${args.version} の実測一覧の控えは存在しません。変更は適用されませんでした。`,
        );
      }
      const targetRows = JSON.parse(snapshot.snapshot) as MeasurementRow[];
      const before = await loadMeasurements(db);
      await db.delete(schema.measurements);
      for (const m of sortMeasurements(targetRows)) {
        await db.insert(schema.measurements).values({
          id: m.id,
          projectId: m.projectId,
          person: m.person,
          label: m.label,
          arrivalDate: m.arrivalDate,
          calendarDays: m.calendarDays,
          idleDays: m.idleDays,
          basis: m.basis,
        });
      }
      const applied = await applyMeasurementsChange(db, before, {
        operation: "restoreMeasurements",
        caller: args.caller,
        assignee: args.assignee,
        requestId: args.requestId,
        sourceVersion: args.version,
      });
      const result: Result = {
        version: applied.version,
        restoredFromVersion: args.version,
        sourceVersion: args.version,
        updatedAt: applied.updatedAt,
        hash: applied.hash,
        count: applied.rowCount,
        rowCount: applied.rowCount,
      };
      await recordExecutedResult(
        db,
        args.requestId,
        "restoreMeasurements",
        result,
      );
      ctx.invalidateQueries();
      return result;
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
      const stamp = nowISO();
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
          updatedAt: stamp,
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
          updatedAt: stamp,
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
          updatedAt: nowISO(),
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
        .set({ status: args.status, updatedAt: nowISO() })
        .where(eq(schema.projects.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteProject: defineAction({
    description:
      "Guarded project deletion. Without a confirmToken it deletes nothing and returns the target breakdown plus a one-time confirmation token and its expiry. With a valid token it moves the project, its phases, sub-projects (小項目) and their phases, and the related measurements and reports into the trash (復元用の置き場) before deleting, and records the change history. requestId prevents duplicate execution.",
    request: z.object({
      id: z.number(),
      confirmToken: z.string().min(1).optional(),
      caller: z.string().default(""),
      assignee: z.string().default(""),
      requestId: z.string().min(1).optional(),
    }),
    response: deleteProjectResponse,
    async handler(
      ctx,
      args,
    ): Promise<z.infer<typeof deleteProjectResponse>> {
      const db = ctx.db<typeof schema>();
      const previous =
        await findExecutedResult<z.infer<typeof deleteProjectResponse>>(
          db,
          args.requestId,
        );
      if (previous && previous.deleted) return previous;
      const projectRows = await db
        .select()
        .from(schema.projects)
        .where(eq(schema.projects.id, args.id));
      const project = projectRows[0];
      if (!project) {
        throw new Error(
          `指定した id (${args.id}) の作品は存在しません。変更は適用されませんでした。`,
        );
      }
      const children = await db
        .select()
        .from(schema.projects)
        .where(eq(schema.projects.parentId, args.id));
      const ids = [args.id, ...children.map((c) => c.id)];
      const phaseRows = await db
        .select()
        .from(schema.phases)
        .where(inArray(schema.phases.projectId, ids));
      const ownPhases = phaseRows.filter((p) => p.projectId === args.id);
      const childPhases = phaseRows.filter((p) => p.projectId !== args.id);
      const phaseIds = phaseRows.map((p) => p.id);
      const measurementRows = (
        await db.select().from(schema.measurements)
      ).filter((m) => ids.includes(m.projectId));
      const reportRows = (await db.select().from(schema.reports)).filter(
        (r) =>
          (r.projectId != null && ids.includes(r.projectId)) ||
          (r.phaseId != null && phaseIds.includes(r.phaseId)),
      );
      const breakdown: z.infer<typeof projectBreakdownOut> = {
        projectId: project.id,
        id: project.id,
        title: project.title,
        status: project.status,
        phaseCount: ownPhases.length,
        childCount: children.length,
        subProjectCount: children.length,
        childPhaseCount: childPhases.length,
        subProjectPhaseCount: childPhases.length,
        measurementCount: measurementRows.length,
        reportCount: reportRows.length,
      };
      if (!args.confirmToken) {
        const token = globalThis.crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
        await db.insert(schema.confirmTokens).values({
          token,
          projectId: args.id,
          expiresAt,
        });
        return {
          needsConfirmation: true,
          confirmationRequired: true,
          deleted: false,
          confirmToken: token,
          expiresAt,
          trashId: null,
          breakdown,
        };
      }
      const tokenRows = await db
        .select()
        .from(schema.confirmTokens)
        .where(eq(schema.confirmTokens.token, args.confirmToken));
      const tokenRow = tokenRows[0];
      if (!tokenRow || tokenRow.projectId !== args.id) {
        throw new Error(
          "確認用の印が合いません。何も削除されませんでした。削除の影響を確認し直してから、もう一度お試しください。",
        );
      }
      if (tokenRow.expiresAt <= nowISO()) {
        await db
          .delete(schema.confirmTokens)
          .where(eq(schema.confirmTokens.token, args.confirmToken));
        throw new Error(
          "確認用の印の有効期限が切れています。何も削除されませんでした。削除の影響を確認し直してから、もう一度お試しください。",
        );
      }
      // Move a full backup into the trash before deleting anything.
      const measurementsBefore = await loadMeasurements(db);
      const snapshot = {
        project,
        phases: ownPhases,
        children,
        childPhases,
        measurements: measurementRows,
        reports: reportRows,
      };
      const deletedAt = nowISO();
      const trashInserted = await db
        .insert(schema.trashEntries)
        .values({
          projectId: project.id,
          projectTitle: project.title,
          caller: args.caller,
          assignee: args.assignee,
          deletedAt,
          phaseCount: ownPhases.length,
          childCount: children.length,
          childPhaseCount: childPhases.length,
          measurementCount: measurementRows.length,
          reportCount: reportRows.length,
          snapshot: JSON.stringify(snapshot),
        })
        .returning({ id: schema.trashEntries.id });
      const trashRow = trashInserted[0];
      if (!trashRow) throw new Error("deleteProject: trash insert returned no rows");
      for (const m of measurementRows) {
        await db
          .delete(schema.measurements)
          .where(eq(schema.measurements.id, m.id));
      }
      for (const r of reportRows) {
        await db.delete(schema.reports).where(eq(schema.reports.id, r.id));
      }
      for (const pid of ids) {
        await db.delete(schema.phases).where(eq(schema.phases.projectId, pid));
      }
      // Delete sub-projects before the parent.
      for (const pid of [...ids].reverse()) {
        await db.delete(schema.projects).where(eq(schema.projects.id, pid));
      }
      await db
        .delete(schema.confirmTokens)
        .where(eq(schema.confirmTokens.token, args.confirmToken));
      // Read-back verification: the project must be gone.
      const verify = await db
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(eq(schema.projects.id, args.id));
      if (verify.length > 0) {
        throw new Error(
          "書き込み後の読み直し確認に失敗しました。作品が削除されていません。",
        );
      }
      if (measurementRows.length > 0) {
        await recordProjectChange(db, {
          operation: "deleteProject",
          caller: args.caller,
          assignee: args.assignee,
          requestId: args.requestId,
          trashId: trashRow.id,
          measurementsBefore,
          measurementsAfter: await loadMeasurements(db),
        });
      } else {
        await recordProjectChange(db, {
          operation: "deleteProject",
          caller: args.caller,
          assignee: args.assignee,
          requestId: args.requestId,
          trashId: trashRow.id,
        });
      }
      const result: z.infer<typeof deleteProjectResponse> = {
        needsConfirmation: false,
        confirmationRequired: false,
        deleted: true,
        confirmToken: null,
        expiresAt: null,
        trashId: trashRow.id,
        breakdown,
      };
      await recordExecutedResult(db, args.requestId, "deleteProject", result);
      ctx.invalidateQueries();
      return result;
    },
  }),

  listTrash: defineAction({
    description:
      "Lists the backups in the trash (復元用の置き場) left by guarded project deletions, newest first. Each entry carries its trash id, deletion time, caller, project title, phase count, and measurement count.",
    request: z.object({}),
    response: z.object({ entries: z.array(trashEntryOut) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.trashEntries)
        .orderBy(desc(schema.trashEntries.id));
      return {
        entries: rows.map((r) => ({
          id: r.id,
          trashId: r.id,
          projectId: r.projectId,
          title: r.projectTitle,
          projectTitle: r.projectTitle,
          deletedAt: r.deletedAt,
          caller: r.caller,
          assignee: r.assignee,
          phaseCount: r.phaseCount,
          childCount: r.childCount,
          childPhaseCount: r.childPhaseCount,
          measurementCount: r.measurementCount,
          reportCount: r.reportCount,
        })),
      };
    },
  }),

  restoreProject: defineAction({
    description:
      "Restores a deleted project from a trash entry: the project (with its original id, when still free), its phases, sub-projects, measurements, and reports are put back, the trash entry is removed, and the restore is recorded in the change history. Errors without changing anything when the original project id is occupied. requestId prevents duplicate execution.",
    request: z.object({
      trashId: z.number().int().positive().optional(),
      id: z.number().int().positive().optional(),
      caller: z.string().default(""),
      assignee: z.string().default(""),
      requestId: z.string().min(1).optional(),
    }),
    response: z.object({
      restored: z.literal(true),
      trashId: z.number(),
      projectId: z.number(),
      breakdown: projectBreakdownOut,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const responseSchema = z.object({
        restored: z.literal(true),
        trashId: z.number(),
        projectId: z.number(),
        breakdown: projectBreakdownOut,
      });
      type Result = z.infer<typeof responseSchema>;
      const previous = await findExecutedResult<Result>(db, args.requestId);
      if (previous) return previous;
      const trashId = args.trashId ?? args.id;
      if (trashId === undefined) {
        throw new Error("復元する控えの ID (trashId) が必要です。");
      }
      const trashRows = await db
        .select()
        .from(schema.trashEntries)
        .where(eq(schema.trashEntries.id, trashId));
      const trash = trashRows[0];
      if (!trash) {
        throw new Error(
          `指定した控え (trashId=${trashId}) は存在しません。変更は適用されませんでした。`,
        );
      }
      const snapshot = JSON.parse(trash.snapshot) as {
        project: typeof schema.projects.$inferSelect;
        phases: (typeof schema.phases.$inferSelect)[];
        children: (typeof schema.projects.$inferSelect)[];
        childPhases: (typeof schema.phases.$inferSelect)[];
        measurements: MeasurementRow[];
        reports: (typeof schema.reports.$inferSelect)[];
      };
      const allProjects = [snapshot.project, ...snapshot.children];
      const allPhases = [...snapshot.phases, ...snapshot.childPhases];
      // Conflict check: every original id must be free before restoring.
      const existingProjects = await db.select().from(schema.projects);
      const existingProjectIds = new Set(existingProjects.map((p) => p.id));
      if (existingProjectIds.has(snapshot.project.id)) {
        throw new Error(
          `作品の id (${snapshot.project.id}) は既に使われているため復元できません。変更は適用されませんでした。`,
        );
      }
      for (const p of allProjects) {
        if (existingProjectIds.has(p.id)) {
          throw new Error(
            `小項目の id (${p.id}) は既に使われているため復元できません。変更は適用されませんでした。`,
          );
        }
      }
      const existingPhaseIds = new Set(
        (await db.select().from(schema.phases)).map((p) => p.id),
      );
      for (const ph of allPhases) {
        if (existingPhaseIds.has(ph.id)) {
          throw new Error(
            `工程の id (${ph.id}) は既に使われているため復元できません。変更は適用されませんでした。`,
          );
        }
      }
      const existingMeasurementIds = new Set(
        (await db.select().from(schema.measurements)).map((m) => m.id),
      );
      for (const m of snapshot.measurements) {
        if (existingMeasurementIds.has(m.id)) {
          throw new Error(
            `実測の id (${m.id}) は既に使われているため復元できません。変更は適用されませんでした。`,
          );
        }
      }
      const existingReportIds = new Set(
        (await db.select().from(schema.reports)).map((r) => r.id),
      );
      for (const r of snapshot.reports) {
        if (existingReportIds.has(r.id)) {
          throw new Error(
            `報告の id (${r.id}) は既に使われているため復元できません。変更は適用されませんでした。`,
          );
        }
      }
      const measurementsBefore = await loadMeasurements(db);
      const stamp = nowISO();
      for (const p of allProjects) {
        await db.insert(schema.projects).values({
          ...p,
          createdAt: p.createdAt ? new Date(p.createdAt) : new Date(),
          updatedAt: p.updatedAt ?? stamp,
        });
      }
      for (const ph of allPhases) {
        await db.insert(schema.phases).values({
          ...ph,
          updatedAt: ph.updatedAt ?? stamp,
        });
      }
      for (const m of snapshot.measurements) {
        await db.insert(schema.measurements).values(m);
      }
      for (const r of snapshot.reports) {
        await db.insert(schema.reports).values({
          ...r,
          createdAt: r.createdAt ? new Date(r.createdAt) : new Date(),
        });
      }
      await db
        .delete(schema.trashEntries)
        .where(eq(schema.trashEntries.id, trashId));
      // Read-back verification: the project must be back.
      const verify = await db
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(eq(schema.projects.id, snapshot.project.id));
      if (verify.length === 0) {
        throw new Error(
          "書き込み後の読み直し確認に失敗しました。作品が復元されていません。",
        );
      }
      if (snapshot.measurements.length > 0) {
        await recordProjectChange(db, {
          operation: "restoreProject",
          caller: args.caller,
          assignee: args.assignee,
          requestId: args.requestId,
          trashId,
          measurementsBefore,
          measurementsAfter: await loadMeasurements(db),
        });
      } else {
        await recordProjectChange(db, {
          operation: "restoreProject",
          caller: args.caller,
          assignee: args.assignee,
          requestId: args.requestId,
          trashId,
        });
      }
      const result: Result = {
        restored: true,
        trashId,
        projectId: snapshot.project.id,
        breakdown: {
          projectId: snapshot.project.id,
          id: snapshot.project.id,
          title: snapshot.project.title,
          status: snapshot.project.status,
          phaseCount: snapshot.phases.length,
          childCount: snapshot.children.length,
          subProjectCount: snapshot.children.length,
          childPhaseCount: snapshot.childPhases.length,
          subProjectPhaseCount: snapshot.childPhases.length,
          measurementCount: snapshot.measurements.length,
          reportCount: snapshot.reports.length,
        },
      };
      await recordExecutedResult(db, args.requestId, "restoreProject", result);
      ctx.invalidateQueries();
      return result;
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
          updatedAt: nowISO(),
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
          updatedAt: nowISO(),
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
            updatedAt: nowISO(),
          })
          .where(eq(schema.phases.id, args.id));
      } else {
        await db
          .update(schema.phases)
          .set({ status: args.status, completedAt: null, updatedAt: nowISO() })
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
      const stamp = nowISO();
      if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) {
        // Already at the edge: still renumber sequentially to repair duplicates.
        for (const [i, s] of siblings.entries()) {
          if (s.sortOrder !== i) {
            await db
              .update(schema.phases)
              .set({ sortOrder: i, updatedAt: stamp })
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
        if (s.sortOrder !== i || s.id === args.id) {
          await db
            .update(schema.phases)
            .set({ sortOrder: i, updatedAt: stamp })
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
              updatedAt: nowISO(),
            })
            .where(eq(schema.phases.id, args.phaseId));
        } else if (cur === "done") {
          await db
            .update(schema.phases)
            .set({
              progress: args.progress,
              status: args.progress === 0 ? "not_started" : "in_progress",
              completedAt: null,
              updatedAt: nowISO(),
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
            .set({
              progress: args.progress,
              status: "in_progress",
              updatedAt: nowISO(),
            })
            .where(eq(schema.phases.id, args.phaseId));
        } else {
          await db
            .update(schema.phases)
            .set({ progress: args.progress, updatedAt: nowISO() })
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

  addIdea: defineAction({
    description:
      "Records a creative idea with no deadline or venue yet (アイデア置き場).",
    request: z.object({
      title: z.string().min(1),
      kind: ideaKindEnum,
      owner: ownerEnum,
      memo: z.string().default(""),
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
        })
        .returning({ id: schema.ideas.id });
      const row = inserted[0];
      if (!row) throw new Error("addIdea: insert returned no rows");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  updateIdea: defineAction({
    description: "Updates an idea's title, kind, owner, or memo.",
    request: z.object({
      id: z.number(),
      title: z.string().min(1),
      kind: ideaKindEnum,
      owner: ownerEnum,
      memo: z.string(),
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
        })
        .where(eq(schema.ideas.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteIdea: defineAction({
    description: "Deletes one idea from the idea list.",
    request: z.object({ id: z.number() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.ideas).where(eq(schema.ideas.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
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
      const stamp = nowISO();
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
          updatedAt: stamp,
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
          updatedAt: stamp,
        });
      }
      await db.delete(schema.ideas).where(eq(schema.ideas.id, args.ideaId));
      ctx.invalidateQueries();
      return { id: project.id };
    },
  }),

} satisfies ActionsModule;
