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
//   listdecisionhistory 決裁の記録をすべて (反映済み・取消済みを含む) 返す読み取り専用の取得。画面が項目データの生成日時と反映日時 (reflected_at、無ければ記録日時) を比べて表示を判定するために使う
//   submitworkchange 通常作業の変更申請を登録する (項目データは変えない)
//   listworkchanges 変更申請の一覧を返す
//   getworkchange 変更申請1件とその履歴を返す
//   cancelworkchange 申請中の変更申請を取り消し済みにする
//   markworkchangeprocessing 変更申請の処理開始を記録する
//   revertworkchange 処理中の変更申請を申請中へ戻す
//   markworkchangeapplied 照合結果が一致した変更申請を反映済みにする
//   markworkchangefailed 変更申請に失敗・競合を記録する
//   recordworkchangeevent 変更申請の履歴へ1件追記する (処理状態は変えない)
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
  // Classification and display fields （主体 / 性質 / 表示方法 / 表示
  // 開始日 / 次回確認日 / 親タスクID）. Payloads generated before these
  // fields existed do not carry them, so they default to empty.
  responsibility: z.string().default(""),
  task_nature: z.string().default(""),
  display_policy: z.string().default(""),
  display_from: z.string().default(""),
  review_at: z.string().default(""),
  parent_item_id: z.string().default(""),
});

const decisionRecordSchema = z.object({
  id: z.number(),
  registry_id: z.string(),
  op: z.string(),
  reason: z.string(),
  choice: z.string(),
  created_at: z.string(),
});

// listdecisionhistory 用。listdecisions の返却 (未反映・未取消のみ) とは
// 別に、反映済み・取消済みの記録も reflected / cancelled の印付きで返す。
const decisionHistoryRecordSchema = decisionRecordSchema.extend({
  reflected: z.boolean(),
  cancelled: z.boolean(),
  // 反映日時 (ISO)。markreflected が記録する。列追加前に反映済みに
  // なった記録は null で、その場合は画面側が記録日時で代用する。
  reflected_at: z.string().nullable(),
});

// --- 通常作業の変更申請 (work changes) ---
//
// Change requests for ordinary work items. Submitting a request never
// writes the items table: the registry-side reflection flow reads the
// pending requests, applies them to the registry, and reports back
// through markworkchangeapplied / markworkchangefailed. Requests
// against decision items (kind === "決裁") are refused here — decision
// items change only through the decision flow (recorddecision).

const workChangeOpSchema = z.enum([
  "新規作業の登録",
  "題名・説明・分類の変更",
  "担当の変更",
  "状態の変更",
  "待ちの相手の変更",
  "期限の変更",
  "分類と表示の変更",
  "完了申請",
  "作業の取消・統合",
  "完了した作業の再開",
]);

// Allowed values for the classification fields carried by
// submitworkchange. The empty string means "reset to unset"; an absent
// input means "this request does not change the field".
const responsibilityValues: readonly string[] = [
  "self",
  "external",
  "shared",
  "",
];
const taskNatureValues: readonly string[] = [
  "regular",
  "long_term",
  "recurring",
  "reference",
  "",
];
const displayPolicyValues: readonly string[] = [
  "normal",
  "before_deadline",
  "on_review_date",
  "dedicated_only",
  "",
];

