// Actions for 管理目次.
//
// Data flow: an external generator scans the registry and pushes three
// payloads into this space through the import actions. The UI reads them
// back verbatim — counts are never recomputed on the screen side.
//
//   importdata   生成データ1 (入口とメニュー用) を受け取り保存する
//   importsearch 生成データ2 (検索用) を受け取り保存する
//   importtoday  今日の予定と現在の状態を受け取り保存する
//   importitems  項目データ (決裁・作業などの項目一覧) を受け取り保存する
//   importitemsbatch 項目データを分割した束で受け取り、全部の束が揃った時点で置き換える
//   getcharlimits 文字数の上限の設定の現在の値を返す
//   setcharlimits 文字数の上限の設定を保存する
//   listitems    保存済みの項目を分類と状態で引く
//   recorddecision 決裁の操作を決裁の記録として保存する
//   canceldecision 決裁の記録を取り消し済みにする (行は残す)
//   listdecisions 未反映の決裁の記録を返す
//   markreflected 決裁の記録を反映済みにする
//   recordrefresh 反映と照合の結果を記録する (最新の記録と最終正常照合時刻を保持)
//   gethome      保存済みの生成データ1と今日の予定と現在の状態を返す
//   search       docs の題名と本文を引く (最大50件)

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";

const okResponse = z.object({ ok: z.literal(true) });

const categoryItemSchema = z.object({
  key: z.string(),
  label: z.string(),
  count: z.number(),
});

const categorySchema = z.object({
  key: z.string(),
  label: z.string(),
  count: z.number(),
  items: z.array(categoryItemSchema),
});

const stuckSchema = z.object({
  id: z.string(),
  title: z.string(),
  reason: z.string(),
  deadline: z.string(),
  updated: z.string(),
  assignee: z.string(),
});

const homeDataSchema = z.object({
  generated_at: z.string(),
  registry: z.object({
    counter: z.number(),
    total: z.number(),
  }),
  decision: z.object({
    approval: z.number(),
    choice: z.number(),
    question: z.number(),
    settled: z.number(),
    // doing / waiting were added later; payloads generated before that
    // do not carry them, so they default to 0.
    doing: z.number().default(0),
    waiting: z.number().default(0),
  }),
  work: z.object({
    todo: z.number(),
    doing: z.number(),
    waiting: z.number(),
    done: z.number(),
  }),
  stuck: z.array(stuckSchema),
  collation: z.object({
    orphan: z.number(),
    broken: z.number(),
    dup: z.number(),
    toc_diff: z.number(),
    measured_at: z.string(),
  }),
  categories: z.array(categorySchema),
});

const docSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  path: z.string(),
  category: z.string(),
  state: z.string(),
  assignee: z.string().optional(),
});

const todayValueSchema = z.union([z.string(), z.array(z.string())]);

const refreshRecordSchema = z.object({
  generated_at: z.string(),
  import_result: z.string(),
  collation_result: z.string(),
  detail: z.string(),
  recorded_at: z.string(),
  last_ok_collation_at: z.string().nullable(),
});

const searchStateSchema = z.enum(["最新", "未反映", "異常"]);

// Character limits for the item text fields. The count is the number of
// code points (a newline counts as one character). decision_point and
// recommendation are limited as whole fields; option is limited per
// single option entry. Defaults apply until setcharlimits stores a row.
const charLimitsSchema = z.object({
  decision_point: z.number(),
  recommendation: z.number(),
  option: z.number(),
});

type CharLimits = z.infer<typeof charLimitsSchema>;

const DEFAULT_CHAR_LIMITS: CharLimits = {
  decision_point: 300,
  recommendation: 150,
  option: 80,
};

// One field of one item that an item import refused for exceeding its
// limit. field is 判断点 / 推奨と根拠 / 選択肢（N件目）.
const rejectionSchema = z.object({
  registry_id: z.string(),
  field: z.string(),
  char_count: z.number(),
  limit: z.number(),
});

type Rejection = z.infer<typeof rejectionSchema>;

const rejectedRecordSchema = z.object({
  count: z.number(),
  generated_at: z.string().nullable(),
  entries: z.array(rejectionSchema),
});

const homeResponse = z.object({
  imported: z.boolean(),
  data: homeDataSchema.nullable(),
  today_imported: z.boolean(),
  today_fetched_at: z.string().nullable(),
  today: todayValueSchema.nullable(),
  state: z.string().nullable(),
  search_imported: z.boolean(),
  search_generated_at: z.string().nullable(),
  items_imported: z.boolean(),
  items_generated_at: z.string().nullable(),
  pending_decisions: z.number(),
  refresh: refreshRecordSchema.nullable(),
  search_state: searchStateSchema,
  char_limits: charLimitsSchema,
  rejected: rejectedRecordSchema,
});

const itemSchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.string(),
  category: z.string(),
  subcategory: z.string(),
  state: z.string(),
  assignee: z.string(),
  assignee_chat_uuid: z.string(),
  waiting_on: z.string(),
  deadline: z.string(),
  updated: z.string(),
  completed_on: z.string(),
  decision_point: z.string(),
  recommendation: z.string(),
  options: z.array(z.string()),
  blocked_by: z.string(),
  record_path: z.string(),
  record_url: z.string(),
  included_ops: z.array(z.string()),
  excluded_ops: z.array(z.string()),
  // Item-screen section fields （何の作業か / 前提情報 / 経緯 / 推奨する
  // 選択肢の記号）. Payloads generated before these fields existed do
  // not carry them, so they default to empty.
  summary: z.string().default(""),
  prerequisites: z.string().default(""),
  history: z.string().default(""),
  recommended_option: z.string().default(""),
});

const decisionRecordSchema = z.object({
  id: z.number(),
  registry_id: z.string(),
  op: z.string(),
  reason: z.string(),
  choice: z.string(),
  created_at: z.string(),
});

type ItemRow = typeof schema.items.$inferSelect;

function parseStringArray(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === "string");
    }
  } catch {
    // fall through
  }
  return [];
}

function buildRecordUrl(recordPath: string, recordUrl: string): string {
  if (recordUrl) return recordUrl;
  if (!recordPath) return "";
  if (recordPath.startsWith("VM:")) return "";
  const normalized = recordPath.replace(/\\/g, "/");
  const withoutExt = normalized.endsWith(".md")
    ? normalized.slice(0, -3)
    : normalized;
  const encodedFile = withoutExt
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const encodedVault = encodeURIComponent("[保管庫名のため伏せ字]");
  return `obsidian://open?vault=${encodedVault}&file=${encodedFile}`;
}

function rowToItem(row: ItemRow): z.infer<typeof itemSchema> {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    category: row.category,
    subcategory: row.subcategory,
    state: row.state,
    assignee: row.assignee,
    assignee_chat_uuid: row.assigneeChatUuid,
    waiting_on: row.waitingOn,
    deadline: row.deadline,
    updated: row.updated,
    completed_on: row.completedOn,
    decision_point: row.decisionPoint,
    recommendation: row.recommendation,
    options: parseStringArray(row.options),
    blocked_by: row.blockedBy,
    record_path: row.recordPath,
    record_url: row.recordUrl,
    included_ops: parseStringArray(row.includedOps),
    excluded_ops: parseStringArray(row.excludedOps),
    summary: row.summary,
    prerequisites: row.prerequisites,
    history: row.history,
    recommended_option: row.recommendedOption,
  };
}

// Character count = number of code points; a newline counts as one.
function charCountOf(value: string): number {
  return [...value].length;
}

async function loadCharLimits(ctx: Ctx): Promise<CharLimits> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.charLimits);
  const row = rows[0];
  if (!row) return { ...DEFAULT_CHAR_LIMITS };
  return {
    decision_point: row.decisionPoint,
    recommendation: row.recommendation,
    option: row.optionValue,
  };
}

// The fields of one item that exceed the current limits, in field order
// (判断点, 推奨と根拠, then each option in order). Empty when the item
// is within every limit.
function checkItemLimits(
  item: { id: string; decision_point: string; recommendation: string; options: string[] },
  limits: CharLimits,
): Rejection[] {
  const rejections: Rejection[] = [];
  const decisionPointCount = charCountOf(item.decision_point);
  if (decisionPointCount > limits.decision_point) {
    rejections.push({
      registry_id: item.id,
      field: "判断点",
      char_count: decisionPointCount,
      limit: limits.decision_point,
    });
  }
  const recommendationCount = charCountOf(item.recommendation);
  if (recommendationCount > limits.recommendation) {
    rejections.push({
      registry_id: item.id,
      field: "推奨と根拠",
      char_count: recommendationCount,
      limit: limits.recommendation,
    });
  }
  item.options.forEach((option, index) => {
    const count = charCountOf(option);
    if (count > limits.option) {
      rejections.push({
        registry_id: item.id,
        field: `選択肢（${index + 1}件目）`,
        char_count: count,
        limit: limits.option,
      });
    }
  });
  return rejections;
}

