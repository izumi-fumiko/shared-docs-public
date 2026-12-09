// タスク・スケジュールスペース
//
// ホーム（状態・締切が不味いタスク・今のおすすめ・賞のタスク）に、
// 締切管理（ガント／判定／作品／報告）・アイデア・今日の予定・タスク
// （決めること／進行中・待ち）をタブで束ねたスペース。データは
// このスペースのDBに一か所だけ持ち、全タブがそこから表示する。
//
// 鰐崎とNaOHの創作について、作品（プロジェクト）と工程（フェーズ）を
// ガントチャートで表示し、締切までの残り日数・遅れ・必要ペースを
// 数字で判定する。入力は「報告」形式でも行える:
// 報告に工程と進捗を添えると、その工程の進捗が更新される。
//
// 画面の作り（承認済みモック準拠）:
// - 一覧は「全部まとめて見る」ためのもの。ガントは左にタイトルと締切だけ、
//   右にバー。担当はバーの色で表し、色の意味や判定の言葉の定義は
//   メイン画面に出さず「？」の説明ポップアップに置く。
// - 進捗は、薄い色のバーの上に濃い色を重ねた割合で表す（作品・小項目・
//   工程すべて同じ）。作品の下には小項目（小さい作品）をぶら下げられ、
//   小項目がある作品の親バーの進捗は小項目の進捗の平均になる。
//
// 「遅れ」の定義: 終了日を過ぎても完了していない工程だけが遅れで、
// 日数は終了日からの超過日数。期間中のペース不足や未着手であることは
// 遅れに数えない。「着手」（進行中）は、並列で進めている作業がどれで
// 何件あるかを確認するための印で、遅れや現在の工程の判定には使わない。
// 現在の工程は、工程の順序と日付（期間中→開始済み→未完了の先頭）で決まる。

import {
Fragment,
useEffect,
useMemo,
useRef,
useState,
type FormEvent,
type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim, setFailureNoticeText } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import { api, type ApiResponse } from "./api";
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();

setFailureNoticeText(
  () => "処理に失敗しました。しばらくしてからもう一度お試しください。",
);

type State = ApiResponse<typeof api, "getState">;
type Project = State["projects"][number];
type Phase = State["phases"][number];
type Idea = State["ideas"][number];
type DayEvent = State["dayEvents"][number];
type DayBlock = State["dayBlocks"][number];
type HabiticaSync = State["habiticaSync"];
type Interruption = State["interruptions"][number];
type Measurement = State["measurements"][number];
type Report = State["reports"][number];
type Memo = State["memos"][number];
type ReadingProgress = State["readingProgress"][number];
type Owner = Project["owner"];
type Kind = Project["kind"];
type IdeaKind = Idea["kind"];
type PhaseStatus = Phase["status"];
type ProjectStatus = Project["status"];
type OwnerFilter = Owner | "all";

const PHASE_STATUS_LABEL: Record<PhaseStatus, string> = {
  not_started: "未着手",
  in_progress: "進行中",
  done: "完了",
  on_hold: "保留",
};
const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  active: "進行中",
  done: "完了",
  submitted: "応募済み",
};

function isDone(ph: Phase): boolean {
  return ph.status === "done";
}
function effProgress(ph: Phase): number {
  return isDone(ph) ? 100 : ph.progress;
}

const DAY = 86_400_000;

const OWNER_LABEL: Record<Owner, string> = {
  izumi: "鰐崎",
  oshida: "NaOH",
  joint: "ふたり",
};
/** 担当の色は全画面で統一する。 */
const OWNER_COLOR: Record<Owner, string> = {
  izumi: "#E08A3C",
  oshida: "#5B84AE",
  joint: "#8E6CC8",
};
const OWNERS: Owner[] = ["izumi", "oshida", "joint"];
const KIND_LABEL: Record<Kind, string> = {
  manga: "漫画",
  novel: "小説",
  game: "ゲーム",
  other: "その他",
};
const IDEA_KIND_LABEL: Record<IdeaKind, string> = {
  manga: "漫画",
  novel: "小説",
  game: "ゲーム",
  other: "その他",
};

/* ---------- date helpers (local calendar days) ---------- */

function parseD(s: string): number {
  const [y = 1970, m = 1, d = 1] = s.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}
function fmtD(t: number): string {
  const dt = new Date(t);
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${dt.getFullYear()}-${mm}-${dd}`;
}
function todayT(): number {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
}
function daysBetween(a: number, b: number): number {
  return Math.round((b - a) / DAY);
}
/** `from` shifted by whole calendar months, day clamped to the target
 *  month's last day (Jan 31 + 1 month → Feb 28/29). */
function addMonthsClamped(from: number, months: number): number {
  const d = new Date(from);
  const first = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const lastDay = new Date(
    first.getFullYear(),
    first.getMonth() + 1,
    0,
  ).getDate();
  first.setDate(Math.min(d.getDate(), lastDay));
  return first.getTime();
}
/** Time left until a deadline, counted from the calendar: 1か月以上は
 *  「あと◯か月と◯日」、1か月未満は「あと◯日」。過ぎていれば「◯日超過」。 */
function fmtDaysLeft(from: number, deadline: number): string {
  const days = daysBetween(from, deadline);
  if (days < 0) return `${-days}日超過`;
  let months = 0;
  while (addMonthsClamped(from, months + 1) <= deadline) months += 1;
  if (months === 0) return `あと${days}日`;
  const rest = daysBetween(addMonthsClamped(from, months), deadline);
  return rest > 0 ? `あと${months}か月と${rest}日` : `あと${months}か月`;
}
function fmtJP(s: string): string {
  return new Date(parseD(s)).toLocaleDateString("ja-JP", {
    month: "numeric",
    day: "numeric",
    weekday: "short",
  });
}
/** Deadline order （締切順）: dated projects first, earliest first;
 *  締切なし (deadline null) always last. */
function cmpDeadline(a: Project, b: Project): number {
  if (a.deadline == null && b.deadline == null) return a.id - b.id;
  if (a.deadline == null) return 1;
  if (b.deadline == null) return -1;
  return parseD(a.deadline) - parseD(b.deadline) || a.id - b.id;
}
/** The 締切 display text of a project: its date, or 締切なし. */
function deadlineText(p: Project): string {
  return p.deadline ? `締切 ${fmtJP(p.deadline)}` : "締切なし";
}
function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
function timeToMin(s: string): number {
  const [h = 0, m = 0] = s.split(":").map(Number);
  return h * 60 + m;
}
/** Minutes since midnight in JST, regardless of the viewer's own
 *  timezone (JST is a fixed UTC+9 with no daylight saving). */
function jstNowMin(): number {
  const jst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return jst.getUTCHours() * 60 + jst.getUTCMinutes();
}
/** Today's calendar date in JST as "YYYY-MM-DD" (fixed UTC+9). Used
 *  for the task display conditions, which are judged on the JST
 *  calendar day. Date strings in "YYYY-MM-DD" form compare correctly
 *  as plain strings. */
function jstTodayStr(): string {
  const jst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${jst.getUTCFullYear()}-${p(jst.getUTCMonth() + 1)}-${p(jst.getUTCDate())}`;
}
/** Whole calendar days from one "YYYY-MM-DD" date to another
 *  (negative when `to` is before `from`). */
function daysBetweenDates(from: string, to: string): number {
  const [fy = 1970, fm = 1, fd = 1] = from.split("-").map(Number);
  const [ty = 1970, tm = 1, td = 1] = to.split("-").map(Number);
  return Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000,
  );
}
/** Minutes since midnight → "H:MM" (may exceed 24:00 for projections). */
function fmtMin(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}
/** ISO timestamp → local "H:MM". */
function fmtClock(iso: string): string {
  const d = new Date(iso);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}
/** ISO timestamp → local "HH:MM" for a time input's value. */
function isoToHHMM(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
/** Priority ordering within a day: 1 is highest; 0 (unset) sorts last. */
function priorityRank(ev: DayEvent): number {
  return ev.priority > 0 ? ev.priority : Number.MAX_SAFE_INTEGER;
}

/* ---------- judgement math ---------- */

/** Days this phase is overdue. Delay means one thing only: the phase is
 *  not done and its end date has passed; the count is the days past the
 *  end date. Being inside the planned period, not started yet, in
 *  progress, or behind a pace line never counts as delay, and progress
 *  percentage plays no part in it. */
function phaseOverdueDays(ph: Phase, today: number): number {
  if (isDone(ph) || !ph.endDate) return 0;
  const e = parseD(ph.endDate);
  return today > e ? daysBetween(e, today) : 0;
}
/** For an in-progress phase whose planned start is still ahead: how many
 *  days early it has been taken up. Display-only (着手の確認); never fed
 *  into the delay math. */
function phaseEarlyStartDays(ph: Phase, today: number): number {
  if (ph.status !== "in_progress" || !ph.startDate) return 0;
  const s = parseD(ph.startDate);
  return s > today ? daysBetween(today, s) : 0;
}
/** Weight for overall progress: work amount when set, otherwise equal (1). */
function phaseWeight(ph: Phase): number {
  return ph.workAmount != null && ph.workAmount > 0 ? ph.workAmount : 1;
}

interface ProjectStats {
  progress: number;
  /** Expected progress from the schedule line; null when 締切なし. */
  expected: number | null;
  /** Days to the deadline; null when 締切なし. */
  daysLeft: number | null;
  current: Phase | null;
  /** Longest overrun among unfinished phases past their end date. */
  overdueDays: number;
  /** Unfinished phases past their end date, worst first. */
  overdue: { phase: Phase; days: number }[];
  /** Phases marked 着手 (進行中): parallel work in hand, shown for
   *  confirmation only — never an input to delay or current-phase picks. */
  parallel: Phase[];
  remainingAmount: number | null;
  unit: string;
  requiredPace: number | null;
}

function projectStats(
  project: Project,
  phases: Phase[],
  today: number,
): ProjectStats {
  const own = phases
    .filter((p) => p.projectId === project.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const totalW = own.reduce((sum, p) => sum + phaseWeight(p), 0);
  const progress =
    totalW > 0
      ? Math.round(
          own.reduce((sum, p) => sum + phaseWeight(p) * effProgress(p), 0) /
            totalW,
        )
      : 0;
  const start = parseD(project.startDate);
  // 締切なし (deadline null): no deadline-based figures at all —
  // expected / daysLeft / requiredPace stay null; the phase-date
  // delay computation below is unaffected.
  const deadline = project.deadline ? parseD(project.deadline) : null;
  const totalDays =
    deadline != null ? Math.max(1, daysBetween(start, deadline)) : 0;
  const expected =
    deadline == null
      ? null
      : today < start
        ? 0
        : today > deadline
          ? 100
          : Math.round((daysBetween(start, today) / totalDays) * 100);
  const daysLeft = deadline != null ? daysBetween(today, deadline) : null;
  // Current phase is decided by order and dates only: the first unfinished
  // phase whose period includes today, else the first unfinished phase
  // that has started, else the first unfinished phase in order — i.e. the
  // next step in sequence. Whether a phase is marked 着手 (進行中) or 保留
  // does not move this pick: 着手 is only the parallel-work marker.
  const open = own.filter((p) => !isDone(p));
  const inPeriod = open.find(
    (p) =>
      p.startDate &&
      p.endDate &&
      parseD(p.startDate) <= today &&
      today <= parseD(p.endDate),
  );
  const started = open.find(
    (p) => p.startDate && parseD(p.startDate) <= today,
  );
  const current = inPeriod ?? started ?? open[0] ?? null;
  const overdue = own
    .map((p) => ({ phase: p, days: phaseOverdueDays(p, today) }))
    .filter((o) => o.days > 0)
    .sort((a, b) => b.days - a.days);
  const overdueDays = overdue[0]?.days ?? 0;
  const parallel = own.filter((p) => p.status === "in_progress");

  let remainingAmount: number | null = null;
  let unit = "";
  for (const p of own) {
    if (p.workAmount != null && !isDone(p)) {
      remainingAmount =
        (remainingAmount ?? 0) + p.workAmount * (1 - p.progress / 100);
      if (!unit) unit = p.unit;
    }
  }
  const requiredPace =
    remainingAmount != null &&
    remainingAmount > 0 &&
    daysLeft != null &&
    daysLeft > 0
      ? remainingAmount / daysLeft
      : null;

  return {
    progress,
    expected,
    daysLeft,
    current,
    overdueDays,
    overdue,
    parallel,
    remainingAmount,
    unit,
    requiredPace,
  };
}

/** Sub-projects (小項目) hanging directly under a project, in
 *  deadline order with 締切なし last. */
function childrenOf(projects: Project[], id: number): Project[] {
  return projects.filter((p) => p.parentId === id).sort(cmpDeadline);
}

/** Progress shown on a project's bar / header. A project that has
 *  sub-projects shows the average of the sub-projects' progress;
 *  otherwise its own phase-based progress. */
function displayProgress(
  project: Project,
  projects: Project[],
  phases: Phase[],
  today: number,
): number {
  const kids = childrenOf(projects, project.id);
  if (kids.length === 0) return projectStats(project, phases, today).progress;
  const sum = kids.reduce(
    (acc, k) => acc + projectStats(k, phases, today).progress,
    0,
  );
  return Math.round(sum / kids.length);
}

/* ---------- measurement-based judgement (判定) ---------- */

/** How the ruler (物差し) is picked from the pace days of a project's
 *  measurements. Provisional: the maximum. To switch the method later
 *  (average, latest, …), change this one constant and the matching
 *  branch in judgeProject below — nothing else reads the method. */
const RULER_METHOD: "max" | "average" | "latest" = "max";

type JudgeLevel = "over" | "warn" | "ok" | "none";
const JUDGE_COLOR: Record<JudgeLevel, string> = {
  over: "var(--danger)",
  warn: "var(--warn)",
  ok: "var(--ok)",
  none: "var(--dim)",
};

interface ProjectJudgement {
  level: JudgeLevel;
  label: string;
  /** Measurements used for this project (the series picked by owner),
   *  in arrival-date order, each with its pace days attached. */
  used: { m: Measurement; paceDays: number }[];
  /** The ruler in pace days; null when the project has no measurement. */
  rulerDays: number | null;
  /** Sum of idleDays over the used measurements （書かなかった期間）.
   *  Shown separately; never part of the ruler. */
  idleTotal: number;
  /** Days from today to the project's deadline (negative once past);
   *  null when the project is 締切なし. */
  daysLeft: number | null;
}

/** The one judgement function, as a single flow that can be followed
 *  top to bottom:
 *    1. pick the measurement series for the project's owner
 *       (oshida → oshida only, izumi → izumi only, joint → both);
 *    2. pace days of each = calendarDays − idleDays;
 *    3. ruler = the pace days combined by RULER_METHOD;
 *    4. a project past its deadline is 締切超過 before any judgement;
 *    5. no measurement at all → 実測なし (no numeric estimate);
 *    6. days left below the ruler → 遅れ注意， otherwise 実測の範囲内.
 *  A 締切なし project (deadline null) skips steps 4 and 6 entirely:
 *  it is never 締切超過 / 遅れ注意 / 実測の範囲内 — its judgement is
 *  none with the label 締切なし and daysLeft null.
 *  Only unfinished projects reach this function; phase delay (遅れ)
 *  is computed separately in projectStats and is not an input here. */
function judgeProject(
  project: Project,
  measurements: Measurement[],
  today: number,
): ProjectJudgement {
  const daysLeft = project.deadline
    ? daysBetween(today, parseD(project.deadline))
    : null;
  const used = measurements
    .filter(
      (m) =>
        m.projectId === project.id &&
        (project.owner === "joint" || m.person === project.owner),
    )
    .map((m) => ({ m, paceDays: m.calendarDays - m.idleDays }));
  const idleTotal = used.reduce((sum, u) => sum + u.m.idleDays, 0);

  let rulerDays: number | null = null;
  if (used.length > 0) {
    if (RULER_METHOD === "average") {
      rulerDays =
        used.reduce((sum, u) => sum + u.paceDays, 0) / used.length;
    } else if (RULER_METHOD === "latest") {
      rulerDays = used[used.length - 1]?.paceDays ?? null;
    } else {
      rulerDays = Math.max(...used.map((u) => u.paceDays));
    }
  }

  const base = { used, rulerDays, idleTotal, daysLeft };
  if (daysLeft == null)
    return { ...base, level: "none", label: "締切なし" };
  if (daysLeft < 0) return { ...base, level: "over", label: "締切超過" };
  if (rulerDays == null)
    return { ...base, level: "none", label: "実測なし" };
  return daysLeft < rulerDays
    ? { ...base, level: "warn", label: "遅れ注意" }
    : { ...base, level: "ok", label: "実測の範囲内" };
}

/* ---------- templates ---------- */

type TemplateKey = "none" | "manga" | "novel";
const TEMPLATES: Record<TemplateKey, { label: string; phases: string[] }> = {
  none: { label: "テンプレなし（工程はあとで追加）", phases: [] },
  manga: {
    label: "漫画",
    phases: ["プロット", "ネーム", "下描き", "ペン入れ", "仕上げ", "入稿"],
  },
  novel: {
    label: "小説",
    phases: ["構想", "初稿", "推敲", "完成"],
  },
};

type PhaseDraft = {
  name: string;
  owner: Owner;
  startDate: string | null;
  endDate: string | null;
};

/** Template phases with names only — no dates assigned. */
function namesOnly(names: string[], owner: Owner): PhaseDraft[] {
  return names.map((name) => ({ name, owner, startDate: null, endDate: null }));
}

function splitRange(
  startS: string,
  endS: string,
  names: string[],
  owner: Owner,
): PhaseDraft[] {
  if (names.length === 0) return [];
  const start = parseD(startS);
  let end = parseD(endS);
  if (end < start + (names.length - 1) * DAY) end = start + (names.length - 1) * DAY;
  const total = daysBetween(start, end);
  return names.map((name, i) => {
    const segStart = start + Math.round((total * i) / names.length) * DAY;
    const segEnd =
      i === names.length - 1
        ? end
        : start + Math.round((total * (i + 1)) / names.length) * DAY - DAY;
    return { name, owner, startDate: fmtD(segStart), endDate: fmtD(segEnd) };
  });
}

/* ---------- small UI pieces ---------- */

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
        {label}
      </span>
      {children}
    </label>
  );
}

const inputCls =
  "w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)]";
const btnPrimary =
  "rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50";
const btnGhost =
  "rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--text)] disabled:opacity-50";
const btnDanger =
  "rounded-[var(--radius)] border border-[var(--danger)] px-3 py-1.5 text-sm text-[var(--danger)] disabled:opacity-50";

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-xl bg-[var(--surface)] p-5 pb-safe sm:rounded-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[var(--text)]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="px-3 py-1 text-xl leading-none text-[var(--dim)]"
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const PHASE_STATUS_COLOR: Record<PhaseStatus, string> = {
  not_started: "var(--dim)",
  in_progress: "var(--accent)",
  done: "var(--ok)",
  on_hold: "var(--warn)",
};

function StatusPill({ status }: { status: PhaseStatus }) {
  const c = PHASE_STATUS_COLOR[status];
  return (
    <span
      className="inline-block rounded-full border px-1.5 py-px align-middle text-[11px] font-semibold"
      style={{ color: c, borderColor: c }}
    >
      {PHASE_STATUS_LABEL[status]}
    </span>
  );
}

function OwnerDot({ owner, size = 12 }: { owner: Owner; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 rounded-full"
      style={{
        width: size,
        height: size,
        backgroundColor: OWNER_COLOR[owner],
      }}
    />
  );
}