// display_from / review_at accept an empty string or a real calendar
// date in YYYY-MM-DD form.
function isDateOrEmpty(value: string): boolean {
  if (value === "") return true;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

const workChangeStatusSchema = z.enum([
  "申請中",
  "処理中",
  "反映済み",
  "競合",
  "失敗",
  "取消済み",
]);

// States a 状態の変更 request may move a work item to. Moving an item
// to 完了 is not a plain state change: it goes through 完了申請, which
// requires the completion evidence. Decision-only states (承認待ち・
// 選択待ち・質問中・決済済み) are never valid targets here.
const workStateTargets: readonly string[] = ["未着手", "作業中", "進行中", "待ち"];

const workChangeSchema = z.object({
  id: z.number(),
  registry_id: z.string().nullable(),
  op: z.string(),
  change_content: z.string(),
  reason: z.string(),
  source: z.string(),
  applicant: z.string(),
  submitted_at: z.string(),
  base_updated: z.string(),
  status: z.string(),
  processing_started_at: z.string().nullable(),
  applied_at: z.string().nullable(),
  applied_registry_id: z.string(),
  collation_result: z.string(),
  failure_detail: z.string(),
  completion_content: z.string(),
  completion_condition: z.string(),
  completion_evidence: z.string(),
  completion_method: z.string(),
  // Requested new values of the classification and display fields.
  // null = this request does not change the field; "" = reset to unset.
  new_responsibility: z.string().nullable(),
  new_task_nature: z.string().nullable(),
  new_display_policy: z.string().nullable(),
  new_display_from: z.string().nullable(),
  new_review_at: z.string().nullable(),
  new_parent_item_id: z.string().nullable(),
});

const workChangeEventSchema = z.object({
  id: z.number(),
  change_id: z.number(),
  event_type: z.string(),
  actor: z.string(),
  detail: z.string(),
  recorded_at: z.string(),
});

const submitWorkChangeResponse = z.object({
  id: z.number(),
  status: workChangeStatusSchema,
  submitted_at: z.string(),
});

type WorkChangeRow = typeof schema.workChanges.$inferSelect;
type WorkChangeEventRow = typeof schema.workChangeEvents.$inferSelect;

function rowToWorkChange(
  row: WorkChangeRow,
): z.infer<typeof workChangeSchema> {
  return {
    id: row.id,
    registry_id: row.registryId,
    op: row.op,
    change_content: row.changeContent,
    reason: row.reason,
    source: row.source,
    applicant: row.applicant,
    submitted_at: row.submittedAt,
    base_updated: row.baseUpdated,
    status: row.status,
    processing_started_at: row.processingStartedAt,
    applied_at: row.appliedAt,
    applied_registry_id: row.appliedRegistryId,
    collation_result: row.collationResult,
    failure_detail: row.failureDetail,
    completion_content: row.completionContent,
    completion_condition: row.completionCondition,
    completion_evidence: row.completionEvidence,
    completion_method: row.completionMethod,
    new_responsibility: row.newResponsibility,
    new_task_nature: row.newTaskNature,
    new_display_policy: row.newDisplayPolicy,
    new_display_from: row.newDisplayFrom,
    new_review_at: row.newReviewAt,
    new_parent_item_id: row.newParentItemId,
  };
}

function rowToWorkChangeEvent(
  row: WorkChangeEventRow,
): z.infer<typeof workChangeEventSchema> {
  return {
    id: row.id,
    change_id: row.changeId,
    event_type: row.eventType,
    actor: row.actor,
    detail: row.detail,
    recorded_at: row.recordedAt,
  };
}

// Appends one history row for a change request. Events are append-only:
// nothing updates or deletes them.
async function appendWorkChangeEvent(
  ctx: Ctx,
  changeId: number,
  eventType: string,
  actor: string,
  detail: string,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  await db.insert(schema.workChangeEvents).values({
    changeId,
    eventType,
    actor,
    detail,
    recordedAt: new Date().toISOString(),
  });
}

async function loadWorkChange(
  ctx: Ctx,
  changeId: number,
): Promise<WorkChangeRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.workChanges)
    .where(eq(schema.workChanges.id, changeId));
  const row = rows[0];
  if (!row) {
    throw new Error("変更申請が見つかりません。");
  }
  return row;
}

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
    responsibility: row.responsibility,
    task_nature: row.taskNature,
    display_policy: row.displayPolicy,
    display_from: row.displayFrom,
    review_at: row.reviewAt,
    parent_item_id: row.parentItemId,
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
    responsibility: d.responsibility,
    taskNature: d.task_nature,
    displayPolicy: d.display_policy,
    displayFrom: d.display_from,
    reviewAt: d.review_at,
    parentItemId: d.parent_item_id,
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
    responsibility: row.responsibility,
    taskNature: row.taskNature,
    displayPolicy: row.displayPolicy,
    displayFrom: row.displayFrom,
    reviewAt: row.reviewAt,
    parentItemId: row.parentItemId,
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
      "項目データ（決裁・作業・記録・生活の情報の項目一覧）を受け取り、以前の項目データと置き換えて保存する。決裁の記録は消さない。項目には任意で summary（何の作業か）・prerequisites（前提情報）・history（経緯）・recommended_option（推奨する選択肢の記号）と、分類と表示の項目 responsibility（主体）・task_nature（性質）・display_policy（表示方法）・display_from（表示開始日）・review_at（次回確認日）・parent_item_id（親タスクID）を持てる（無い場合は空になる）。判断点・推奨と根拠・選択肢が文字数の上限を超える項目は受け付けず、前の項目データのその項目を保持し（前に無い項目は入れない）、受け付けなかった項目の一覧を返す。",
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
            responsibility: d.responsibility,
            taskNature: d.task_nature,
            displayPolicy: d.display_policy,
            displayFrom: d.display_from,
            reviewAt: d.review_at,
            parentItemId: d.parent_item_id,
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
      "保存済みの項目を大分類・中分類・状態と、分類と表示の項目（主体・性質・表示方法）で引いて返す。絞り込みは任意で、返る項目は importitems の項目の形のまま、登録順。",
    request: z.object({
      category: z.string().optional(),
      subcategory: z.string().optional(),
      state: z.string().optional(),
      responsibility: z.string().optional(),
      task_nature: z.string().optional(),
      display_policy: z.string().optional(),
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
      if (args.responsibility !== undefined) {
        conditions.push(eq(schema.items.responsibility, args.responsibility));
      }
      if (args.task_nature !== undefined) {
        conditions.push(eq(schema.items.taskNature, args.task_nature));
      }
      if (args.display_policy !== undefined) {
        conditions.push(eq(schema.items.displayPolicy, args.display_policy));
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
    description:
      "決裁の記録を反映済みにし、反映日時（reflected_at）へ現在時刻を記録する。",
    request: z.object({ decision_id: z.number() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.decisions)
        .set({ reflected: 1, reflectedAt: new Date().toISOString() })
        .where(eq(schema.decisions.id, args.decision_id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listdecisionhistory: defineAction({
    description:
      "決裁の記録をすべて（反映済み・取消済みを含む）、記録された順に返す読み取り専用の取得。画面側が、反映済みの記録について項目データの生成日時と反映日時（reflected_at、無ければ記録日時）を比べて表示の判定をするために使う。決裁取り込みの経路（listdecisions の未反映・未取消のみを返す意味）は変えない。",
    request: z.object({}),
    response: z.object({
      total: z.number(),
      decisions: z.array(decisionHistoryRecordSchema),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.decisions)
        .orderBy(asc(schema.decisions.id));
      const decisions = rows.map((row) => ({
        id: row.id,
        registry_id: row.registryId,
        op: row.op,
        reason: row.reason,
        choice: row.choice,
        created_at: row.createdAt,
        reflected: row.reflected === 1,
        cancelled: row.cancelled === 1,
        reflected_at: row.reflectedAt,
      }));
      return { total: decisions.length, decisions };
    },
  }),

  submitworkchange: defineAction({
    description:
      "通常作業の変更申請を登録する。対象は登録IDで指定し（新規作業の登録では指定しない。登録IDの採番は申請側では行わない）、申請時点の対象項目の更新日時を照合用情報として記録する。決裁の項目への申請、存在しない登録ID、必須情報の欠落、不正な状態変更は拒否する。申請だけでは項目データ（items）は変更しない。完了申請では完了した内容・完了条件・確認に使える根拠・確認方法が必須。分類と表示の6項目（主体・性質・表示方法・表示開始日・次回確認日・親タスクID）は任意入力で、渡さなかった項目は変更しない、空文字は未設定へ戻す。新規作業の登録と「分類と表示の変更」で受け付け、後者では6項目のうち少なくとも1つが必要で、状態・期限・担当は変えない。",
    request: z.object({
      op: workChangeOpSchema,
      registry_id: z.string().default(""),
      change_content: z.string().trim().min(1),
      reason: z.string().default(""),
      source: z.string().trim().min(1),
      applicant: z.string().trim().min(1),
      new_state: z.string().default(""),
      completion_content: z.string().default(""),
      completion_condition: z.string().default(""),
      completion_evidence: z.string().default(""),
      completion_method: z.string().default(""),
      // Classification and display fields. Absent = this request does
      // not change the field; "" = reset the field to unset.
      responsibility: z.string().optional(),
      task_nature: z.string().optional(),
      display_policy: z.string().optional(),
      display_from: z.string().optional(),
      review_at: z.string().optional(),
      parent_item_id: z.string().optional(),
    }),
    response: submitWorkChangeResponse,
    async handler(
      ctx,
      args,
    ): Promise<z.infer<typeof submitWorkChangeResponse>> {
      const db = ctx.db<typeof schema>();
      const registryId = args.registry_id.trim();
      const reason = args.reason.trim();

      let target: ItemRow | undefined;
      if (args.op === "新規作業の登録") {
        if (registryId !== "") {
          throw new Error(
            "新規作業の登録では登録IDを指定しません。登録IDは登録簿への反映のときに採番されます。",
          );
        }
      } else {
        if (registryId === "") {
          throw new Error("対象の登録IDを指定してください。");
        }
        const rows = await db
          .select()
          .from(schema.items)
          .where(eq(schema.items.id, registryId));
        target = rows[0];
        if (!target) {
          throw new Error("対象の登録IDの項目が見つかりません。");
        }
        if (target.kind === "決裁") {
          throw new Error(
            "決裁事項への変更は通常作業の変更申請では受け付けません。決裁専用の経路を使ってください。",
          );
        }
      }

      // Classification and display fields: validate every provided
      // value. Absent inputs stay undefined here and are stored as
      // null ("this request does not change the field").
      const classFields = {
        responsibility: args.responsibility,
        task_nature: args.task_nature,
        display_policy: args.display_policy,
        display_from: args.display_from,
        review_at: args.review_at,
        parent_item_id: args.parent_item_id,
      };
      const providedClassCount = Object.values(classFields).filter(
        (v) => v !== undefined,
      ).length;
      if (args.op === "分類と表示の変更" && providedClassCount === 0) {
        throw new Error(
          "「分類と表示の変更」では、主体・性質・表示方法・表示開始日・次回確認日・親タスクIDのうち少なくとも1つを指定してください。",
        );
      }
      if (
        args.responsibility !== undefined &&
        !responsibilityValues.includes(args.responsibility)
      ) {
        throw new Error(
          `主体「${args.responsibility}」は受け付けません。self・external・shared のいずれか、または未設定へ戻す場合は空文字を指定してください。`,
        );
      }
      if (
        args.task_nature !== undefined &&
        !taskNatureValues.includes(args.task_nature)
      ) {
        throw new Error(
          `性質「${args.task_nature}」は受け付けません。regular・long_term・recurring・reference のいずれか、または未設定へ戻す場合は空文字を指定してください。`,
        );
      }
      if (
        args.display_policy !== undefined &&
        !displayPolicyValues.includes(args.display_policy)
      ) {
        throw new Error(
          `表示方法「${args.display_policy}」は受け付けません。normal・before_deadline・on_review_date・dedicated_only のいずれか、または未設定へ戻す場合は空文字を指定してください。`,
        );
      }
      if (
        args.display_from !== undefined &&
        !isDateOrEmpty(args.display_from)
      ) {
        throw new Error(
          "表示開始日は YYYY-MM-DD の形式の日付、または未設定へ戻す場合は空文字で指定してください。",
        );
      }
      if (args.review_at !== undefined && !isDateOrEmpty(args.review_at)) {
        throw new Error(
          "次回確認日は YYYY-MM-DD の形式の日付、または未設定へ戻す場合は空文字で指定してください。",
        );
      }
      if (args.parent_item_id !== undefined && args.parent_item_id !== "") {
        if (target && args.parent_item_id === target.id) {
          throw new Error("親タスクIDに対象項目自身のIDは指定できません。");
        }
        const parentRows = await db
          .select()
          .from(schema.items)
          .where(eq(schema.items.id, args.parent_item_id));
        if (!parentRows[0]) {
          throw new Error("親タスクIDの項目が見つかりません。");
        }
      }

      // Per-operation required fields and state-transition checks.
      const completion = { content: "", condition: "", evidence: "", method: "" };
      if (args.op === "状態の変更") {
        const newState = args.new_state.trim();
        if (newState === "") {
          throw new Error("変更後の状態（new_state）を指定してください。");
        }
        if (newState === "完了") {
          throw new Error("完了への変更は、完了申請で行ってください。");
        }
        if (!workStateTargets.includes(newState)) {
          throw new Error(`状態「${newState}」への変更は受け付けません。`);
        }
        if (target && target.state === "完了") {
          throw new Error(
            "完了した作業の状態を変える場合は「完了した作業の再開」で申請してください。",
          );
        }
        if (target && target.state === newState) {
          throw new Error("現在の状態と同じ状態への変更は受け付けません。");
        }
      }
      if (args.op === "完了申請") {
        completion.content = args.completion_content.trim();
        completion.condition = args.completion_condition.trim();
        completion.evidence = args.completion_evidence.trim();
        completion.method = args.completion_method.trim();
        if (
          completion.content === "" ||
          completion.condition === "" ||
          completion.evidence === "" ||
          completion.method === ""
        ) {
          throw new Error(
            "完了申請では、完了した内容・完了条件・確認に使える根拠・確認方法のすべてが必要です。",
          );
        }
        if (target && target.state === "完了") {
          throw new Error("すでに完了している作業への完了申請は受け付けません。");
        }
      }
      if (args.op === "完了した作業の再開") {
        if (target && target.state !== "完了") {
          throw new Error("完了していない作業は再開できません。");
        }
      }

      const submittedAt = new Date().toISOString();
      const inserted = await db
        .insert(schema.workChanges)
        .values({
          registryId: target ? registryId : null,
          op: args.op,
          changeContent: args.change_content,
          reason,
          source: args.source,
          applicant: args.applicant,
          submittedAt,
          baseUpdated: target ? target.updated : "",
          status: "申請中",
          completionContent: completion.content,
          completionCondition: completion.condition,
          completionEvidence: completion.evidence,
          completionMethod: completion.method,
          newResponsibility: args.responsibility ?? null,
          newTaskNature: args.task_nature ?? null,
          newDisplayPolicy: args.display_policy ?? null,
          newDisplayFrom: args.display_from ?? null,
          newReviewAt: args.review_at ?? null,
          newParentItemId: args.parent_item_id ?? null,
        })
        .returning({ id: schema.workChanges.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("変更申請を保存できませんでした。");
      }
      await appendWorkChangeEvent(
        ctx,
        row.id,
        "申請",
        args.applicant,
        `${args.op}を申請しました。申請元：${args.source}`,
      );
      ctx.invalidateQueries();
      return { id: row.id, status: "申請中", submitted_at: submittedAt };
    },
  }),

  listworkchanges: defineAction({
    description:
      "変更申請の一覧を申請された順に返す。処理状態（申請中・処理中・反映済み・競合・失敗・取消済み）での絞り込みができる。",
    request: z.object({
      status: workChangeStatusSchema.optional(),
    }),
    response: z.object({
      total: z.number(),
      changes: z.array(workChangeSchema),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const base = db.select().from(schema.workChanges);
      const rows = await (args.status !== undefined
        ? base
            .where(eq(schema.workChanges.status, args.status))
            .orderBy(asc(schema.workChanges.id))
        : base.orderBy(asc(schema.workChanges.id)));
      const changes = rows.map(rowToWorkChange);
      return { total: changes.length, changes };
    },
  }),

  getworkchange: defineAction({
    description: "変更申請1件と、その履歴（記録された順）を返す。",
    request: z.object({ change_id: z.number().int() }),
    response: z.object({
      change: workChangeSchema,
      events: z.array(workChangeEventSchema),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const row = await loadWorkChange(ctx, args.change_id);
      const eventRows = await db
        .select()
        .from(schema.workChangeEvents)
        .where(eq(schema.workChangeEvents.changeId, args.change_id))
        .orderBy(asc(schema.workChangeEvents.id));
      return {
        change: rowToWorkChange(row),
        events: eventRows.map(rowToWorkChangeEvent),
      };
    },
  }),

  cancelworkchange: defineAction({
    description:
      "変更申請を取り消し済みにする。取り消せるのは申請中の申請だけで、行自体は残し、履歴へ記録する。",
    request: z.object({
      change_id: z.number().int(),
      actor: z.string().default(""),
      reason: z.string().default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const row = await loadWorkChange(ctx, args.change_id);
      if (row.status !== "申請中") {
        throw new Error("申請中の変更申請だけを取り消せます。");
      }
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.workChanges)
        .set({ status: "取消済み" })
        .where(eq(schema.workChanges.id, args.change_id));
      const reason = args.reason.trim();
      await appendWorkChangeEvent(
        ctx,
        args.change_id,
        "取消",
        args.actor,
        reason !== "" ? reason : "申請を取り消しました。",
      );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markworkchangeprocessing: defineAction({
    description:
      "変更申請の処理開始を記録する。申請中の申請だけを処理中へ移し、処理開始日時を記録する。",
    request: z.object({
      change_id: z.number().int(),
      actor: z.string().default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const row = await loadWorkChange(ctx, args.change_id);
      if (row.status !== "申請中") {
        throw new Error("申請中の変更申請だけ処理を開始できます。");
      }
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.workChanges)
        .set({
          status: "処理中",
          processingStartedAt: new Date().toISOString(),
        })
        .where(eq(schema.workChanges.id, args.change_id));
      await appendWorkChangeEvent(
        ctx,
        args.change_id,
        "処理開始",
        args.actor,
        "処理を開始しました。",
      );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  revertworkchange: defineAction({
    description:
      "処理中の変更申請を申請中へ戻す。確認できない場合の差し戻しや、処理の途中で停止した場合の回復に使う。戻す理由は必須で、履歴へ記録する。処理開始日時は空に戻る。",
    request: z.object({
      change_id: z.number().int(),
      reason: z.string().trim().min(1),
      actor: z.string().default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const row = await loadWorkChange(ctx, args.change_id);
      if (row.status !== "処理中") {
        throw new Error("処理中の変更申請だけを申請中へ戻せます。");
      }
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.workChanges)
        .set({ status: "申請中", processingStartedAt: null })
        .where(eq(schema.workChanges.id, args.change_id));
      await appendWorkChangeEvent(
        ctx,
        args.change_id,
        "申請中へ戻す",
        args.actor,
        args.reason,
      );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markworkchangeapplied: defineAction({
    description:
      "変更申請を反映済みにする。登録簿への反映処理だけが実行する操作で、入力には反映後の登録IDと照合結果が必須。照合結果が「一致」でない場合は反映済みにせず拒否する。反映日時と反映後の登録IDを記録し、新規登録の申請では対象の登録IDにも反映後の登録IDを記録する。",
    request: z.object({
      change_id: z.number().int(),
      applied_registry_id: z.string().trim().min(1),
      collation_result: z.string().trim().min(1),
      actor: z.string().default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      if (args.collation_result !== "一致") {
        throw new Error(
          "照合結果が「一致」ではないため、反映済みにできません。",
        );
      }
      const row = await loadWorkChange(ctx, args.change_id);
      if (row.status !== "申請中" && row.status !== "処理中") {
        throw new Error("申請中または処理中の変更申請だけを反映済みにできます。");
      }
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.workChanges)
        .set({
          status: "反映済み",
          appliedAt: new Date().toISOString(),
          appliedRegistryId: args.applied_registry_id,
          collationResult: args.collation_result,
          registryId: row.registryId ?? args.applied_registry_id,
        })
        .where(eq(schema.workChanges.id, args.change_id));
      await appendWorkChangeEvent(
        ctx,
        args.change_id,
        "反映済み",
        args.actor,
        `登録簿へ反映しました。反映後の登録ID：${args.applied_registry_id}、照合結果：${args.collation_result}`,
      );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markworkchangefailed: defineAction({
    description:
      "変更申請に失敗または競合を記録する。競合と失敗は処理状態として区別して記録し、内容は必須。終了した申請（反映済み・取消済み）には記録できない。",
    request: z.object({
      change_id: z.number().int(),
      result: z.enum(["競合", "失敗"]),
      detail: z.string().trim().min(1),
      actor: z.string().default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const row = await loadWorkChange(ctx, args.change_id);
      if (row.status === "反映済み" || row.status === "取消済み") {
        throw new Error("終了した変更申請には失敗・競合を記録できません。");
      }
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.workChanges)
        .set({ status: args.result, failureDetail: args.detail })
        .where(eq(schema.workChanges.id, args.change_id));
      await appendWorkChangeEvent(
        ctx,
        args.change_id,
        args.result,
        args.actor,
        args.detail,
      );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  recordworkchangeevent: defineAction({
    description:
      "変更申請の履歴へ1件追記する。処理状態は変えない。未確認の理由の記録や、処理の途中経過の記録に使う。存在しない変更申請ID、空の種類・内容は拒否する。",
    request: z.object({
      change_id: z.number().int(),
      event_type: z.string().trim().min(1),
      actor: z.string().default(""),
      detail: z.string().trim().min(1),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      await loadWorkChange(ctx, args.change_id);
      await appendWorkChangeEvent(
        ctx,
        args.change_id,
        args.event_type,
        args.actor,
        args.detail,
      );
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