type ItemInsertValues = typeof schema.items.$inferInsert;

function itemInsertValues(d: z.infer<typeof itemSchema>): ItemInsertValues {
  return {
    id: d.id,
    title: d.title,
    kind: d.kind,
    category: d.category,
    subcategory: d.subcategory,
    state: d.state,
    assignee: d.assignee,
    assigneeChatUuid: d.assignee_chat_uuid,
    waitingOn: d.waiting_on,
    deadline: d.deadline,
    updated: d.updated,
    completedOn: d.completed_on,
    decisionPoint: d.decision_point,
    recommendation: d.recommendation,
    options: JSON.stringify(d.options),
    blockedBy: d.blocked_by,
    recordPath: d.record_path,
    recordUrl: buildRecordUrl(d.record_path, d.record_url),
    includedOps: JSON.stringify(d.included_ops),
    excludedOps: JSON.stringify(d.excluded_ops),
    summary: d.summary,
    prerequisites: d.prerequisites,
    history: d.history,
    recommendedOption: d.recommended_option,
  };
}

// A refused item keeps its previous row verbatim (including the stored
// record_url) when the previous item data has the same id.
function previousItemInsertValues(row: ItemRow): ItemInsertValues {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    category: row.category,
    subcategory: row.subcategory,
    state: row.state,
    assignee: row.assignee,
    assigneeChatUuid: row.assigneeChatUuid,
    waitingOn: row.waitingOn,
    deadline: row.deadline,
    updated: row.updated,
    completedOn: row.completedOn,
    decisionPoint: row.decisionPoint,
    recommendation: row.recommendation,
    options: row.options,
    blockedBy: row.blockedBy,
    recordPath: row.recordPath,
    recordUrl: row.recordUrl,
    includedOps: row.includedOps,
    excludedOps: row.excludedOps,
    summary: row.summary,
    prerequisites: row.prerequisites,
    history: row.history,
    recommendedOption: row.recommendedOption,
  };
}

// Plans a full item replacement under the character limits: items within
// the limits are taken from the incoming payload; a refused item falls
// back to its previous row (or is dropped when the previous data has no
// such id). Returns the rows to insert and every rejection found.
function planItemReplacement(
  incoming: z.infer<typeof itemSchema>[],
  previousById: Map<string, ItemRow>,
  limits: CharLimits,
): { values: ItemInsertValues[]; rejections: Rejection[] } {
  const values: ItemInsertValues[] = [];
  const rejections: Rejection[] = [];
  for (const item of incoming) {
    const itemRejections = checkItemLimits(item, limits);
    if (itemRejections.length === 0) {
      values.push(itemInsertValues(item));
    } else {
      rejections.push(...itemRejections);
      const previous = previousById.get(item.id);
      if (previous) {
        values.push(previousItemInsertValues(previous));
      }
    }
  }
  return { values, rejections };
}

// Statements replacing the rejected-items record with one import's
// rejections (an empty list just clears the record).
function rejectedRecordStatements(
  ctx: Ctx,
  rejections: Rejection[],
  generatedAt: string,
): BatchItem<"sqlite">[] {
  const db = ctx.db<typeof schema>();
  return [
    db.delete(schema.rejectedItems),
    ...rejections.map((r) =>
      db.insert(schema.rejectedItems).values({
        registryId: r.registry_id,
        field: r.field,
        charCount: r.char_count,
        limitValue: r.limit,
        generatedAt,
      }),
    ),
  ];
}

function makeExcerpt(body: string, q: string): string {
  const flat = body.replace(/\s+/g, " ").trim();
  const idx = flat.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) {
    return flat.length > 140 ? `${flat.slice(0, 140)}…` : flat;
  }
  const start = Math.max(0, idx - 50);
  const end = Math.min(flat.length, idx + q.length + 90);
  const head = start > 0 ? "…" : "";
  const tail = end < flat.length ? "…" : "";
  return `${head}${flat.slice(start, end)}${tail}`;
}