/** Owner filter chips + help button row, shared by ガント・判定・作品・アイデア. */
function FilterBar({
  filter,
  onChange,
  onHelp,
  right,
}: {
  filter: OwnerFilter;
  onChange: (f: OwnerFilter) => void;
  onHelp: () => void;
  right?: ReactNode;
}) {
  const chipCls = (active: boolean) =>
    `inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${
      active
        ? "border-transparent bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
        : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
    }`;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="担当で絞り込む">
        <button
          type="button"
          className={chipCls(filter === "all")}
          aria-pressed={filter === "all"}
          onClick={() => onChange("all")}
        >
          全部
        </button>
        {OWNERS.map((o) => (
          <button
            key={o}
            type="button"
            className={chipCls(filter === o)}
            aria-pressed={filter === o}
            onClick={() => onChange(o)}
          >
            <OwnerDot owner={o} size={10} />
            {OWNER_LABEL[o]}
          </button>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-2">
        {right}
        <button
          type="button"
          onClick={onHelp}
          aria-label="画面の説明を開く"
          className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-base font-bold text-[var(--dim)]"
        >
          ？
        </button>
      </div>
    </div>
  );
}

/** Per-tab help, opened from the ？ button: shows only the words and
 *  marks that appear on the tab currently open — nothing from other
 *  tabs, no tab-structure explanation, no calculation methods. */
const HELP_TITLE: Record<Tab, string> = {
  home: "ホームの説明",
  gantt: "ガントの説明",
  verdict: "判定の説明",
  works: "作品の説明",
  report: "報告の説明",
  ideas: "アイデアの説明",
  day: "今日の予定の説明",
  tasks: "タスクの説明",
  reading: "趣味の説明",
};

function HelpSection({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h3 className="mb-2 font-semibold">{heading}</h3>
      {children}
    </section>
  );
}

function HelpTerm({
  term,
  color,
  children,
}: {
  term: string;
  color?: string;
  children: ReactNode;
}) {
  return (
    <li>
      <strong style={color ? { color } : undefined}>{term}</strong>:{" "}
      <span className="text-[var(--dim)]">{children}</span>
    </li>
  );
}

function GanttHelp() {
  return (
    <>
      <HelpSection heading="バーの色 = 担当">
        <ul className="space-y-1.5">
          <li className="flex items-center gap-2">
            <OwnerDot owner="izumi" />
            鰐崎（橙）
          </li>
          <li className="flex items-center gap-2">
            <OwnerDot owner="oshida" />
            NaOH（青）
          </li>
          <li className="flex items-center gap-2">
            <OwnerDot owner="joint" />
            ふたり（紫）
          </li>
        </ul>
      </HelpSection>
      <HelpSection heading="バー">
        <p className="text-[var(--dim)]">
          バーは作品ごとに1本です。バーの濃い部分が進捗の割合です。
        </p>
      </HelpSection>
      <HelpSection heading="ズームと今日の線">
        <p className="text-[var(--dim)]">
          ズームは年／半年／月／週／日の5段階で、段階ごとに目盛りの単位が変わります。赤い縦線が今日の位置です。
        </p>
      </HelpSection>
      <HelpSection heading="小項目">
        <p className="text-[var(--dim)]">
          小項目は作品の下に付く小さい作品です。ガントでは小項目を開閉できます。開いた小項目は、親と同じ時間軸に小さいバーで出ます。親の進捗は、小項目の進捗の平均です。小項目の担当は鰐崎かNaOHのどちらかです。小項目は判定タブに出ません。
        </p>
      </HelpSection>
    </>
  );
}

function VerdictHelp() {
  return (
    <>
      <HelpSection heading="判定の言葉">
        <ul className="space-y-1.5">
          <HelpTerm term="遅れ注意" color="var(--warn)">
            締切に間に合わない恐れがある作品に付く印です
          </HelpTerm>
          <HelpTerm term="締切超過" color="var(--danger)">
            締切日を過ぎても完了していない作品に付く印です
          </HelpTerm>
          <HelpTerm term="問題なし" color="var(--ok)">
            実測の記録があり、締切までの残りが足りている作品に付きます
          </HelpTerm>
        </ul>
        <p className="mt-2 text-[var(--dim)]">
          実測が無い作品には、判定のラベルが付きません。
        </p>
        <p className="mt-2 text-[var(--dim)]">
          完了した作品と応募済みの作品には、判定は付きません。
        </p>
      </HelpSection>
      <HelpSection heading="締切までの残り期間">
        <p className="text-[var(--dim)]">
          残り期間は「あと◯か月と◯日」と出ます。残りが1か月未満の作品は「あと◯日」と出ます。残りがちょうど◯か月の作品は「あと◯か月」と出ます。締切を過ぎた作品は「◯日超過」と出ます。
        </p>
      </HelpSection>
    </>
  );
}

function WorksHelp() {
  return (
    <>
      <HelpSection heading="作品の状態">
        <ul className="space-y-1.5">
          <HelpTerm term="進行中">まだ終わっていない作品です</HelpTerm>
          <HelpTerm term="完了">終わった作品です</HelpTerm>
          <HelpTerm term="応募済み">応募を出した作品です</HelpTerm>
        </ul>
      </HelpSection>
      <HelpSection heading="工程の状態">
        <ul className="space-y-1.5">
          <HelpTerm term="未着手">まだ始めていない工程です</HelpTerm>
          <HelpTerm term="進行中">着手している工程です</HelpTerm>
          <HelpTerm term="完了">終わった工程です</HelpTerm>
          <HelpTerm term="保留">止めている工程です</HelpTerm>
        </ul>
      </HelpSection>
      <HelpSection heading="進捗">
        <p className="text-[var(--dim)]">
          進捗は作品全体の進み具合です。この画面では「全体
          ◯%」と数字で出ます。
        </p>
      </HelpSection>
      <HelpSection heading="小項目">
        <p className="text-[var(--dim)]">
          小項目は、作品を開いた画面の中で追加できる小さい作品です。担当は鰐崎かNaOHのどちらかです。
        </p>
      </HelpSection>
      <HelpSection heading="工程のボタン">
        <ul className="space-y-1.5">
          <HelpTerm term="着手する">未着手の工程を進行中にします</HelpTerm>
          <HelpTerm term="完了にする">工程を完了にします</HelpTerm>
          <HelpTerm term="再開する">保留の工程を進行中に戻します</HelpTerm>
          <HelpTerm term="保留">進行中の工程を止めて保留にします</HelpTerm>
        </ul>
      </HelpSection>
      <HelpSection heading="日付未定">
        <p className="text-[var(--dim)]">
          工程の日付は、決まっていなければ付けなくて構いません。日付を付けていない工程は「日付未定」と出ます。
        </p>
      </HelpSection>
    </>
  );
}

function ReportHelp() {
  return (
    <>
      <HelpSection heading="報告">
        <p className="text-[var(--dim)]">
          これまでの報告の記録です。新しい順に並びます。
        </p>
      </HelpSection>
      <HelpSection heading="進捗メモ">
        <p className="text-[var(--dim)]">
          メモのスペースから取り込んだ進捗メモです。日時の新しい順に並びます。メモに作品や工程の印がある場合は、その作品名・工程名と進捗の数値をあわせて表示します。メモは表示だけのもので、取り込んでも工程の進捗は変わりません。各作品のメモは、作品タブのその作品の場所にも表示されます。
        </p>
      </HelpSection>
    </>
  );
}

function IdeasHelp() {
  return (
    <>
      <HelpSection heading="アイデア">
        <p className="text-[var(--dim)]">
          アイデアには締切がありません。テーマごとに帯見出しで分かれ、テーマが空のアイデアは「テーマなし」に入ります。見出しの矢印でテーマごとに畳めます。上部の検索は題名・メモ・点の題名と本文が対象で、並び替えは更新の新しい順／古い順／題名順です。アイデアの更新日時は、点・追記・関連付けの追加や変更でも新しくなります。
        </p>
      </HelpSection>
      <HelpSection heading="状態・点・追記・関連付け">
        <ul className="space-y-1.5">
          <HelpTerm term="状態">
            検討中／保留／決まったの3つです。一覧の行と詳細の両方で、チップの場所からそのまま変えられます。
          </HelpTerm>
          <HelpTerm term="論点ごとの点">
            アイデアの中の論点を、題名・状態・本文のブロックで分けたものです。状態は点のいまの状態（未決定／進行中／✅ 決定済みなど）で、題名の横に出ます。詳細から追加・編集・削除ができます。
          </HelpTerm>
          <HelpTerm term="追記">
            日時付きの書き足しです。メモ欄はそのまま残り、追記は古い順に積み重なります。
          </HelpTerm>
          <HelpTerm term="関連付け">
            他のアイデア・タスク・作品への結び付けです。名前は表示時点の相手の題名で出ます。自分自身と重複は付けられません。
          </HelpTerm>
          <HelpTerm term="タスクにする・作品にする">
            「タスクにする」は題名とメモを引き継ぎ、点もタスクの点として引き継いで、「泉さんが決めること」にタスクを1件作り、アイデアを消します。「作品にする」は締切や応募先を決めて作品にし、アイデアを消します。
          </HelpTerm>
        </ul>
      </HelpSection>
      <HelpSection heading="種類と担当の色">
        <p className="text-[var(--dim)]">
          種類のラベルは漫画／小説／ゲーム／その他です。担当は色で表します。
        </p>
        <ul className="mt-2 space-y-1.5">
          <li className="flex items-center gap-2">
            <OwnerDot owner="izumi" />
            鰐崎（橙）
          </li>
          <li className="flex items-center gap-2">
            <OwnerDot owner="oshida" />
            NaOH（青）
          </li>
          <li className="flex items-center gap-2">
            <OwnerDot owner="joint" />
            ふたり（紫）
          </li>
        </ul>
      </HelpSection>
    </>
  );
}

function DayHelp() {
  return (
    <>
      <HelpSection heading="種類">
        <ul className="space-y-1.5">
          <HelpTerm term="時間">
            開始時刻と終了時刻がある単独の予定です。その時間にその作業へ集中する予定は、この形で置きます。時間軸チャートの上ではバーで出ます
          </HelpTerm>
          <HelpTerm term="時刻だけ">
            その時刻にやれば終わる用事です。終了時刻はありません。単独で置くことも、区間の中に入れることもできます。時間軸チャートの上では印で出ます
          </HelpTerm>
          <HelpTerm term="終日">
            時刻を決めない予定です。空き時間に進めます。その日の上部の終日行に出ます
          </HelpTerm>
        </ul>
      </HelpSection>
      <HelpSection heading="区間">
        <ul className="space-y-1.5">
          <HelpTerm term="区間">
            おおよその時間の幅です。見出しの▽で開閉できます。中には「時刻だけ」の予定を1件ずつ入れられ、各行は「時刻｜チェック｜タスク」の形で並び、チェックで済にできます
          </HelpTerm>
          <HelpTerm term="区間の中の並び">
            中の予定は時刻順に並びます。終わらなかった予定は、編集画面で入れる区間を変えて、次の区間へ前倒しで移せます
          </HelpTerm>
          <HelpTerm term="区間の削除">
            区間を削除しても、中の予定は消えず、単独の予定として残ります
          </HelpTerm>
        </ul>
      </HelpSection>
      <HelpSection heading="画面に出る印と表示">
        <ul className="space-y-1.5">
          <HelpTerm term="時間軸チャート">
            24時間の横軸の上に、区間は幅の帯、時間の予定はバー、時刻だけの予定は印で並べた図です。1日の時間の配分をまとめて見るためのもので、下の縦の一覧と同じ予定を別の形で出しています。今日を開くと、現在時刻の線が画面の中央に来ます。バーや印、左の題名を押すと、その予定の編集画面が開きます。区間の帯の左の題名からは、区間の編集画面が開きます
          </HelpTerm>
          <HelpTerm term="点線のバー">
            時間軸チャートの中で、バーの下に出る点線の枠です。今の遅れのまま進んだときに、予定がどこまでずれるかを示します。区間については、区間の終了時刻を基準に出します
          </HelpTerm>
          <HelpTerm term="済んだ予定の位置">
            チェックして済にした予定は、一覧の最下部へ移ります。区間の中の予定は、その区間の最下部へ移ります。チェックを外すと、元の時刻の位置へ戻ります。済んだ予定同士、残っている予定同士は、それぞれ時刻順のままです
          </HelpTerm>
          <HelpTerm term="超過の印">
            終了時刻を過ぎても終わっていない予定には「◯分超過」と出ます。時刻だけの予定は、その時刻が過ぎると出ます。区間の中の予定は、区間の終了時刻を過ぎると、その予定の行に「◯分超過」が出ます。区間は、終了時刻を過ぎて中の予定が残っていると、その旨が見出しの下にも出ます
          </HelpTerm>
          <HelpTerm term="見込み">
            今の遅れのまま進んだときに、予定がどこまでずれるかを「見込み ◯:◯◯」と行の中に出します。区間については、区間の終了時刻を基準に出します
          </HelpTerm>
          <HelpTerm term="並びと優先順位">
            予定は開始時刻の順に並びます。優先順位は「終わらなかった予定」の中での並びに使います。数字が小さい予定が先です。空欄の予定は一番後ろです
          </HelpTerm>
          <HelpTerm term="終わらなかった予定">
            終了時刻を過ぎても終わっていない時間・時刻だけの予定が集まる枠です。区間の中の予定も、区間の終了時刻を過ぎて残っていれば入ります。予定は優先順位の順に並びます。済にした予定は枠から消えます。「翌日へ移す」ボタンは、予定を翌日の同じ時刻へ移します。区間の中の予定は、翌日に元の区間と同じ区間（開始・終了時刻と名前が同じ）があればその区間へ、無ければ単独の予定として移ります
          </HelpTerm>
          <HelpTerm term="繰り越し">
            「終わらなかったら翌日に回す」の印を付けた予定は、終わらないまま日付が変わると、今日の予定へ同じ時刻のまま自動で移ります。印は区間の中の予定にも付けられます。区間の中の予定は、今日に元の区間と同じ区間（開始・終了時刻と名前が同じ）があればその区間へ、無ければ単独の予定として移ります。終日の予定には印は付きません
          </HelpTerm>
          <HelpTerm term="済の時刻">
            済にした予定には、済にした時刻が「◯◯:◯◯に済」と出ます。時刻は予定の編集画面で直せます
          </HelpTerm>
          <HelpTerm term="割り込みの記録">
            予定に無かった作業を日付ごとに残す記録です。かかった時間（分）も残せます
          </HelpTerm>
        </ul>
      </HelpSection>
      <HelpSection heading="Habitica連動">
        <ul className="space-y-1.5">
          <HelpTerm term="Habitica連動の印">
            Habiticaのタスクと対応付いた予定に出ます。対応付けは予定の編集画面でタスクIDを指定するか、「Habiticaと同期」で題名が一致するタスクと自動で行います
          </HelpTerm>
          <HelpTerm term="Habiticaと同期">
            ボタンを押すと担当が裏で動き、題名が一致するHabiticaの日課・ToDoと対応付けし、こちらで済にした予定に対応するタスクをHabitica側でも済にします。結果はボタンの横に出ます。Habitica側のタスクを作ったり消したりはしません
          </HelpTerm>
        </ul>
      </HelpSection>
    </>
  );
}

function ReadingHelp() {
  return (
    <>
      <HelpSection heading="作品の並び">
        <p className="text-[var(--dim)]">
          作品は「締切のある作品」「締切の確定しない無料分」「読了した作品」の3つの組に分かれて並びます。各作品には、現在の進み具合、今日の目標、締切、ペース、補足、更新時刻が出ます。現在の話数と目標話数の両方がある作品には、進み具合の割合の棒も出ます。
        </p>
      </HelpSection>
      <HelpSection heading="値の出どころ">
        <p className="text-[var(--dim)]">
          表示される文と数値は、デスクトップ版ツールの読書カウントデータから取り込んだものを、そのまま出しています。この画面から書き換えることはできません。
        </p>
      </HelpSection>
    </>
  );
}

function HelpModal({ tab, onClose }: { tab: Tab; onClose: () => void }) {
  return (
    <Modal title={HELP_TITLE[tab]} onClose={onClose}>
      <div className="space-y-5 text-sm leading-relaxed text-[var(--text)]">
        {tab === "home" && <HomeHelp />}
        {tab === "gantt" && <GanttHelp />}
        {tab === "verdict" && <VerdictHelp />}
        {tab === "works" && <WorksHelp />}
        {tab === "report" && <ReportHelp />}
        {tab === "ideas" && <IdeasHelp />}
        {tab === "day" && <DayHelp />}
        {tab === "tasks" && <TasksHelp />}
        {tab === "reading" && <ReadingHelp />}
      </div>
    </Modal>
  );
}

/** One-click next step for a phase: 未着手→着手する（進行中）,
 *  進行中→完了にする, 保留→再開する. Jumping straight to an arbitrary
 *  status (e.g. skipping to 完了) stays in the edit modal's 状態 control. */
function PhaseNextButton({
  phase,
  compact = false,
}: {
  phase: Phase;
  compact?: boolean;
}) {
  const queryClient = useQueryClient();
  const setStatus = useMutation({
    mutationFn: async (status: PhaseStatus) =>
      await api.setPhaseStatus({
        id: phase.id,
        status,
        completedAt: status === "done" ? fmtD(todayT()) : null,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });
  const go = (s: PhaseStatus) => setStatus.mutate(s);

  if (phase.status === "done") {
    if (compact) {
      return (
        <span className="text-[11px] font-semibold text-[var(--ok)]">
          完了{phase.completedAt ? ` ${fmtJP(phase.completedAt)}` : ""}
        </span>
      );
    }
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-[var(--ok)]">
          完了{phase.completedAt ? ` ${fmtJP(phase.completedAt)}` : ""}
        </span>
        <button
          type="button"
          className={btnGhost}
          disabled={setStatus.isPending}
          aria-label={`${phase.name}の完了を取り消す`}
          onClick={() => go("in_progress")}
        >
          完了を取り消す
        </button>
      </span>
    );
  }

  const next: { status: PhaseStatus; label: string } =
    phase.status === "not_started"
      ? { status: "in_progress", label: "着手する" }
      : phase.status === "on_hold"
        ? { status: "in_progress", label: "再開する" }
        : { status: "done", label: "完了にする" };

  if (compact) {
    return (
      <button
        type="button"
        className="text-[11px] font-semibold text-[var(--accent)] underline disabled:opacity-50"
        disabled={setStatus.isPending}
        aria-label={`${phase.name}: ${next.label}`}
        onClick={() => go(next.status)}
      >
        {next.label}
      </button>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        className={btnGhost}
        disabled={setStatus.isPending}
        aria-label={`${phase.name}: ${next.label}`}
        onClick={() => go(next.status)}
      >
        {next.label}
      </button>
      {phase.status === "in_progress" && (
        <button
          type="button"
          className="px-1 text-[11px] text-[var(--dim)] underline disabled:opacity-50"
          disabled={setStatus.isPending}
          aria-label={`${phase.name}を保留にする`}
          onClick={() => go("on_hold")}
        >
          保留
        </button>
      )}
      {phase.status === "on_hold" && (
        <button
          type="button"
          className="px-1 text-[11px] text-[var(--dim)] underline disabled:opacity-50"
          disabled={setStatus.isPending}
          aria-label={`${phase.name}を完了にする`}
          onClick={() => go("done")}
        >
          完了にする
        </button>
      )}
    </span>
  );
}

/* ---------- phase editor modal ---------- */

function PhaseModal({
  projectId,
  phase,
  project,
  siblings,
  onClose,
}: {
  projectId: number;
  phase: Phase | null;
  project: Project | null;
  siblings: Phase[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(phase?.name ?? "");
  const [nameError, setNameError] = useState("");
  const [saveError, setSaveError] = useState("");
  // A manually added phase starts from the project's main owner.
  const [owner, setOwner] = useState<Owner>(
    phase?.owner ?? project?.owner ?? "joint",
  );
  const [hasDates, setHasDates] = useState(
    phase ? phase.startDate != null : false,
  );
  const [startDate, setStartDate] = useState(
    phase?.startDate ?? fmtD(todayT()),
  );
  const [endDate, setEndDate] = useState(
    phase?.endDate ?? fmtD(todayT() + 7 * DAY),
  );
  const [progress, setProgress] = useState(phase?.progress ?? 0);
  const [status, setStatus] = useState<PhaseStatus>(
    phase?.status ?? "not_started",
  );
  const [completedAt, setCompletedAt] = useState(
    phase?.completedAt ?? fmtD(todayT()),
  );
  const [dependsOn, setDependsOn] = useState<number | null>(
    phase?.dependsOnPhaseId ?? null,
  );
  const [amount, setAmount] = useState(
    phase?.workAmount != null ? String(phase.workAmount) : "",
  );
  const [unit, setUnit] = useState(phase?.unit ?? "");
  const [note, setNote] = useState(phase?.note ?? "");
  const [showDetail, setShowDetail] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const dateWarnings: string[] = [];
  if (hasDates && project) {
    if (startDate < project.startDate)
      dateWarnings.push(
        `開始日が作品の開始日（${fmtJP(project.startDate)}）より前です。`,
      );
    if (project.deadline && endDate > project.deadline)
      dateWarnings.push(
        `終了日が作品の締切（${fmtJP(project.deadline)}）より後です。`,
      );
    if (endDate < startDate)
      dateWarnings.push("終了日が開始日より前です。保存時に開始日にそろえます。");
  }

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["state"] });

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        name: name.trim(),
        owner,
        startDate: hasDates ? startDate : null,
        endDate: hasDates
          ? endDate >= startDate
            ? endDate
            : startDate
          : null,
        progress: status === "done" ? 100 : progress,
        workAmount: amount.trim() === "" ? null : Number(amount),
        unit: unit.trim(),
        note: note.trim(),
        status,
        completedAt: status === "done" ? completedAt : null,
        dependsOnPhaseId: dependsOn,
      };
      return phase
        ? await api.updatePhase({ id: phase.id, ...payload })
        : await api.addPhase({ projectId, ...payload });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setSaveError(e.message),
  });
  const del = useMutation({
    mutationFn: async () => await api.deletePhase({ id: phase?.id ?? 0 }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setNameError("工程名を入力してください");
      return;
    }
    setNameError("");
    save.mutate();
  };

  const segBtn = (active: boolean) =>
    `flex-1 rounded-full border px-2 py-2 text-sm ${
      active
        ? "border-transparent bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
        : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
    }`;

  return (
    <Modal title={phase ? "工程を編集" : "工程を追加"} onClose={onClose}>
      <form noValidate onSubmit={submit} className="space-y-4">
        <Field label="工程名">
          <input
            {...FIELDS.updatePhase.name}
            aria-label="工程名"
            className={inputCls}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (e.target.value.trim()) setNameError("");
            }}
            placeholder="例: 初稿"
          />
        </Field>
        {nameError && (
          <p className="text-sm text-[var(--danger)]">{nameError}</p>
        )}
        <div>
          <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
            担当
          </span>
          <div className="flex gap-2" role="group" aria-label="担当">
            {OWNERS.map((o) => (
              <button
                key={o}
                type="button"
                aria-pressed={owner === o}
                className={`${segBtn(owner === o)} inline-flex items-center justify-center gap-1.5`}
                style={
                  owner === o
                    ? { backgroundColor: OWNER_COLOR[o] }
                    : undefined
                }
                onClick={() => setOwner(o)}
              >
                <OwnerDot owner={o} size={10} />
                {OWNER_LABEL[o]}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
            状態
          </span>
          <div className="flex flex-wrap gap-2" role="group" aria-label="状態">
            {(
              [
                "not_started",
                "in_progress",
                "done",
                "on_hold",
              ] as PhaseStatus[]
            ).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={status === s}
                className={segBtn(status === s)}
                onClick={() => {
                  setStatus(s);
                  if (s === "done") setProgress(100);
                  if (s === "not_started") setProgress(0);
                }}
              >
                {PHASE_STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
        {status === "done" && (
          <Field label="完了日">
            <input
              aria-label="完了日"
              type="date"
              className={`${inputCls} num`}
              value={completedAt}
              onChange={(e) => setCompletedAt(e.target.value)}
            />
          </Field>
        )}
        <div>
          <div className="mb-1 flex items-baseline justify-between">
            <span className="text-xs font-medium text-[var(--dim)]">進捗</span>
            <span className="num text-sm font-semibold text-[var(--text)]">
              {status === "done" ? 100 : progress}%
            </span>
          </div>
          <input
            {...(phase ? FIELDS.updatePhase.progress : FIELDS.addPhase.progress)}
            aria-label="進捗スライダー"
            type="range"
            step={5}
            value={status === "done" ? 100 : progress}
            disabled={status === "done"}
            onChange={(e) => setProgress(Number(e.target.value))}
            className="w-full accent-[var(--accent)]"
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-[var(--text)]">
          <input
            type="checkbox"
            aria-label="日付を設定する"
            checked={hasDates}
            onChange={(e) => setHasDates(e.target.checked)}
            className="h-4 w-4"
          />
          日付を設定する
        </label>
        {hasDates && (
          <div className="flex items-end gap-2">
            <Field label="開始日">
              <input
                aria-label="開始日"
                type="date"
                className={`${inputCls} num`}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
              />
            </Field>
            <span className="pb-2 text-[var(--dim)]">〜</span>
            <Field label="終了日">
              <input
                aria-label="終了日"
                type="date"
                className={`${inputCls} num`}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
              />
            </Field>
          </div>
        )}
        {dateWarnings.length > 0 && (
          <div className="rounded-[var(--radius)] border border-[var(--warn)] px-3 py-2">
            {dateWarnings.map((w) => (
              <p key={w} className="text-sm text-[var(--warn)]">
                注意: {w}
              </p>
            ))}
          </div>
        )}
        <button
          type="button"
          className="flex w-full items-center gap-2 border-t border-[var(--border)] pt-3 text-left text-sm text-[var(--dim)]"
          aria-expanded={showDetail}
          onClick={() => setShowDetail((v) => !v)}
        >
          <span aria-hidden="true">{showDetail ? "▼" : "▶"}</span>
          詳細（前の工程・作業量・単位・メモ）
        </button>
        {showDetail && (
          <div className="space-y-4">
            <Field label="前の工程（任意）">
              <select
                aria-label="前の工程"
                className={inputCls}
                value={dependsOn ?? ""}
                onChange={(e) =>
                  setDependsOn(
                    e.target.value === "" ? null : Number(e.target.value),
                  )
                }
              >
                <option value="">なし</option>
                {siblings
                  .filter((s) => s.id !== phase?.id)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="作業量（任意）">
                <input
                  {...FIELDS.updatePhase.workAmount}
                  aria-label="作業量"
                  type="number"
                  step="any"
                  className={`${inputCls} num`}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="例: 320"
                />
              </Field>
              <Field label="単位">
                <input
                  aria-label="単位"
                  className={inputCls}
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="ページ / 枚 / 字"
                />
              </Field>
            </div>
            <Field label="メモ">
              <input
                aria-label="メモ"
                className={inputCls}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </div>
        )}
        {saveError && (
          <p className="text-sm text-[var(--danger)]">{saveError}</p>
        )}
        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            キャンセル
          </button>
          {phase &&
            (confirmDelete ? (
              <button
                type="button"
                className={btnDanger}
                disabled={del.isPending}
                onClick={() => del.mutate()}
              >
                本当に削除する
              </button>
            ) : (
              <button
                type="button"
                className={`${btnDanger} ml-auto`}
                onClick={() => setConfirmDelete(true)}
              >
                削除
              </button>
            ))}
        </div>
      </form>
    </Modal>
  );
}

/* ---------- project editor modal ---------- */

function ProjectModal({
  project,
  onClose,
}: {
  project: Project;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(project.title);
  const [titleError, setTitleError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [kind, setKind] = useState<Kind>(project.kind);
  // Sub-projects (parentId set) are per-person: ふたり is not offered, and a
  // stored joint value falls back to 鰐崎. Parent projects keep ふたり.
  const isSubProject = project.parentId != null;
  const [owner, setOwner] = useState<Owner>(
    isSubProject && project.owner === "joint" ? "izumi" : project.owner,
  );
  const [status, setStatus] = useState<ProjectStatus>(project.status);
  const [startDate, setStartDate] = useState(project.startDate);
  const [deadline, setDeadline] = useState(project.deadline ?? "");
  const [noDeadline, setNoDeadline] = useState(project.deadline == null);
  const [deadlineError, setDeadlineError] = useState("");
  const [venue, setVenue] = useState(project.venue);
  const [note, setNote] = useState(project.note);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["state"] });
  const save = useMutation({
    mutationFn: async () =>
      await api.updateProject({
        id: project.id,
        title: title.trim(),
        kind,
        owner,
        startDate,
        deadline: noDeadline ? null : deadline,
        venue: venue.trim(),
        status,
        note: note.trim(),
      }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setSaveError(e.message),
  });
  const del = useMutation({
    mutationFn: async () => await api.deleteProject({ id: project.id }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
  });

  return (
    <Modal title="作品を編集" onClose={onClose}>
      <form noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setTitleError("作品名を入力してください");
            return;
          }
          setTitleError("");
          if (!noDeadline && !deadline) {
            setDeadlineError("締切を入力してください");
            return;
          }
          setDeadlineError("");
          save.mutate();
        }}
        className="space-y-4"
      >
        <Field label="作品名">
          <input
            {...FIELDS.updateProject.title}
            aria-label="作品名"
            className={inputCls}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (e.target.value.trim()) setTitleError("");
            }}
          />
        </Field>
        {titleError && (
          <p className="text-sm text-[var(--danger)]">{titleError}</p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="種別">
            <select
              aria-label="種別"
              className={inputCls}
              value={kind}
              onChange={(e) => setKind(e.target.value as Kind)}
            >
              <option value="manga">漫画</option>
              <option value="novel">小説</option>
              <option value="game">ゲーム</option>
              <option value="other">その他</option>
            </select>
          </Field>
          <Field label="担当">
            <select
              aria-label="担当"
              className={inputCls}
              value={owner}
              onChange={(e) => setOwner(e.target.value as Owner)}
            >
              <option value="izumi">鰐崎</option>
              <option value="oshida">NaOH</option>
              {!isSubProject && <option value="joint">ふたり</option>}
            </select>
          </Field>
        </div>
        <Field label="状態">
          <select
            aria-label="作品の状態"
            className={inputCls}
            value={status}
            onChange={(e) => setStatus(e.target.value as ProjectStatus)}
          >
            <option value="active">進行中</option>
            <option value="done">完了</option>
            <option value="submitted">応募済み</option>
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="開始日">
            <input
              aria-label="開始日"
              type="date"
              className={`${inputCls} num`}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
          </Field>
          <Field label="締切">
            <input
              aria-label="締切"
              type="date"
              className={`${inputCls} num`}
              value={noDeadline ? "" : deadline}
              onChange={(e) => {
                setDeadline(e.target.value);
                if (e.target.value) setDeadlineError("");
              }}
              disabled={noDeadline}
              required={!noDeadline}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-[var(--text)]">
          <input
            type="checkbox"
            aria-label="締切なし"
            checked={noDeadline}
            onChange={(e) => {
              const v = e.target.checked;
              setNoDeadline(v);
              if (v) {
                setDeadline("");
                setDeadlineError("");
              }
            }}
            className="h-4 w-4"
          />
          締切なし
        </label>
        {deadlineError && (
          <p className="text-sm text-[var(--danger)]">{deadlineError}</p>
        )}
        {!noDeadline && deadline && deadline < startDate && (
          <p className="text-sm text-[var(--warn)]">
            注意: 締切が開始日より前です。
          </p>
        )}
        <Field label="応募先（任意）">
          <input
            aria-label="応募先"
            className={inputCls}
            value={venue}
            onChange={(e) => setVenue(e.target.value)}
            placeholder="例: ○○賞"
          />
        </Field>
        <Field label="メモ">
          <textarea
            aria-label="メモ"
            className={inputCls}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="応募条件など"
          />
        </Field>
        {saveError && (
          <p className="text-sm text-[var(--danger)]">{saveError}</p>
        )}
        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            キャンセル
          </button>
          {confirmDelete ? (
            <button
              type="button"
              className={btnDanger}
              disabled={del.isPending}
              onClick={() => del.mutate()}
            >
              作品と工程を削除する
            </button>
          ) : (
            <button
              type="button"
              className={`${btnDanger} ml-auto`}
              onClick={() => setConfirmDelete(true)}
            >
              削除
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Gantt view ---------- */

const GANTT_LABEL_W = 168;

/* Zoom is stepped by calendar unit, not by a free magnification factor:
   each level changes both the scale and the tick unit drawn on the chart.
   年: month ticks, about a year across the view.
   半年: ticks on the 1st and 15th of each month under month labels.
   月: ticks on the 1st, 10th and 20th of each month under month labels.
   週・日: day ticks with date + weekday labels; 日 makes one day wide. */
type ZoomLevel = {
  name: string;
  pxPerDay: number;
  tick: "month" | "halfmonth" | "tenday" | "day";
};
const ZOOM_LEVELS: ZoomLevel[] = [
  { name: "年", pxPerDay: 1.4, tick: "month" },
  { name: "半年", pxPerDay: 2.8, tick: "halfmonth" },
  { name: "月", pxPerDay: 6, tick: "tenday" },
  { name: "週", pxPerDay: 20, tick: "day" },
  { name: "日", pxPerDay: 64, tick: "day" },
];
const WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"];

function GanttView({
  projects,
  phases,
  today,
  filter,
  onFilterChange,
  onHelp,
  onProjectTap,
  onAddWork,
}: {
  projects: Project[];
  phases: Phase[];
  today: number;
  filter: OwnerFilter;
  onFilterChange: (f: OwnerFilter) => void;
  onHelp: () => void;
  onProjectTap: (project: Project) => void;
  onAddWork: () => void;
}) {
  const [zoomIdx, setZoomIdx] = useState(2);
  const [openSubs, setOpenSubs] = useState<ReadonlySet<number>>(new Set());

  const topLevel = useMemo(
    () => projects.filter((p) => p.parentId == null),
    [projects],
  );
  const visible = useMemo(
    () =>
      topLevel
        .filter((p) => filter === "all" || p.owner === filter)
        .sort(cmpDeadline),
    [topLevel, filter],
  );

  const level: ZoomLevel = ZOOM_LEVELS[zoomIdx] ?? {
    name: "月",
    pxPerDay: 6,
    tick: "tenday",
  };

  const range = useMemo(() => {
    let t0 = today;
    for (const p of visible) {
      t0 = Math.min(t0, parseD(p.startDate));
      for (const k of childrenOf(projects, p.id)) {
        t0 = Math.min(t0, parseD(k.startDate));
      }
    }
    // The display range is three whole calendar years, fixed: it
    // starts on January 1 of the year containing the earliest date
    // in range (the axis-start-on-the-1st rule, at year grain) and
    // ends on December 31 of the third year. It does not end at the
    // latest date in the data.
    const y = new Date(t0).getFullYear();
    return {
      t0: new Date(y, 0, 1).getTime(),
      t1: new Date(y + 2, 11, 31).getTime(),
    };
  }, [visible, projects, today]);
  const pxPerDay = level.pxPerDay;
  const chartW = Math.max(1, daysBetween(range.t0, range.t1) + 1) * pxPerDay;
  const x = (t: number) => daysBetween(range.t0, t) * pxPerDay;
  const todayX = x(today);

  /* 開いたときは軸の先頭（1月1日）ではなく、今日の線が画面の中央に
     来る位置まで横スクロールしておく。左のラベル列は sticky で常時
     見えているので、中央はラベル列を除いた表示領域で取る。ズームや
     表示範囲が変わったときも今日を中央に保つ。 */
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const target =
      GANTT_LABEL_W + todayX - (el.clientWidth + GANTT_LABEL_W) / 2;
    el.scrollLeft = Math.min(
      Math.max(0, target),
      Math.max(0, el.scrollWidth - el.clientWidth),
    );
  }, [todayX, chartW, visible.length]);

  const months = useMemo(() => {
    const list: { t: number; year: number; month: number }[] = [];
    const d = new Date(range.t0);
    d.setDate(1);
    while (d.getTime() <= range.t1) {
      list.push({
        t: d.getTime(),
        year: d.getFullYear(),
        month: d.getMonth() + 1,
      });
      d.setMonth(d.getMonth() + 1);
    }
    return list;
  }, [range]);

  /* Half-month ticks for the 半年 level: the 1st and 15th of each
     month. Both dates exist in every month, so no month-length or
     weekday arithmetic is involved. */
  const halfMonths = useMemo(() => {
    const list: { t: number; label: string }[] = [];
    const d = new Date(range.t0);
    d.setDate(1);
    while (d.getTime() <= range.t1) {
      for (const day of [1, 15]) {
        const t = new Date(d.getFullYear(), d.getMonth(), day).getTime();
        if (t >= range.t0 && t <= range.t1) {
          list.push({ t, label: `${d.getMonth() + 1}/${day}` });
        }
      }
      d.setMonth(d.getMonth() + 1);
    }
    return list;
  }, [range]);

  /* Ten-day ticks for the 月 level: the 1st, 10th and 20th of each
     month. All three dates exist in every month, so no month-length
     or weekday arithmetic is involved. */
  const tenDays = useMemo(() => {
    const list: { t: number; label: string }[] = [];
    const d = new Date(range.t0);
    d.setDate(1);
    while (d.getTime() <= range.t1) {
      for (const day of [1, 10, 20]) {
        const t = new Date(d.getFullYear(), d.getMonth(), day).getTime();
        if (t >= range.t0 && t <= range.t1) {
          list.push({ t, label: `${d.getMonth() + 1}/${day}` });
        }
      }
      d.setMonth(d.getMonth() + 1);
    }
    return list;
  }, [range]);

  const days = useMemo(() => {
    const list: { t: number; date: number; month: number; weekday: number }[] =
      [];
    const d = new Date(range.t0);
    while (d.getTime() <= range.t1) {
      list.push({
        t: d.getTime(),
        date: d.getDate(),
        month: d.getMonth() + 1,
        weekday: d.getDay(),
      });
      d.setDate(d.getDate() + 1);
    }
    return list;
  }, [range]);

  const toggleSubs = (id: number) =>
    setOpenSubs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const bar = (
    project: Project,
    progress: number,
    heightCls: string,
    onTap: () => void,
  ) => {
    const color = OWNER_COLOR[project.owner];
    const left = x(parseD(project.startDate));
    // 締切なし: the bar runs from the start date only (minimum width);
    // there is no deadline to measure its length against.
    const width = Math.max(
      10,
      ((project.deadline
        ? daysBetween(parseD(project.startDate), parseD(project.deadline))
        : 0) +
        1) *
        pxPerDay,
    );
    return (
      <button
        type="button"
        onClick={onTap}
        aria-label={`${project.title}の詳細を開く（進捗${progress}%）`}
        className={`absolute top-1/2 -translate-y-1/2 overflow-hidden rounded-[4px] ${heightCls}`}
        style={{
          left,
          width,
          backgroundColor: `${color}59`,
        }}
      >
        <span
          className="block h-full"
          style={{ width: `${progress}%`, backgroundColor: color }}
        />
      </button>
    );
  };

  /* Grid lines follow the zoom level's unit: months at 年, the 1st
     and 15th at 半年, the 1st/10th/20th at 月, days at 週/日. Month
     boundaries stay visible at the finer levels so the eye keeps its
     place. */
  const tickTimes =
    level.tick === "month"
      ? months.map((m) => m.t)
      : level.tick === "halfmonth"
        ? halfMonths.map((h) => h.t)
        : level.tick === "tenday"
          ? tenDays.map((h) => h.t)
          : days.map((d) => d.t);

  const gridLines = (
    <>
      {level.tick !== "month" &&
        months.map((m) => (
          <span
            key={`mo-${m.t}`}
            aria-hidden="true"
            className="absolute top-0 bottom-0 w-px bg-[var(--border)] opacity-60"
            style={{ left: x(m.t) }}
          />
        ))}
      {tickTimes.map((t) => (
        <span
          key={t}
          aria-hidden="true"
          className={`absolute top-0 bottom-0 w-px bg-[var(--border)] ${
            level.tick === "month" ? "opacity-60" : "opacity-40"
          }`}
          style={{ left: x(t) }}
        />
      ))}
      <span
        aria-hidden="true"
        className="absolute top-0 bottom-0 w-[2px] bg-[var(--danger)] opacity-80"
        style={{ left: todayX }}
      />
    </>
  );

  const labelCell = (content: ReactNode) => (
    <div
      className="sticky left-0 z-10 flex shrink-0 items-center gap-1 border-r border-[var(--border)] bg-[var(--surface)] px-2"
      style={{ width: GANTT_LABEL_W, minWidth: GANTT_LABEL_W }}
    >
      {content}
    </div>
  );

  const titleBlock = (project: Project, onTap: () => void) => (
    <button
      type="button"
      onClick={onTap}
      aria-label={`${project.title}の詳細を開く`}
      className="min-w-0 flex-1 py-1 text-left"
    >
      <span className="block text-sm leading-snug font-semibold text-[var(--text)]">
        {project.title}
      </span>
      <span className="num mt-0.5 block text-xs text-[var(--dim)]">
        {deadlineText(project)}
      </span>
    </button>
  );

  return (
    <div>
      <FilterBar
        filter={filter}
        onChange={onFilterChange}
        onHelp={onHelp}
        right={
          <>
            <button
              type="button"
              aria-label="ズームイン"
              disabled={zoomIdx >= ZOOM_LEVELS.length - 1}
              onClick={() => setZoomIdx((i) => Math.min(ZOOM_LEVELS.length - 1, i + 1))}
              className="flex h-9 w-9 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] text-lg font-bold text-[var(--text)] disabled:opacity-40"
            >
              ＋
            </button>
            <span
              aria-label={`現在のズーム段階: ${level.name}`}
              className="min-w-8 text-center text-sm font-semibold text-[var(--text)]"
            >
              {level.name}
            </span>
            <button
              type="button"
              aria-label="ズームアウト"
              disabled={zoomIdx <= 0}
              onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
              className="flex h-9 w-9 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] text-lg font-bold text-[var(--text)] disabled:opacity-40"
            >
              －
            </button>
          </>
        }
      />

      {topLevel.length === 0 ? (
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
          <p className="text-base text-[var(--text)]">
            まだ作品が登録されていません。
          </p>
          <button
            type="button"
            className={`${btnPrimary} mt-5`}
            onClick={onAddWork}
          >
            作品を追加する
          </button>
        </div>
      ) : visible.length === 0 ? (
        <p className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-5 py-8 text-center text-sm text-[var(--dim)]">
          この担当の作品はありません。
        </p>
      ) : (
        <div
          ref={scrollRef}
          className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]"
        >
          <div style={{ width: GANTT_LABEL_W + chartW }}>
            {/* scale, directly above the chart: the top row is always
                months; the second row follows the zoom unit (the 1st
                and 15th of each month at 半年, the 1st/10th/20th at 月,
                date + weekday at 週/日). 年 needs no second row because
                its unit is the month itself. */}
            <div className="flex border-b border-[var(--border)]">
              {labelCell(<span aria-hidden="true" />)}
              <div
                className="relative shrink-0"
                style={{ width: chartW }}
                aria-hidden="true"
              >
                <div className="relative h-6">
                  {months.map((m) => (
                    <span
                      key={m.t}
                      className="num absolute top-1 text-xs whitespace-nowrap text-[var(--dim)]"
                      style={{ left: Math.max(0, x(m.t) + 3) }}
                    >
                      {m.month === 1
                        ? level.tick === "month"
                          ? `${m.year}年`
                          : `${m.year}年1月`
                        : `${m.month}月`}
                    </span>
                  ))}
                </div>
                {level.tick === "halfmonth" && (
                  <div className="relative h-6">
                    {halfMonths.map((h) => (
                      <span
                        key={h.t}
                        className="num absolute top-0.5 text-xs whitespace-nowrap text-[var(--dim)]"
                        style={{ left: x(h.t) + 3 }}
                      >
                        {h.label}
                      </span>
                    ))}
                  </div>
                )}
                {level.tick === "tenday" && (
                  <div className="relative h-6">
                    {tenDays.map((h) => (
                      <span
                        key={h.t}
                        className="num absolute top-0.5 text-xs whitespace-nowrap text-[var(--dim)]"
                        style={{ left: x(h.t) + 3 }}
                      >
                        {h.label}
                      </span>
                    ))}
                  </div>
                )}
                {level.tick === "day" && (
                  <div className="relative h-9">
                    {days.map((d) => (
                      <span
                        key={d.t}
                        className="num absolute top-0 flex flex-col items-center leading-tight whitespace-nowrap text-[var(--dim)]"
                        style={{ left: x(d.t), width: pxPerDay }}
                      >
                        <span className="text-xs">
                          {level.name === "日" ? `${d.month}/${d.date}` : d.date}
                        </span>
                        <span
                          className={`text-[10px] ${
                            d.weekday === 0
                              ? "text-[var(--danger)]"
                              : d.weekday === 6
                                ? "text-[var(--accent)]"
                                : ""
                          }`}
                        >
                          {WEEKDAY_JA[d.weekday]}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
                <span
                  className="absolute top-1 text-xs font-semibold text-[var(--danger)]"
                  style={{ left: todayX, transform: "translateX(3px)" }}
                >
                  今日
                </span>
                <span
                  className="absolute bottom-0 w-[2px] bg-[var(--danger)] opacity-80"
                  style={{ left: todayX, top: "70%" }}
                />
              </div>
            </div>

            {visible.map((project) => {
              const kids = childrenOf(projects, project.id);
              const hasKids = kids.length > 0;
              const expanded = openSubs.has(project.id);
              const progress = displayProgress(project, projects, phases, today);
              return (
                <div key={project.id}>
                  <div className="flex border-b border-[var(--border)]">
                    {labelCell(
                      <>
                        {hasKids ? (
                          <button
                            type="button"
                            aria-label={`${project.title}の小項目を${expanded ? "閉じる" : "開く"}`}
                            aria-expanded={expanded}
                            onClick={() => toggleSubs(project.id)}
                            className="w-6 shrink-0 py-2 text-center text-xs text-[var(--dim)]"
                          >
                            {expanded ? "▼" : "▶"}
                          </button>
                        ) : (
                          <span className="w-6 shrink-0" aria-hidden="true" />
                        )}
                        {titleBlock(project, () => onProjectTap(project))}
                      </>,
                    )}
                    <div
                      className="relative h-16 shrink-0"
                      style={{ width: chartW }}
                    >
                      {gridLines}
                      {bar(project, progress, "h-7", () =>
                        onProjectTap(project),
                      )}
                    </div>
                  </div>
                  {hasKids &&
                    expanded &&
                    kids.map((kid) => {
                      const kidProgress = projectStats(
                        kid,
                        phases,
                        today,
                      ).progress;
                      return (
                        <div
                          key={kid.id}
                          className="flex border-b border-[var(--border)]"
                        >
                          {labelCell(
                            <div className="min-w-0 flex-1 pl-7">
                              {titleBlock(kid, () => onProjectTap(project))}
                            </div>,
                          )}
                          <div
                            className="relative h-12 shrink-0"
                            style={{ width: chartW }}
                          >
                            {gridLines}
                            {bar(kid, kidProgress, "h-5", () =>
                              onProjectTap(project),
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Verdict view (判定) ---------- */

/** The 判定 tab shows, per project, exactly three things: the title,
 *  the time left to the deadline, and a judgement label — 遅れ注意 /
 *  締切超過 as an attention label, or 問題なし when judgeProject
 *  returns ok. Rows are display-only: tapping one opens nothing, and
 *  no project detail is shown in this tab — details live in the 作品
 *  tab. The judgement itself comes from judgeProject, unchanged. */
function VerdictView({
  projects,
  phases,
  measurements,
  today,
  filter,
  onFilterChange,
  onHelp,
}: {
  projects: Project[];
  phases: Phase[];
  measurements: Measurement[];
  today: number;
  filter: OwnerFilter;
  onFilterChange: (f: OwnerFilter) => void;
  onHelp: () => void;
}) {
  const [showFinished, setShowFinished] = useState(false);

  const top = projects.filter(
    (p) =>
      p.parentId == null && (filter === "all" || p.owner === filter),
  );
  const rows = top.map((p) => {
    const stats = projectStats(p, phases, today);
    return { project: p, stats, j: judgeProject(p, measurements, today) };
  });
  // Order: projects with delay first (most delay first), then nearest
  // deadline. Finished / submitted works are folded away at the bottom
  // and get no judgement.
  const active = rows
    .filter((r) => r.project.status === "active")
    .sort(
      (a, b) =>
        b.stats.overdueDays - a.stats.overdueDays ||
        (a.stats.daysLeft ?? Number.POSITIVE_INFINITY) -
          (b.stats.daysLeft ?? Number.POSITIVE_INFINITY),
    );
  const finished = rows
    .filter((r) => r.project.status !== "active")
    .sort(
      (a, b) =>
        (a.stats.daysLeft ?? Number.POSITIVE_INFINITY) -
        (b.stats.daysLeft ?? Number.POSITIVE_INFINITY),
    );

  // Each row carries exactly three things: the title, the time left
  // to the deadline, and a judgement label — 遅れ注意 / 締切超過 as
  // attention labels, and 問題なし shown only when the judgement is
  // ok (measurement exists and the days left meet the ruler). Projects
  // with no measurement get no label. Finished / submitted works get
  // no label. Rows are not buttons: nothing in this tab opens a
  // detail.
  const row = (
    r: (typeof rows)[number],
    dimmed: boolean,
  ) => (
    <div
      key={r.project.id}
      className="px-3 py-3"
      style={dimmed ? { opacity: 0.62 } : undefined}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 text-base font-semibold text-[var(--text)]">
          {r.project.title}
        </span>
        {!dimmed &&
          (r.j.level === "warn" ||
            r.j.level === "over" ||
            r.j.level === "ok") && (
            <span
              className="shrink-0 text-base font-bold"
              style={{ color: JUDGE_COLOR[r.j.level] }}
            >
              {r.j.level === "ok" ? "問題なし" : r.j.label}
            </span>
          )}
      </div>
      <div className="num mt-0.5 text-xs text-[var(--dim)]">
        {r.project.deadline
          ? fmtDaysLeft(today, parseD(r.project.deadline))
          : "締切なし"}
      </div>
    </div>
  );

  return (
    <div>
      <FilterBar filter={filter} onChange={onFilterChange} onHelp={onHelp} />
      {projects.filter((p) => p.parentId == null).length === 0 ? (
        <p className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-5 py-8 text-center text-sm text-[var(--dim)]">
          まだ作品が登録されていません。
        </p>
      ) : top.length === 0 ? (
        <p className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-5 py-8 text-center text-sm text-[var(--dim)]">
          この担当の作品はありません。
        </p>
      ) : (
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          <div className="divide-y divide-[var(--border)]">
            {active.map((r) => row(r, false))}
          </div>
          {finished.length > 0 && (
            <>
              <button
                type="button"
                className="flex w-full items-center gap-2 border-t border-[var(--border)] px-3 py-3 text-left text-sm text-[var(--dim)]"
                aria-expanded={showFinished}
                onClick={() => setShowFinished((v) => !v)}
              >
                <span aria-hidden="true">{showFinished ? "▼" : "▶"}</span>
                完了・応募済み（{finished.length}件）
              </button>
              {showFinished && (
                <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
                  {finished.map((r) => row(r, true))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- Report view (報告) ---------- */

/** Newest first: date, then time, then id (a later import wins a tie). */
function sortMemosDesc(memos: Memo[]): Memo[] {
  return [...memos].sort((a, b) =>
    a.date !== b.date
      ? a.date < b.date
        ? 1
        : -1
      : a.time !== b.time
        ? a.time < b.time
          ? 1
          : -1
        : b.id - a.id,
  );
}

/** One imported memo: date, time, body, and — small, underneath — the
 *  marks it carries. A workId mark resolves to the title of the project
 *  whose numeric id, as a string, equals it; a phaseId mark resolves to
 *  that phase's name the same way. A mark with no match in this space is
 *  shown as its raw value. */
function MemoItem({
  memo,
  projects,
  phases,
  showWork = true,
}: {
  memo: Memo;
  projects: Project[];
  phases: Phase[];
  showWork?: boolean;
}) {
  const work =
    memo.workId != null
      ? (projects.find((p) => String(p.id) === memo.workId)?.title ??
        memo.workId)
      : null;
  const phase =
    memo.phaseId != null
      ? (phases.find((p) => String(p.id) === memo.phaseId)?.name ??
        memo.phaseId)
      : null;
  const parts = [
    showWork ? work : null,
    phase,
    memo.progress != null ? `進捗 ${memo.progress}` : null,
  ].filter((s): s is string => s != null);
  return (
    <li className="py-2.5">
      <div className="num text-xs text-[var(--dim)]">
        {fmtJP(memo.date)} {memo.time}
      </div>
      <p className="mt-0.5 text-sm whitespace-pre-wrap text-[var(--text)]">
        {memo.text}
      </p>
      {parts.length > 0 && (
        <div className="mt-0.5 text-xs text-[var(--dim)]">
          {parts.join("　・　")}
        </div>
      )}
    </li>
  );
}

/** The 報告 tab: the existing report log, unchanged, and below it the
 *  imported progress memos (進捗メモ) in datetime order, newest first.
 *  Memos are written in the memo space; this tab only shows them. */
function ReportView({
  reports,
  memos,
  projects,
  phases,
  onHelp,
}: {
  reports: Report[];
  memos: Memo[];
  projects: Project[];
  phases: Phase[];
  onHelp: () => void;
}) {
  const sortedMemos = sortMemosDesc(memos);
  return (
    <div>
      <div className="mb-3 flex items-center justify-end">
        <button
          type="button"
          onClick={onHelp}
          aria-label="画面の説明を開く"
          className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-base font-bold text-[var(--dim)]"
        >
          ？
        </button>
      </div>

      <h2 className="text-base font-semibold text-[var(--text)]">報告</h2>
      {reports.length === 0 ? (
        <p className="mt-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-6 text-center text-sm text-[var(--dim)]">
          報告はまだありません。
        </p>
      ) : (
        <div className="mt-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3">
          <ul className="divide-y divide-[var(--border)]">
            {reports.map((r) => {
              const proj =
                r.projectId != null
                  ? projects.find((p) => p.id === r.projectId)
                  : null;
              const ph =
                r.phaseId != null
                  ? phases.find((p) => p.id === r.phaseId)
                  : null;
              const parts = [
                proj ? proj.title : null,
                ph ? ph.name : null,
                r.progressAfter != null ? `進捗 ${r.progressAfter}%` : null,
              ].filter((s): s is string => s != null);
              const created = new Date(r.createdAt);
              const createdDate = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, "0")}-${String(created.getDate()).padStart(2, "0")}`;
              return (
                <li key={r.id} className="py-2.5">
                  <div className="num text-xs text-[var(--dim)]">
                    {fmtJP(createdDate)} {fmtClock(r.createdAt)}
                  </div>
                  <p className="mt-0.5 text-sm whitespace-pre-wrap text-[var(--text)]">
                    {r.text}
                  </p>
                  {parts.length > 0 && (
                    <div className="mt-0.5 text-xs text-[var(--dim)]">
                      {parts.join("　・　")}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <h2 className="mt-6 text-base font-semibold text-[var(--text)]">
        進捗メモ
      </h2>
      {sortedMemos.length === 0 ? (
        <p className="mt-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-6 text-center text-sm text-[var(--dim)]">
          取り込んだメモはまだありません。
        </p>
      ) : (
        <div className="mt-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3">
          <ul className="divide-y divide-[var(--border)]">
            {sortedMemos.map((m) => (
              <MemoItem key={m.id} memo={m} projects={projects} phases={phases} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ---------- Works view (作品・工程の管理) ---------- */

/** Adds a sub-project (小項目) under a parent project, from inside the
 *  parent's opened section. Kind is inherited from the parent. */
function SubProjectForm({
  parent,
  onClose,
}: {
  parent: Project;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [titleError, setTitleError] = useState("");
  const [saveError, setSaveError] = useState("");
  // Sub-projects are split per person, so ふたり (joint) is not offered;
  // a joint parent defaults to 鰐崎.
  const [owner, setOwner] = useState<Owner>(
    parent.owner === "joint" ? "izumi" : parent.owner,
  );
  const [startDate, setStartDate] = useState(parent.startDate);
  const [deadline, setDeadline] = useState(parent.deadline ?? "");
  const [noDeadline, setNoDeadline] = useState(parent.deadline == null);
  const [deadlineError, setDeadlineError] = useState("");

  const create = useMutation({
    mutationFn: async () =>
      await api.createProject({
        title: title.trim(),
        kind: parent.kind,
        owner,
        startDate,
        deadline: noDeadline
          ? null
          : deadline >= startDate
            ? deadline
            : startDate,
        venue: "",
        note: "",
        parentId: parent.id,
        phases: [],
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      onClose();
    },
    onError: (e) => setSaveError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setTitleError("小項目のタイトルを入力してください");
      return;
    }
    setTitleError("");
    if (!noDeadline && !deadline) {
      setDeadlineError("締切を入力してください");
      return;
    }
    setDeadlineError("");
    create.mutate();
  };

  return (
    <form noValidate
      onSubmit={submit}
      className="mt-3 space-y-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-3"
    >
      <h3 className="text-sm font-semibold text-[var(--text)]">小項目を追加</h3>
      <Field label="タイトル">
        <input
          {...FIELDS.createProject.title}
          aria-label="小項目のタイトル"
          className={inputCls}
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            if (e.target.value.trim()) setTitleError("");
          }}
          placeholder="小さい作品の題名"
        />
      </Field>
      {titleError && (
        <p className="text-sm text-[var(--danger)]">{titleError}</p>
      )}
      <div className="grid grid-cols-3 gap-3">
        <Field label="担当">
          <select
            aria-label="小項目の担当"
            className={inputCls}
            value={owner}
            onChange={(e) => setOwner(e.target.value as Owner)}
          >
            <option value="izumi">鰐崎</option>
            <option value="oshida">NaOH</option>
          </select>
        </Field>
        <Field label="開始日">
          <input
            aria-label="小項目の開始日"
            type="date"
            className={`${inputCls} num`}
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            required
          />
        </Field>
        <Field label="締切">
          <input
            aria-label="小項目の締切"
            type="date"
            className={`${inputCls} num`}
            value={noDeadline ? "" : deadline}
            onChange={(e) => {
              setDeadline(e.target.value);
              if (e.target.value) setDeadlineError("");
            }}
            disabled={noDeadline}
            required={!noDeadline}
          />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-[var(--text)]">
        <input
          type="checkbox"
          aria-label="締切なし"
          checked={noDeadline}
          onChange={(e) => {
            const v = e.target.checked;
            setNoDeadline(v);
            if (v) {
              setDeadline("");
              setDeadlineError("");
            }
          }}
          className="h-4 w-4"
        />
        締切なし
      </label>
      {deadlineError && (
        <p className="text-sm text-[var(--danger)]">{deadlineError}</p>
      )}
      {saveError && <p className="text-sm text-[var(--danger)]">{saveError}</p>}
      <div className="flex gap-2">
        <button type="submit" className={btnPrimary} disabled={create.isPending}>
          追加する
        </button>
        <button type="button" className={btnGhost} onClick={onClose}>
          キャンセル
        </button>
      </div>
    </form>
  );
}

/** One collapsible project block in the 作品 tab. Closed: title, deadline,
 *  overall progress, status only. Open: status control, the single edit
 *  entry, venue/note, phase rows, and sub-projects (recursive). */
function ProjectSection({
  project,
  allProjects,
  phases,
  memos,
  today,
  defaultOpen,
  onEditProject,
  onPhaseTap,
  onAddPhase,
}: {
  project: Project;
  allProjects: Project[];
  phases: Phase[];
  memos: Memo[];
  today: number;
  defaultOpen: boolean;
  onEditProject: (p: Project) => void;
  onPhaseTap: (ph: Phase) => void;
  onAddPhase: (projectId: number) => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(defaultOpen);
  const [showSubForm, setShowSubForm] = useState(false);
  const move = useMutation({
    mutationFn: async (args: { id: number; direction: "up" | "down" }) =>
      await api.movePhase(args),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });
  const setProjStatus = useMutation({
    mutationFn: async (args: { id: number; status: ProjectStatus }) =>
      await api.setProjectStatus(args),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["state"] }),
  });

  const own = phases
    .filter((p) => p.projectId === project.id)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const ownMemos = sortMemosDesc(
    memos.filter((m) => m.workId === String(project.id)),
  );
  const kids = childrenOf(allProjects, project.id);
  const progress = displayProgress(project, allProjects, phases, today);
  const isSub = project.parentId != null;

  return (
    <section
      id={`project-detail-${project.id}`}
      className="scroll-mt-16 border-b border-[var(--border)] last:border-b-0"
    >
      <button
        type="button"
        className="flex w-full items-start gap-2 px-3 py-3 text-left"
        aria-expanded={open}
        aria-label={`${project.title}を${open ? "閉じる" : "開く"}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden="true" className="mt-1 text-xs text-[var(--dim)]">
          {open ? "▼" : "▶"}
        </span>
        <OwnerDot owner={project.owner} />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-[var(--text)]">
            {project.title}
          </span>
          <span className="num mt-0.5 block text-xs text-[var(--dim)]">
            {deadlineText(project)}　全体 {progress}%
            {project.status !== "active"
              ? `　${PROJECT_STATUS_LABEL[project.status]}`
              : ""}
          </span>
        </span>
      </button>

      {open && (
        <div className="px-3 pb-4 pl-9">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label={`${project.title}の状態`}
              className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
              value={project.status}
              onChange={(e) =>
                setProjStatus.mutate({
                  id: project.id,
                  status: e.target.value as ProjectStatus,
                })
              }
            >
              <option value="active">進行中</option>
              <option value="done">完了</option>
              <option value="submitted">応募済み</option>
            </select>
            <button
              type="button"
              className={btnGhost}
              onClick={() => onEditProject(project)}
            >
              作品を編集
            </button>
          </div>
          {(project.venue || project.note) && (
            <div className="mt-2 space-y-1 text-xs text-[var(--dim)]">
              {project.venue && <p>応募先: {project.venue}</p>}
              {project.note && (
                <p className="whitespace-pre-wrap">{project.note}</p>
              )}
            </div>
          )}

          <ul className="mt-2 divide-y divide-[var(--border)]">
            {own.map((ph, idx) => {
              const pred = ph.dependsOnPhaseId
                ? own.find((p) => p.id === ph.dependsOnPhaseId)
                : null;
              const predWarn =
                pred &&
                !isDone(pred) &&
                !isDone(ph) &&
                (!ph.startDate || parseD(ph.startDate) <= today);
              return (
                <li
                  key={ph.id}
                  className="py-2.5"
                  style={isDone(ph) ? { opacity: 0.62 } : undefined}
                >
                  <div className="flex items-start gap-2">
                    <div className="flex shrink-0 flex-col pt-0.5">
                      <button
                        type="button"
                        aria-label={`${ph.name}を上へ移動`}
                        className="px-1 text-xs leading-tight text-[var(--dim)] disabled:opacity-30"
                        disabled={idx === 0 || move.isPending}
                        onClick={() =>
                          move.mutate({ id: ph.id, direction: "up" })
                        }
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={`${ph.name}を下へ移動`}
                        className="px-1 text-xs leading-tight text-[var(--dim)] disabled:opacity-30"
                        disabled={idx === own.length - 1 || move.isPending}
                        onClick={() =>
                          move.mutate({ id: ph.id, direction: "down" })
                        }
                      >
                        ↓
                      </button>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <button
                          type="button"
                          className="min-w-0 text-left text-sm font-medium text-[var(--text)] underline decoration-[var(--border)]"
                          aria-label={`${ph.name}を編集`}
                          onClick={() => onPhaseTap(ph)}
                        >
                          {ph.name}
                        </button>
                        <span className="ml-auto shrink-0 text-xs text-[var(--dim)]">
                          {PHASE_STATUS_LABEL[ph.status]}
                          {isDone(ph) && ph.completedAt
                            ? ` ${fmtJP(ph.completedAt)}`
                            : ""}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div
                          className="h-2 min-w-16 flex-1 overflow-hidden rounded-full"
                          style={{
                            backgroundColor: `${OWNER_COLOR[ph.owner]}40`,
                          }}
                        >
                          <div
                            className="h-full"
                            style={{
                              width: `${effProgress(ph)}%`,
                              backgroundColor: OWNER_COLOR[ph.owner],
                            }}
                          />
                        </div>
                        <span className="num shrink-0 text-xs text-[var(--text)]">
                          {effProgress(ph)}%
                        </span>
                        {!isDone(ph) && (
                          <PhaseNextButton phase={ph} compact />
                        )}
                      </div>
                      <div className="num mt-1 text-xs text-[var(--dim)]">
                        {ph.startDate && ph.endDate
                          ? `${fmtJP(ph.startDate)} 〜 ${fmtJP(ph.endDate)}`
                          : "日付未定"}
                        {ph.workAmount != null
                          ? ` · ${fmtNum(ph.workAmount)}${ph.unit}`
                          : ""}
                        {phaseEarlyStartDays(ph, today) > 0
                          ? ` · 予定より${phaseEarlyStartDays(ph, today)}日早く着手`
                          : ""}
                      </div>
                      {predWarn && (
                        <div className="mt-0.5 text-xs text-[var(--warn)]">
                          前の工程「{pred.name}」が未完了です
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
            {own.length === 0 && (
              <li className="py-2 text-sm text-[var(--dim)]">
                工程がありません。
              </li>
            )}
          </ul>
          <button
            type="button"
            className={`${btnGhost} mt-2`}
            onClick={() => onAddPhase(project.id)}
          >
            ＋ 工程を追加
          </button>

          {ownMemos.length > 0 && (
            <div className="mt-3 border-t border-dashed border-[var(--border)] pt-2">
              <p className="text-xs font-semibold text-[var(--dim)]">
                進捗メモ
              </p>
              <ul className="divide-y divide-[var(--border)]">
                {ownMemos.map((m) => (
                  <MemoItem
                    key={m.id}
                    memo={m}
                    projects={allProjects}
                    phases={phases}
                    showWork={false}
                  />
                ))}
              </ul>
            </div>
          )}

          {(kids.length > 0 || showSubForm) && (
            <div className="mt-3 border-t border-dashed border-[var(--border)] pt-1">
              {kids.map((kid) => (
                <ProjectSection
                  key={kid.id}
                  project={kid}
                  allProjects={allProjects}
                  phases={phases}
                  memos={memos}
                  today={today}
                  defaultOpen={false}
                  onEditProject={onEditProject}
                  onPhaseTap={onPhaseTap}
                  onAddPhase={onAddPhase}
                />
              ))}
            </div>
          )}
          {!isSub &&
            (showSubForm ? (
              <SubProjectForm
                parent={project}
                onClose={() => setShowSubForm(false)}
              />
            ) : (
              <button
                type="button"
                className={`${btnGhost} mt-3`}
                onClick={() => setShowSubForm(true)}
              >
                ＋ 小項目を追加
              </button>
            ))}
        </div>
      )}
    </section>
  );
}

function WorksView({
  projects,
  phases,
  memos,
  today,
  filter,
  onFilterChange,
  onHelp,
  focusProjectId,
  onEditProject,
  onPhaseTap,
  onAddPhase,
}: {
  projects: Project[];
  phases: Phase[];
  memos: Memo[];
  today: number;
  filter: OwnerFilter;
  onFilterChange: (f: OwnerFilter) => void;
  onHelp: () => void;
  focusProjectId: number | null;
  onEditProject: (p: Project) => void;
  onPhaseTap: (ph: Phase) => void;
  onAddPhase: (projectId: number) => void;
}) {
  // When arriving from the Gantt bar tap, scroll the chosen project into view.
  useEffect(() => {
    if (focusProjectId == null) return;
    const el = document.getElementById(`project-detail-${focusProjectId}`);
    if (el) el.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [focusProjectId]);

  const queryClient = useQueryClient();
  const topLevel = projects.filter((p) => p.parentId == null);
  const visible = topLevel.filter(
    (p) => filter === "all" || p.owner === filter,
  );

  const [showForm, setShowForm] = useState(topLevel.length === 0);
  const [showDetail, setShowDetail] = useState(false);
  const [title, setTitle] = useState("");
  const [titleError, setTitleError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [kind, setKind] = useState<Kind>("manga");
  const [owner, setOwner] = useState<Owner>("joint");
  const [startDate, setStartDate] = useState(fmtD(todayT()));
  const [deadline, setDeadline] = useState(fmtD(todayT() + 60 * DAY));
  const [noDeadline, setNoDeadline] = useState(false);
  const [deadlineError, setDeadlineError] = useState("");
  const [template, setTemplate] = useState<TemplateKey>("manga");
  const [assignDates, setAssignDates] = useState(false);
  const [venue, setVenue] = useState("");
  const [note, setNote] = useState("");

  const create = useMutation({
    mutationFn: async () =>
      await api.createProject({
        title: title.trim(),
        kind,
        owner,
        startDate,
        deadline: noDeadline
          ? null
          : deadline >= startDate
            ? deadline
            : startDate,
        venue: venue.trim(),
        note: note.trim(),
        parentId: null,
        phases:
          assignDates && !noDeadline
            ? splitRange(startDate, deadline, TEMPLATES[template].phases, owner)
            : namesOnly(TEMPLATES[template].phases, owner),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      setTitle("");
      setVenue("");
      setNote("");
      setSaveError("");
      setShowForm(false);
    },
    onError: (e) => setSaveError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setTitleError("作品名を入力してください");
      return;
    }
    setTitleError("");
    if (!noDeadline && !deadline) {
      setDeadlineError("締切を入力してください");
      return;
    }
    setDeadlineError("");
    create.mutate();
  };

  return (
    <div>
      <FilterBar filter={filter} onChange={onFilterChange} onHelp={onHelp} />

      {showForm ? (
        <form noValidate
          onSubmit={submit}
          className="mb-5 space-y-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4"
        >
          <h2 className="text-base font-semibold text-[var(--text)]">
            作品を追加
          </h2>
          <Field label="作品名">
            <input
              {...FIELDS.createProject.title}
              aria-label="作品名"
              className={inputCls}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (e.target.value.trim()) setTitleError("");
              }}
              placeholder="作品の題名"
            />
          </Field>
          {titleError && (
            <p className="text-sm text-[var(--danger)]">{titleError}</p>
          )}
          <Field label="締切">
            <input
              aria-label="締切"
              type="date"
              className={`${inputCls} num`}
              value={noDeadline ? "" : deadline}
              onChange={(e) => {
                setDeadline(e.target.value);
                if (e.target.value) setDeadlineError("");
              }}
              disabled={noDeadline}
              required={!noDeadline}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm text-[var(--text)]">
            <input
              type="checkbox"
              aria-label="締切なし"
              checked={noDeadline}
              onChange={(e) => {
                const v = e.target.checked;
                setNoDeadline(v);
                if (v) {
                  setDeadline("");
                  setDeadlineError("");
                }
              }}
              className="h-4 w-4"
            />
            締切なし
          </label>
          {deadlineError && (
            <p className="text-sm text-[var(--danger)]">{deadlineError}</p>
          )}
          <button
            type="button"
            className="flex items-center gap-2 text-sm text-[var(--dim)]"
            aria-expanded={showDetail}
            onClick={() => setShowDetail((v) => !v)}
          >
            <span aria-hidden="true">{showDetail ? "▼" : "▶"}</span>
            詳細（開始日・種別・テンプレ・応募先・メモ）
          </button>
          {showDetail && (
            <div className="space-y-4">
              <Field label="開始日">
                <input
                  aria-label="開始日"
                  type="date"
                  className={`${inputCls} num`}
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  required
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="種別">
                  <select
                    aria-label="種別"
                    className={inputCls}
                    value={kind}
                    onChange={(e) => {
                      const k = e.target.value as Kind;
                      setKind(k);
                      if (k === "manga") setTemplate("manga");
                      if (k === "novel") setTemplate("novel");
                      if (k === "game" || k === "other") setTemplate("none");
                    }}
                  >
                    <option value="manga">漫画</option>
                    <option value="novel">小説</option>
                    <option value="game">ゲーム</option>
                    <option value="other">その他</option>
                  </select>
                </Field>
                <Field label="担当">
                  <select
                    aria-label="担当"
                    className={inputCls}
                    value={owner}
                    onChange={(e) => setOwner(e.target.value as Owner)}
                  >
                    <option value="izumi">鰐崎</option>
                    <option value="oshida">NaOH</option>
                    <option value="joint">ふたり</option>
                  </select>
                </Field>
              </div>
              <Field label="工程テンプレ">
                <select
                  aria-label="工程テンプレ"
                  className={inputCls}
                  value={template}
                  onChange={(e) => setTemplate(e.target.value as TemplateKey)}
                >
                  {(Object.keys(TEMPLATES) as TemplateKey[]).map((k) => (
                    <option key={k} value={k}>
                      {TEMPLATES[k].label}
                    </option>
                  ))}
                </select>
              </Field>
              {TEMPLATES[template].phases.length > 0 && (
                <label className="flex items-center gap-2 text-sm text-[var(--text)]">
                  <input
                    type="checkbox"
                    aria-label="工程に日付も割り当てる"
                    checked={assignDates}
                    onChange={(e) => setAssignDates(e.target.checked)}
                    className="h-4 w-4"
                  />
                  工程に日付も割り当てる
                </label>
              )}
              <Field label="応募先（任意）">
                <input
                  aria-label="応募先"
                  className={inputCls}
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  placeholder="例: ○○賞"
                />
              </Field>
              <Field label="メモ">
                <textarea
                  aria-label="メモ"
                  className={inputCls}
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="応募条件など"
                />
              </Field>
            </div>
          )}
          {!noDeadline && deadline && deadline < startDate && (
            <p className="text-sm text-[var(--warn)]">
              注意: 締切が開始日より前です。保存時に開始日にそろえます。
            </p>
          )}
          {saveError && (
            <p className="text-sm text-[var(--danger)]">{saveError}</p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              className={btnPrimary}
              disabled={create.isPending}
            >
              追加する
            </button>
            {topLevel.length > 0 && (
              <button
                type="button"
                className={btnGhost}
                onClick={() => setShowForm(false)}
              >
                閉じる
              </button>
            )}
          </div>
        </form>
      ) : (
        <button
          type="button"
          className={`${btnPrimary} mb-5`}
          onClick={() => setShowForm(true)}
        >
          ＋ 作品を追加
        </button>
      )}

      {visible.length === 0 && topLevel.length > 0 && (
        <p className="text-sm text-[var(--dim)]">この担当の作品はありません。</p>
      )}
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        {visible.map((project) => (
          <ProjectSection
            key={project.id}
            project={project}
            allProjects={projects}
            phases={phases}
            memos={memos}
            today={today}
            defaultOpen={focusProjectId === project.id}
            onEditProject={onEditProject}
            onPhaseTap={onPhaseTap}
            onAddPhase={onAddPhase}
          />
        ))}
      </div>
    </div>
  );
}

/* ---------- Ideas view (アイデア置き場) ---------- */

type IdeaStatus = Idea["status"];
type IdeaPoint = Idea["points"][number];
type IdeaLink = Idea["links"][number];
type IdeaLinkTargetType = IdeaLink["targetType"];
type IdeaSort = "updatedDesc" | "updatedAsc" | "title";

const IDEA_STATUS_LABEL: Record<IdeaStatus, string> = {
  considering: "検討中",
  on_hold: "保留",
  decided: "決まった",
};
const IDEA_STATUS_ORDER: IdeaStatus[] = ["considering", "on_hold", "decided"];
/** 状態チップの色（承認済みモックの指定色）。 */
const IDEA_STATUS_CHIP: Record<
  IdeaStatus,
  { background: string; border: string; color: string }
> = {
  considering: { background: "#fff4d6", border: "#d9b84a", color: "#6b5510" },
  on_hold: { background: "#eceff3", border: "#aab3bd", color: "#45505c" },
  decided: { background: "#dff2e3", border: "#6db381", color: "#1e5c33" },
};
const IDEA_GREEN = "#2f6f4e";
/** テーマの固定候補。アプリ側に固定で持ち、画面から追加・編集する入口は
 *  作らない（候補の追加は別の編集指示があったときだけ行う）。 */
const IDEA_THEME_OPTIONS = ["ツールの仕組み"];
/** タグの固定候補。アプリ側に固定で持ち、画面から追加・編集する入口は
 *  作らない（候補の追加は別の編集指示があったときだけ行う）。 */
const IDEA_TAG_OPTIONS = ["私のみの話"];

/** タグのチップ並び。関連付けのチップとは別系統の色で、「タグ」の
 *  小見出しを添えて出す。一覧の行と詳細の両方で使う。 */
function IdeaTagChips({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className="text-[11px] font-semibold text-[var(--dim)]">タグ</span>
      {tags.map((t) => (
        <span
          key={t}
          className="inline-flex items-center rounded-full border px-1.5 py-0.5 text-[11px] font-semibold"
          style={{
            backgroundColor: "#fdf3e3",
            borderColor: "#d9a94e",
            color: "#7a5410",
          }}
        >
          {t}
        </span>
      ))}
    </span>
  );
}
const btnGreen =
  "rounded-[var(--radius)] bg-[#2f6f4e] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd} ${hh}:${mi}`;
}

/** 状態チップの場所でそのまま3値から選べるプルダウン。 */
function IdeaStatusSelect({
  value,
  onChange,
  ariaLabel,
}: {
  value: IdeaStatus;
  onChange: (s: IdeaStatus) => void;
  ariaLabel: string;
}) {
  const s = IDEA_STATUS_CHIP[value];
  return (
    <select
      aria-label={ariaLabel}
      value={value}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value as IdeaStatus)}
      className="cursor-pointer rounded-full border px-2 text-xs font-semibold"
      style={{
        backgroundColor: s.background,
        borderColor: s.border,
        color: s.color,
        minHeight: 26,
      }}
    >
      {IDEA_STATUS_ORDER.map((st) => (
        <option key={st} value={st}>
          {IDEA_STATUS_LABEL[st]}
        </option>
      ))}
    </select>
  );
}

function useUpdateIdea() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (idea: Idea) =>
      await api.updateIdea({
        id: idea.id,
        title: idea.title,
        kind: idea.kind,
        owner: idea.owner,
        memo: idea.memo,
        theme: idea.theme,
        status: idea.status,
        tags: idea.tags,
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["state"] }),
  });
}

function IdeaFormModal({
  idea,
  onClose,
}: {
  idea: Idea | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(idea?.title ?? "");
  const [titleError, setTitleError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [kind, setKind] = useState<IdeaKind>(idea?.kind ?? "other");
  const [owner, setOwner] = useState<Owner>(idea?.owner ?? "joint");
  const [theme, setTheme] = useState(idea?.theme ?? "");
  const [status, setStatus] = useState<IdeaStatus>(idea?.status ?? "considering");
  const [tags, setTags] = useState<string[]>(idea?.tags ?? []);
  const [memo, setMemo] = useState(idea?.memo ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Theme choices: テーマなし + the fixed candidates. A stored theme
  // outside the candidates stays selectable so its value is not lost.
  const themeOptions = [
    ...IDEA_THEME_OPTIONS,
    ...(theme && !IDEA_THEME_OPTIONS.includes(theme) ? [theme] : []),
  ];
  // Tag choices: the fixed candidates, plus any stored tag outside
  // them (shown so it can be removed, never silently kept hidden).
  const tagOptions = [
    ...IDEA_TAG_OPTIONS,
    ...tags.filter((t) => !IDEA_TAG_OPTIONS.includes(t)),
  ];
  const toggleTag = (tag: string) =>
    setTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["state"] });
  const save = useMutation({
    mutationFn: async () => {
      if (idea) {
        return await api.updateIdea({
          id: idea.id,
          title: title.trim(),
          kind,
          owner,
          memo: memo.trim(),
          theme,
          status,
          tags,
        });
      }
      return await api.addIdea({
        title: title.trim(),
        kind,
        owner,
        memo: memo.trim(),
        theme,
        status,
        tags,
      });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setSaveError(e.message),
  });
  const del = useMutation({
    mutationFn: async () => {
      if (!idea) throw new Error("no idea");
      return await api.deleteIdea({ id: idea.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setSaveError(e.message),
  });

  return (
    <Modal title={idea ? "アイデアを編集" : "アイデアを追加"} onClose={onClose}>
      <form noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setTitleError("題名を入力してください");
            return;
          }
          setTitleError("");
          save.mutate();
        }}
        className="space-y-4"
      >
        <Field label="題名・アイデア">
          {idea ? (
            <input
              {...FIELDS.updateIdea.title}
              aria-label="題名・アイデア"
              className={inputCls}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (e.target.value.trim()) setTitleError("");
              }}
            />
          ) : (
            <input
              {...FIELDS.addIdea.title}
              aria-label="題名・アイデア"
              className={inputCls}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (e.target.value.trim()) setTitleError("");
              }}
            />
          )}
        </Field>
        {titleError && (
          <p className="text-sm text-[var(--danger)]">{titleError}</p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="種類">
            <select
              aria-label="種類"
              className={inputCls}
              value={kind}
              onChange={(e) => setKind(e.target.value as IdeaKind)}
            >
              <option value="manga">漫画</option>
              <option value="novel">小説</option>
              <option value="game">ゲーム</option>
              <option value="other">その他</option>
            </select>
          </Field>
          <Field label="担当">
            <select
              aria-label="担当"
              className={inputCls}
              value={owner}
              onChange={(e) => setOwner(e.target.value as Owner)}
            >
              <option value="izumi">鰐崎</option>
              <option value="oshida">NaOH</option>
              <option value="joint">ふたり</option>
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="テーマ">
            <select
              aria-label="テーマ"
              className={inputCls}
              value={theme}
              onChange={(e) => setTheme(e.target.value)}
            >
              <option value="">テーマなし</option>
              {themeOptions.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </Field>
          <Field label="状態">
            <select
              aria-label="状態"
              className={inputCls}
              value={status}
              onChange={(e) => setStatus(e.target.value as IdeaStatus)}
            >
              {IDEA_STATUS_ORDER.map((st) => (
                <option key={st} value={st}>
                  {IDEA_STATUS_LABEL[st]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="タグ（候補から付け外し）">
          <div className="flex flex-wrap gap-2">
            {tagOptions.map((t) => (
              <label
                key={t}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm"
                style={{
                  backgroundColor: tags.includes(t) ? "#fdf3e3" : "var(--surface)",
                  borderColor: tags.includes(t) ? "#d9a94e" : "var(--border)",
                  color: "var(--text)",
                }}
              >
                <input
                  type="checkbox"
                  aria-label={`タグ「${t}」`}
                  checked={tags.includes(t)}
                  onChange={() => toggleTag(t)}
                />
                {t}
              </label>
            ))}
          </div>
        </Field>
        <Field label="メモ">
          {idea ? (
            <textarea
              {...FIELDS.updateIdea.memo}
              aria-label="メモ"
              className={inputCls}
              rows={3}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
            />
          ) : (
            <textarea
              {...FIELDS.addIdea.memo}
              aria-label="メモ"
              className={inputCls}
              rows={3}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
            />
          )}
        </Field>
        {saveError && (
          <p className="text-sm text-[var(--danger)]">{saveError}</p>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            キャンセル
          </button>
          {idea &&
            (confirmDelete ? (
              <button
                type="button"
                className={`${btnDanger} ml-auto`}
                disabled={del.isPending}
                onClick={() => del.mutate()}
              >
                本当に削除する
              </button>
            ) : (
              <button
                type="button"
                className={`${btnDanger} ml-auto`}
                onClick={() => setConfirmDelete(true)}
              >
                削除
              </button>
            ))}
        </div>
      </form>
    </Modal>
  );
}

function IdeaPointModal({
  ideaId,
  point,
  onClose,
}: {
  ideaId: number;
  point: IdeaPoint | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(point?.title ?? "");
  const [status, setStatus] = useState(point?.status ?? "");
  const [body, setBody] = useState(point?.body ?? "");
  const [error, setError] = useState("");
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["state"] });
  const save = useMutation({
    mutationFn: async () => {
      if (point) {
        return await api.updateIdeaPoint({
          id: point.id,
          title: title.trim(),
          status: status.trim(),
          body: body.trim(),
        });
      }
      return await api.addIdeaPoint({
        ideaId,
        title: title.trim(),
        status: status.trim(),
        body: body.trim(),
      });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e.message),
  });
  const del = useMutation({
    mutationFn: async () => {
      if (!point) throw new Error("no point");
      return await api.deleteIdeaPoint({ id: point.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e.message),
  });
  return (
    <Modal title={point ? "点を編集" : "点を足す"} onClose={onClose}>
      <form noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setError("点の題名を入力してください");
            return;
          }
          setError("");
          save.mutate();
        }}
        className="space-y-3"
      >
        <Field label="題名">
          {point ? (
            <input
              {...FIELDS.updateIdeaPoint.title}
              aria-label="点の題名"
              className={inputCls}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (e.target.value.trim()) setError("");
              }}
            />
          ) : (
            <input
              {...FIELDS.addIdeaPoint.title}
              aria-label="点の題名"
              className={inputCls}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (e.target.value.trim()) setError("");
              }}
            />
          )}
        </Field>
        <Field label="状態（未決定／進行中／✅ 決定済み など）">
          {point ? (
            <input
              {...FIELDS.updateIdeaPoint.status}
              aria-label="点の状態"
              className={inputCls}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            />
          ) : (
            <input
              {...FIELDS.addIdeaPoint.status}
              aria-label="点の状態"
              className={inputCls}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            />
          )}
        </Field>
        <Field label="本文">
          {point ? (
            <textarea
              {...FIELDS.updateIdeaPoint.body}
              aria-label="点の本文"
              className={inputCls}
              rows={6}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          ) : (
            <textarea
              {...FIELDS.addIdeaPoint.body}
              aria-label="点の本文"
              className={inputCls}
              rows={6}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          )}
        </Field>
        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            キャンセル
          </button>
          {point && (
            <button
              type="button"
              className={`${btnDanger} ml-auto`}
              disabled={del.isPending}
              onClick={() => del.mutate()}
            >
              削除
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

function IdeaNoteModal({
  ideaId,
  onClose,
}: {
  ideaId: number;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: async () =>
      await api.addIdeaNote({ ideaId, text: text.trim() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      onClose();
    },
    onError: (e) => setError(e.message),
  });
  return (
    <Modal title="追記を書く" onClose={onClose}>
      <form noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) {
            setError("追記の内容を入力してください");
            return;
          }
          setError("");
          save.mutate();
        }}
        className="space-y-3"
      >
        <Field label="追記（日時が付いて、古い順に積み重なります）">
          <textarea
            {...FIELDS.addIdeaNote.text}
            aria-label="追記の内容"
            className={inputCls}
            rows={5}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (e.target.value.trim()) setError("");
            }}
          />
        </Field>
        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            追記する
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            キャンセル
          </button>
        </div>
      </form>
    </Modal>
  );
}

function IdeaLinkModal({
  idea,
  ideas,
  tasks,
  projects,
  onClose,
}: {
  idea: Idea;
  ideas: Idea[];
  tasks: HomeTask[];
  projects: Project[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [targetType, setTargetType] = useState<IdeaLinkTargetType>("idea");
  const [targetId, setTargetId] = useState<number | null>(null);
  const [error, setError] = useState("");

  const linked = (type: IdeaLinkTargetType, id: number) =>
    idea.links.some((l) => l.targetType === type && l.targetId === id);
  const options: { id: number; title: string }[] =
    targetType === "idea"
      ? ideas
          .filter((i) => i.id !== idea.id && !linked("idea", i.id))
          .map((i) => ({ id: i.id, title: i.title }))
      : targetType === "task"
        ? tasks
            .filter((t) => !linked("task", t.id))
            .map((t) => ({ id: t.id, title: t.title }))
        : projects
            .filter((p) => !linked("project", p.id))
            .map((p) => ({ id: p.id, title: p.title }));
  const effectiveTargetId =
    targetId != null && options.some((o) => o.id === targetId)
      ? targetId
      : (options[0]?.id ?? null);

  const save = useMutation({
    mutationFn: async () => {
      if (effectiveTargetId == null) {
        throw new Error("関連付けできる対象がありません");
      }
      return await api.addIdeaLink({
        ideaId: idea.id,
        targetType,
        targetId: effectiveTargetId,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  return (
    <Modal title="関連付けを追加" onClose={onClose}>
      <form noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setError("");
          save.mutate();
        }}
        className="space-y-3"
      >
        <Field label="対象の種類">
          <select
            aria-label="対象の種類"
            className={inputCls}
            value={targetType}
            onChange={(e) => {
              setTargetType(e.target.value as IdeaLinkTargetType);
              setTargetId(null);
            }}
          >
            <option value="idea">アイデア</option>
            <option value="task">タスク</option>
            <option value="project">作品</option>
          </select>
        </Field>
        <Field label="対象">
          {options.length === 0 ? (
            <p className="text-sm text-[var(--dim)]">
              関連付けできる対象がありません。
            </p>
          ) : (
            <select
              aria-label="関連付けの対象"
              className={inputCls}
              value={effectiveTargetId ?? ""}
              onChange={(e) => setTargetId(Number(e.target.value))}
            >
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
            </select>
          )}
        </Field>
        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
        <div className="flex items-center gap-2 pt-1">
          <button
            type="submit"
            className={btnPrimary}
            disabled={save.isPending || options.length === 0}
          >
            追加
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            キャンセル
          </button>
        </div>
      </form>
    </Modal>
  );
}

function IdeaSectionHeading({ children }: { children: ReactNode }) {
  return (
    <h3
      className="text-base font-bold text-[var(--text)]"
      style={{ borderLeft: `4px solid ${IDEA_GREEN}`, paddingLeft: 8 }}
    >
      {children}
    </h3>
  );
}

function ideaLinkLabel(
  link: IdeaLink,
  ideas: Idea[],
  tasks: HomeTask[],
  projects: Project[],
): string {
  if (link.targetType === "idea") {
    const t = ideas.find((i) => i.id === link.targetId);
    return `アイデア：${t ? t.title : "（対象が見つかりません）"}`;
  }
  if (link.targetType === "task") {
    const t = tasks.find((t) => t.id === link.targetId);
    return `タスク：${t ? t.title : "（対象が見つかりません）"}`;
  }
  const p = projects.find((p) => p.id === link.targetId);
  return `作品：${p ? p.title : "（対象が見つかりません）"}`;
}

/** One idea's detail body: chips, memo, points, notes （追記）, links,
 *  and the action buttons. Used by the desktop right pane (with the
 *  big title) and by the expanded block in the phone list. */
function IdeaDetail({
  idea,
  ideas,
  tasks,
  projects,
  showTitle,
  onStatusChange,
  onConvertToProject,
}: {
  idea: Idea;
  ideas: Idea[];
  tasks: HomeTask[];
  projects: Project[];
  showTitle: boolean;
  onStatusChange: (idea: Idea, status: IdeaStatus) => void;
  onConvertToProject: (idea: Idea) => void;
}) {
  const queryClient = useQueryClient();
  const [editingIdea, setEditingIdea] = useState(false);
  const [editingPoint, setEditingPoint] = useState<{
    point: IdeaPoint | null;
  } | null>(null);
  const [addingNote, setAddingNote] = useState(false);
  const [addingLink, setAddingLink] = useState(false);
  const [confirmTask, setConfirmTask] = useState(false);
  const [actionError, setActionError] = useState("");

  const convertTask = useMutation({
    mutationFn: async () => await api.convertIdeaToTask({ ideaId: idea.id }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setActionError(e.message),
  });
  const deleteLink = useMutation({
    mutationFn: async (linkId: number) =>
      await api.deleteIdeaLink({ id: linkId }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["state"] }),
    onError: (e) => setActionError(e.message),
  });

  return (
    <div>
      {showTitle && (
        <h2 className="text-2xl font-bold leading-snug text-[var(--text)]">
          {idea.title}
        </h2>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <IdeaStatusSelect
          value={idea.status}
          ariaLabel={`${idea.title}の状態`}
          onChange={(s) => onStatusChange(idea, s)}
        />
        <span className="inline-flex items-center rounded-full border border-[var(--border)] px-2 py-0.5 text-xs font-semibold text-[var(--dim)]">
          {IDEA_KIND_LABEL[idea.kind]}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-2 py-0.5 text-xs font-semibold text-[var(--dim)]">
          <OwnerDot owner={idea.owner} size={10} />
          {OWNER_LABEL[idea.owner]}
        </span>
        <span className="ml-auto text-xs text-[var(--dim)]">
          更新：{fmtDateTime(idea.updatedAt)}
        </span>
        <button
          type="button"
          className={btnGhost}
          onClick={() => setEditingIdea(true)}
        >
          編集
        </button>
      </div>
      {idea.tags.length > 0 && (
        <div className="mt-2">
          <IdeaTagChips tags={idea.tags} />
        </div>
      )}

      <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
        {idea.memo ? (
          <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--text)]">
            {idea.memo}
          </p>
        ) : (
          <p className="text-sm text-[var(--dim)]">メモはありません。</p>
        )}
      </div>

      <section aria-label="論点ごとの点" className="mt-5">
        <IdeaSectionHeading>論点ごとの点</IdeaSectionHeading>
        {idea.points.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">
            点はまだありません。
          </p>
        ) : (
          <div className="mt-2 space-y-2">
            {idea.points.map((pt) => (
              <div
                key={pt.id}
                className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
              >
                <div className="flex items-start gap-2">
                  <p className="min-w-0 flex-1 text-base font-bold text-[var(--text)]">
                    {pt.title}
                    {pt.status && (
                      <span
                        className="ml-2 inline-block rounded-full border px-1.5 py-px align-middle text-[11px] font-semibold"
                        style={{
                          color: pointStatusColor(pt.status),
                          borderColor: pointStatusColor(pt.status),
                        }}
                      >
                        {pt.status}
                      </span>
                    )}
                  </p>
                  <button
                    type="button"
                    className={`${btnGhost} shrink-0`}
                    aria-label={`点「${pt.title}」を編集`}
                    onClick={() => setEditingPoint({ point: pt })}
                  >
                    編集
                  </button>
                </div>
                {pt.body && (
                  <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-[var(--text)]">
                    {pt.body}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-label="追記" className="mt-5">
        <IdeaSectionHeading>追記</IdeaSectionHeading>
        {idea.notes.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">
            追記はまだありません。
          </p>
        ) : (
          <div className="mt-2 space-y-2.5">
            {idea.notes.map((n) => (
              <div
                key={n.id}
                className="pl-3"
                style={{ borderLeft: `3px solid ${IDEA_GREEN}` }}
              >
                <p className="num text-xs text-[var(--dim)]">
                  {fmtDateTime(n.createdAt)}
                </p>
                <p className="mt-0.5 whitespace-pre-line text-sm leading-relaxed text-[var(--text)]">
                  {n.text}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-label="関連付け" className="mt-5">
        <div className="flex items-center gap-2">
          <IdeaSectionHeading>関連付け</IdeaSectionHeading>
          <button
            type="button"
            className={`${btnGhost} ml-auto`}
            onClick={() => setAddingLink(true)}
          >
            関連付けを追加
          </button>
        </div>
        {idea.links.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">
            関連付けはまだありません。
          </p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {idea.links.map((l) => (
              <span
                key={l.id}
                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold"
                style={{
                  backgroundColor: "#eef5ff",
                  borderColor: "#9db9e8",
                  color: "#2456a6",
                }}
              >
                {ideaLinkLabel(l, ideas, tasks, projects)}
                <button
                  type="button"
                  aria-label={`関連付け「${ideaLinkLabel(l, ideas, tasks, projects)}」を削除`}
                  className="px-0.5 leading-none"
                  style={{ color: "#2456a6", minHeight: 20 }}
                  disabled={deleteLink.isPending}
                  onClick={() => deleteLink.mutate(l.id)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {actionError && (
        <p className="mt-3 text-sm text-[var(--danger)]">{actionError}</p>
      )}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        {confirmTask ? (
          <>
            <span className="text-sm text-[var(--text)]">
              「泉さんが決めること」にタスクを1件作り、このアイデアを消します。
            </span>
            <button
              type="button"
              className={btnGreen}
              disabled={convertTask.isPending}
              onClick={() => convertTask.mutate()}
            >
              タスクにする
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={() => setConfirmTask(false)}
            >
              やめる
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={btnGreen}
              onClick={() => {
                setActionError("");
                setConfirmTask(true);
              }}
            >
              タスクにする
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={() => onConvertToProject(idea)}
            >
              作品にする
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={() => setAddingNote(true)}
            >
              追記を書く
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={() => setEditingPoint({ point: null })}
            >
              点を足す
            </button>
          </>
        )}
      </div>

      {editingIdea && (
        <IdeaFormModal idea={idea} onClose={() => setEditingIdea(false)} />
      )}
      {editingPoint && (
        <IdeaPointModal
          ideaId={idea.id}
          point={editingPoint.point}
          onClose={() => setEditingPoint(null)}
        />
      )}
      {addingNote && (
        <IdeaNoteModal ideaId={idea.id} onClose={() => setAddingNote(false)} />
      )}
      {addingLink && (
        <IdeaLinkModal
          idea={idea}
          ideas={ideas}
          tasks={tasks}
          projects={projects}
          onClose={() => setAddingLink(false)}
        />
      )}
    </div>
  );
}
function ConvertIdeaModal({
  idea,
  onClose,
  onConverted,
}: {
  idea: Idea;
  onClose: () => void;
  onConverted: () => void;
}) {
  const queryClient = useQueryClient();
  const defaultKind: Kind =
    idea.kind === "manga"
      ? "manga"
      : idea.kind === "novel"
        ? "novel"
        : idea.kind === "game"
          ? "game"
          : "other";
  const [title, setTitle] = useState(idea.title);
  const [titleError, setTitleError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [kind, setKind] = useState<Kind>(defaultKind);
  const [owner, setOwner] = useState<Owner>(idea.owner);
  const [startDate, setStartDate] = useState(fmtD(todayT()));
  const [deadline, setDeadline] = useState(fmtD(todayT() + 60 * DAY));
  const [noDeadline, setNoDeadline] = useState(false);
  const [deadlineError, setDeadlineError] = useState("");
  const [venue, setVenue] = useState("");
  const [template, setTemplate] = useState<TemplateKey>(
    defaultKind === "manga" ? "manga" : defaultKind === "novel" ? "novel" : "none",
  );
  const [assignDates, setAssignDates] = useState(false);
  const [note, setNote] = useState(idea.memo);

  const convert = useMutation({
    mutationFn: async () =>
      await api.convertIdea({
        ideaId: idea.id,
        title: title.trim(),
        kind,
        owner,
        startDate,
        deadline: noDeadline
          ? null
          : deadline >= startDate
            ? deadline
            : startDate,
        venue: venue.trim(),
        note: note.trim(),
        phases:
          assignDates && !noDeadline
            ? splitRange(startDate, deadline, TEMPLATES[template].phases, owner)
            : namesOnly(TEMPLATES[template].phases, owner),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      onConverted();
    },
    onError: (e) => setSaveError(e.message),
  });

  return (
    <Modal title="作品にする" onClose={onClose}>
      <form noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setTitleError("作品名を入力してください");
            return;
          }
          setTitleError("");
          if (!noDeadline && !deadline) {
            setDeadlineError("締切を入力してください");
            return;
          }
          setDeadlineError("");
          convert.mutate();
        }}
        className="space-y-4"
      >
        <Field label="作品名">
          <input
            {...FIELDS.convertIdea.title}
            aria-label="作品名"
            className={inputCls}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (e.target.value.trim()) setTitleError("");
            }}
          />
        </Field>
        {titleError && (
          <p className="text-sm text-[var(--danger)]">{titleError}</p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="種別">
            <select
              aria-label="種別"
              className={inputCls}
              value={kind}
              onChange={(e) => {
                const k = e.target.value as Kind;
                setKind(k);
                if (k === "manga") setTemplate("manga");
                if (k === "novel") setTemplate("novel");
                if (k === "game" || k === "other") setTemplate("none");
              }}
            >
              <option value="manga">漫画</option>
              <option value="novel">小説</option>
              <option value="game">ゲーム</option>
              <option value="other">その他</option>
            </select>
          </Field>
          <Field label="担当">
            <select
              aria-label="担当"
              className={inputCls}
              value={owner}
              onChange={(e) => setOwner(e.target.value as Owner)}
            >
              <option value="izumi">鰐崎</option>
              <option value="oshida">NaOH</option>
              <option value="joint">ふたり</option>
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="開始日">
            <input
              aria-label="開始日"
              type="date"
              className={`${inputCls} num`}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
          </Field>
          <Field label="締切">
            <input
              aria-label="締切"
              type="date"
              className={`${inputCls} num`}
              value={noDeadline ? "" : deadline}
              onChange={(e) => {
                setDeadline(e.target.value);
                if (e.target.value) setDeadlineError("");
              }}
              disabled={noDeadline}
              required={!noDeadline}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-[var(--text)]">
          <input
            type="checkbox"
            aria-label="締切なし"
            checked={noDeadline}
            onChange={(e) => {
              const v = e.target.checked;
              setNoDeadline(v);
              if (v) {
                setDeadline("");
                setDeadlineError("");
              }
            }}
            className="h-4 w-4"
          />
          締切なし
        </label>
        {deadlineError && (
          <p className="text-sm text-[var(--danger)]">{deadlineError}</p>
        )}
        <Field label="応募先（任意）">
          <input
            aria-label="応募先"
            className={inputCls}
            value={venue}
            onChange={(e) => setVenue(e.target.value)}
            placeholder="例: ○○賞"
          />
        </Field>
        <Field label="工程テンプレ">
          <select
            aria-label="工程テンプレ"
            className={inputCls}
            value={template}
            onChange={(e) => setTemplate(e.target.value as TemplateKey)}
          >
            {(Object.keys(TEMPLATES) as TemplateKey[]).map((k) => (
              <option key={k} value={k}>
                {TEMPLATES[k].label}
              </option>
            ))}
          </select>
        </Field>
        {TEMPLATES[template].phases.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-[var(--text)]">
            <input
              type="checkbox"
              aria-label="工程に日付も割り当てる"
              checked={assignDates}
              onChange={(e) => setAssignDates(e.target.checked)}
              className="h-4 w-4"
            />
            工程に日付も割り当てる
          </label>
        )}
        <Field label="メモ">
          <textarea
            aria-label="メモ"
            className={inputCls}
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="応募条件など"
          />
        </Field>
        {saveError && (
          <p className="text-sm text-[var(--danger)]">{saveError}</p>
        )}
        <div className="flex gap-2 pt-1">
          <button
            type="submit"
            className={btnPrimary}
            disabled={convert.isPending}
          >
            作品にする
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            キャンセル
          </button>
        </div>
      </form>
    </Modal>
  );
}

function IdeasView({
  ideas,
  tasks,
  projects,
  filter,
  onFilterChange,
  onHelp,
  onConvertToProject,
}: {
  ideas: Idea[];
  tasks: HomeTask[];
  projects: Project[];
  filter: OwnerFilter;
  onFilterChange: (f: OwnerFilter) => void;
  onHelp: () => void;
  onConvertToProject: (idea: Idea) => void;
}) {
  const updateIdea = useUpdateIdea();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<IdeaSort>("updatedDesc");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [collapsedThemes, setCollapsedThemes] = useState<string[]>([]);
  const [addingIdea, setAddingIdea] = useState(false);

  const onStatusChange = (idea: Idea, status: IdeaStatus) => {
    if (status !== idea.status) updateIdea.mutate({ ...idea, status });
  };

  const q = query.trim().toLowerCase();
  const visible = ideas
    .filter((i) => filter === "all" || i.owner === filter)
    .filter(
      (i) =>
        !q ||
        i.title.toLowerCase().includes(q) ||
        i.memo.toLowerCase().includes(q) ||
        i.points.some(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            p.body.toLowerCase().includes(q),
        ),
    )
    .sort((a, b) => {
      if (sort === "title") return a.title.localeCompare(b.title, "ja");
      const diff =
        new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
      return sort === "updatedDesc" ? -diff : diff;
    });

  // Theme groups in the order they first appear in the sorted list;
  // the テーマなし group always comes last.
  const groups: { theme: string; items: Idea[] }[] = [];
  for (const idea of visible) {
    if (!idea.theme) continue;
    const found = groups.find((g) => g.theme === idea.theme);
    if (found) found.items.push(idea);
    else groups.push({ theme: idea.theme, items: [idea] });
  }
  const noTheme = visible.filter((i) => !i.theme);
  if (noTheme.length > 0) groups.push({ theme: "", items: noTheme });

  const selected =
    visible.find((i) => i.id === selectedId) ?? visible[0] ?? null;

  const toggleTheme = (theme: string) =>
    setCollapsedThemes((prev) =>
      prev.includes(theme)
        ? prev.filter((t) => t !== theme)
        : [...prev, theme],
    );

  const countChips = (idea: Idea) => (
    <>
      {idea.points.length > 0 && (
        <span className="inline-flex items-center rounded-full border border-[var(--border)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--dim)]">
          点 {idea.points.length}
        </span>
      )}
      {idea.notes.length > 0 && (
        <span className="inline-flex items-center rounded-full border border-[var(--border)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--dim)]">
          追記 {idea.notes.length}
        </span>
      )}
    </>
  );

  const themeBand = (theme: string, count: number) => {
    const collapsed = collapsedThemes.includes(theme);
    return (
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-label={`テーマ「${theme || "テーマなし"}」を${collapsed ? "開く" : "畳む"}`}
        onClick={() => toggleTheme(theme)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-bold"
        style={{ backgroundColor: "#e8ecf1", color: "#26303c" }}
      >
        <span className="min-w-0 flex-1 truncate">{theme || "テーマなし"}</span>
        <span className="shrink-0 text-xs font-normal">{count}件</span>
        <span aria-hidden="true" className="shrink-0 text-xs">
          {collapsed ? "▶" : "▼"}
        </span>
      </button>
    );
  };

  return (
    <div>
      <FilterBar filter={filter} onChange={onFilterChange} onHelp={onHelp} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          type="search"
          aria-label="アイデアを検索"
          className={`${inputCls} min-w-[10rem] flex-1`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="題名・メモ・点の題名と本文で検索"
        />
        <select
          aria-label="並び替え"
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-sm text-[var(--text)]"
          value={sort}
          onChange={(e) => setSort(e.target.value as IdeaSort)}
        >
          <option value="updatedDesc">更新の新しい順</option>
          <option value="updatedAsc">更新の古い順</option>
          <option value="title">題名順</option>
        </select>
        <button
          type="button"
          className={`${btnGreen} shrink-0`}
          onClick={() => setAddingIdea(true)}
        >
          ＋ アイデアを追加
        </button>
      </div>

      {ideas.length === 0 ? (
        <p className="text-sm text-[var(--dim)]">まだアイデアはありません。</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-[var(--dim)]">
          条件に合うアイデアはありません。
        </p>
      ) : (
        <>
          {/* PC幅: 左にテーマ別の一覧、右に選択中のアイデアの詳細 */}
          <div className="hidden items-start gap-4 lg:flex">
            <div className="w-[30%] shrink-0 overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
              {groups.map((g) => (
                <div key={g.theme || "__none__"}>
                  {themeBand(g.theme, g.items.length)}
                  {!collapsedThemes.includes(g.theme) &&
                    g.items.map((idea) => {
                      const isSelected = selected?.id === idea.id;
                      return (
                        <div
                          key={idea.id}
                          className="border-t border-[var(--border)] py-2 pr-3 pl-5"
                          style={
                            isSelected
                              ? {
                                  backgroundColor: "#eef5ff",
                                  boxShadow: "inset 4px 0 0 #2456a6",
                                }
                              : undefined
                          }
                        >
                          <button
                            type="button"
                            className="block w-full text-left"
                            aria-label={`${idea.title}の詳細を表示`}
                            aria-current={isSelected ? "true" : undefined}
                            onClick={() => setSelectedId(idea.id)}
                          >
                            <span className="block text-base font-medium text-[var(--text)]">
                              {idea.title}
                            </span>
                          </button>
                          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <IdeaStatusSelect
                              value={idea.status}
                              ariaLabel={`${idea.title}の状態`}
                              onChange={(s) => onStatusChange(idea, s)}
                            />
                            {countChips(idea)}
                          </span>
                          {idea.tags.length > 0 && (
                            <span className="mt-1.5 block">
                              <IdeaTagChips tags={idea.tags} />
                            </span>
                          )}
                        </div>
                      );
                    })}
                </div>
              ))}
            </div>
            <div className="min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
              {selected ? (
                <IdeaDetail
                  key={selected.id}
                  idea={selected}
                  ideas={ideas}
                  tasks={tasks}
                  projects={projects}
                  showTitle
                  onStatusChange={onStatusChange}
                  onConvertToProject={onConvertToProject}
                />
              ) : (
                <p className="text-sm text-[var(--dim)]">
                  アイデアを選んでください。
                </p>
              )}
            </div>
          </div>

          {/* 狭い幅: テーマの帯の下にブロックが並び、開いたアイデアはその場で広がる */}
          <div className="lg:hidden">
            {groups.map((g) => (
              <div key={g.theme || "__none__"} className="mb-4">
                <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)]">
                  {themeBand(g.theme, g.items.length)}
                </div>
                {!collapsedThemes.includes(g.theme) && (
                  <div className="mt-2 space-y-2">
                    {g.items.map((idea) => {
                      const open = expandedId === idea.id;
                      return (
                        <div
                          key={idea.id}
                          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
                          style={
                            open
                              ? { boxShadow: "inset 4px 0 0 #2456a6" }
                              : undefined
                          }
                        >
                          <button
                            type="button"
                            className="block w-full text-left"
                            aria-label={`${idea.title}を${open ? "閉じる" : "開く"}`}
                            aria-expanded={open}
                            onClick={() =>
                              setExpandedId(open ? null : idea.id)
                            }
                          >
                            <span className="block text-base font-bold text-[var(--text)]">
                              {idea.title}
                            </span>
                          </button>
                          <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <IdeaStatusSelect
                              value={idea.status}
                              ariaLabel={`${idea.title}の状態`}
                              onChange={(s) => onStatusChange(idea, s)}
                            />
                            {countChips(idea)}
                          </span>
                          {idea.tags.length > 0 && (
                            <span className="mt-1.5 block">
                              <IdeaTagChips tags={idea.tags} />
                            </span>
                          )}
                          {open && (
                            <div className="mt-3 border-t border-[var(--border)] pt-3">
                              <IdeaDetail
                                key={idea.id}
                                idea={idea}
                                ideas={ideas}
                                tasks={tasks}
                                projects={projects}
                                showTitle={false}
                                onStatusChange={onStatusChange}
                                onConvertToProject={onConvertToProject}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {addingIdea && (
        <IdeaFormModal idea={null} onClose={() => setAddingIdea(false)} />
      )}
    </div>
  );
}
/* ---------- Day view (1日の予定) ---------- */

const DAY_LABEL_W = 168;
const DAY_PX_PER_HOUR = 48;
const DAY_CHART_W = 24 * DAY_PX_PER_HOUR;
const DAY_PX_PER_MIN = DAY_PX_PER_HOUR / 60;

type DayEventKind = DayEvent["kind"];
const DAY_EVENT_KIND_LABEL: Record<DayEventKind, string> = {
  range: "時間",
  point: "時刻だけ",
  all_day: "終日",
};

function DayEventModal({
  event,
  defaultDate,
  blocks,
  defaultBlockId,
  onClose,
}: {
  event: DayEvent | null;
  defaultDate: string;
  blocks: DayBlock[];
  defaultBlockId?: number | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const isNew = event == null;
  const [title, setTitle] = useState(event?.title ?? "");
  const [titleError, setTitleError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [date, setDate] = useState(event?.date ?? defaultDate);
  const [kind, setKind] = useState<DayEventKind>(
    event?.kind ?? (defaultBlockId != null ? "point" : "range"),
  );
  const [startTime, setStartTime] = useState(event?.startTime ?? "09:00");
  const [endTime, setEndTime] = useState(event?.endTime ?? "10:00");
  const [priority, setPriority] = useState(event?.priority ?? 0);
  const [carryOver, setCarryOver] = useState(event?.carryOver ?? false);
  // 区間: 「時刻だけ」の予定は、その日の区間の中の1件として入れられる。
  const [inBlock, setInBlock] = useState(
    event?.blockId != null || defaultBlockId != null,
  );
  const [blockId, setBlockId] = useState<number | null>(
    event?.blockId ?? defaultBlockId ?? null,
  );
  const [habiticaIdInput, setHabiticaIdInput] = useState(
    event?.habiticaId ?? "",
  );
  const dateBlocks = blocks.filter((b) => b.date === date);
  const selectedBlock =
    dateBlocks.find((b) => b.id === blockId) ?? dateBlocks[0] ?? null;
  const effectiveBlockId =
    inBlock && kind === "point" ? (selectedBlock?.id ?? null) : null;
  const showHabitica =
    effectiveBlockId != null || (event?.habiticaId ?? null) != null;
  const [timeError, setTimeError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  // 済にした時刻の手修正: 日付は予定の日付のまま、時刻だけを直す。
  const [doneAtShown, setDoneAtShown] = useState<string | null>(
    event?.doneAt ?? null,
  );
  const [doneTime, setDoneTime] = useState(
    event?.doneAt ? isoToHHMM(event.doneAt) : "",
  );
  const [doneTimeError, setDoneTimeError] = useState("");
  const [doneTimeSaved, setDoneTimeSaved] = useState(false);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["state"] });

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        title: title.trim(),
        date,
        kind,
        startTime: kind === "all_day" ? "00:00" : startTime,
        endTime: kind === "range" ? endTime : null,
        priority,
        carryOver: kind === "all_day" ? false : carryOver,
        blockId: effectiveBlockId,
      };
      if (isNew || !event) {
        await api.addDayEvent({
          ...payload,
          habiticaId: showHabitica ? habiticaIdInput.trim() || null : null,
        });
      } else {
        await api.updateDayEvent({
          id: event.id,
          ...payload,
          ...(showHabitica
            ? { habiticaId: habiticaIdInput.trim() || null }
            : {}),
        });
      }
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setSaveError(e.message),
  });
  const del = useMutation({
    mutationFn: async () => {
      if (event) await api.deleteDayEvent({ id: event.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setSaveError(e.message),
  });
  const saveDoneAt = useMutation({
    mutationFn: async (): Promise<string | null> => {
      if (!event) return null;
      // その日の日付のまま、入力した時刻（端末のタイムゾーン）で作り直す。
      const iso = new Date(`${event.date}T${doneTime}:00`)
        .toISOString()
        .replace(/\.\d{3}Z$/, "Z");
      await api.setDayEventDoneAt({ id: event.id, doneAt: iso });
      return iso;
    },
    onSuccess: (iso) => {
      if (iso) setDoneAtShown(iso);
      setDoneTimeSaved(true);
      invalidate();
    },
    onError: (e) => setDoneTimeError(e.message),
  });

  return (
    <Modal title={isNew ? "予定を追加" : "予定を編集"} onClose={onClose}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setTitleError("タイトルを入力してください");
            return;
          }
          setTitleError("");
          if (!date) {
            setTimeError("日付を選んでください");
            return;
          }
          if (kind !== "all_day" && !startTime) {
            setTimeError("時刻を選んでください");
            return;
          }
          if (kind === "range" && (!endTime || endTime <= startTime)) {
            setTimeError("終了時刻は開始時刻より後にしてください");
            return;
          }
          setTimeError("");
          save.mutate();
        }}
        className="space-y-4"
      >
        <Field label="タイトル">
          <input
            {...FIELDS.addDayEvent.title}
            aria-label="タイトル"
            className={inputCls}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (e.target.value.trim()) setTitleError("");
            }}
            placeholder="予定のタイトル"
          />
        </Field>
        {titleError && (
          <p className="text-sm text-[var(--danger)]">{titleError}</p>
        )}
        <Field label="日付">
          <input
            aria-label="日付"
            type="date"
            className={`${inputCls} num`}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </Field>
        <div>
          <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
            種類
          </span>
          <div className="flex gap-2" role="group" aria-label="予定の種類">
            {(["range", "point", "all_day"] as DayEventKind[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                className={`flex-1 rounded-full border px-2 py-2 text-sm ${
                  kind === k
                    ? "border-transparent bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                    : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
                }`}
                onClick={() => {
                  setKind(k);
                  setTimeError("");
                }}
              >
                {DAY_EVENT_KIND_LABEL[k]}
              </button>
            ))}
          </div>
        </div>
        {kind === "range" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="開始時刻">
              <input
                aria-label="開始時刻"
                type="time"
                className={`${inputCls} num`}
                value={startTime}
                onChange={(e) => {
                  setStartTime(e.target.value);
                  setTimeError("");
                }}
                required
              />
            </Field>
            <Field label="終了時刻">
              <input
                aria-label="終了時刻"
                type="time"
                className={`${inputCls} num`}
                value={endTime}
                onChange={(e) => {
                  setEndTime(e.target.value);
                  setTimeError("");
                }}
                required
              />
            </Field>
          </div>
        )}
        {kind === "point" && (
          <Field label="時刻">
            <input
              aria-label="時刻"
              type="time"
              className={`${inputCls} num`}
              value={startTime}
              onChange={(e) => {
                setStartTime(e.target.value);
                setTimeError("");
              }}
              required
            />
          </Field>
        )}
        {kind === "point" && (
          <div>
            <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
              区間
            </span>
            <div className="flex gap-2" role="group" aria-label="区間に入れるかどうか">
              <button
                type="button"
                aria-pressed={!inBlock}
                className={`flex-1 rounded-full border px-2 py-2 text-sm ${
                  !inBlock
                    ? "border-transparent bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                    : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
                }`}
                onClick={() => setInBlock(false)}
              >
                単独の予定
              </button>
              <button
                type="button"
                aria-pressed={inBlock}
                className={`flex-1 rounded-full border px-2 py-2 text-sm ${
                  inBlock
                    ? "border-transparent bg-[var(--accent)] font-semibold text-[var(--on-accent)]"
                    : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
                }`}
                onClick={() => setInBlock(true)}
              >
                区間に入れる
              </button>
            </div>
            {inBlock &&
              (dateBlocks.length === 0 ? (
                <p className="mt-2 text-sm text-[var(--dim)]">
                  この日には区間がまだありません。今日の予定の画面の「区間を追加」から作れます。
                </p>
              ) : (
                <>
                  <select
                    aria-label="入れる区間"
                    className={`${inputCls} num mt-2`}
                    value={selectedBlock?.id ?? ""}
                    onChange={(e) => setBlockId(Number(e.target.value))}
                  >
                    {dateBlocks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.startTime}–{b.endTime}
                        {b.title ? ` ${b.title}` : ""}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-[var(--dim)]">
                    区間の中では、この時刻の行として並びます。
                  </p>
                </>
              ))}
          </div>
        )}
        {showHabitica && (
          <Field label="HabiticaのタスクID（任意）">
            <input
              {...FIELDS.addDayEvent.habiticaId}
              aria-label="HabiticaのタスクID"
              className={`${inputCls} num`}
              value={habiticaIdInput}
              onChange={(e) => setHabiticaIdInput(e.target.value)}
              placeholder="対応付けるHabiticaタスクのID"
            />
            <span className="mt-1 block text-xs text-[var(--dim)]">
              「Habiticaと同期」で、題名が一致するタスクと自動で対応付きます。ここにIDを書くと、そのタスクに固定されます。
            </span>
          </Field>
        )}
        <Field label="優先順位（任意）">
          <input
            {...FIELDS.addDayEvent.priority}
            aria-label="優先順位"
            type="number"
            className={`${inputCls} num w-24`}
            value={priority === 0 ? "" : priority}
            onChange={(e) => {
              const v = e.target.value;
              setPriority(v === "" ? 0 : Math.max(0, Number(v) || 0));
            }}
            placeholder="未設定"
          />
        </Field>
        {kind !== "all_day" && (
          <label className="flex items-center gap-2 text-sm text-[var(--text)]">
            <input
              type="checkbox"
              aria-label="終わらなかったら翌日に回す"
              checked={carryOver}
              onChange={(e) => setCarryOver(e.target.checked)}
              className="h-5 w-5 accent-[var(--accent)]"
            />
            終わらなかったら翌日に回す
          </label>
        )}
        {!isNew && event.done && (
          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-3">
            <span className="mb-1 block text-xs font-medium text-[var(--dim)]">
              済にした時刻
            </span>
            <p className="num mb-2 text-sm text-[var(--text)]">
              {doneAtShown ? `${fmtClock(doneAtShown)}に済` : "記録なし"}
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <input
                aria-label="済にした時刻"
                type="time"
                className={`${inputCls} num w-36`}
                value={doneTime}
                onChange={(e) => {
                  setDoneTime(e.target.value);
                  setDoneTimeError("");
                  setDoneTimeSaved(false);
                }}
              />
              <button
                type="button"
                className={btnGhost}
                disabled={saveDoneAt.isPending}
                onClick={() => {
                  if (!/^\d{2}:\d{2}$/.test(doneTime)) {
                    setDoneTimeError("時刻を入力してください");
                    return;
                  }
                  setDoneTimeError("");
                  saveDoneAt.mutate();
                }}
              >
                時刻を保存
              </button>
            </div>
            {doneTimeError && (
              <p className="mt-2 text-sm text-[var(--danger)]">
                {doneTimeError}
              </p>
            )}
            {doneTimeSaved && (
              <p className="mt-2 text-sm text-[var(--ok)]">保存しました</p>
            )}
          </div>
        )}
        {timeError && (
          <p className="text-sm text-[var(--danger)]">{timeError}</p>
        )}
        {saveError && (
          <p className="text-sm text-[var(--danger)]">{saveError}</p>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            キャンセル
          </button>
          {!isNew &&
            (confirmDelete ? (
              <button
                type="button"
                className={btnDanger}
                disabled={del.isPending}
                onClick={() => del.mutate()}
              >
                本当に削除する
              </button>
            ) : (
              <button
                type="button"
                className={`${btnDanger} ml-auto`}
                onClick={() => setConfirmDelete(true)}
              >
                削除
              </button>
            ))}
        </div>
      </form>
    </Modal>
  );
}

/** 区間 (time block) editor: an approximate span of a day that holds
 *  point entries one by one. Deleting a block keeps its entries as
 *  standalone entries at their own times. */
function DayBlockModal({
  block,
  defaultDate,
  onClose,
}: {
  block: DayBlock | null;
  defaultDate: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const isNew = block == null;
  const [title, setTitle] = useState(block?.title ?? "");
  const [date, setDate] = useState(block?.date ?? defaultDate);
  const [startTime, setStartTime] = useState(block?.startTime ?? "09:00");
  const [endTime, setEndTime] = useState(block?.endTime ?? "12:00");
  const [timeError, setTimeError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["state"] });

  const save = useMutation({
    mutationFn: async () => {
      if (isNew || !block) {
        await api.addDayBlock({ date, title: title.trim(), startTime, endTime });
      } else {
        await api.updateDayBlock({
          id: block.id,
          title: title.trim(),
          startTime,
          endTime,
        });
      }
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setSaveError(e.message),
  });
  const del = useMutation({
    mutationFn: async () => {
      if (block) await api.deleteDayBlock({ id: block.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setSaveError(e.message),
  });

  return (
    <Modal title={isNew ? "区間を追加" : "区間を編集"} onClose={onClose}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (isNew && !date) {
            setTimeError("日付を選んでください");
            return;
          }
          if (!startTime || !endTime || endTime <= startTime) {
            setTimeError("終了時刻は開始時刻より後にしてください");
            return;
          }
          setTimeError("");
          save.mutate();
        }}
        className="space-y-4"
      >
        <Field label="名前（任意）">
          <input
            {...FIELDS.addDayBlock.title}
            aria-label="区間の名前"
            className={inputCls}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例: 朝"
          />
        </Field>
        {isNew ? (
          <Field label="日付">
            <input
              aria-label="日付"
              type="date"
              className={`${inputCls} num`}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
            />
          </Field>
        ) : (
          <p className="num text-sm text-[var(--dim)]">{fmtJP(date)}</p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="開始時刻">
            <input
              aria-label="開始時刻"
              type="time"
              className={`${inputCls} num`}
              value={startTime}
              onChange={(e) => {
                setStartTime(e.target.value);
                setTimeError("");
              }}
              required
            />
          </Field>
          <Field label="終了時刻">
            <input
              aria-label="終了時刻"
              type="time"
              className={`${inputCls} num`}
              value={endTime}
              onChange={(e) => {
                setEndTime(e.target.value);
                setTimeError("");
              }}
              required
            />
          </Field>
        </div>
        <p className="text-sm text-[var(--dim)]">
          区間はおおよその時間の幅です。中には「時刻だけ」の予定を1件ずつ入れられ、各行のチェックで済にできます。
        </p>
        {timeError && (
          <p className="text-sm text-[var(--danger)]">{timeError}</p>
        )}
        {saveError && (
          <p className="text-sm text-[var(--danger)]">{saveError}</p>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            キャンセル
          </button>
          {!isNew &&
            (confirmDelete ? (
              <button
                type="button"
                className={btnDanger}
                disabled={del.isPending}
                onClick={() => del.mutate()}
              >
                本当に削除する
              </button>
            ) : (
              <button
                type="button"
                className={`${btnDanger} ml-auto`}
                onClick={() => setConfirmDelete(true)}
              >
                削除
              </button>
            ))}
        </div>
        {!isNew && (
          <p className="text-xs text-[var(--dim)]">
            区間を削除しても、中の予定は単独の予定として残ります。
          </p>
        )}
      </form>
    </Modal>
  );
}

/** 済チェック for point / all-day entries: a small checkbox that marks
 *  the entry done (struck through) without opening the editor. */
function DoneCheck({
  event,
  onToggle,
}: {
  event: DayEvent;
  onToggle: (event: DayEvent, done: boolean) => void;
}) {
  return (
    <input
      type="checkbox"
      aria-label={`${event.title}を済にする`}
      checked={event.done}
      onChange={(e) => onToggle(event, e.target.checked)}
      onClick={(e) => e.stopPropagation()}
      className="h-5 w-5 shrink-0 accent-[var(--ok)]"
    />
  );
}

function DayView({
  dayEvents,
  dayBlocks,
  habiticaSync,
  interruptions,
  onHelp,
  onEditDayEvent,
  onEditDayBlock,
}: {
  dayEvents: DayEvent[];
  dayBlocks: DayBlock[];
  habiticaSync: HabiticaSync;
  interruptions: Interruption[];
  onHelp: () => void;
  onEditDayEvent: (
    event: DayEvent | null,
    defaultDate: string,
    blockId?: number | null,
  ) => void;
  onEditDayBlock: (block: DayBlock | null, defaultDate: string) => void;
}) {
  const queryClient = useQueryClient();
  const todayStr = fmtD(todayT());
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [showProjection, setShowProjection] = useState(true);
  const [intTitle, setIntTitle] = useState("");
  const [intMinutes, setIntMinutes] = useState("");
  const [intError, setIntError] = useState("");
  // 区間の開閉: 既定は開いた状態で、畳んだ区間だけを記録する。
  const [collapsedBlocks, setCollapsedBlocks] = useState<
    Record<number, boolean>
  >({});
  const toggleBlock = (id: number) =>
    setCollapsedBlocks((prev) => ({ ...prev, [id]: !prev[id] }));
  const [syncError, setSyncError] = useState("");

  // The now line and the overdue marks must move on their own while the
  // page sits open, so "now" is state refreshed every 30 seconds.
  const [nowMin, setNowMin] = useState(() => {
    const n = new Date();
    return n.getHours() * 60 + n.getMinutes();
  });
  useEffect(() => {
    const tick = () => {
      const n = new Date();
      setNowMin(n.getHours() * 60 + n.getMinutes());
    };
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, []);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["state"] });

  const setDone = useMutation({
    mutationFn: async (args: { id: number; done: boolean }) =>
      await api.setDayEventDone(args),
    onSuccess: invalidate,
  });
  const requestSync = useMutation({
    mutationFn: async () => await api.requestHabiticaSync({}),
    onSuccess: invalidate,
    onError: (e) => setSyncError(e.message),
  });
  const toggleDone = (event: DayEvent, done: boolean) =>
    setDone.mutate({ id: event.id, done });

  /* 繰り越し: この画面を開いたとき、日付が今日より前で、繰り越しの印が
     あり、まだ終わっていない項目を、サーバー側で今日へ移す。移った
     項目があれば一覧を取り直す。開くたびに1回だけ行う。 */
  const carriedOverRef = useRef(false);
  useEffect(() => {
    if (carriedOverRef.current) return;
    carriedOverRef.current = true;
    void api
      .carryOverDayEvents({ today: todayStr })
      .then((res) => {
        if (res.moved > 0) invalidate();
      })
      .catch(() => undefined);
    // todayStr / invalidate はマウント時点のもので固定してよい。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const moveEvent = useMutation({
    mutationFn: async (args: { event: DayEvent; date: string }) => {
      // 区間の中の予定を移すときは、移す先の日付に元の区間と同じ区間
      // （開始・終了時刻と名前が同じ）があればその区間へ入れ、無ければ
      // 単独の予定として移す。
      let blockId: number | null | undefined;
      if (args.event.blockId != null) {
        const origin = dayBlocks.find((b) => b.id === args.event.blockId);
        const match = origin
          ? dayBlocks.find(
              (b) =>
                b.date === args.date &&
                b.startTime === origin.startTime &&
                b.endTime === origin.endTime &&
                b.title === origin.title,
            )
          : undefined;
        blockId = match?.id ?? null;
      }
      return await api.updateDayEvent({
        id: args.event.id,
        title: args.event.title,
        date: args.date,
        kind: args.event.kind,
        startTime: args.event.startTime,
        endTime: args.event.endTime,
        priority: args.event.priority,
        carryOver: args.event.carryOver,
        ...(blockId !== undefined ? { blockId } : {}),
      });
    },
    onSuccess: invalidate,
  });

  const addInt = useMutation({
    mutationFn: async () =>
      await api.addInterruption({
        date: selectedDate,
        title: intTitle.trim(),
        minutes: intMinutes.trim() === "" ? null : Number(intMinutes),
      }),
    onSuccess: () => {
      setIntTitle("");
      setIntMinutes("");
      setIntError("");
      invalidate();
    },
    onError: (e) => setIntError(e.message),
  });
  const delInt = useMutation({
    mutationFn: async (id: number) => await api.deleteInterruption({ id }),
    onSuccess: invalidate,
  });

  const visible = useMemo(
    () =>
      dayEvents
        .filter((e) => e.date === selectedDate)
        .sort(
          (a, b) =>
            timeToMin(a.startTime) - timeToMin(b.startTime) || a.id - b.id,
        ),
    [dayEvents, selectedDate],
  );
  const allDay = useMemo(
    () => visible.filter((e) => e.kind === "all_day"),
    [visible],
  );
  // 終日の中では、済みの項目を下へ送り、残りが上に詰まる並びにする。
  const allDayOrdered = useMemo(
    () => [
      ...allDay.filter((e) => !e.done),
      ...allDay.filter((e) => e.done),
    ],
    [allDay],
  );
  /* 単独の時間付き予定（区間に入っていないもの）。縦の一覧の並びと
   * 済んだ予定の下送りはこの集合で組み立てる。 */
  const timed = useMemo(
    () => visible.filter((e) => e.kind !== "all_day" && e.blockId == null),
    [visible],
  );
  /* 遅れ・見込み・「終わらなかった予定」の計算の対象は、単独の時間
   * 付き予定と区間の中の予定の両方。区間の中の予定の遅れは、その
   * 予定自身の時刻ではなく区間の終了時刻を基準に数える。 */
  const timedAll = useMemo(
    () => visible.filter((e) => e.kind !== "all_day"),
    [visible],
  );
  const blocks = useMemo(
    () =>
      dayBlocks
        .filter((b) => b.date === selectedDate)
        .sort(
          (a, b) =>
            timeToMin(a.startTime) - timeToMin(b.startTime) ||
            a.sortOrder - b.sortOrder ||
            a.id - b.id,
        ),
    [dayBlocks, selectedDate],
  );
  const membersOf = (blockId: number): DayEvent[] =>
    visible.filter((e) => e.blockId === blockId);
  const dayInterruptions = useMemo(
    () => interruptions.filter((r) => r.date === selectedDate),
    [interruptions, selectedDate],
  );

  const isToday = selectedDate === todayStr;
  const isPast = selectedDate < todayStr;

  /* --- 時間軸チャート（ガント風） ---
   * 24時間の横軸に、区間は幅の帯、時間の予定はバー、時刻だけの予定は
   * 印で出す。縦の一覧（区間・項目単位の行）とは別に、1日の時間の
   * 配分をまとめて見るための表示。 */
  const hours = useMemo(() => Array.from({ length: 25 }, (_, i) => i), []);
  const nowX = nowMin * DAY_PX_PER_MIN;

  /* 開いたとき（および日付を今日へ戻したとき）は、0時ではなく現在
     時刻の線が画面の中央に来るよう横スクロールする。左のラベル列は
     sticky で常時見えているので、中央はラベル列を除いた表示領域で
     取る。30秒ごとの現在時刻の更新では寄せ直さないよう、寄せるのは
     その日付につき1回だけにする。 */
  const chartScrollRef = useRef<HTMLDivElement | null>(null);
  const axisScrollRef = useRef<HTMLDivElement | null>(null);
  const centeredDateRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isToday) {
      centeredDateRef.current = null;
      return;
    }
    if (centeredDateRef.current === selectedDate) return;
    const n = new Date();
    const now = (n.getHours() * 60 + n.getMinutes()) * DAY_PX_PER_MIN;
    let centered = false;
    const chart = chartScrollRef.current;
    if (chart) {
      chart.scrollLeft = Math.max(
        0,
        DAY_LABEL_W + now - (chart.clientWidth + DAY_LABEL_W) / 2,
      );
      centered = true;
    }
    const axis = axisScrollRef.current;
    if (axis) {
      axis.scrollLeft = Math.max(0, now - axis.clientWidth / 2);
      centered = true;
    }
    if (centered) centeredDateRef.current = selectedDate;
  });

  const chartLabelCell = (content: ReactNode) => (
    <div
      className="sticky left-0 z-10 flex shrink-0 items-center gap-1 border-r border-[var(--border)] bg-[var(--surface)] px-2"
      style={{ width: DAY_LABEL_W, minWidth: DAY_LABEL_W }}
    >
      {content}
    </div>
  );

  const chartGridLines = (
    <>
      {hours.map((h) => (
        <span
          key={h}
          aria-hidden="true"
          className="absolute top-0 bottom-0 w-px bg-[var(--border)] opacity-40"
          style={{ left: h * DAY_PX_PER_HOUR }}
        />
      ))}
      {isToday && (
        <span
          aria-hidden="true"
          className="absolute top-0 bottom-0 w-[2px] bg-[var(--danger)] opacity-80"
          style={{ left: nowX }}
        />
      )}
    </>
  );

  /* --- 遅れの計算 ---
   * 終了時刻を過ぎても終わっていない、という事実だけを数える。終わり
   * そうかどうかの推測はしない。range は終了時刻、時刻だけの項目は
   * その時刻が終了時刻。区間の中の項目は区間の終了時刻が終了時刻に
   * なる。遅れの量は range と時刻だけの両方から取る。 */
  const blockOf = (ev: DayEvent): DayBlock | null =>
    ev.blockId == null
      ? null
      : (blocks.find((b) => b.id === ev.blockId) ?? null);
  const endMinOf = (ev: DayEvent): number => {
    // 区間の中の予定は、区間の終了時刻がその予定の締め切りになる。
    const block = blockOf(ev);
    if (block) return timeToMin(block.endTime);
    return ev.kind === "range" && ev.endTime
      ? timeToMin(ev.endTime)
      : timeToMin(ev.startTime);
  };
  const overdueMinOf = (ev: DayEvent): number => {
    // 終日 has no cutoff time, so it can never be overdue.
    if (ev.done || ev.kind === "all_day") return 0;
    if (isToday) return Math.max(0, nowMin - endMinOf(ev));
    if (isPast) return 1;
    return 0;
  };
  const overdueEvents = timedAll.filter((ev) => overdueMinOf(ev) > 0);
  const isPushed = isToday && overdueEvents.length > 0;
  const delayMin = isToday
    ? overdueEvents.reduce(
        (max, ev) => Math.max(max, nowMin - endMinOf(ev)),
        0,
      )
    : 0;
  const firstOverdueStart = overdueEvents.length
    ? Math.min(...overdueEvents.map((ev) => timeToMin(ev.startTime)))
    : null;

  /** 点線のバーの位置: 予定の時刻そのものは動かさず、今の遅れをそのまま
   *  後ろへ流した場合の開始・終了。遅れている項目自身は「今も続いて
   *  いる」として終了を現在時刻に置く。時刻だけの項目は長さを持たない
   *  ので、開始と終了を同じ時刻にして印として出す。 */
  const projectedOf = (ev: DayEvent): { start: number; end: number } | null => {
    if (!showProjection || !isPushed || ev.done || ev.kind === "all_day")
      return null;
    if (firstOverdueStart == null) return null;
    const s = timeToMin(ev.startTime);
    if (ev.kind === "point") {
      if (overdueMinOf(ev) > 0) return { start: s, end: s };
      if (s >= firstOverdueStart && delayMin > 0)
        return { start: s + delayMin, end: s + delayMin };
      return null;
    }
    if (!ev.endTime) return null;
    const e = timeToMin(ev.endTime);
    if (overdueMinOf(ev) > 0) return { start: s, end: nowMin };
    if (s >= firstOverdueStart && delayMin > 0)
      return { start: s + delayMin, end: e + delayMin };
    return null;
  };

  /** 区間の見込みの位置: 区間については区間の終了時刻を基準に出す。
   *  終了時刻を過ぎて中の予定が残っている区間は「今も続いている」と
   *  して終了を現在時刻に置き、遅れの発生点より後ろの区間は遅れの分
   *  だけ後ろへずらす。 */
  const projectedBlockOf = (
    b: DayBlock,
  ): { start: number; end: number } | null => {
    if (!showProjection || !isPushed) return null;
    if (firstOverdueStart == null) return null;
    const s = timeToMin(b.startTime);
    const e = timeToMin(b.endTime);
    const remaining = membersOf(b.id).some((m) => !m.done);
    if (remaining && e <= nowMin) return { start: s, end: nowMin };
    if (s >= firstOverdueStart && delayMin > 0)
      return { start: s + delayMin, end: e + delayMin };
    return null;
  };

  /* 終わらなかった予定: 終了時刻（区間の中の項目は区間の終了時刻）を
   * 過ぎて未完了の時間・時刻だけの項目を、優先順位の順に時刻なしで
   * 並べたもの。 */
  const spill = useMemo(
    () =>
      [...overdueEvents].sort(
        (a, b) =>
          priorityRank(a) - priorityRank(b) ||
          timeToMin(a.startTime) - timeToMin(b.startTime) ||
          a.id - b.id,
      ),
    // overdueEvents is derived from timedAll/nowMin each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timedAll, nowMin, isToday, isPast],
  );

  const nextDateStr = fmtD(parseD(selectedDate) + DAY);

  const shiftDate = (delta: number) => {
    const t = parseD(selectedDate) + delta * DAY;
    setSelectedDate(fmtD(t));
  };

  /* 縦の一覧の並び: 区間と、まだ済んでいない単独の予定を時刻順に混ぜて
   * 並べ、済んだ単独の予定は一覧の最下部へ送る。区間の中でも、済んだ
   * 予定は区間の最下部へ送る。どちらも、済み同士・未済み同士は時刻順を
   * 保つ。表示の並びだけの話で、時刻や済みの記録は変えない。 */
  type TimelineEntry =
    | { type: "block"; block: DayBlock; startMin: number }
    | { type: "event"; event: DayEvent; startMin: number };
  const timeline: TimelineEntry[] = [
    ...blocks.map(
      (b): TimelineEntry => ({
        type: "block",
        block: b,
        startMin: timeToMin(b.startTime),
      }),
    ),
    ...timed
      .filter((e) => !e.done)
      .map(
        (e): TimelineEntry => ({
          type: "event",
          event: e,
          startMin: timeToMin(e.startTime),
        }),
      ),
  ].sort(
    (a, b) =>
      a.startMin - b.startMin ||
      (a.type === b.type ? 0 : a.type === "block" ? -1 : 1),
  );
  const doneStandalone = timed.filter((e) => e.done);

  /* 時間軸チャートの行: 区間と、時間付きの予定すべて（単独・区間の中
   * の両方）を開始時刻順に並べる。終日は時刻を持たないので入れない。 */
  type ChartRow =
    | { type: "block"; block: DayBlock; startMin: number }
    | { type: "event"; event: DayEvent; startMin: number };
  const chartRows: ChartRow[] = [
    ...blocks.map(
      (b): ChartRow => ({
        type: "block",
        block: b,
        startMin: timeToMin(b.startTime),
      }),
    ),
    ...visible
      .filter((e) => e.kind !== "all_day")
      .map(
        (e): ChartRow => ({
          type: "event",
          event: e,
          startMin: timeToMin(e.startTime),
        }),
      ),
  ].sort(
    (a, b) =>
      a.startMin - b.startMin ||
      (a.type === b.type ? 0 : a.type === "block" ? -1 : 1),
  );

  /** 単独の予定の行（区間に入っていない時間・時刻だけの予定）。 */
  const eventRow = (ev: DayEvent) => {
    const od = overdueMinOf(ev);
    const proj = projectedOf(ev);
    const isPoint = ev.kind === "point";
    return (
      <div
        key={`ev-${ev.id}`}
        className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3"
      >
        <DoneCheck event={ev} onToggle={toggleDone} />
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 py-3 text-left"
          aria-label={`${ev.title}を編集`}
          onClick={() => onEditDayEvent(ev, selectedDate)}
        >
          <span className="num shrink-0 text-sm text-[var(--dim)]">
            {isPoint
              ? ev.startTime
              : `${ev.startTime}–${ev.endTime ?? ""}`}
          </span>
          <span className="min-w-0 flex-1">
            <span
              className={`block truncate text-base font-medium ${
                ev.done
                  ? "text-[var(--dim)] line-through"
                  : "text-[var(--text)]"
              }`}
            >
              {ev.title}
            </span>
            {(od > 0 || proj || ev.priority > 0 || ev.doneAt || ev.habiticaId) && (
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                {od > 0 && isToday && (
                  <span className="font-semibold text-[var(--danger)]">
                    {od}分超過
                  </span>
                )}
                {od > 0 && isPast && (
                  <span className="font-semibold text-[var(--danger)]">
                    未完了のまま
                  </span>
                )}
                {proj && (
                  <span className="num text-[var(--warn)]">
                    見込み{" "}
                    {isPoint
                      ? fmtMin(proj.start)
                      : `${fmtMin(proj.start)}–${fmtMin(proj.end)}`}
                  </span>
                )}
                {ev.priority > 0 && (
                  <span className="num text-[var(--dim)]">
                    優先{ev.priority}
                  </span>
                )}
                {ev.habiticaId && (
                  <span className="text-[var(--dim)]">Habitica連動</span>
                )}
                {ev.done && ev.doneAt && (
                  <span className="num text-[var(--dim)]">
                    {fmtClock(ev.doneAt)}に済
                  </span>
                )}
              </span>
            )}
          </span>
        </button>
      </div>
    );
  };

  /** 区間の枠: 見出し（時刻の幅・名前・残り件数）で開閉し、中の予定は
   * 「時刻｜チェック｜タスク」の行で1件ずつ並ぶ。 */
  const blockSection = (b: DayBlock) => {
    const members = membersOf(b.id);
    const ordered = [
      ...members.filter((e) => !e.done),
      ...members.filter((e) => e.done),
    ];
    const remaining = members.filter((e) => !e.done).length;
    const collapsed = !!collapsedBlocks[b.id];
    const blockOverdue =
      isToday && remaining > 0 && timeToMin(b.endTime) <= nowMin;
    return (
      <section
        key={`block-${b.id}`}
        aria-label={`区間 ${b.startTime}から${b.endTime}${b.title ? ` ${b.title}` : ""}`}
        className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]"
      >
        <div className="flex items-center gap-1 bg-[var(--surface-alt)] px-2 py-1">
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-label={`区間${b.startTime}–${b.endTime}を開閉`}
            onClick={() => toggleBlock(b.id)}
            className="flex min-w-0 flex-1 items-center gap-2 px-1 py-1.5 text-left"
          >
            <span aria-hidden="true" className="text-xs text-[var(--dim)]">
              {collapsed ? "▸" : "▾"}
            </span>
            <span className="num shrink-0 text-sm font-bold text-[var(--text)]">
              {b.startTime}–{b.endTime}
            </span>
            {b.title && (
              <span className="min-w-0 truncate text-sm font-semibold text-[var(--text)]">
                {b.title}
              </span>
            )}
            <span className="num ml-auto shrink-0 text-xs text-[var(--dim)]">
              残り{remaining}件／{members.length}件
            </span>
          </button>
          <button
            type="button"
            className={btnGhost}
            aria-label={`区間${b.startTime}–${b.endTime}を編集`}
            onClick={() => onEditDayBlock(b, selectedDate)}
          >
            編集
          </button>
        </div>
        {blockOverdue && (
          <p className="border-t border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--danger)]">
            区間の終了時刻を過ぎて、まだ終わっていない予定が{remaining}
            件あります
          </p>
        )}
        {!collapsed && (
          <>
            {members.length === 0 ? (
              <p className="px-3 py-2.5 text-sm text-[var(--dim)]">
                この区間の予定はまだありません
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {ordered.map((ev) => {
                  // 区間の中の予定の超過は、区間の終了時刻を基準に数える。
                  const od = overdueMinOf(ev);
                  return (
                  <li key={ev.id} className="flex items-center gap-2 px-3">
                    <span className="num w-11 shrink-0 text-sm text-[var(--dim)]">
                      {ev.startTime}
                    </span>
                    <DoneCheck event={ev} onToggle={toggleDone} />
                    <button
                      type="button"
                      className="min-w-0 flex-1 py-2.5 text-left"
                      aria-label={`${ev.title}を編集`}
                      onClick={() => onEditDayEvent(ev, selectedDate)}
                    >
                      <span
                        className={`block truncate text-base font-medium ${
                          ev.done
                            ? "text-[var(--dim)] line-through"
                            : "text-[var(--text)]"
                        }`}
                      >
                        {ev.title}
                      </span>
                      {(od > 0 ||
                        ev.priority > 0 ||
                        ev.habiticaId ||
                        (ev.done && ev.doneAt)) && (
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
                          {od > 0 && isToday && (
                            <span className="font-semibold text-[var(--danger)]">
                              {od}分超過
                            </span>
                          )}
                          {od > 0 && isPast && (
                            <span className="font-semibold text-[var(--danger)]">
                              未完了のまま
                            </span>
                          )}
                          {ev.priority > 0 && (
                            <span className="num text-[var(--dim)]">
                              優先{ev.priority}
                            </span>
                          )}
                          {ev.habiticaId && (
                            <span className="text-[var(--dim)]">
                              Habitica連動
                            </span>
                          )}
                          {ev.done && ev.doneAt && (
                            <span className="num text-[var(--dim)]">
                              {fmtClock(ev.doneAt)}に済
                            </span>
                          )}
                        </span>
                      )}
                    </button>
                  </li>
                  );
                })}
              </ul>
            )}
            <div className="border-t border-[var(--border)] px-3 py-2">
              <button
                type="button"
                className={btnGhost}
                aria-label={`区間${b.startTime}–${b.endTime}に予定を追加`}
                onClick={() => onEditDayEvent(null, selectedDate, b.id)}
              >
                ＋ この区間に予定を追加
              </button>
            </div>
          </>
        )}
      </section>
    );
  };

  /** 時間軸チャート（ガント風）: 24時間の横軸に区間の帯・時間の予定の
   * バー・時刻だけの予定の印を並べる。バーの下には、遅れがあるとき
   * 見込みの点線バーを出す（区間は区間の終了時刻を基準に出す）。行の
   * 左のラベルから、予定は編集画面、区間は区間の編集画面が開く。 */
  const dayChart = chartRows.length > 0 && (
    <div className="mb-3">
      <p className="mb-1.5 text-xs font-semibold text-[var(--dim)]">
        時間軸（24時間）
      </p>
      <div
        ref={chartScrollRef}
        className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]"
        aria-label="1日の時間軸チャート"
      >
        <div style={{ width: DAY_LABEL_W + DAY_CHART_W }}>
          <div className="flex border-b border-[var(--border)]">
            {chartLabelCell(<span aria-hidden="true" />)}
            <div
              className="relative shrink-0"
              style={{ width: DAY_CHART_W }}
              aria-hidden="true"
            >
              <div className="relative h-7">
                {hours.slice(0, 24).map((h) => (
                  <span
                    key={h}
                    className="num absolute top-1 text-xs whitespace-nowrap text-[var(--dim)]"
                    style={{ left: h * DAY_PX_PER_HOUR + 3 }}
                  >
                    {h}:00
                  </span>
                ))}
              </div>
              {isToday && (
                <>
                  <span
                    className="absolute top-1 text-xs font-semibold text-[var(--danger)]"
                    style={{ left: nowX, transform: "translateX(3px)" }}
                  >
                    現在
                  </span>
                  <span
                    className="absolute bottom-0 w-[2px] bg-[var(--danger)] opacity-80"
                    style={{ left: nowX, top: "70%" }}
                  />
                </>
              )}
            </div>
          </div>

          {chartRows.map((row) => {
            if (row.type === "block") {
              const b = row.block;
              const members = membersOf(b.id);
              const remaining = members.filter((e) => !e.done).length;
              const left = timeToMin(b.startTime) * DAY_PX_PER_MIN;
              const width = Math.max(
                28,
                (timeToMin(b.endTime) - timeToMin(b.startTime)) *
                  DAY_PX_PER_MIN,
              );
              const projB = projectedBlockOf(b);
              const projBLeft = projB ? projB.start * DAY_PX_PER_MIN : 0;
              const projBWidth = projB
                ? Math.max(28, (projB.end - projB.start) * DAY_PX_PER_MIN)
                : 0;
              return (
                <div
                  key={`chart-block-${b.id}`}
                  className="flex border-b border-[var(--border)]"
                >
                  {chartLabelCell(
                    <button
                      type="button"
                      onClick={() => onEditDayBlock(b, selectedDate)}
                      aria-label={`区間${b.startTime}–${b.endTime}${b.title ? ` ${b.title}` : ""}を編集`}
                      className="min-w-0 flex-1 py-1 text-left"
                    >
                      <span className="block truncate text-sm leading-snug font-semibold text-[var(--text)]">
                        {b.title ? `区間：${b.title}` : "区間"}
                      </span>
                      <span className="num mt-0.5 block text-xs text-[var(--dim)]">
                        {b.startTime}–{b.endTime}
                        {members.length > 0
                          ? ` ・ 残り${remaining}件／${members.length}件`
                          : ""}
                      </span>
                      {projB && (
                        <span className="num mt-0.5 block text-xs text-[var(--warn)]">
                          見込み {fmtMin(projB.start)}–{fmtMin(projB.end)}
                        </span>
                      )}
                    </button>,
                  )}
                  <div
                    className="relative h-14 shrink-0"
                    style={{ width: DAY_CHART_W }}
                  >
                    {chartGridLines}
                    {projB && (
                      <div
                        aria-hidden="true"
                        className="absolute bottom-[3px] rounded-[4px] border-2 border-dashed border-[var(--warn)]"
                        style={{ left: projBLeft, width: projBWidth, height: 12 }}
                      />
                    )}
                    <div
                      aria-hidden="true"
                      className="absolute top-[5px] h-7 rounded-[4px] border-2 border-[var(--accent)] bg-[var(--surface-alt)] px-2"
                      style={{ left, width }}
                    >
                      <span className="block truncate text-xs font-medium text-[var(--text)]">
                        {b.title || `${b.startTime}–${b.endTime}`}
                      </span>
                    </div>
                  </div>
                </div>
              );
            }
            const ev = row.event;
            const left = timeToMin(ev.startTime) * DAY_PX_PER_MIN;
            const isPoint = ev.kind === "point";
            const width = isPoint
              ? 0
              : Math.max(
                  28,
                  (timeToMin(ev.endTime ?? ev.startTime) -
                    timeToMin(ev.startTime)) *
                    DAY_PX_PER_MIN,
                );
            const od = overdueMinOf(ev);
            const proj = projectedOf(ev);
            const projLeft = proj ? proj.start * DAY_PX_PER_MIN : 0;
            const projWidth = proj
              ? Math.max(28, (proj.end - proj.start) * DAY_PX_PER_MIN)
              : 0;
            return (
              <div
                key={`chart-ev-${ev.id}`}
                className="flex border-b border-[var(--border)]"
              >
                {chartLabelCell(
                  <>
                    <DoneCheck event={ev} onToggle={toggleDone} />
                    <button
                      type="button"
                      onClick={() => onEditDayEvent(ev, selectedDate)}
                      aria-label={`${ev.title}を編集`}
                      className="min-w-0 flex-1 py-1 text-left"
                    >
                      <span
                        className={`block truncate text-sm leading-snug font-semibold ${
                          ev.done
                            ? "text-[var(--dim)] line-through"
                            : "text-[var(--text)]"
                        }`}
                      >
                        {ev.title}
                      </span>
                      <span className="num mt-0.5 block text-xs text-[var(--dim)]">
                        {isPoint
                          ? `${ev.startTime}（時刻だけ）`
                          : `${ev.startTime}–${ev.endTime ?? ""}`}
                        {ev.priority > 0 ? ` ・ 優先${ev.priority}` : ""}
                      </span>
                      {od > 0 && isToday && (
                        <span className="mt-0.5 block text-xs font-semibold text-[var(--danger)]">
                          終了時刻を{od}分超過・未完了
                        </span>
                      )}
                      {od > 0 && isPast && (
                        <span className="mt-0.5 block text-xs font-semibold text-[var(--danger)]">
                          未完了のまま
                        </span>
                      )}
                      {proj && (
                        <span className="num mt-0.5 block text-xs text-[var(--warn)]">
                          見込み{" "}
                          {isPoint
                            ? fmtMin(proj.start)
                            : `${fmtMin(proj.start)}–${fmtMin(proj.end)}`}
                        </span>
                      )}
                      {ev.done && ev.doneAt && (
                        <span className="num mt-0.5 block text-xs text-[var(--dim)]">
                          {fmtClock(ev.doneAt)}に済
                        </span>
                      )}
                    </button>
                  </>,
                )}
                <div
                  className="relative h-14 shrink-0"
                  style={{ width: DAY_CHART_W }}
                >
                  {chartGridLines}
                  {proj && (
                    <div
                      aria-hidden="true"
                      className="absolute bottom-[3px] rounded-[4px] border-2 border-dashed border-[var(--warn)]"
                      style={{ left: projLeft, width: projWidth, height: 12 }}
                    />
                  )}
                  {isPoint ? (
                    <button
                      type="button"
                      onClick={() => onEditDayEvent(ev, selectedDate)}
                      aria-label={`${ev.title}を編集（${ev.startTime}）`}
                      className="absolute top-1/2 flex -translate-y-1/2 items-center gap-1"
                      style={{ left }}
                    >
                      <span
                        aria-hidden="true"
                        className={`block h-3.5 w-3.5 rotate-45 rounded-[2px] ${
                          ev.done
                            ? "bg-[var(--dim)]"
                            : od > 0
                              ? "bg-[var(--danger)]"
                              : "bg-[var(--accent)]"
                        }`}
                      />
                      <span
                        className={`num text-xs whitespace-nowrap ${
                          ev.done
                            ? "text-[var(--dim)] line-through"
                            : od > 0
                              ? "font-semibold text-[var(--danger)]"
                              : "text-[var(--text)]"
                        }`}
                      >
                        {ev.startTime}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onEditDayEvent(ev, selectedDate)}
                      aria-label={`${ev.title}を編集（${ev.startTime}から${ev.endTime ?? ""}）`}
                      className={`absolute top-[5px] h-7 overflow-hidden rounded-[4px] px-2 text-left ${
                        ev.done
                          ? "bg-[var(--dim)] opacity-60"
                          : od > 0
                            ? "bg-[var(--accent)] ring-2 ring-[var(--danger)]"
                            : "bg-[var(--accent)]"
                      }`}
                      style={{ left, width }}
                    >
                      <span className="block truncate text-xs font-medium text-white">
                        {ev.title}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="前日"
            className={btnGhost}
            onClick={() => shiftDate(-1)}
          >
            前日
          </button>
          <input
            aria-label="対象の日付"
            type="date"
            className="num rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)]"
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) setSelectedDate(e.target.value);
            }}
          />
          <button
            type="button"
            aria-label="翌日"
            className={btnGhost}
            onClick={() => shiftDate(1)}
          >
            翌日
          </button>
          {!isToday && (
            <button
              type="button"
              aria-label="今日に戻る"
              className={btnGhost}
              onClick={() => setSelectedDate(todayStr)}
            >
              今日
            </button>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            className={btnPrimary}
            onClick={() => onEditDayEvent(null, selectedDate)}
          >
            予定を追加
          </button>
          <button
            type="button"
            className={btnGhost}
            onClick={() => onEditDayBlock(null, selectedDate)}
          >
            区間を追加
          </button>
          <button
            type="button"
            onClick={onHelp}
            aria-label="画面の説明を開く"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-base font-bold text-[var(--dim)]"
          >
            ？
          </button>
        </div>
      </div>

      <p className="num mb-3 text-sm text-[var(--dim)]">
        {fmtJP(selectedDate)}
        {isToday ? "（今日）" : ""} ・ {visible.length}件
      </p>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={btnGhost}
          disabled={
            requestSync.isPending || habiticaSync?.status === "running"
          }
          onClick={() => {
            setSyncError("");
            requestSync.mutate();
          }}
        >
          Habiticaと同期
        </button>
        {habiticaSync?.status === "running" && (
          <span className="text-sm text-[var(--dim)]">同期中です…</span>
        )}
        {habiticaSync && habiticaSync.status !== "running" && (
          <span className="text-sm text-[var(--dim)]">
            前回の同期（
            {fmtClock(habiticaSync.finishedAt ?? habiticaSync.startedAt)}）：
            {habiticaSync.status === "failed" ? "失敗" : "完了"}
            {habiticaSync.message ? ` ・ ${habiticaSync.message}` : ""}
          </span>
        )}
        {syncError && (
          <span className="text-sm text-[var(--danger)]">{syncError}</span>
        )}
      </div>

      {isPushed && (
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--radius)] border border-[var(--danger)] bg-[var(--surface)] px-3 py-2">
          <p className="text-sm font-semibold text-[var(--danger)]">
            {delayMin > 0
              ? `${delayMin}分遅れています`
              : "終了時刻を過ぎた未完了があります"}
          </p>
          {delayMin > 0 && (
            <label className="ml-auto flex items-center gap-1.5 text-sm text-[var(--text)]">
              <input
                type="checkbox"
                aria-label="見込みを表示"
                checked={showProjection}
                onChange={(e) => setShowProjection(e.target.checked)}
                className="h-5 w-5 accent-[var(--accent)]"
              />
              見込み
            </label>
          )}
        </div>
      )}
      {isPast && overdueEvents.length > 0 && (
        <p className="mb-3 text-sm font-semibold text-[var(--danger)]">
          この日は未完了のまま終わった項目が{overdueEvents.length}件あります。
        </p>
      )}

      {allDay.length > 0 && (
        <div className="mb-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2">
          <p className="mb-1.5 text-xs font-semibold text-[var(--dim)]">
            終日
          </p>
          <ul className="space-y-1">
            {allDayOrdered.map((ev) => (
              <li key={ev.id} className="flex items-center gap-2">
                <DoneCheck event={ev} onToggle={toggleDone} />
                <button
                  type="button"
                  className="min-w-0 flex-1 py-1 text-left"
                  aria-label={`${ev.title}を編集`}
                  onClick={() => onEditDayEvent(ev, selectedDate)}
                >
                  <span
                    className={`block truncate text-sm font-medium ${
                      ev.done
                        ? "text-[var(--dim)] line-through"
                        : "text-[var(--text)]"
                    }`}
                  >
                    {ev.title}
                  </span>
                </button>
                {ev.priority > 0 && (
                  <span className="num shrink-0 text-xs text-[var(--dim)]">
                    優先{ev.priority}
                  </span>
                )}
                {ev.done && ev.doneAt && (
                  <span className="num shrink-0 text-xs text-[var(--dim)]">
                    {fmtClock(ev.doneAt)}に済
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {dayChart}

      {visible.length === 0 && blocks.length === 0 ? (
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-5 py-10 text-center">
          <p className="text-base text-[var(--text)]">
            この日の予定はまだありません。
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              className={btnPrimary}
              onClick={() => onEditDayEvent(null, selectedDate)}
            >
              予定を追加する
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={() => onEditDayBlock(null, selectedDate)}
            >
              区間を追加する
            </button>
          </div>
          <div ref={axisScrollRef} className="mt-8 overflow-x-auto text-left">
            <div
              className="relative h-8 border-t border-[var(--border)]"
              style={{ width: DAY_CHART_W }}
              aria-hidden="true"
            >
              {hours.slice(0, 24).map((h) => (
                <span
                  key={h}
                  className="num absolute top-1 text-xs whitespace-nowrap text-[var(--dim)]"
                  style={{ left: h * DAY_PX_PER_HOUR + 3 }}
                >
                  {h}:00
                </span>
              ))}
              {isToday && (
                <span
                  className="absolute top-0 bottom-0 w-[2px] bg-[var(--danger)] opacity-80"
                  style={{ left: nowX }}
                />
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {timeline.map((entry) =>
            entry.type === "block"
              ? blockSection(entry.block)
              : eventRow(entry.event),
          )}
          {doneStandalone.map((ev) => eventRow(ev))}
        </div>
      )}

      {spill.length > 0 && (
        <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-alt)] px-3 py-2">
          <p className="mb-1 text-xs font-semibold text-[var(--dim)]">
            終わらなかった予定
          </p>
          <ul className="space-y-1">
            {spill.map((ev) => (
              <li key={ev.id} className="flex items-center gap-2">
                <DoneCheck event={ev} onToggle={toggleDone} />
                <button
                  type="button"
                  className="min-w-0 flex-1 py-1 text-left"
                  aria-label={`${ev.title}を編集`}
                  onClick={() => onEditDayEvent(ev, selectedDate)}
                >
                  <span className="block truncate text-sm font-medium text-[var(--text)]">
                    {ev.title}
                  </span>
                  <span className="num block text-xs text-[var(--dim)]">
                    元の時間{" "}
                    {ev.kind === "point"
                      ? ev.startTime
                      : `${ev.startTime}–${ev.endTime ?? ""}`}
                    {ev.priority > 0 ? ` ・ 優先${ev.priority}` : ""}
                  </span>
                </button>
                <button
                  type="button"
                  className={btnGhost}
                  disabled={moveEvent.isPending}
                  aria-label={`${ev.title}を翌日へ移す`}
                  onClick={() =>
                    moveEvent.mutate({ event: ev, date: nextDateStr })
                  }
                >
                  翌日へ移す
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
        <p className="mb-1 text-xs font-semibold text-[var(--dim)]">
          割り込みの記録
        </p>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!intTitle.trim()) {
              setIntError("割り込んだ作業の内容を入力してください");
              return;
            }
            if (
              intMinutes.trim() !== "" &&
              (!/^\d+$/.test(intMinutes.trim()) || Number(intMinutes) < 1)
            ) {
              setIntError("かかった時間は1分以上の整数で入力してください");
              return;
            }
            setIntError("");
            addInt.mutate();
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <label className="min-w-40 flex-1">
            <span className="mb-1 block text-xs text-[var(--dim)]">
              割り込んだ作業
            </span>
            <input
              {...FIELDS.addInterruption.title}
              aria-label="割り込んだ作業"
              className={inputCls}
              value={intTitle}
              onChange={(e) => setIntTitle(e.target.value)}
              placeholder="例: 連絡への返事と処理"
            />
          </label>
          <label className="w-28">
            <span className="mb-1 block text-xs text-[var(--dim)]">
              かかった時間（分・任意）
            </span>
            <input
              {...FIELDS.addInterruption.minutes}
              aria-label="かかった時間（分）"
              type="number"
              className={`${inputCls} num`}
              value={intMinutes}
              onChange={(e) => setIntMinutes(e.target.value)}
              placeholder="任意"
            />
          </label>
          <button
            type="submit"
            className={btnPrimary}
            disabled={addInt.isPending}
          >
            記録する
          </button>
        </form>
        {intError && (
          <p className="mt-2 text-sm text-[var(--danger)]">{intError}</p>
        )}
        {dayInterruptions.length > 0 && (
          <ul className="mt-3 divide-y divide-[var(--border)]">
            {dayInterruptions.map((r) => (
              <li key={r.id} className="flex items-center gap-2 py-2">
                <span className="num shrink-0 text-xs text-[var(--dim)]">
                  {fmtClock(r.createdAt)}に記録
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-[var(--text)]">
                  {r.title}
                </span>
                {r.minutes != null && (
                  <span className="num shrink-0 text-xs text-[var(--dim)]">
                    約{r.minutes}分
                  </span>
                )}
                <button
                  type="button"
                  className="shrink-0 px-1 text-xs text-[var(--dim)] underline disabled:opacity-50"
                  disabled={delInt.isPending}
                  aria-label={`${r.title}の記録を削除`}
                  onClick={() => delInt.mutate(r.id)}
                >
                  削除
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ---------- 趣味 tab (reading progress) ---------- */

const READING_GROUPS: {
  key: ReadingProgress["groupName"];
  label: string;
}[] = [
  { key: "deadline", label: "締切のある作品" },
  { key: "free", label: "締切の確定しない無料分" },
  { key: "finished", label: "読了した作品" },
];

/** The 趣味 tab: per-work reading progress in three groups （締切のある
 *  作品 / 締切の確定しない無料分 / 読了した作品）. Every text is shown
 *  exactly as stored — the values are written by setReadingProgress
 *  from the desktop tool's reading-count data, and this tab does no
 *  reading calculation of its own. Rows are display-only: there is no
 *  editing UI in this tab. The progress bar appears only on rows that
 *  carry both chapter numbers. */
function ReadingView({
  entries,
  onHelp,
}: {
  entries: ReadingProgress[];
  onHelp: () => void;
}) {
  const row = (e: ReadingProgress) => {
    const pct =
      e.currentChapter != null &&
      e.goalChapter != null &&
      e.goalChapter > 0
        ? Math.min(100, Math.max(0, (e.currentChapter / e.goalChapter) * 100))
        : null;
    const lines: { label: string; text: string }[] = [];
    if (e.todayGoalText)
      lines.push({ label: "今日の目標", text: e.todayGoalText });
    if (e.deadlineText)
      lines.push({ label: "締切", text: e.deadlineText });
    if (e.paceText) lines.push({ label: "ペース", text: e.paceText });
    return (
      <li key={e.id} className="px-3 py-3">
        <div className="text-base font-semibold text-[var(--text)]">
          {e.title}
        </div>
        {e.progressText && (
          <p className="mt-1 text-sm text-[var(--text)]">{e.progressText}</p>
        )}
        {pct != null && (
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--surface-alt)]"
            role="progressbar"
            aria-label={`${e.title}の進み具合`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pct)}
          >
            <div
              className="h-full bg-[var(--accent)]"
              style={{ width: `${pct}%` }}
            />
          </div>
        )}
        {lines.length > 0 && (
          <dl className="mt-2 space-y-1">
            {lines.map((l) => (
              <div key={l.label} className="flex gap-2 text-sm">
                <dt className="w-20 shrink-0 text-[var(--dim)]">{l.label}</dt>
                <dd className="min-w-0 text-[var(--text)]">{l.text}</dd>
              </div>
            ))}
          </dl>
        )}
        {e.note && (
          <p className="mt-2 text-sm text-[var(--dim)]">{e.note}</p>
        )}
        {e.updatedAt && (
          <p className="num mt-2 text-xs text-[var(--dim)]">
            更新：{e.updatedAt}
          </p>
        )}
      </li>
    );
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-end">
        <button
          type="button"
          onClick={onHelp}
          aria-label="画面の説明を開く"
          className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-base font-bold text-[var(--dim)]"
        >
          ？
        </button>
      </div>
      {entries.length === 0 ? (
        <p className="py-12 text-center text-sm text-[var(--dim)]">
          読書の進み具合はまだ登録されていません。
        </p>
      ) : (
        READING_GROUPS.map((g) => {
          const groupEntries = entries.filter(
            (e) => e.groupName === g.key,
          );
          if (groupEntries.length === 0) return null;
          return (
            <section key={g.key} className="mb-6">
              <h2 className="mb-2 text-base font-bold text-[var(--text)]">
                {g.label}
                <span className="num ml-2 text-sm font-normal text-[var(--dim)]">
                  {groupEntries.length}件
                </span>
              </h2>
              <ul className="divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
                {groupEntries.map(row)}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}

/* ---------- home & task tabs (merged from タスク可視化) ---------- */

type Home = ApiResponse<typeof api, "getHome">;
type StatusLine = Home["statusLines"][number];
type Recommendation = Home["recommendations"][number];
type HomeTask = Home["tasks"][number];
type TodayEvent = Home["todayEvents"][number];
type TodayBlock = Home["todayBlocks"][number];
type NearDeadline = Home["nearDeadlines"][number];

/** Why a project counts as 締切が不味い, in the space's own judgement
 *  vocabulary: a phase past its end date is 遅れ (projectStats), and the
 *  measurement judgement adds 締切超過 / 遅れ注意 (judgeProject). Pace
 *  shortfall inside a planned period never counts, matching the 遅れ
 *  definition used everywhere else in this space. */
function projectRiskReasons(
  project: Project,
  phases: Phase[],
  measurements: Measurement[],
  today: number,
): string[] {
  const stats = projectStats(project, phases, today);
  const reasons: string[] = [];
  for (const o of stats.overdue) {
    reasons.push(`工程「${o.phase.name}」が${o.days}日遅れ`);
  }
  const judge = judgeProject(project, measurements, today);
  if (judge.level === "over") reasons.push("締切超過");
  else if (judge.level === "warn")
    reasons.push(`遅れ注意（物差し${fmtNum(judge.rulerDays ?? 0)}日）`);
  return reasons;
}

/** Preset choices for status lines, keyed by label. Every status line
 *  is edited through this pull-down form: the presets plus その他,
 *  which switches to a free-text input so a value outside the presets
 *  is never blocked. There is no plain free-text value field. Labels
 *  without a preset list get a pull-down with その他 only. The
 *  pull-down changes only the current value of the day; standing facts
 *  (fixed rules) live in STATUS_RULES below, not in the values. */
const STATUS_PRESETS: Record<string, string[]> = {
  所在: ["在宅", "外出中"],
  入浴: ["入浴中", "入浴済み", "未入浴"],
  "就寝・起床": ["起床", "就寝"],
  勤務: ["勤務中", "退勤済み", "休み"],
  Obsidian: ["未起動", "起動中"],
  専用ブラウザ: ["空き", "使用中"],
  "Discord 会議室": ["使用中", "未使用", "夜間休止", "緊急会議中"],
  "Discord 魔術フォーラム": ["使用中", "休止"],
};
const STATUS_OTHER = "__other__";

/** 勤務形態 choices for the 勤務 line's auxiliary display. The 勤務
 *  line's value is the work state itself (STATUS_PRESETS above); the
 *  勤務形態 rides beside it as the small grey auxiliary, and 残業 is a
 *  separate on/off mark shown small and red only when present. */
const WORK_FORM_PRESETS = ["リモート", "出勤"];

/** Fixed rules for a status line, keyed by label. These are standing
 *  facts about the item, kept apart from its current value: they are
 *  shown read-only in the line's 詳細 view and cannot be edited from
 *  the status screens. */
const STATUS_RULES: Record<string, string[]> = {
  Obsidian: [
    "保管庫の整理など、Obsidianを閉じた状態で実行する作業があるため、起動しているかどうかを記録する",
  ],
  専用ブラウザ: [
    "担当が作業に使う専用プロファイルで、ログインの引き継ぎが成立している",
  ],
  勤務: [
    "勤務の基本形：月曜・水曜は客先勤務、火曜・木曜・金曜はリモート勤務",
    "勤務時間は09:30頃〜17:45頃で、残業で18時過ぎまでになることが多い",
    "月曜・水曜は19時頃に帰宅し、その後に夕飯の買い物が入る",
    "勤務が終わったかどうかは、定時頃にDiscordでメンションが来るので、それに答えて知らせる",
  ],
  "Discord 会議室": [
    "会議室は21時から8時まで使わない（泉さんの指示で緊急に開く場合を除く）",
    "会議の整理は継之、Discordの管理と責任は紡",
  ],
  "Discord 魔術フォーラム": [
    "夜間だけ使うもので、昼間は「休止」になる",
  ],
};

/** Display labels for where a status update came from. The normal
 *  provenance shown for a line is one of these three, plus the update
 *  time; a free-text note is written only for special content. */
type StatusSource = "self" | "manual" | "auto";
const STATUS_SOURCE_LABEL: Record<StatusSource, string> = {
  self: "自己申告",
  manual: "手動入力",
  auto: "自動",
};

/** Urgency colour for a recommendation in the 締切のあること group:
 *  red when the deadline is within 24 hours (or already past), orange
 *  within 3 days, otherwise undefined (the normal text colour). */
function recUrgencyColor(deadline: string | null): string | undefined {
  if (!deadline) return undefined;
  const t = new Date(deadline).getTime();
  if (Number.isNaN(t)) return undefined;
  const diff = t - Date.now();
  if (diff <= 24 * 3600_000) return "var(--danger)";
  if (diff <= 3 * 24 * 3600_000) return "var(--warn)";
  return undefined;
}

/** "2026-12-03 21:57" in the viewer's local time, from an ISO string. */
function fmtUpdatedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function StatusLineModal({
  line,
  groups,
  onClose,
}: {
  line: StatusLine | null;
  groups: string[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [groupName, setGroupName] = useState(line?.groupName ?? groups[0] ?? "人の状態");
  const [label, setLabel] = useState(line?.label ?? "");
  const [value, setValue] = useState(line?.value ?? "");
  const [subValue, setSubValue] = useState(line?.subValue ?? "");
  const [overtime, setOvertime] = useState(line?.overtime ?? false);
  const [source, setSource] = useState<"" | StatusSource>(
    line?.source ?? "",
  );
  const [note, setNote] = useState(line?.note ?? "");
  const [otherMode, setOtherMode] = useState(false);
  const [error, setError] = useState("");
  const presets = STATUS_PRESETS[label.trim()] ?? [];
  const isPresetValue = presets.includes(value);
  // Free-text mode: explicitly chosen via その他, or the stored value is
  // not one of the presets (e.g. an older free-text value).
  const otherActive = otherMode || (value !== "" && !isPresetValue);
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["home"] });
  const save = useMutation({
    mutationFn: async () => {
      if (line) {
        return await api.updateStatusLine({
          id: line.id,
          label,
          value,
          subValue,
          overtime,
          source: source === "" ? null : source,
          note,
        });
      }
      return await api.addStatusLine({
        groupName,
        label,
        value,
        subValue,
        overtime,
        source: source === "" ? null : source,
        note,
      });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : String(e)),
  });
  const del = useMutation({
    mutationFn: async () => {
      if (!line) throw new Error("no line");
      return await api.deleteStatusLine({ id: line.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : String(e)),
  });
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!label.trim() || !value.trim()) {
      setError("項目名と状態の両方を入力してください。");
      return;
    }
    save.mutate();
  };
  return (
    <Modal title={line ? "状態を編集" : "状態を追加"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {!line && (
          <Field label="グループ">
            <select
              aria-label="グループ"
              className={inputCls}
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
            >
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="項目名">
          <input
            {...FIELDS.updateStatusLine.label}
            className={inputCls}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </Field>
        <Field label="状態">
          <div className="space-y-2">
            <select
              aria-label="状態"
              className={inputCls}
              value={otherActive ? STATUS_OTHER : value}
              onChange={(e) => {
                const v = e.target.value;
                if (v === STATUS_OTHER) {
                  setOtherMode(true);
                  if (isPresetValue) setValue("");
                } else {
                  setOtherMode(false);
                  setValue(v);
                }
              }}
            >
              <option value="" disabled>
                選んでください
              </option>
              {presets.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              <option value={STATUS_OTHER}>その他</option>
            </select>
            {otherActive && (
              <input
                {...FIELDS.updateStatusLine.value}
                aria-label="状態（その他）"
                className={inputCls}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            )}
          </div>
        </Field>
        {label.trim() === "勤務" ? (
          <>
            <Field label="勤務形態（値の横に小さい灰色の文字で出ます）">
              <select
                aria-label="勤務形態"
                className={inputCls}
                value={subValue}
                onChange={(e) => setSubValue(e.target.value)}
              >
                <option value="">なし</option>
                {WORK_FORM_PRESETS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </Field>
            <label className="flex min-h-8 items-center gap-2 text-sm text-[var(--text)]">
              <input
                type="checkbox"
                aria-label="残業"
                checked={overtime}
                onChange={(e) => setOvertime(e.target.checked)}
              />
              残業（あるときだけ、値の横に小さい赤字で出ます）
            </label>
          </>
        ) : (
          <Field label="補助表示（値の横に出る小さい文字。無ければ空）">
            <input
              {...FIELDS.updateStatusLine.subValue}
              className={inputCls}
              value={subValue}
              onChange={(e) => setSubValue(e.target.value)}
            />
          </Field>
        )}
        <Field label="更新の出所">
          <select
            aria-label="更新の出所"
            className={inputCls}
            value={source}
            onChange={(e) => setSource(e.target.value as "" | StatusSource)}
          >
            <option value="">未設定</option>
            <option value="self">{STATUS_SOURCE_LABEL.self}</option>
            <option value="manual">{STATUS_SOURCE_LABEL.manual}</option>
            <option value="auto">{STATUS_SOURCE_LABEL.auto}</option>
          </select>
        </Field>
        <Field label="注記（特別な内容のときだけ）">
          <input
            {...FIELDS.updateStatusLine.note}
            className={inputCls}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
          {line && (
            <button
              type="button"
              className={btnDanger}
              disabled={del.isPending}
              onClick={() => del.mutate()}
            >
              削除
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** Read-only detail for one status line: the current value, when it was
 *  last updated, and the fixed rules for that item. Rules are standing
 *  facts kept apart from the current value; nothing here can edit them. */
function StatusLineDetailModal({
  line,
  onClose,
}: {
  line: StatusLine;
  onClose: () => void;
}) {
  const rules = STATUS_RULES[line.label] ?? [];
  return (
    <Modal title={`状態の詳細：${line.label}`} onClose={onClose}>
      <dl className="space-y-3">
        <div>
          <dt className="text-sm font-semibold text-[var(--dim)]">いまの状態</dt>
          <dd className="mt-0.5 text-base text-[var(--text)]">
            {line.value}
            {line.subValue && (
              <span
                className="ml-2 text-sm"
                style={{
                  color:
                    line.subValue === "残業"
                      ? "var(--danger)"
                      : "var(--dim)",
                }}
              >
                {line.subValue}
              </span>
            )}
            {line.overtime && (
              <span
                className="ml-2 text-sm"
                style={{ color: "var(--danger)" }}
              >
                残業
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-sm font-semibold text-[var(--dim)]">更新日時</dt>
          <dd className="mt-0.5 text-base text-[var(--text)]">
            {line.updatedAt ? fmtUpdatedAt(line.updatedAt) : "記録なし"}
          </dd>
        </div>
        <div>
          <dt className="text-sm font-semibold text-[var(--dim)]">更新の出所</dt>
          <dd className="mt-0.5 text-base text-[var(--text)]">
            {line.source ? STATUS_SOURCE_LABEL[line.source] : "未設定"}
          </dd>
        </div>
        {line.note && (
          <div>
            <dt className="text-sm font-semibold text-[var(--dim)]">注記</dt>
            <dd className="mt-0.5 text-base text-[var(--text)]">{line.note}</dd>
          </div>
        )}
        {rules.length > 0 && (
          <div>
            <dt className="text-sm font-semibold text-[var(--dim)]">
              固定のルール
            </dt>
            <dd className="mt-0.5">
              <ul className="list-disc space-y-1 pl-5 text-base text-[var(--text)]">
                {rules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </Modal>
  );
}

type RecGroup = "deadline" | "other";
const REC_GROUP_HEADINGS: { key: RecGroup; heading: string }[] = [
  { key: "deadline", heading: "締切のあること" },
  { key: "other", heading: "その他のこと（日々少しずつ）" },
];
type RecRow = {
  badge: string;
  title: string;
  body: string;
  groupName: RecGroup;
  deadline: string;
};

function RecommendationsModal({
  recommendations,
  onClose,
}: {
  recommendations: Recommendation[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<RecRow[]>(
    recommendations.map((r) => ({
      badge: r.badge,
      title: r.title,
      body: r.body,
      groupName: r.groupName,
      deadline: r.deadline ?? "",
    })),
  );
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: async () =>
      await api.setRecommendations({
        recommendations: rows.map((r) => ({
          badge: r.badge,
          title: r.title,
          body: r.body,
          groupName: r.groupName,
          deadline: r.deadline ? r.deadline : null,
        })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["home"] });
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : String(e)),
  });
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (rows.some((r) => !r.title.trim())) {
      setError("おすすめの題名が空の行があります。");
      return;
    }
    save.mutate();
  };
  const setRow = (i: number, patch: Partial<RecRow>) =>
    setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Modal title="今のおすすめを編集" onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        {REC_GROUP_HEADINGS.map(({ key, heading }) => {
          const groupRows = rows
            .map((r, i) => ({ r, i }))
            .filter(({ r }) => r.groupName === key);
          return (
            <div key={key} className="space-y-3">
              <h3 className="text-sm font-bold text-[var(--dim)]">{heading}</h3>
              {groupRows.map(({ r, i }, gi) => (
                <div
                  key={i}
                  className="space-y-2 border-b border-[var(--border)] pb-3"
                >
                  <div className="flex gap-2">
                    <input
                      aria-label={`${heading}${gi + 1}のバッジ`}
                      className={`${inputCls} w-32 shrink-0`}
                      value={r.badge}
                      placeholder="いちばんおすすめ"
                      onChange={(e) => setRow(i, { badge: e.target.value })}
                    />
                    <input
                      aria-label={`${heading}${gi + 1}の題名`}
                      className={inputCls}
                      value={r.title}
                      placeholder="題名"
                      onChange={(e) => setRow(i, { title: e.target.value })}
                    />
                    <button
                      type="button"
                      className={btnDanger}
                      aria-label={`${heading}${gi + 1}を削除`}
                      onClick={() =>
                        setRows((prev) => prev.filter((_, j) => j !== i))
                      }
                    >
                      削除
                    </button>
                  </div>
                  {key === "deadline" && (
                    <label className="flex items-center gap-2 text-sm text-[var(--dim)]">
                      締切
                      <input
                        type="datetime-local"
                        aria-label={`${heading}${gi + 1}の締切`}
                        className={inputCls}
                        value={r.deadline}
                        onChange={(e) =>
                          setRow(i, { deadline: e.target.value })
                        }
                      />
                    </label>
                  )}
                  <textarea
                    aria-label={`${heading}${gi + 1}の本文`}
                    className={inputCls}
                    rows={2}
                    value={r.body}
                    placeholder="本文"
                    onChange={(e) => setRow(i, { body: e.target.value })}
                  />
                </div>
              ))}
              {groupRows.length < 3 && (
                <button
                  type="button"
                  className={btnGhost}
                  onClick={() =>
                    setRows((prev) => [
                      ...prev,
                      {
                        badge: "",
                        title: "",
                        body: "",
                        groupName: key,
                        deadline: "",
                      },
                    ])
                  }
                >
                  {heading}に追加
                </button>
              )}
            </div>
          );
        })}
        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
        <div className="pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
        </div>
      </form>
    </Modal>
  );
}

function HomeView({
  projects,
  phases,
  measurements,
  home,
  today,
  onProjectTap,
  onHelp,
}: {
  projects: Project[];
  phases: Phase[];
  measurements: Measurement[];
  home: Home;
  today: number;
  onProjectTap: (p: Project) => void;
  onHelp: () => void;
}) {
  const [editingLine, setEditingLine] = useState<StatusLine | null>(null);
  const [addingLine, setAddingLine] = useState(false);
  const [detailLine, setDetailLine] = useState<StatusLine | null>(null);
  const [selectedTask, setSelectedTask] = useState<HomeTask | null>(null);
  const [editingRecs, setEditingRecs] = useState(false);
  // Collapsible home sections, all closed by default.
  const [openSections, setOpenSections] = useState<Record<string, boolean>>(
    {},
  );
  const toggleSection = (key: string) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  // 現在時刻（JST、分）は「今日の予定の残り」の出し分けに使う。開いた
  // まま時間が過ぎても一覧が追いつくよう、30秒ごとに取り直す（今日の
  // 予定タブの現在時刻の線と同じ持ち方）。
  const [nowMin, setNowMin] = useState(jstNowMin);
  useEffect(() => {
    const id = setInterval(() => setNowMin(jstNowMin()), 30_000);
    return () => clearInterval(id);
  }, []);

  const active = projects.filter(
    (p) => p.status === "active" && p.parentId == null,
  );
  const risky = active
    .map((p) => ({ project: p, reasons: projectRiskReasons(p, phases, measurements, today) }))
    .filter((r) => r.reasons.length > 0)
    .sort((a, b) => cmpDeadline(a.project, b.project));
  const prize = active
    .filter((p) => p.venue.trim() !== "")
    .sort(cmpDeadline);
  const riskyPrize = risky.filter((r) => r.project.venue.trim() !== "");
  const prizePick = riskyPrize[0] ?? null;
  const nearestPrize = prize[0] ?? null;
  const otherPrizes = prize.filter(
    (p) => p.id !== (prizePick?.project.id ?? nearestPrize?.id ?? -1),
  );
  // 賞の受け皿: 締切が不味い賞があればそれを、無ければ一番近い賞。
  // 賞のタスクの節の先頭と、近い締切が空のときの近い締切ブロックで使う。
  const prizeFallback =
    prizePick ??
    (nearestPrize ? { project: nearestPrize, reasons: [] as string[] } : null);

  const groups: string[] = [];
  for (const line of home.statusLines) {
    if (!groups.includes(line.groupName)) groups.push(line.groupName);
  }

  // 上段の3ブロックの材料。予定の残りは getHome が返した今日の予定の
  // うち、まだ終わっていない時間帯のもの。出し分けは時刻だけで行い、
  // 済みかどうかは見ない：範囲は終了時刻（無ければ開始時刻）、時点は
  // その時刻が現在時刻（JST）より後なら出し、終日はその日は出す。
  // ペースは表示のときにここで計算する（下の paceText）。読書は外部の
  // ジョブが保存した表示文をそのまま、近い締切は getHome が計算した
  // 一覧を使う。
  const remainingEvents = home.todayEvents.filter((e) => {
    if (e.kind === "all_day") return true;
    const endMin =
      e.kind === "range" && e.endTime
        ? timeToMin(e.endTime)
        : timeToMin(e.startTime);
    return endMin > nowMin;
  });
  const doneEventCount = home.todayEvents.filter((e) => e.done).length;
  // ペースの表示文は、保存された値ではなく表示時点の現在時刻（JST）で
  // 計算する。「終わった時間帯」は、範囲は終了時刻（無ければ開始時刻）、
  // 時点はその時刻が現在時刻を過ぎたもの。終日は数えない（全件数には
  // 含める）。残りは全件数から終わった時間帯の件数を引いた数。予定が
  // 1件も無い日はペースの行自体を出さない。
  const paceFinishedCount = home.todayEvents.filter((e) => {
    if (e.kind === "all_day") return false;
    const endMin =
      e.kind === "range" && e.endTime
        ? timeToMin(e.endTime)
        : timeToMin(e.startTime);
    return endMin <= nowMin;
  }).length;
  const paceText =
    home.todayEvents.length > 0
      ? `${Math.floor(nowMin / 60)}時時点：終わった時間帯${paceFinishedCount}件、残り${home.todayEvents.length - paceFinishedCount}件（全${home.todayEvents.length}件）`
      : null;
  /* 区間と単独の予定の並びは今日の予定タブと同じ: 区間は開始時刻の位置に
   * 置き、中の予定は済んだものを区間の下へ送る。単独の予定のうち済んだ
   * ものは一覧の最下部へ送る。済み同士・未済み同士は時刻順を保つ。 */
  const remainingBlocks = home.todayBlocks
    .map((b) => {
      const members = remainingEvents.filter((e) => e.blockId === b.id);
      return {
        block: b,
        members: [
          ...members.filter((e) => !e.done),
          ...members.filter((e) => e.done),
        ],
        remaining: members.filter((e) => !e.done).length,
      };
    })
    .filter((x) => x.members.length > 0);
  const standaloneRemaining = remainingEvents.filter(
    (e) => e.blockId == null,
  );
  type HomeEntry =
    | {
        type: "block";
        block: TodayBlock;
        members: TodayEvent[];
        remaining: number;
        startMin: number;
      }
    | { type: "event"; event: TodayEvent; startMin: number };
  const homeEntries: HomeEntry[] = [
    ...remainingBlocks.map(
      (x): HomeEntry => ({
        type: "block",
        block: x.block,
        members: x.members,
        remaining: x.remaining,
        startMin: timeToMin(x.block.startTime),
      }),
    ),
    ...standaloneRemaining
      .filter((e) => !e.done)
      .map(
        (e): HomeEntry => ({
          type: "event",
          event: e,
          startMin: timeToMin(e.startTime),
        }),
      ),
  ].sort(
    (a, b) =>
      a.startMin - b.startMin ||
      (a.type === b.type ? 0 : a.type === "block" ? -1 : 1),
  );
  const homeDoneStandalone = standaloneRemaining.filter((e) => e.done);
  const eventTimeLabel = (e: TodayEvent): string => {
    if (e.kind === "all_day") return "";
    if (e.kind === "range" && e.endTime)
      return `${e.startTime}〜${e.endTime}`;
    return e.startTime;
  };
  const nearUrgencyColor = (
    u: NearDeadline["urgency"],
  ): string | undefined =>
    u === "red"
      ? "var(--danger)"
      : u === "orange"
        ? "var(--warn)"
        : undefined;
  const nearDaysLabel = (n: NearDeadline): string =>
    n.daysLeft < 0
      ? `${-n.daysLeft}日超過`
      : n.daysLeft === 0
        ? "今日"
        : `あと${n.daysLeft}日`;
  const nearDeadlineLabel = (n: NearDeadline): string => {
    const date = fmtJP(n.deadline.slice(0, 10));
    return n.deadline.length > 10
      ? `${date} ${n.deadline.slice(11, 16)}`
      : date;
  };

  const projectRow = (
    p: Project,
    reasons: string[],
    accent: boolean,
  ) => (
    <button
      key={p.id}
      type="button"
      onClick={() => onProjectTap(p)}
      className="block h-full w-full bg-[var(--surface)] px-3 py-3 text-left"
    >
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-base font-bold text-[var(--text)]">{p.title}</span>
        <span className="text-sm text-[var(--dim)]">{p.venue}</span>
      </span>
      <span className="mt-0.5 block text-sm text-[var(--dim)]">
        {p.deadline
          ? `締切 ${fmtJP(p.deadline)}（${fmtDaysLeft(today, parseD(p.deadline))}）`
          : "締切なし"}
        ・担当 {OWNER_LABEL[p.owner]}
      </span>
      {reasons.length > 0 && (
        <span
          className="mt-1 block text-sm font-semibold"
          style={{ color: accent ? "var(--danger)" : "var(--warn)" }}
        >
          {reasons.join("／")}
        </span>
      )}
    </button>
  );

  /** Collapsible section heading: the whole heading toggles the body,
   *  which starts closed. `extra` renders controls (e.g. 編集) beside
   *  the toggle, outside the toggle button itself. */
  const sectionHeader = (
    key: string,
    title: string,
    count?: number,
    extra?: ReactNode,
    countClassName = "",
  ) => (
    <div className="flex items-center gap-2 border-b-2 border-[var(--text)] pb-1">
      <button
        type="button"
        aria-expanded={!!openSections[key]}
        aria-label={`「${title}」を開閉`}
        onClick={() => toggleSection(key)}
        className="flex flex-1 items-baseline gap-2 text-left"
      >
        <span aria-hidden="true" className="text-xs text-[var(--dim)]">
          {openSections[key] ? "▾" : "▸"}
        </span>
        <span className="text-base font-bold">{title}</span>
        {count != null && (
          <span
            className={`text-sm font-normal text-[var(--dim)] ${countClassName}`}
          >
            {count}件
          </span>
        )}
      </button>
      {extra}
    </div>
  );

  /** Plain heading for the always-open top blocks, in the same style
   *  as the collapsible section headings but without the toggle. */
  const blockHeader = (title: string, count?: number) => (
    <div className="flex items-baseline gap-2 border-b-2 border-[var(--text)] pb-1">
      <span className="text-base font-bold">{title}</span>
      {count != null && (
        <span className="text-sm font-normal text-[var(--dim)]">
          {count}件
        </span>
      )}
    </div>
  );

  /** One status line: small label, large bold value, then the small
   *  auxiliary label beside it (grey; on the 勤務 line this is the
   *  勤務形態), then a small red 残業 when the overtime mark is set,
   *  then the update time and source on their own small line. */
  const statusRow = (l: StatusLine, strip = false) => (
    <div
      key={l.id}
      className={`flex items-start gap-2 px-3 py-2 ${strip ? "lg:px-0" : ""}`}
    >
      <div className="min-w-0 flex-1">
        <dt className="text-xs text-[var(--dim)]">{l.label}</dt>
        <dd className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-lg font-bold leading-snug text-[var(--text)]">
            {l.value}
          </span>
          {l.subValue && (
            <span
              className="text-xs"
              style={{
                color:
                  l.subValue === "残業" ? "var(--danger)" : "var(--dim)",
              }}
            >
              {l.subValue}
            </span>
          )}
          {l.overtime && (
            <span className="text-xs" style={{ color: "var(--danger)" }}>
              残業
            </span>
          )}
        </dd>
        {(l.updatedAt || l.source) && (
          <dd className="text-xs text-[var(--dim)]">
            更新 {l.updatedAt ? fmtUpdatedAt(l.updatedAt) : "―"}
            {l.source && ` ・ ${STATUS_SOURCE_LABEL[l.source]}`}
          </dd>
        )}
        {l.note && (
          <dd className="text-xs text-[var(--dim)]">{l.note}</dd>
        )}
      </div>
      <span className="flex shrink-0 gap-1">
        <button
          type="button"
          className={btnGhost}
          aria-label={`状態「${l.label}」の詳細`}
          onClick={() => setDetailLine(l)}
        >
          詳細
        </button>
        <button
          type="button"
          className={btnGhost}
          aria-label={`状態「${l.label}」を編集`}
          onClick={() => setEditingLine(l)}
        >
          編集
        </button>
      </span>
    </div>
  );

  /** Rows of 人の状態 carry a 泉さん / 押田 subheading: every line but
   *  勤務 is 泉さん's; 勤務 is 押田's. */
  const personRows = (lines: StatusLine[], strip = false): ReactNode[] => {
    const out: ReactNode[] = [];
    let lastPerson = "";
    for (const l of lines) {
      const person = l.label === "勤務" ? "押田" : "泉さん";
      if (person !== lastPerson) {
        out.push(
          <div
            key={`person-${person}`}
            className={`px-3 pb-0.5 pt-2 text-xs font-bold text-[var(--accent)] ${strip ? "lg:px-0" : ""}`}
          >
            {person}
          </div>,
        );
        lastPerson = person;
      }
      out.push(statusRow(l, strip));
    }
    return out;
  };

  /** Status group section. When `stripClass` is given, the section is
   *  one of the narrow cards of the PC top strip (fixed width, ruled
   *  separation, count in the heading); otherwise it renders as the
   *  plain full-width section used on the phone layout and for extra
   *  groups. */
  const statusGroupSection = (g: string, stripClass?: string) => {
    const lines = home.statusLines.filter((l) => l.groupName === g);
    if (lines.length === 0) return null;
    const key = `status:${g}`;
    const strip = stripClass != null;
    return (
      <section
        key={g}
        aria-label={g}
        className={
          strip
            ? `lg:w-[296px] lg:flex-none lg:border-r lg:border-[var(--border)] lg:px-4 lg:py-3 lg:last:border-r-0 ${stripClass}`
            : undefined
        }
      >
        {sectionHeader(
          key,
          g,
          strip ? lines.length : undefined,
          undefined,
          strip ? "hidden lg:inline" : "",
        )}
        {!!openSections[key] && (
          <dl
            className={`mt-1 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)] ${strip ? "lg:border-y-0 lg:bg-transparent" : ""}`}
          >
            {g === "人の状態"
              ? personRows(lines, strip)
              : lines.map((l) => statusRow(l, strip))}
          </dl>
        )}
      </section>
    );
  };

  const STATUS_GROUP_ORDER = ["人の状態", "ツールの状態", "作業と返事の状態"];
  const extraGroups = groups.filter((g) => !STATUS_GROUP_ORDER.includes(g));

  return (
    <div>
      {/* 上段の帯とツールバー。狭い幅では従来通り縦に積み、ツールバーは
          近い締切と状態の間に置く（帯の div は contents にして並びを
          そのまま外側の flex に委ねる）。広い幅ではツールバーを帯の上に
          置き、6ブロックを細幅カードで1列に並べて横スクロールにする。
          カード同士の隙間は無く、区切りは罫線で付ける */}
      <div className="flex flex-col">
        <div className="order-4 mt-7 flex items-center justify-end gap-2 lg:order-none lg:mt-0 lg:mb-3">
          <button
            type="button"
            className={btnGhost}
            onClick={() => setAddingLine(true)}
          >
            状態を追加
          </button>
          <button
            type="button"
            onClick={onHelp}
            aria-label="画面の説明を開く"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-base font-bold text-[var(--dim)]"
          >
            ？
          </button>
        </div>
        {groups.length === 0 && (
          <p className="order-8 py-4 text-sm text-[var(--dim)] lg:order-none">
            状態はまだ登録されていません。
          </p>
        )}
        <div className="contents lg:flex lg:items-start lg:overflow-x-auto lg:border lg:border-[var(--border)] lg:bg-[var(--surface)]">
        <section
          aria-label="今日の予定の残り"
          className="order-1 lg:order-none lg:w-[296px] lg:flex-none lg:border-r lg:border-[var(--border)] lg:px-4 lg:py-3 lg:last:border-r-0"
        >
          {sectionHeader(
            "todayEvents",
            "今日の予定の残り",
            remainingEvents.length,
            undefined,
            "hidden lg:inline",
          )}
          {!!openSections["todayEvents"] && (
            <>
              {paceText && (
                <p className="px-3 pt-2 text-sm lg:px-0">{paceText}</p>
              )}
              {home.todayEvents.length === 0 &&
              home.todayBlocks.length === 0 ? (
                <p className="py-3 text-sm text-[var(--dim)]">
                  今日の予定はありません
                </p>
              ) : remainingEvents.length === 0 ? (
                <p className="py-3 text-sm">
                  今日の予定の残りはありません
                  <span className="ml-2 text-[var(--dim)]">
                    済み {doneEventCount}件
                  </span>
                </p>
              ) : (
                <>
                  <ul className="mt-1 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)] lg:border-y-0 lg:bg-transparent">
                    {homeEntries.map((entry) =>
                      entry.type === "block" ? (
                        <li key={`block-${entry.block.id}`} className="px-3 py-2">
                          <div className="flex items-baseline gap-2">
                            <span className="num shrink-0 text-sm font-bold">
                              {entry.block.startTime}〜{entry.block.endTime}
                            </span>
                            {entry.block.title && (
                              <span className="text-sm font-semibold">
                                {entry.block.title}
                              </span>
                            )}
                            <span className="num ml-auto shrink-0 text-xs text-[var(--dim)]">
                              残り{entry.remaining}件
                            </span>
                          </div>
                          <ul className="mt-1 space-y-1">
                            {entry.members.map((e) => (
                              <li
                                key={e.id}
                                className="flex items-baseline gap-2 pl-1"
                              >
                                <span className="num shrink-0 text-sm text-[var(--dim)]">
                                  {e.startTime}
                                </span>
                                <span
                                  className={`text-base ${
                                    e.done
                                      ? "text-[var(--dim)] line-through"
                                      : ""
                                  }`}
                                >
                                  {e.title}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </li>
                      ) : (
                        <li
                          key={`ev-${entry.event.id}`}
                          className="flex items-baseline gap-2 px-3 py-2"
                        >
                          {eventTimeLabel(entry.event) && (
                            <span className="num shrink-0 text-sm text-[var(--dim)]">
                              {eventTimeLabel(entry.event)}
                            </span>
                          )}
                          <span className="text-base">
                            {entry.event.title}
                          </span>
                        </li>
                      ),
                    )}
                    {homeDoneStandalone.map((e) => (
                      <li
                        key={`done-${e.id}`}
                        className="flex items-baseline gap-2 px-3 py-2"
                      >
                        {eventTimeLabel(e) && (
                          <span className="num shrink-0 text-sm text-[var(--dim)]">
                            {eventTimeLabel(e)}
                          </span>
                        )}
                        <span className="text-base text-[var(--dim)] line-through">
                          {e.title}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-sm text-[var(--dim)]">
                    済み {doneEventCount}件
                  </p>
                </>
              )}
            </>
          )}
        </section>

        <section
          aria-label="読書の今日の分"
          className="order-2 mt-5 lg:order-none lg:mt-0 lg:w-[296px] lg:flex-none lg:border-r lg:border-[var(--border)] lg:px-4 lg:py-3 lg:last:border-r-0"
        >
          {blockHeader("読書の今日の分", home.readingToday.length)}
          {home.readingToday.length === 0 ? (
            <p className="py-3 text-sm text-[var(--dim)]">
              今日の分はありません
            </p>
          ) : (
            <ul className="mt-1 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)] lg:border-y-0 lg:bg-transparent">
              {home.readingToday.map((r) => (
                <li key={r.id} className="px-3 py-2">
                  <span className="block text-base font-bold">{r.title}</span>
                  {r.text && (
                    <span className="mt-0.5 block text-sm">{r.text}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section
          aria-label="近い締切"
          className="order-3 mt-5 lg:order-none lg:mt-0 lg:w-[296px] lg:flex-none lg:border-r lg:border-[var(--border)] lg:px-4 lg:py-3 lg:last:border-r-0"
        >
          {blockHeader("近い締切", home.nearDeadlines.length)}
          {home.nearDeadlines.length === 0 ? (
            <>
              <p className="py-3 text-sm text-[var(--dim)]">
                3日以内の締切はありません
              </p>
              {/* 3日以内の締切が無いときも、賞のタスクの節と同じ受け皿
                  （締切が不味い賞があればそれを、無ければ一番近い賞）を
                  このブロックの中に出す。 */}
              {prizeFallback && (
                <div className="border-y border-[var(--border)] bg-[var(--surface)] lg:border-y-0 lg:bg-transparent">
                  {projectRow(
                    prizeFallback.project,
                    prizeFallback.reasons,
                    !!prizePick,
                  )}
                </div>
              )}
            </>
          ) : (
            <ul className="mt-1 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)] lg:border-y-0 lg:bg-transparent">
              {home.nearDeadlines.map((n) => {
                const color = nearUrgencyColor(n.urgency);
                return (
                  <li key={`${n.title}-${n.deadline}`} className="px-3 py-2">
                    <span
                      className="block text-base font-bold"
                      style={color ? { color } : undefined}
                    >
                      {n.title}
                    </span>
                    <span
                      className="mt-0.5 block text-sm"
                      style={color ? { color } : undefined}
                    >
                      締切 {nearDeadlineLabel(n)}（{nearDaysLabel(n)}）
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {statusGroupSection("人の状態", "order-5 mt-1 lg:order-none lg:mt-0")}
        {statusGroupSection("ツールの状態", "order-6 mt-5 lg:order-none lg:mt-0")}
        {statusGroupSection("作業と返事の状態", "order-7 mt-5 lg:order-none lg:mt-0")}
        </div>
      </div>
      {extraGroups.map((g) => (
        <div key={g} className="mt-5">
          {statusGroupSection(g)}
        </div>
      ))}

      {/* 今のおすすめ：横幅いっぱい。上段「締切のあること」3件、下段
          「その他のこと」3件、各グループに小見出し付き */}
      <section aria-label="今のおすすめ" className="mt-6">
        {sectionHeader(
          "recs",
          "今のおすすめ",
          home.recommendations.length,
          <button
            type="button"
            className={btnGhost}
            onClick={() => setEditingRecs(true)}
          >
            編集
          </button>,
        )}
        {!!openSections["recs"] && (
          <>
            {home.recommendations.length === 0 && (
              <p className="py-4 text-sm text-[var(--dim)]">
                おすすめはまだ登録されていません。
              </p>
            )}
            {REC_GROUP_HEADINGS.map(({ key, heading }) => {
              const items = home.recommendations
                .filter((r) => r.groupName === key)
                .slice(0, 3);
              if (items.length === 0) return null;
              return (
                <div key={key} className="mt-3">
                  <h3 className="text-sm font-bold text-[var(--dim)]">
                    {heading}
                  </h3>
                  <ol className="mt-1 grid gap-px border border-[var(--border)] bg-[var(--border)] sm:grid-cols-3 lg:flex lg:gap-0 lg:border-0 lg:bg-transparent">
                    {items.map((r, i) => {
                      const urgency =
                        key === "deadline"
                          ? recUrgencyColor(r.deadline)
                          : undefined;
                      const badgeText =
                        r.badge ||
                        (key === "deadline"
                          ? i === 0
                            ? "いちばんおすすめ"
                            : "次点"
                          : "");
                      return (
                        <li
                          key={r.id}
                          className="bg-[var(--surface)] px-3 py-2.5 lg:-ml-px lg:w-[280px] lg:flex-none lg:border lg:border-[var(--border)] lg:first:ml-0"
                        >
                          {badgeText && (
                            <span
                              className={`inline-block rounded-full px-2 py-0.5 text-xs font-bold ${
                                key === "deadline" && i === 0
                                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                                  : "bg-[var(--surface-alt)] text-[var(--dim)]"
                              }`}
                            >
                              {badgeText}
                            </span>
                          )}
                          <span
                            className="mt-1 block text-base font-bold"
                            style={
                              urgency ? { color: urgency } : undefined
                            }
                          >
                            {r.title}
                          </span>
                          {key === "deadline" && r.deadline && (
                            <span
                              className="mt-0.5 block text-xs font-bold"
                              style={
                                urgency ? { color: urgency } : undefined
                              }
                            >
                              締切 {fmtUpdatedAt(r.deadline)}
                            </span>
                          )}
                          {r.body && (
                            <span className="mt-0.5 block text-sm leading-relaxed text-[var(--text)]">
                              {r.body}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </div>
              );
            })}
          </>
        )}
      </section>

      {/* 締切が不味いタスク */}
      {risky.length > 0 && (
        <section aria-label="締切が不味いタスク" className="mt-7">
          <div className="border-b-2 pb-1.5" style={{ borderColor: "var(--danger)" }}>
            <h2 className="text-lg font-bold" style={{ color: "var(--danger)" }}>
              締切が不味いタスク
              <span className="ml-2 text-sm">{risky.length}件</span>
            </h2>
          </div>
          <div className="mt-1 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)]">
            {risky.map((r) => projectRow(r.project, r.reasons, true))}
          </div>
        </section>
      )}

      {/* 賞のタスク */}
      <section aria-label="賞のタスク" className="mt-7">
        <div className="border-b-2 border-[var(--text)] pb-1.5">
          <h2 className="text-lg font-bold">
            賞のタスク
            <span className="ml-2 text-sm font-normal text-[var(--dim)]">
              {prizePick
                ? "締切が不味いものから"
                : "締切が不味いものはないため、一番近いもの"}
            </span>
          </h2>
        </div>
        {prize.length === 0 && (
          <p className="py-4 text-sm text-[var(--dim)]">
            進行中の賞のタスクはありません。
          </p>
        )}
        {(prizePick ?? (nearestPrize ? { project: nearestPrize, reasons: [] as string[] } : null)) && (
          <div className="mt-1 border-y border-[var(--border)] bg-[var(--surface)] lg:grid lg:grid-cols-4 lg:gap-0 lg:border-l lg:border-b-0 lg:bg-transparent">
            <div className="lg:border-r lg:border-b lg:border-[var(--border)]">
              {projectRow(
                (prizePick ?? { project: nearestPrize as Project, reasons: [] }).project,
                (prizePick ?? { reasons: [] as string[] }).reasons,
                !!prizePick,
              )}
            </div>
          </div>
        )}
        {riskyPrize.length > 1 && (
          <div className="mt-2 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)] lg:grid lg:grid-cols-4 lg:gap-0 lg:divide-y-0 lg:border-l lg:border-b-0 lg:bg-transparent">
            {riskyPrize.slice(1).map((r) => (
              <div
                key={r.project.id}
                className="lg:border-r lg:border-b lg:border-[var(--border)]"
              >
                {projectRow(r.project, r.reasons, true)}
              </div>
            ))}
          </div>
        )}
        {otherPrizes.length > 0 && (
          <>
            <h3 className="mt-4 text-sm font-bold text-[var(--dim)]">
              その他の賞（締切順）
            </h3>
            <div className="mt-1 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)] lg:grid lg:grid-cols-4 lg:gap-0 lg:divide-y-0 lg:border-l lg:border-b-0 lg:bg-transparent">
              {otherPrizes.map((p) => (
                <div
                  key={p.id}
                  className="lg:border-r lg:border-b lg:border-[var(--border)]"
                >
                  {projectRow(p, [], false)}
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* タスク一覧：タスクのタブと同じ並び。進行中・待ちではカテゴリ
          （継之の細かい作業）を通常の一覧から分けて、見出しと残り件数
          付きで出す。各項目はタップで詳細（点）が読める */}
      <section aria-label="タスク" className="mt-7">
        {sectionHeader("tasks", "タスク", home.tasks.length)}
        {!!openSections["tasks"] && (
          <div className="mt-2 space-y-5">
            {(
              [
                ["decide", "泉さんが決めること"],
                ["progress", "進行中・待ち"],
              ] as const
            ).map(([groupName, heading]) => {
              // 進行中・待ちの通常一覧は表示条件で絞る（決めることは
              // 絞らない）。判定は日本時間の暦日で行う。
              const items = home.tasks.filter(
                (t) =>
                  t.groupName === groupName &&
                  (groupName === "decide" ||
                    taskShownInNormalList(t, jstTodayStr())),
              );
              if (items.length === 0) return null;
              const plain = items.filter((t) => !t.category);
              const categories: { name: string; items: HomeTask[] }[] = [];
              for (const t of items) {
                if (!t.category) continue;
                const found = categories.find((c) => c.name === t.category);
                if (found) found.items.push(t);
                else categories.push({ name: t.category, items: [t] });
              }
              const list = (listItems: HomeTask[]) => (
                <ol className="mt-1 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)] lg:grid lg:grid-cols-4 lg:gap-0 lg:divide-y-0 lg:border-l lg:border-b-0 lg:bg-transparent">
                  {listItems.map((t, i) => (
                    <li
                      key={t.id}
                      className="lg:border-r lg:border-b lg:border-[var(--border)] lg:bg-[var(--surface)]"
                    >
                      <button
                        type="button"
                        className="block h-full w-full px-3 py-3 text-left"
                        aria-label={`${t.title}の詳細を表示`}
                        onClick={() => setSelectedTask(t)}
                      >
                        <span className="flex items-baseline gap-2">
                          <span className="num text-sm font-bold text-[var(--dim)]">
                            {i + 1}
                          </span>
                          <span className="text-base font-bold">{t.title}</span>
                          <span className="ml-auto shrink-0 text-sm text-[var(--accent)]">
                            詳細 →
                          </span>
                        </span>
                        {(taskDeadlineLabel(t) || t.points.length > 0) && (
                          <span className="mt-0.5 flex flex-wrap gap-x-3 pl-6 text-xs text-[var(--dim)]">
                            {taskDeadlineLabel(t) && (
                              <span>{taskDeadlineLabel(t)}</span>
                            )}
                            {t.points.length > 0 && (
                              <span>
                                {taskOpenPoints(t) > 0
                                  ? `未完了の点 ${taskOpenPoints(t)}点`
                                  : "点はすべて完了・決定済み"}
                              </span>
                            )}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ol>
              );
              return (
                <div key={groupName}>
                  <h3 className="text-base font-bold">
                    {heading}
                    <span className="ml-2 text-sm font-normal text-[var(--dim)]">
                      {items.length}件
                    </span>
                  </h3>
                  {plain.length > 0 && list(plain)}
                  {categories.map((c) => {
                    const remaining = c.items.filter(
                      (t) => !taskFinished(t),
                    ).length;
                    return (
                      <div key={c.name} className="mt-4">
                        <h4 className="text-sm font-bold">
                          {c.name}
                          <span className="ml-2 font-normal text-[var(--dim)]">
                            残り{remaining}件（全{c.items.length}件）
                          </span>
                        </h4>
                        {list(c.items)}
                      </div>
                    );
                  })}
                </div>
              );
            })}
            {/* 別枠の一覧：未完了の分だけ。通常一覧と重なって出てよい */}
            {(
              [
                {
                  heading: "長期タスク",
                  items: home.tasks.filter(
                    (t) => t.taskNature === "long_term" && !taskFinished(t),
                  ),
                  extra: (t: HomeTask) => {
                    const breakdown = taskPointStatusBreakdown(t);
                    return [
                      `進捗：${
                        t.points.length === 0
                          ? "詳細の点はまだありません"
                          : breakdown
                              .map((b) => `${b.status} ${b.count}点`)
                              .join("、")
                      }`,
                      `次回確認日：${t.reviewAt ? fmtJP(t.reviewAt) : "未設定"}`,
                    ];
                  },
                },
                {
                  heading: "外部のタスク",
                  items: home.tasks.filter(
                    (t) => t.responsibility === "external" && !taskFinished(t),
                  ),
                  extra: (t: HomeTask) => [
                    `待ちの相手：${t.waitingOn || "未設定"}`,
                    `期限：${t.deadline ? fmtJP(t.deadline) : "なし"}`,
                    `次回確認日：${t.reviewAt ? fmtJP(t.reviewAt) : "未設定"}`,
                    ...(t.summary ? [`現在の状況：${t.summary}`] : []),
                  ],
                },
              ] as const
            ).map((group) =>
              group.items.length === 0 ? null : (
                <div key={group.heading}>
                  <h3 className="text-base font-bold">
                    {group.heading}
                    <span className="ml-2 text-sm font-normal text-[var(--dim)]">
                      {group.items.length}件
                    </span>
                  </h3>
                  <ol className="mt-1 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)] lg:grid lg:grid-cols-4 lg:gap-0 lg:divide-y-0 lg:border-l lg:border-b-0 lg:bg-transparent">
                    {group.items.map((t, i) => (
                      <li
                        key={t.id}
                        className="lg:border-r lg:border-b lg:border-[var(--border)] lg:bg-[var(--surface)]"
                      >
                        <button
                          type="button"
                          className="block h-full w-full px-3 py-3 text-left"
                          aria-label={`${t.title}の詳細を表示`}
                          onClick={() => setSelectedTask(t)}
                        >
                          <span className="flex items-baseline gap-2">
                            <span className="num text-sm font-bold text-[var(--dim)]">
                              {i + 1}
                            </span>
                            <span className="text-base font-bold">{t.title}</span>
                            <span className="ml-auto shrink-0 text-sm text-[var(--accent)]">
                              詳細 →
                            </span>
                          </span>
                          <span className="mt-0.5 flex flex-wrap gap-x-3 pl-6 text-xs text-[var(--dim)]">
                            {group.extra(t).map((line) => (
                              <span key={line}>{line}</span>
                            ))}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </div>
              ),
            )}
          </div>
        )}
      </section>

      {(editingLine || addingLine) && (
        <StatusLineModal
          line={editingLine}
          groups={groups.length > 0 ? groups : ["人の状態", "ツールの状態", "作業と返事の状態"]}
          onClose={() => {
            setEditingLine(null);
            setAddingLine(false);
          }}
        />
      )}
      {detailLine && (
        <StatusLineDetailModal
          line={detailLine}
          onClose={() => setDetailLine(null)}
        />
      )}
      {editingRecs && (
        <RecommendationsModal
          recommendations={home.recommendations}
          onClose={() => setEditingRecs(false)}
        />
      )}
      {selectedTask && (
        <Modal title={selectedTask.title} onClose={() => setSelectedTask(null)}>
          <TaskDetailContent task={selectedTask} />
        </Modal>
      )}
    </div>
  );
}

function pointStatusColor(status: string): string {
  if (status.includes("完了") || status.includes("決定済み")) return "var(--ok)";
  if (status.includes("進行中")) return "var(--accent)";
  if (status.includes("保留")) return "var(--warn)";
  if (status.includes("未決定")) return "var(--danger)";
  return "var(--dim)";
}

function TaskPointEditor({
  taskId,
  point,
  onClose,
}: {
  taskId: number;
  point: HomeTask["points"][number] | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(point?.title ?? "");
  const [status, setStatus] = useState(point?.status ?? "");
  const [body, setBody] = useState(point?.body ?? "");
  const [error, setError] = useState("");
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["home"] });
  const save = useMutation({
    mutationFn: async () => {
      if (point) return await api.updateTaskPoint({ id: point.id, title, status, body });
      return await api.addTaskPoint({ taskId, title, status, body });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : String(e)),
  });
  const del = useMutation({
    mutationFn: async () => {
      if (!point) throw new Error("no point");
      return await api.deleteTaskPoint({ id: point.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : String(e)),
  });
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!title.trim()) {
      setError("点の題名を入力してください。");
      return;
    }
    save.mutate();
  };
  return (
    <Modal title={point ? "点を編集" : "点を追加"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="題名">
          <input
            {...FIELDS.updateTaskPoint.title}
            className={inputCls}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="状態（未決定／進行中／✅ 決定済み など）">
          <input
            {...FIELDS.updateTaskPoint.status}
            className={inputCls}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          />
        </Field>
        <Field label="本文">
          <textarea
            {...FIELDS.updateTaskPoint.body}
            className={inputCls}
            rows={6}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
          {point && (
            <button
              type="button"
              className={btnDanger}
              disabled={del.isPending}
              onClick={() => del.mutate()}
            >
              削除
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

function TaskEditor({
  task,
  groupName,
  onClose,
}: {
  task: HomeTask | null;
  groupName: "decide" | "progress";
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(task?.title ?? "");
  const [category, setCategory] = useState(task?.category ?? "");
  const [summary, setSummary] = useState(task?.summary ?? "");
  const [intro, setIntro] = useState(task?.intro ?? "");
  const [axisDeadline, setAxisDeadline] = useState(task?.axisDeadline ?? "");
  const [axisEase, setAxisEase] = useState(task?.axisEase ?? "");
  const [axisBrain, setAxisBrain] = useState(task?.axisBrain ?? "");
  const [axisPractical, setAxisPractical] = useState(task?.axisPractical ?? "");
  const [error, setError] = useState("");
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["home"] });
  const save = useMutation({
    mutationFn: async () => {
      if (task) {
        return await api.updateTask({
          id: task.id,
          category,
          title,
          summary,
          intro,
          axisDeadline,
          axisEase,
          axisBrain,
          axisPractical,
        });
      }
      return await api.addTask({
        groupName,
        category,
        title,
        summary,
        intro,
        axisDeadline,
        axisEase,
        axisBrain,
        axisPractical,
      });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : String(e)),
  });
  const del = useMutation({
    mutationFn: async () => {
      if (!task) throw new Error("no task");
      return await api.deleteTask({ id: task.id });
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError(e instanceof Error ? e.message : String(e)),
  });
  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!title.trim()) {
      setError("タスクの題名を入力してください。");
      return;
    }
    save.mutate();
  };
  const isDecide = (task?.groupName ?? groupName) === "decide";
  return (
    <Modal title={task ? "タスクを編集" : "タスクを追加"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="題名">
          <input
            {...FIELDS.updateTask.title}
            className={inputCls}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field label="一覧での説明">
          <textarea
            {...FIELDS.updateTask.summary}
            className={inputCls}
            rows={3}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
        </Field>
        <Field label="詳細の導入文">
          <textarea
            {...FIELDS.updateTask.intro}
            className={inputCls}
            rows={3}
            value={intro}
            onChange={(e) => setIntro(e.target.value)}
          />
        </Field>
        {!isDecide && (
          <Field label="カテゴリ">
            <select
              className={inputCls}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="">（カテゴリなし）</option>
              <option value="継之の細かい作業">継之の細かい作業</option>
              {category && category !== "継之の細かい作業" && (
                <option value={category}>{category}</option>
              )}
            </select>
          </Field>
        )}
        {isDecide && (
          <>
            <Field label="軸：締切の近さ">
              <textarea {...FIELDS.updateTask.axisDeadline} className={inputCls} rows={2} value={axisDeadline} onChange={(e) => setAxisDeadline(e.target.value)} />
            </Field>
            <Field label="軸：終わりやすさ">
              <textarea {...FIELDS.updateTask.axisEase} className={inputCls} rows={2} value={axisEase} onChange={(e) => setAxisEase(e.target.value)} />
            </Field>
            <Field label="軸：脳への報酬">
              <textarea {...FIELDS.updateTask.axisBrain} className={inputCls} rows={2} value={axisBrain} onChange={(e) => setAxisBrain(e.target.value)} />
            </Field>
            <Field label="軸：実務的な報酬">
              <textarea {...FIELDS.updateTask.axisPractical} className={inputCls} rows={2} value={axisPractical} onChange={(e) => setAxisPractical(e.target.value)} />
            </Field>
          </>
        )}
        {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
          {task && (
            <button
              type="button"
              className={btnDanger}
              disabled={del.isPending}
              onClick={() => del.mutate()}
            >
              タスクを削除
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** A task counts as finished when it has at least one detail point and
 *  every point's status marks it settled （完了 or 決定済み — the same
 *  wording pointStatusColor treats as done). Used for the category
 *  heading's 残り count. */
function taskFinished(t: HomeTask): boolean {
  return (
    t.points.length > 0 &&
    t.points.every((p) => p.status.includes("完了") || p.status.includes("決定済み"))
  );
}

/** Points of a task that are not yet settled （完了 / 決定済み以外）.
 *  The list surface shows only this count; the points themselves live
 *  in the detail. Mirrors the old task space's rule: finished points
 *  do not inflate the surface count. */
function taskOpenPoints(t: HomeTask): number {
  return t.points.filter(
    (p) => !(p.status.includes("完了") || p.status.includes("決定済み")),
  ).length;
}

/** Whether a task appears in the normal work list （進行中・待ちの
 *  通常一覧）, judged from its synced display fields against the JST
 *  calendar day. Unset (empty) fields are judged as responsibility =
 *  self, task_nature = regular, display_policy = normal; the stored
 *  values are never written back. The decide list is not filtered by
 *  this — it applies to the progress group only.
 *  - waiting_on が空であること
 *  - responsibility が external ではないこと
 *  - task_nature が long_term でも reference でもないこと
 *  - display_policy が normal（または未設定）で display_from が空か
 *    今日以前、または before_deadline で display_from が今日以前
 *    （display_from が空の before_deadline は、期限が今日から7日以内
 *    に入ったときだけ。期限が無ければ出さない）
 *  - on_review_date は review_at が今日以前のときだけ
 *  - dedicated_only は出さない */
function taskShownInNormalList(t: HomeTask, today: string): boolean {
  if (t.waitingOn) return false;
  const responsibility = t.responsibility || "self";
  if (responsibility === "external") return false;
  const nature = t.taskNature || "regular";
  if (nature === "long_term" || nature === "reference") return false;
  const policy = t.displayPolicy || "normal";
  if (policy === "normal") {
    return !t.displayFrom || t.displayFrom <= today;
  }
  if (policy === "before_deadline") {
    if (t.displayFrom) return t.displayFrom <= today;
    if (!t.deadline) return false;
    // Judge by the deadline's calendar date (first 10 chars), so a
    // datetime-form deadline cannot break the day count.
    const days = daysBetweenDates(today, t.deadline.slice(0, 10));
    return days >= 0 && days <= 7;
  }
  if (policy === "on_review_date") {
    return !!t.reviewAt && t.reviewAt <= today;
  }
  // dedicated_only (and any other value) stays out of the normal list.
  return false;
}

/** The breakdown of a task's detail points by status, for the
 *  long-term list's 進捗 display. Statuses appear in point order,
 *  duplicates merged; a point with no status counts as 状態なし. */
function taskPointStatusBreakdown(t: HomeTask): { status: string; count: number }[] {
  const out: { status: string; count: number }[] = [];
  for (const p of t.points) {
    const status = p.status || "状態なし";
    const found = out.find((o) => o.status === status);
    if (found) found.count += 1;
    else out.push({ status, count: 1 });
  }
  return out;
}

/** The task's deadline date for the list surface, if any. When the
 *  task carries a structured deadline it is shown as-is; otherwise a
 *  date is shown only when the 締切の近さ text itself names one (e.g.
 *  12月14日 or 2026-12-14); nothing is invented when no date is
 *  written anywhere. */
function taskDeadlineLabel(t: HomeTask): string | null {
  if (t.deadline) return `締切 ${fmtJP(t.deadline)}`;
  const texts = [t.axisDeadline, t.summary];
  for (const text of texts) {
    if (!text) continue;
    const iso = text.match(/\d{4}-\d{2}-\d{2}/);
    if (iso) return `締切 ${fmtJP(iso[0])}`;
    const jp = text.match(/\d{1,2}月\d{1,2}日/);
    if (jp) return `締切 ${jp[0]}`;
  }
  return null;
}

const TASK_AXES = [
  ["締切の近さ", "axisDeadline"],
  ["終わりやすさ", "axisEase"],
  ["脳への報酬", "axisBrain"],
  ["実務的な報酬", "axisPractical"],
] as const;

/** Full detail of one task: summary, intro, the four judgement axes
 *  （締切の近さ／終わりやすさ／脳への報酬／実務的な報酬 — detail-only,
 *  never on the list surface), and the detail points with their
 *  statuses and bodies. Used by the task tab's detail pane / detail
 *  screen and by the home tab's detail modal, so both places show the
 *  same detail. */
function TaskDetailContent({
  task,
  onEditTask,
  onAddPoint,
  onEditPoint,
}: {
  task: HomeTask;
  onEditTask?: (t: HomeTask) => void;
  onAddPoint?: () => void;
  onEditPoint?: (pt: HomeTask["points"][number]) => void;
}) {
  const axes = TASK_AXES.map(([label, key]) => ({
    label,
    value: task[key],
  })).filter((a) => a.value);
  return (
    <div className="space-y-5">
      {task.summary && (
        <p className="text-base leading-relaxed">{task.summary}</p>
      )}
      {task.intro && task.intro !== task.summary && (
        <p className="text-sm leading-relaxed text-[var(--dim)]">
          {task.intro}
        </p>
      )}
      {axes.length > 0 && (
        <section aria-label="判断の軸">
          <h3 className="border-l-4 border-[var(--accent)] pl-2 text-base font-bold">
            判断の軸
          </h3>
          <dl className="mt-2 space-y-2">
            {axes.map((a) => (
              <div key={a.label} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                <dt className="shrink-0 text-sm font-bold text-[var(--dim)] sm:w-28">
                  {a.label}
                </dt>
                <dd className="text-sm leading-relaxed">{a.value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-1.5 text-xs text-[var(--dim)]">
            4つの軸は別々に示し、合計点にはしていません。
          </p>
        </section>
      )}
      <section aria-label="詳細の点">
        <h3 className="border-l-4 border-[var(--accent)] pl-2 text-base font-bold">
          詳細の点
          <span className="ml-2 text-sm font-normal text-[var(--dim)]">
            {task.points.length}点
            {task.points.length > 0 &&
              `（未完了 ${taskOpenPoints(task)}点）`}
          </span>
        </h3>
        {task.points.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--dim)]">
            詳細の点はまだありません。
          </p>
        ) : (
          <ol className="mt-2 space-y-3">
            {task.points.map((pt, i) => (
              <li key={pt.id} className="border-b border-[var(--border)] pb-3">
                <div className="flex items-start gap-2">
                  <span className="num mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-xs font-bold">
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="text-base font-bold">{pt.title}</span>
                    {pt.status && (
                      <span
                        className="ml-2 inline-block rounded-full border px-1.5 py-px align-middle text-[11px] font-semibold"
                        style={{
                          color: pointStatusColor(pt.status),
                          borderColor: pointStatusColor(pt.status),
                        }}
                      >
                        {pt.status}
                      </span>
                    )}
                  </span>
                  {onEditPoint && (
                    <button
                      type="button"
                      className={btnGhost}
                      aria-label={`点「${pt.title}」を編集`}
                      onClick={() => onEditPoint(pt)}
                    >
                      編集
                    </button>
                  )}
                </div>
                {pt.body && (
                  <p className="mt-1.5 whitespace-pre-line pl-8 text-sm leading-relaxed">
                    {pt.body}
                  </p>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
      {(onAddPoint || onEditTask) && (
        <div className="flex flex-wrap gap-2">
          {onAddPoint && (
            <button type="button" className={btnGhost} onClick={onAddPoint}>
              点を追加
            </button>
          )}
          {onEditTask && (
            <button
              type="button"
              className={btnGhost}
              onClick={() => onEditTask(task)}
            >
              タスクを編集
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function TasksView({ home, onHelp }: { home: Home; onHelp: () => void }) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editingTask, setEditingTask] = useState<HomeTask | null>(null);
  const [addingGroup, setAddingGroup] = useState<"decide" | "progress" | null>(null);
  const [editingPoint, setEditingPoint] = useState<{
    point: HomeTask["points"][number] | null;
  } | null>(null);
  const selected = home.tasks.find((t) => t.id === selectedId) ?? null;

  // 一覧の表面は初期版の水準に絞る: 題名と、締切が設定されているとき（または本文に日付が書かれている
  // とき）の締切の日付と、未完了の点の件数だけを出す。要約・4つの軸
  // （脳への報酬を含む）・点の内訳は詳細の側にだけ置く。
  const taskRow = (t: HomeTask, i: number, extra?: ReactNode) => {
    const isSelected = selectedId === t.id;
    const deadline = taskDeadlineLabel(t);
    const open = taskOpenPoints(t);
    return (
      <li key={t.id}>
        <button
          type="button"
          className="block w-full px-3 py-2.5 text-left"
          style={
            isSelected
              ? { backgroundColor: "#eef5ff", boxShadow: "inset 4px 0 0 #2456a6" }
              : undefined
          }
          aria-label={`${t.title}の詳細を表示`}
          aria-current={isSelected ? "true" : undefined}
          onClick={() => setSelectedId(t.id)}
        >
          <span className="flex items-baseline gap-2">
            <span className="num text-sm font-bold text-[var(--dim)]">
              {i + 1}
            </span>
            <span className="min-w-0 flex-1 text-base font-bold">{t.title}</span>
            <span aria-hidden="true" className="shrink-0 text-sm text-[var(--accent)]">
              ›
            </span>
          </span>
          {(deadline || t.points.length > 0) && (
            <span className="mt-0.5 flex flex-wrap gap-x-3 pl-6 text-xs text-[var(--dim)]">
              {deadline && <span>{deadline}</span>}
              {t.points.length > 0 && (
                <span>
                  {open > 0 ? `未完了の点 ${open}点` : "点はすべて完了・決定済み"}
                </span>
              )}
            </span>
          )}
          {extra}
        </button>
      </li>
    );
  };

  const taskList = (items: HomeTask[]) => (
    <ol className="mt-1 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)]">
      {items.map((t, i) => taskRow(t, i))}
    </ol>
  );

  const section = (
    groupName: "decide" | "progress",
    heading: string,
    itemsOverride?: HomeTask[],
    rowExtra?: (t: HomeTask) => ReactNode,
  ) => {
    const items =
      itemsOverride ?? home.tasks.filter((t) => t.groupName === groupName);
    // Tasks carrying a category are pulled out of the plain list and
    // shown under their category heading, with the count of those not
    // yet finished. Decide tasks carry no category, so that section is
    // unchanged. The dedicated lists (override) render plainly.
    const plain = itemsOverride ? items : items.filter((t) => !t.category);
    const categories: { name: string; items: HomeTask[] }[] = [];
    if (!itemsOverride) {
      for (const t of items) {
        if (!t.category) continue;
        const found = categories.find((c) => c.name === t.category);
        if (found) found.items.push(t);
        else categories.push({ name: t.category, items: [t] });
      }
    }
    const listWithExtra = (listItems: HomeTask[]) =>
      rowExtra ? (
        <ol className="mt-1 divide-y divide-[var(--border)] border-y border-[var(--border)] bg-[var(--surface)]">
          {listItems.map((t, i) => (
            <Fragment key={t.id}>
              {taskRow(t, i, rowExtra(t))}
            </Fragment>
          ))}
        </ol>
      ) : (
        taskList(listItems)
      );
    return (
      <section aria-label={heading} className="mt-7 first:mt-0">
        <div className="flex items-baseline justify-between border-b-2 border-[var(--text)] pb-1.5">
          <h2 className="text-lg font-bold">
            {heading}
            <span className="ml-2 text-sm text-[var(--dim)]">{items.length}件</span>
          </h2>
          {!itemsOverride && (
            <button
              type="button"
              className={btnGhost}
              onClick={() => setAddingGroup(groupName)}
            >
              追加
            </button>
          )}
        </div>
        {items.length === 0 && (
          <p className="py-4 text-sm text-[var(--dim)]">項目はありません。</p>
        )}
        {plain.length > 0 && listWithExtra(plain)}
        {categories.map((c) => {
          const remaining = c.items.filter((t) => !taskFinished(t)).length;
          return (
            <div key={c.name} className="mt-5">
              <h3 className="text-base font-bold">
                {c.name}
                <span className="ml-2 text-sm font-normal text-[var(--dim)]">
                  残り{remaining}件（全{c.items.length}件）
                </span>
              </h3>
              {taskList(c.items)}
            </div>
          );
        })}
      </section>
    );
  };

  // 通常の作業一覧（進行中・待ち）は表示条件で絞る。決めることは
  // 絞らない。別枠の一覧は未完了の分だけを出し、通常一覧と重なって
  // 出てよい（登録データは複製しない）。
  const today = jstTodayStr();
  const progressItems = home.tasks.filter(
    (t) => t.groupName === "progress" && taskShownInNormalList(t, today),
  );
  const longTermItems = home.tasks.filter(
    (t) => t.taskNature === "long_term" && !taskFinished(t),
  );
  const externalItems = home.tasks.filter(
    (t) => t.responsibility === "external" && !taskFinished(t),
  );
  const longTermExtra = (t: HomeTask): ReactNode => {
    const breakdown = taskPointStatusBreakdown(t);
    return (
      <span className="mt-0.5 flex flex-wrap gap-x-3 pl-6 text-xs text-[var(--dim)]">
        <span>
          進捗：
          {t.points.length === 0
            ? "詳細の点はまだありません"
            : breakdown.map((b) => `${b.status} ${b.count}点`).join("、")}
        </span>
        <span>次回確認日：{t.reviewAt ? fmtJP(t.reviewAt) : "未設定"}</span>
      </span>
    );
  };
  const externalExtra = (t: HomeTask): ReactNode => (
    <span className="mt-0.5 flex flex-wrap gap-x-3 pl-6 text-xs text-[var(--dim)]">
      <span>待ちの相手：{t.waitingOn || "未設定"}</span>
      <span>期限：{t.deadline ? fmtJP(t.deadline) : "なし"}</span>
      <span>次回確認日：{t.reviewAt ? fmtJP(t.reviewAt) : "未設定"}</span>
      {t.summary && <span>現在の状況：{t.summary}</span>}
    </span>
  );

  // スマホ幅: 一覧と詳細は別画面（項目を選ぶと詳細画面へ移り、戻るで
  // 一覧へ戻る）。PC幅: 左に一覧、右に選択中の詳細を並べる2ペイン。
  // 詳細が無い間、PCの右ペインには選び方だけを出す。
  const detailBody = selected ? (
    <TaskDetailContent
      task={selected}
      onEditTask={(t) => setEditingTask(t)}
      onAddPoint={() => setEditingPoint({ point: null })}
      onEditPoint={(pt) => setEditingPoint({ point: pt })}
    />
  ) : (
    <p className="text-sm text-[var(--dim)]">
      左の一覧から項目を選ぶと、ここに詳細が出ます。詳細には、要約、判断の軸（締切の近さ／終わりやすさ／脳への報酬／実務的な報酬）、決める点・内訳の点が入っています。
    </p>
  );

  return (
    <div>
      <div className="mb-3 flex justify-end">
        <button
          type="button"
          onClick={onHelp}
          aria-label="画面の説明を開く"
          className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-base font-bold text-[var(--dim)]"
        >
          ？
        </button>
      </div>

      {/* スマホ幅の詳細画面: 選択中だけ表示し、一覧は隠す（画面推移） */}
      {selected && (
        <div className="lg:hidden">
          <button
            type="button"
            className={btnGhost}
            aria-label="タスク一覧に戻る"
            onClick={() => setSelectedId(null)}
          >
            ← 一覧に戻る
          </button>
          <h2 className="mt-3 text-xl font-bold leading-snug">
            {selected.title}
          </h2>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {selected.groupName === "decide"
              ? "泉さんが決めること"
              : selected.category || "進行中・待ち"}
          </p>
          <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-4">
            {detailBody}
          </div>
        </div>
      )}

      {/* 一覧: スマホ幅では未選択のときだけ、PC幅では常に左ペイン */}
      <div
        className={`${selected ? "hidden lg:flex" : "flex"} items-start gap-4`}
      >
        <div className="min-w-0 flex-1 lg:w-[38%] lg:flex-none">
          {section("decide", "泉さんが決めること")}
          {section("progress", "進行中・待ち", progressItems)}
          {section("progress", "長期タスク", longTermItems, longTermExtra)}
          {section("progress", "外部のタスク", externalItems, externalExtra)}
        </div>
        {/* PC幅の詳細ペイン: 右側に選択中の詳細を出す */}
        <div className="sticky top-24 hidden min-w-0 flex-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 lg:block">
          {selected ? (
            <>
              <h2 className="text-xl font-bold leading-snug">
                {selected.title}
              </h2>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {selected.groupName === "decide"
                  ? "泉さんが決めること"
                  : selected.category || "進行中・待ち"}
              </p>
              <div className="mt-4">{detailBody}</div>
            </>
          ) : (
            detailBody
          )}
        </div>
      </div>
      {(editingTask || addingGroup) && (
        <TaskEditor
          task={editingTask}
          groupName={addingGroup ?? editingTask?.groupName ?? "decide"}
          onClose={() => {
            setEditingTask(null);
            setAddingGroup(null);
          }}
        />
      )}
      {editingPoint && selected && (
        <TaskPointEditor
          taskId={selected.id}
          point={editingPoint.point}
          onClose={() => setEditingPoint(null)}
        />
      )}
    </div>
  );
}

function HomeHelp() {
  return (
    <>
      <HelpSection heading="ホームの並び">
        <ul className="space-y-1.5">
        <HelpTerm term="今日の予定の残り">
          今日の予定のうち、まだ終わっていない時間帯のものを並べたものです。範囲の予定は終了時刻、時点の予定はその時刻を過ぎると出なくなります。終日の予定はその日は出ます。済みかどうかでは出し分けしません。区間は見出し（時刻の幅と残り件数）の下に、中の予定が時刻と題名で並びます。済んだ予定は、区間の中ではその区間の下へ、単独の予定は一覧の最下部へ移り、取り消し線で出ます。済んだ件数もあわせて出ます。ペースの行は、表示した時点の時刻で計算して出しています。範囲の予定は終了時刻、時点の予定はその時刻を過ぎたものを「終わった時間帯」に数え、終日の予定は数えません。見出しで開閉でき、最初は畳んだ状態です。
        </HelpTerm>
        <HelpTerm term="読書の今日の分">
          今日読む分を作品ごとに示したものです。表示文は外部のジョブが計算して渡したものを、そのまま出しています。
        </HelpTerm>
        <HelpTerm term="近い締切">
          進行中の作品の締切と、おすすめの「締切のあること」の締切のうち、今日から3日以内のものを締切の早い順に並べたものです。締切まで24時間以内は赤、3日以内は橙で示します。3日以内のものが無いときは、締切が不味い賞があればその賞を、無ければ締切が一番近い賞をあわせて出します。
        </HelpTerm>
        <HelpTerm term="状態">
          人の状態、ツールの状態、作業と返事の状態をまとめたものです。各グループは見出しで開閉でき、最初は畳んだ状態です。各行の「編集」から、その時の状態を直せます。「詳細」を開くと、その状態に関わる固定のルールと、情報の更新日時が読めます。固定のルールはこの画面からは書き換えられません。
        </HelpTerm>
        <HelpTerm term="締切が不味いタスク">
          工程の終了日を過ぎても完了していない（遅れ）、締切を過ぎた（締切超過）、実測の物差しより残り日数が短い（遅れ注意）のいずれかに当たる進行中の作品です。当たるものが無いとき、この欄は出ません。
        </HelpTerm>
        <HelpTerm term="今のおすすめ">
          「締切のあること」（日課を含む）と「その他のこと」の2グループに分かれた一覧です。各グループ最大3件で、グループごとに小見出しが付きます。「締切のあること」は、締切まで24時間以内は赤、3日以内は橙で題名と締切を示します。「その他のこと」の小見出しは「その他のこと（日々少しずつ）」です。
        </HelpTerm>
        <HelpTerm term="賞のタスク">
          応募先（賞・コンテスト）のある進行中の作品のうち、締切が不味いものがあればそれを、無ければ締切が一番近いものを先頭に出します。
        </HelpTerm>
        <HelpTerm term="タスク">
          タスクのタブと同じ一覧です。「泉さんが決めること」と「進行中・待ち」に分かれ、進行中・待ちの中では「継之の細かい作業」のカテゴリが通常の一覧と分けて出ます。進行中・待ちの通常の一覧は表示条件で絞られます（待ちの相手が付いているもの、主体が外部のもの、性質が長期・参照のもの、表示開始日がまだ来ていないもの、確認日待ちのもの、専用一覧のみのものは出ません）。長期タスクと外部のタスクは、未完了の分が別枠の一覧に出ます。一覧に出るのは題名と、締切が設定されているとき（または本文に日付が書かれているとき）の締切の日付と、未完了の点の件数だけです。要約や判断の軸は詳細の側にあります。各タスクはタップで詳細が読めます。編集はタスクのタブで行います。
        </HelpTerm>
        </ul>
      </HelpSection>
    </>
  );
}

function TasksHelp() {
  return (
    <>
      <HelpSection heading="タスクの見方">
        <ul className="space-y-1.5">
        <HelpTerm term="一覧と詳細">
          一覧に出るのは題名と、締切が設定されているとき（または本文に日付が書かれているとき）の締切の日付と、未完了の点の件数だけです。要約、判断の軸、点の内訳は詳細の側にあります。スマホでは項目を選ぶと詳細の画面へ移り、「一覧に戻る」で戻ります。パソコンでは左の一覧はそのままで、右側に選択中の詳細が出ます。
        </HelpTerm>
        <HelpTerm term="泉さんが決めること">
          判断が要る項目です。詳細の中に、締切の近さ、終わりやすさ、脳への報酬、実務的な報酬の4つの軸を別々に示し、合計点にはしていません。決める点の一覧も詳細の中にあります。
        </HelpTerm>
        <HelpTerm term="進行中・待ち">
          担当が進めているものの通常の一覧です。表示条件で絞られます。待ちの相手が付いているもの、主体が外部のもの、性質が長期・参照のものは出ません。表示方法が通常のものは表示開始日が来てから出ます。期限前のものは、表示開始日が来てから、または表示開始日が無い場合は期限が7日以内に入ってから出ます。確認日のものは次回確認日が来たときだけ出ます。専用一覧のみのものは出ません。内訳の点は詳細の中にあります。
        </HelpTerm>
        <HelpTerm term="長期タスク">
          性質が長期のタスクの別枠の一覧です。未完了の分だけが出ます。各行に、詳細の点の状態の内訳（進捗）と次回確認日が出ます。
        </HelpTerm>
        <HelpTerm term="外部のタスク">
          主体が外部のタスクの別枠の一覧です。未完了の分だけが出ます。各行に、待ちの相手、期限、次回確認日、現在の状況が出ます。
        </HelpTerm>
        <HelpTerm term="継之の細かい作業">
          進行中・待ちの中で、継之の細かい作業に当たるタスクを分けてまとめたカテゴリです。見出しの「残り」は、そのタスクの点がすべて完了・決定済みにはなっていないものの数です。各タスクは今まで通り選ぶと詳細が出ます。
        </HelpTerm>
        <HelpTerm term="点の状態">
          未決定、進行中、保留、✅ 決定済み、✅ 完了済みなど、その点のいまの状態です。
        </HelpTerm>
        </ul>
      </HelpSection>
    </>
  );
}

/* ---------- App ---------- */

type Tab = "home" | "gantt" | "verdict" | "works" | "report" | "ideas" | "day" | "tasks" | "reading";
type DeadlineTab = "gantt" | "verdict" | "works" | "report";
type TopTab = "home" | "deadline" | "ideas" | "day" | "tasks" | "reading";
const DEADLINE_TABS: { key: DeadlineTab; label: string }[] = [
  { key: "gantt", label: "ガント" },
  { key: "verdict", label: "判定" },
  { key: "works", label: "作品" },
  { key: "report", label: "報告" },
];
const TOP_TABS: { key: TopTab; label: string }[] = [
  { key: "home", label: "ホーム" },
  { key: "deadline", label: "締切管理" },
  { key: "ideas", label: "アイデア" },
  { key: "day", label: "今日の予定" },
  { key: "tasks", label: "タスク" },
  { key: "reading", label: "趣味" },
];
function isDeadlineTab(t: Tab): t is DeadlineTab {
  return t === "gantt" || t === "verdict" || t === "works" || t === "report";
}
function topTabOf(t: Tab): TopTab {
  if (t === "home") return "home";
  if (t === "tasks") return "tasks";
  if (t === "ideas") return "ideas";
  if (t === "day") return "day";
  if (t === "reading") return "reading";
  return "deadline";
}

export function App() {
  const [tab, setTab] = useState<Tab>("home");
  const [lastDeadlineTab, setLastDeadlineTab] =
    useState<DeadlineTab>("gantt");
  const topTab = topTabOf(tab);

  useEffect(() => {
    if (isDeadlineTab(tab)) setLastDeadlineTab(tab);
  }, [tab]);

  const selectTopTab = (next: TopTab) => {
    if (next === "home") setTab("home");
    else if (next === "deadline") setTab(lastDeadlineTab);
    else if (next === "ideas") setTab("ideas");
    else if (next === "tasks") setTab("tasks");
    else if (next === "reading") setTab("reading");
    else setTab("day");
  };
  const [filter, setFilter] = useState<OwnerFilter>("all");
  const [helpOpen, setHelpOpen] = useState(false);
  const [editingPhase, setEditingPhase] = useState<{
    projectId: number;
    phase: Phase | null;
  } | null>(null);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [convertingIdea, setConvertingIdea] = useState<Idea | null>(null);
  const [editingDayEvent, setEditingDayEvent] = useState<{
    event: DayEvent | null;
    defaultDate: string;
    blockId?: number | null;
  } | null>(null);
  const [editingDayBlock, setEditingDayBlock] = useState<{
    block: DayBlock | null;
    defaultDate: string;
  } | null>(null);
  const [focusProjectId, setFocusProjectId] = useState<number | null>(null);
  const today = todayT();

  const state = useQuery({
    queryKey: ["state"],
    queryFn: () => api.getState({}),
  });

  const home = useQuery({
    queryKey: ["home"],
    queryFn: () => api.getHome({}),
  });

  const openHelp = () => setHelpOpen(true);

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)] pt-safe">
        <div className="mx-auto max-w-4xl px-3">
          <nav
            className="flex gap-1 pt-2 pb-1"
            aria-label="大項目"
          >
            {TOP_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-pressed={topTab === t.key}
                onClick={() => selectTopTab(t.key)}
                className={`flex-1 whitespace-nowrap rounded-[var(--radius)] px-1 py-2 text-sm font-bold ${
                  topTab === t.key
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "text-[var(--dim)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>
          {topTab === "deadline" && (
            <nav
              className="flex gap-1 pb-2"
              aria-label="締切管理の小項目"
            >
              {DEADLINE_TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={tab === t.key}
                  onClick={() => setTab(t.key)}
                  className={`flex-1 rounded-[var(--radius)] border px-2 py-1.5 text-sm font-semibold ${
                    tab === t.key
                      ? "border-[var(--accent)] bg-[var(--surface)] text-[var(--accent)]"
                      : "border-transparent text-[var(--dim)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </nav>
          )}
        </div>
      </header>

      <main
        className={
          tab === "home"
            ? "mx-auto w-full px-3 pt-4 pb-10 sm:px-6"
            : tab === "tasks"
              ? "mx-auto max-w-6xl px-3 pt-4 pb-10 sm:px-4"
              : "mx-auto max-w-4xl px-3 pt-4 pb-10 sm:px-4"
        }
      >
        {state.isPending && (
          <p className="py-12 text-center text-sm text-[var(--dim)]">
            読み込み中…
          </p>
        )}
        {state.isError && (
          <div className="py-12 text-center">
            <p className="text-sm text-[var(--danger)]">
              読み込みに失敗しました。
            </p>
            <button
              type="button"
              className={`${btnGhost} mt-3`}
              onClick={() => state.refetch()}
            >
              再読み込み
            </button>
          </div>
        )}
        {state.data && (
          <>
            {tab === "home" &&
              (home.isPending ? (
                <p className="py-12 text-center text-sm text-[var(--dim)]">
                  読み込み中…
                </p>
              ) : home.isError ? (
                <div className="py-12 text-center">
                  <p className="text-sm text-[var(--danger)]">
                    ホームの読み込みに失敗しました。
                  </p>
                  <button
                    type="button"
                    className={`${btnGhost} mt-3`}
                    onClick={() => home.refetch()}
                  >
                    再読み込み
                  </button>
                </div>
              ) : home.data ? (
                <HomeView
                  projects={state.data.projects}
                  phases={state.data.phases}
                  measurements={state.data.measurements}
                  home={home.data}
                  today={today}
                  onHelp={openHelp}
                  onProjectTap={(project) => {
                    setFocusProjectId(project.id);
                    setTab("works");
                  }}
                />
              ) : null)}
            {tab === "gantt" && (
              <GanttView
                projects={state.data.projects}
                phases={state.data.phases}
                today={today}
                filter={filter}
                onFilterChange={setFilter}
                onHelp={openHelp}
                onProjectTap={(project) => {
                  setFocusProjectId(project.id);
                  setTab("works");
                }}
                onAddWork={() => setTab("works")}
              />
            )}
            {tab === "verdict" && (
              <VerdictView
                projects={state.data.projects}
                phases={state.data.phases}
                measurements={state.data.measurements}
                today={today}
                filter={filter}
                onFilterChange={setFilter}
                onHelp={openHelp}
              />
            )}
            {tab === "report" && (
              <ReportView
                reports={state.data.reports}
                memos={state.data.memos}
                projects={state.data.projects}
                phases={state.data.phases}
                onHelp={openHelp}
              />
            )}
            {tab === "works" && (
              <WorksView
                projects={state.data.projects}
                phases={state.data.phases}
                memos={state.data.memos}
                today={today}
                filter={filter}
                onFilterChange={setFilter}
                onHelp={openHelp}
                focusProjectId={focusProjectId}
                onEditProject={setEditingProject}
                onPhaseTap={(ph) =>
                  setEditingPhase({ projectId: ph.projectId, phase: ph })
                }
                onAddPhase={(projectId) =>
                  setEditingPhase({ projectId, phase: null })
                }
              />
            )}
            {tab === "ideas" && (
              <IdeasView
                ideas={state.data.ideas}
                tasks={home.data?.tasks ?? []}
                projects={state.data.projects}
                filter={filter}
                onFilterChange={setFilter}
                onHelp={openHelp}
                onConvertToProject={(idea) => setConvertingIdea(idea)}
              />
            )}
            {tab === "day" && (
              <DayView
                dayEvents={state.data.dayEvents}
                dayBlocks={state.data.dayBlocks}
                habiticaSync={state.data.habiticaSync}
                interruptions={state.data.interruptions}
                onHelp={openHelp}
                onEditDayEvent={(event, defaultDate, blockId) =>
                  setEditingDayEvent({ event, defaultDate, blockId })
                }
                onEditDayBlock={(block, defaultDate) =>
                  setEditingDayBlock({ block, defaultDate })
                }
              />
            )}
            {tab === "reading" && (
              <ReadingView
                entries={state.data.readingProgress}
                onHelp={openHelp}
              />
            )}
            {tab === "tasks" &&
              (home.isPending ? (
                <p className="py-12 text-center text-sm text-[var(--dim)]">
                  読み込み中…
                </p>
              ) : home.isError ? (
                <div className="py-12 text-center">
                  <p className="text-sm text-[var(--danger)]">
                    タスクの読み込みに失敗しました。
                  </p>
                  <button
                    type="button"
                    className={`${btnGhost} mt-3`}
                    onClick={() => home.refetch()}
                  >
                    再読み込み
                  </button>
                </div>
              ) : home.data ? (
                <TasksView home={home.data} onHelp={openHelp} />
              ) : null)}
          </>
        )}
      </main>

      {helpOpen && (
        <HelpModal tab={tab} onClose={() => setHelpOpen(false)} />
      )}
      {editingPhase && state.data && (
        <PhaseModal
          projectId={editingPhase.projectId}
          phase={editingPhase.phase}
          project={
            state.data.projects.find(
              (p) => p.id === editingPhase.projectId,
            ) ?? null
          }
          siblings={state.data.phases.filter(
            (p) => p.projectId === editingPhase.projectId,
          )}
          onClose={() => setEditingPhase(null)}
        />
      )}
      {editingProject && (
        <ProjectModal
          project={editingProject}
          onClose={() => setEditingProject(null)}
        />
      )}
      {convertingIdea && (
        <ConvertIdeaModal
          idea={convertingIdea}
          onClose={() => setConvertingIdea(null)}
          onConverted={() => {
            setConvertingIdea(null);
            setTab("works");
          }}
        />
      )}
      {editingDayEvent && state.data && (
        <DayEventModal
          event={editingDayEvent.event}
          defaultDate={editingDayEvent.defaultDate}
          blocks={state.data.dayBlocks}
          defaultBlockId={editingDayEvent.blockId ?? null}
          onClose={() => setEditingDayEvent(null)}
        />
      )}
      {editingDayBlock && (
        <DayBlockModal
          block={editingDayBlock.block}
          defaultDate={editingDayBlock.defaultDate}
          onClose={() => setEditingDayBlock(null)}
        />
      )}
    </div>
  );
}