export const Actions = {
  importdata: defineAction({
    description:
      "生成データ1（入口とメニュー用：登録簿・決裁・作業の件数、停滞項目、照合、大分類）を受け取り、以前の生成データ1と置き換えて保存する。",
    request: homeDataSchema,
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const payload = JSON.stringify(args);
      await db
        .insert(schema.homePayload)
        .values({ id: 1, generatedAt: args.generated_at, payload })
        .onConflictDoUpdate({
          target: schema.homePayload.id,
          set: { generatedAt: args.generated_at, payload },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  importsearch: defineAction({
    description:
      "生成データ2（検索用：記録の題名と本文の一覧）を受け取り、以前の検索索引と置き換えて保存する。",
    request: z.object({
      generated_at: z.string(),
      docs: z.array(docSchema),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      // A duplicated id inside one import keeps its first occurrence; the
      // primary key would otherwise reject the whole batch.
      const seen = new Set<string>();
      const docs = args.docs.filter((d) => {
        if (seen.has(d.id)) return false;
        seen.add(d.id);
        return true;
      });
      const statements: BatchItem<"sqlite">[] = [
        db.delete(schema.searchDocs),
        db.delete(schema.searchImport),
        db
          .insert(schema.searchImport)
          .values({ id: 1, generatedAt: args.generated_at }),
        ...docs.map((d) =>
          db.insert(schema.searchDocs).values({
            id: d.id,
            title: d.title,
            body: d.body,
            path: d.path,
            category: d.category,
            state: d.state,
            assignee: d.assignee ?? "",
          }),
        ),
      ];
      const [first, ...rest] = statements;
      if (first) {
        await db.batch([first, ...rest]);
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  importtoday: defineAction({
    description:
      "今日の予定と現在の状態を受け取り、以前の内容と置き換えて保存する。",
    request: z.object({
      fetched_at: z.string(),
      today: todayValueSchema,
      state: z.string(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const todayJson = JSON.stringify(args.today);
      await db
        .insert(schema.todayPayload)
        .values({ id: 1, fetchedAt: args.fetched_at, today: todayJson, state: args.state })
        .onConflictDoUpdate({
          target: schema.todayPayload.id,
          set: { fetchedAt: args.fetched_at, today: todayJson, state: args.state },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  importitems: defineAction({
    description:
      "項目データ（決裁・作業・記録・生活の情報の項目一覧）を受け取り、以前の項目データと置き換えて保存する。決裁の記録は消さない。項目には任意で summary（何の作業か）・prerequisites（前提情報）・history（経緯）・recommended_option（推奨する選択肢の記号）を持てる（無い場合は空になる）。判断点・推奨と根拠・選択肢が文字数の上限を超える項目は受け付けず、前の項目データのその項目を保持し（前に無い項目は入れない）、受け付けなかった項目の一覧を返す。",
    request: z.object({
      generated_at: z.string(),
      items: z.array(itemSchema),
    }),
    response: z.object({
      ok: z.literal(true),
      rejected: z.array(rejectionSchema),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; rejected: Rejection[] }> {
      const db = ctx.db<typeof schema>();
      // A duplicated id inside one import keeps its first occurrence; the
      // unique index would otherwise reject the whole batch.
      const seen = new Set<string>();
      const items = args.items.filter((d) => {
        if (seen.has(d.id)) return false;
        seen.add(d.id);
        return true;
      });
      const limits = await loadCharLimits(ctx);
      const previousRows = await db.select().from(schema.items);
      const previousById = new Map(previousRows.map((row) => [row.id, row]));
      const { values, rejections } = planItemReplacement(
        items,
        previousById,
        limits,
      );
      const statements: BatchItem<"sqlite">[] = [
        db.delete(schema.items),
        db.delete(schema.itemsImport),
        db
          .insert(schema.itemsImport)
          .values({ id: 1, generatedAt: args.generated_at }),
        ...values.map((v) => db.insert(schema.items).values(v)),
        ...rejectedRecordStatements(ctx, rejections, args.generated_at),
      ];
      const [first, ...rest] = statements;
      if (first) {
        await db.batch([first, ...rest]);
      }
      ctx.invalidateQueries();
      return { ok: true, rejected: rejections };
    },
  }),

  importitemsbatch: defineAction({
    description:
      "項目データを分割した束（batch／total_batches）で受け取り、同じ生成日時の束が全部揃った時点で項目データを置き換える。揃うまでは前の項目データを保持する。受け取った束の番号、揃った束の数、置き換えが済んだかどうかを返す。置き換えの時点では importitems と同じ文字数の上限の判定を行い、受け付けなかった項目の一覧も返す（揃っていない間は空）。",
    request: z.object({
      generated_at: z.string().trim().min(1),
      batch: z.number().int().min(1),
      total_batches: z.number().int().min(1),
      items: z.array(itemSchema),
    }),
    response: z.object({
      batch: z.number(),
      received_batches: z.number(),
      completed: z.boolean(),
      rejected: z.array(rejectionSchema),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      batch: number;
      received_batches: number;
      completed: boolean;
      rejected: Rejection[];
    }> {
      if (args.batch > args.total_batches) {
        throw new Error("batch は total_batches 以下で指定してください。");
      }
      const db = ctx.db<typeof schema>();
      // A duplicated id inside one batch keeps its first occurrence.
      const seenInBatch = new Set<string>();
      const batchItems = args.items.filter((d) => {
        if (seenInBatch.has(d.id)) return false;
        seenInBatch.add(d.id);
        return true;
      });

      const stateRows = await db.select().from(schema.itemsBatchState);
      const state = stateRows[0];
      const isNewGeneration =
        state === undefined ||
        state.generatedAt !== args.generated_at ||
        state.totalBatches !== args.total_batches;

      const insertStatements: BatchItem<"sqlite">[] = batchItems.map(
        (d, index) =>
          db.insert(schema.itemsStaging).values({
            batch: args.batch,
            position: index,
            id: d.id,
            title: d.title,
            kind: d.kind,
            category: d.category,
            subcategory: d.subcategory,
            state: d.state,
            assignee: d.assignee,
            assigneeChatUuid: d.assignee_chat_uuid,
            waitingOn: d.waiting_on,
            deadline: d.deadline,
            updated: d.updated,
            completedOn: d.completed_on,
            decisionPoint: d.decision_point,
            recommendation: d.recommendation,
            options: JSON.stringify(d.options),
            blockedBy: d.blocked_by,
            recordPath: d.record_path,
            recordUrl: buildRecordUrl(d.record_path, d.record_url),
            includedOps: JSON.stringify(d.included_ops),
            excludedOps: JSON.stringify(d.excluded_ops),
            summary: d.summary,
            prerequisites: d.prerequisites,
            history: d.history,
            recommendedOption: d.recommended_option,
          }),
      );

      const statements: BatchItem<"sqlite">[] = [];
      if (isNewGeneration) {
        // A new generated_at discards any incomplete batches of the
        // previous generation.
        statements.push(
          db.delete(schema.itemsStaging),
          db.delete(schema.itemsBatchReceived),
          db.delete(schema.itemsBatchState),
          db.insert(schema.itemsBatchState).values({
            id: 1,
            generatedAt: args.generated_at,
            totalBatches: args.total_batches,
          }),
        );
      } else {
        // Re-sending the same batch overwrites that batch's items.
        statements.push(
          db
            .delete(schema.itemsStaging)
            .where(eq(schema.itemsStaging.batch, args.batch)),
        );
      }
      statements.push(
        db
          .insert(schema.itemsBatchReceived)
          .values({ batch: args.batch })
          .onConflictDoNothing(),
        ...insertStatements,
      );
      const [firstStmt, ...restStmts] = statements;
      if (firstStmt) {
        await db.batch([firstStmt, ...restStmts]);
      }

      const receivedRows = await db.select().from(schema.itemsBatchReceived);
      const receivedBatches = receivedRows.length;
      if (receivedBatches < args.total_batches) {
        return {
          batch: args.batch,
          received_batches: receivedBatches,
          completed: false,
          rejected: [],
        };
      }

      // All batches are here: replace the item data with the staged
      // items, ordered by batch then position within the batch. A
      // duplicated id across batches keeps its first occurrence. The
      // character-limit check runs at this point, against the limits in
      // force now: a refused item keeps its previous row (or is dropped
      // when the previous data has no such id).
      const staged = await db
        .select()
        .from(schema.itemsStaging)
        .orderBy(
          asc(schema.itemsStaging.batch),
          asc(schema.itemsStaging.position),
        );
      const seenAll = new Set<string>();
      const stagedItems = staged.filter((row) => {
        if (seenAll.has(row.id)) return false;
        seenAll.add(row.id);
        return true;
      });
      const limits = await loadCharLimits(ctx);
      const previousRows = await db.select().from(schema.items);
      const previousById = new Map(previousRows.map((row) => [row.id, row]));
      const values: ItemInsertValues[] = [];
      const rejections: Rejection[] = [];
      for (const row of stagedItems) {
        const itemRejections = checkItemLimits(
          {
            id: row.id,
            decision_point: row.decisionPoint,
            recommendation: row.recommendation,
            options: parseStringArray(row.options),
          },
          limits,
        );
        if (itemRejections.length === 0) {
          values.push(previousItemInsertValues(row));
        } else {
          rejections.push(...itemRejections);
          const previous = previousById.get(row.id);
          if (previous) {
            values.push(previousItemInsertValues(previous));
          }
        }
      }
      const replaceStatements: BatchItem<"sqlite">[] = [
        db.delete(schema.items),
        db.delete(schema.itemsImport),
        db
          .insert(schema.itemsImport)
          .values({ id: 1, generatedAt: args.generated_at }),
        ...values.map((v) => db.insert(schema.items).values(v)),
        ...rejectedRecordStatements(ctx, rejections, args.generated_at),
        db.delete(schema.itemsStaging),
        db.delete(schema.itemsBatchReceived),
        db.delete(schema.itemsBatchState),
      ];
      const [firstReplace, ...restReplace] = replaceStatements;
      if (firstReplace) {
        await db.batch([firstReplace, ...restReplace]);
      }
      ctx.invalidateQueries();
      return {
        batch: args.batch,
        received_batches: receivedBatches,
        completed: true,
        rejected: rejections,
      };
    },
  }),

  getcharlimits: defineAction({
    description:
      "文字数の上限の設定の現在の値を返す。対象は判断点・推奨と根拠・選択肢（1件ごと）で、未設定の間は初期値（判断点300字・推奨と根拠150字・選択肢80字）を返す。",
    request: z.object({}),
    response: charLimitsSchema,
    async handler(ctx): Promise<CharLimits> {
      return await loadCharLimits(ctx);
    },
  }),

  setcharlimits: defineAction({
    description:
      "文字数の上限の設定を保存する。判断点・推奨と根拠・選択肢（1件ごと）の上限を欄ごとに数値で受け付け、保存した値を返す。以後の項目データの反映の判定に使われる。",
    request: z.object({
      decision_point: z.number().int().min(1).max(100000),
      recommendation: z.number().int().min(1).max(100000),
      option: z.number().int().min(1).max(100000),
    }),
    response: charLimitsSchema,
    async handler(ctx, args): Promise<CharLimits> {
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.charLimits)
        .values({
          id: 1,
          decisionPoint: args.decision_point,
          recommendation: args.recommendation,
          optionValue: args.option,
        })
        .onConflictDoUpdate({
          target: schema.charLimits.id,
          set: {
            decisionPoint: args.decision_point,
            recommendation: args.recommendation,
            optionValue: args.option,
          },
        });
      ctx.invalidateQueries();
      return {
        decision_point: args.decision_point,
        recommendation: args.recommendation,
        option: args.option,
      };
    },
  }),

  listitems: defineAction({
    description:
      "保存済みの項目を大分類・中分類・状態で引いて返す。絞り込みは任意で、返る項目は importitems の項目の形のまま、登録順。",
    request: z.object({
      category: z.string().optional(),
      subcategory: z.string().optional(),
      state: z.string().optional(),
    }),
    response: z.object({
      imported: z.boolean(),
      generated_at: z.string().nullable(),
      total: z.number(),
      items: z.array(itemSchema),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const importRows = await db.select().from(schema.itemsImport);
      const importRow = importRows[0];
      if (!importRow) {
        return { imported: false, generated_at: null, total: 0, items: [] };
      }
      const conditions = [];
      if (args.category !== undefined) {
        conditions.push(eq(schema.items.category, args.category));
      }
      if (args.subcategory !== undefined) {
        conditions.push(eq(schema.items.subcategory, args.subcategory));
      }
      if (args.state !== undefined) {
        conditions.push(eq(schema.items.state, args.state));
      }
      const base = db.select().from(schema.items);
      const rows = await (conditions.length > 0
        ? base.where(and(...conditions)).orderBy(asc(schema.items.seq))
        : base.orderBy(asc(schema.items.seq)));
      const items = rows.map(rowToItem);
      return {
        imported: true,
        generated_at: importRow.generatedAt,
        total: items.length,
        items,
      };
    },
  }),

  recorddecision: defineAction({
    description:
      "決裁の操作（進める／改善を求める／詳細説明が欲しい／不要になった）を決裁の記録として保存し、記録のIDと記録日時を返す。改善を求める・不要になったでは理由が必須。",
    request: z.object({
      registry_id: z.string().trim().min(1),
      op: z.enum(["進める", "改善を求める", "詳細説明が欲しい", "不要になった"]),
      reason: z.string().default(""),
      choice: z.string().default(""),
    }),
    response: z.object({
      id: z.number(),
      registry_id: z.string(),
      op: z.string(),
      created_at: z.string(),
    }),
    async handler(ctx, args) {
      const reason = args.reason.trim();
      if (
        (args.op === "改善を求める" || args.op === "不要になった") &&
        reason.length === 0
      ) {
        throw new Error("理由を入力してください。");
      }
      const db = ctx.db<typeof schema>();
      const createdAt = new Date().toISOString();
      const inserted = await db
        .insert(schema.decisions)
        .values({
          registryId: args.registry_id,
          op: args.op,
          reason,
          choice: args.choice,
          createdAt,
          reflected: 0,
          cancelled: 0,
        })
        .returning({ id: schema.decisions.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("決裁の記録を保存できませんでした。");
      }
      ctx.invalidateQueries();
      return {
        id: row.id,
        registry_id: args.registry_id,
        op: args.op,
        created_at: createdAt,
      };
    },
  }),

  canceldecision: defineAction({
    description:
      "決裁の記録を取り消し済みにする。記録の行自体は残す。すでに反映済みの記録は取り消せない。",
    request: z.object({ decision_id: z.number() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.decisions)
        .where(eq(schema.decisions.id, args.decision_id));
      const row = rows[0];
      if (!row) {
        throw new Error("決裁の記録が見つかりません。");
      }
      if (row.reflected === 1) {
        throw new Error("すでに反映済みのため取り消せません。");
      }
      await db
        .update(schema.decisions)
        .set({ cancelled: 1 })
        .where(eq(schema.decisions.id, args.decision_id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listdecisions: defineAction({
    description:
      "未反映（reflected が false）で取り消されていない決裁の記録の一覧を、記録された順に返す。",
    request: z.object({}),
    response: z.object({
      total: z.number(),
      decisions: z.array(decisionRecordSchema),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.decisions)
        .where(
          and(
            eq(schema.decisions.reflected, 0),
            eq(schema.decisions.cancelled, 0),
          ),
        )
        .orderBy(asc(schema.decisions.id));
      const decisions = rows.map((row) => ({
        id: row.id,
        registry_id: row.registryId,
        op: row.op,
        reason: row.reason,
        choice: row.choice,
        created_at: row.createdAt,
      }));
      return { total: decisions.length, decisions };
    },
  }),

  markreflected: defineAction({
    description: "決裁の記録を反映済みにする。",
    request: z.object({ decision_id: z.number() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.decisions)
        .set({ reflected: 1 })
        .where(eq(schema.decisions.id, args.decision_id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  recordrefresh: defineAction({
    description:
      "反映と照合の結果を記録する。最新の記録として保持し、collation_result が「一致」の回の記録時刻を最終正常照合時刻として別に保持する。記録時刻はサーバー側で付ける。",
    request: z.object({
      generated_at: z.string(),
      import_result: z.enum(["成功", "失敗"]),
      collation_result: z.enum(["一致", "不一致", "失敗", "未実施"]),
      detail: z.string().default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const recordedAt = new Date().toISOString();
      const existing = await db.select().from(schema.refreshRecord);
      const prev = existing[0];
      const lastOkCollationAt =
        args.collation_result === "一致"
          ? recordedAt
          : (prev?.lastOkCollationAt ?? null);
      await db
        .insert(schema.refreshRecord)
        .values({
          id: 1,
          generatedAt: args.generated_at,
          importResult: args.import_result,
          collationResult: args.collation_result,
          detail: args.detail,
          recordedAt,
          lastOkCollationAt,
        })
        .onConflictDoUpdate({
          target: schema.refreshRecord.id,
          set: {
            generatedAt: args.generated_at,
            importResult: args.import_result,
            collationResult: args.collation_result,
            detail: args.detail,
            recordedAt,
            lastOkCollationAt,
          },
        });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  gethome: defineAction({
    description:
      "保存済みの生成データ1と今日の予定と現在の状態を返す。未反映のものは imported / today_imported / search_imported / items_imported が false になる。",
    request: z.object({}),
    response: homeResponse,
    async handler(ctx): Promise<z.infer<typeof homeResponse>> {
      const db = ctx.db<typeof schema>();
      const homeRows = await db.select().from(schema.homePayload);
      const todayRows = await db.select().from(schema.todayPayload);
      const searchRows = await db.select().from(schema.searchImport);
      const itemsRows = await db.select().from(schema.itemsImport);
      const refreshRows = await db.select().from(schema.refreshRecord);
      const limitRows = await db.select().from(schema.charLimits);
      const rejectedRows = await db
        .select()
        .from(schema.rejectedItems)
        .orderBy(asc(schema.rejectedItems.seq));
      const pendingRows = await db
        .select({ count: sql<number>`count(*)` })
        .from(schema.decisions)
        .where(
          and(
            eq(schema.decisions.reflected, 0),
            eq(schema.decisions.cancelled, 0),
          ),
        );

      const homeRow = homeRows[0];
      let data: z.infer<typeof homeDataSchema> | null = null;
      if (homeRow) {
        try {
          const parsed: unknown = JSON.parse(homeRow.payload);
          const result = homeDataSchema.safeParse(parsed);
          data = result.success ? result.data : null;
        } catch {
          data = null;
        }
      }

      const todayRow = todayRows[0];
      let today: z.infer<typeof todayValueSchema> | null = null;
      if (todayRow) {
        try {
          const parsed: unknown = JSON.parse(todayRow.today);
          const result = todayValueSchema.safeParse(parsed);
          today = result.success ? result.data : null;
        } catch {
          today = null;
        }
      }

      const searchRow = searchRows[0];
      const itemsRow = itemsRows[0];
      const pendingRow = pendingRows[0];

      const refreshRow = refreshRows[0];
      const refresh: z.infer<typeof refreshRecordSchema> | null = refreshRow
        ? {
            generated_at: refreshRow.generatedAt,
            import_result: refreshRow.importResult,
            collation_result: refreshRow.collationResult,
            detail: refreshRow.detail,
            recorded_at: refreshRow.recordedAt,
            last_ok_collation_at: refreshRow.lastOkCollationAt,
          }
        : null;

      const refreshFailed =
        refreshRow !== undefined &&
        (refreshRow.importResult === "失敗" ||
          refreshRow.collationResult === "不一致" ||
          refreshRow.collationResult === "失敗");
      let searchState: z.infer<typeof searchStateSchema>;
      if (refreshFailed) {
        searchState = "異常";
      } else if (
        searchRow === undefined ||
        data === null ||
        searchRow.generatedAt !== data.generated_at
      ) {
        searchState = "未反映";
      } else {
        searchState = "最新";
      }

      const limitRow = limitRows[0];
      const charLimits: CharLimits = limitRow
        ? {
            decision_point: limitRow.decisionPoint,
            recommendation: limitRow.recommendation,
            option: limitRow.optionValue,
          }
        : { ...DEFAULT_CHAR_LIMITS };

      const rejectedEntries: Rejection[] = rejectedRows.map((row) => ({
        registry_id: row.registryId,
        field: row.field,
        char_count: row.charCount,
        limit: row.limitValue,
      }));
      const rejected: z.infer<typeof rejectedRecordSchema> = {
        count: new Set(rejectedEntries.map((e) => e.registry_id)).size,
        generated_at:
          rejectedRows.length > 0
            ? (rejectedRows[0]?.generatedAt ?? null)
            : null,
        entries: rejectedEntries,
      };

      return {
        imported: data !== null,
        data,
        today_imported: todayRow !== undefined,
        today_fetched_at: todayRow ? todayRow.fetchedAt : null,
        today,
        state: todayRow ? todayRow.state : null,
        search_imported: searchRow !== undefined,
        search_generated_at: searchRow ? searchRow.generatedAt : null,
        items_imported: itemsRow !== undefined,
        items_generated_at: itemsRow ? itemsRow.generatedAt : null,
        pending_decisions: pendingRow ? pendingRow.count : 0,
        refresh,
        search_state: searchState,
        char_limits: charLimits,
        rejected,
      };
    },
  }),

  search: defineAction({
    description:
      "検索索引の題名と本文を引く。結果は id、title、抜粋、path、category、state を最大50件返す。",
    request: z.object({ q: z.string().trim().min(1) }),
    response: z.object({
      imported: z.boolean(),
      generated_at: z.string().nullable(),
      total: z.number(),
      results: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          excerpt: z.string(),
          path: z.string(),
          category: z.string(),
          state: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const searchRows = await db.select().from(schema.searchImport);
      const searchRow = searchRows[0];
      if (!searchRow) {
        return { imported: false, generated_at: null, total: 0, results: [] };
      }
      const q = args.q;
      const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const rows = await db
        .select()
        .from(schema.searchDocs)
        .where(
          sql`${schema.searchDocs.title} LIKE ${pattern} ESCAPE '\\' OR ${schema.searchDocs.body} LIKE ${pattern} ESCAPE '\\'`,
        )
        .limit(50);
      return {
        imported: true,
        generated_at: searchRow.generatedAt,
        total: rows.length,
        results: rows.map((row) => ({
          id: row.id,
          title: row.title,
          excerpt: makeExcerpt(row.body, q),
          path: row.path,
          category: row.category,
          state: row.state,
        })),
      };
    },
  }),
} satisfies ActionsModule;
