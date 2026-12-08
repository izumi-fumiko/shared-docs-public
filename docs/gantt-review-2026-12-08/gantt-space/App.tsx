// ガントチャート型スケジュール管理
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
type Measurement = State["measurements"][number];
type Report = State["reports"][number];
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
function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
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
  /** Expected progress from the start→deadline span; null when the
   *  project has no deadline (締切なし). */
  expected: number | null;
  /** Days to the deadline; null when the project has no deadline. */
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
  // No deadline (締切なし): no deadline-based figures at all — daysLeft,
  // expected and requiredPace stay null and the project is never a
  // 残り日数・期限超過 target. Phase-date delay math below is unchanged.
  const deadlineT = project.deadline ? parseD(project.deadline) : null;
  const totalDays =
    deadlineT != null ? Math.max(1, daysBetween(start, deadlineT)) : 1;
  const expected =
    deadlineT == null
      ? null
      : today < start
        ? 0
        : today > deadlineT
          ? 100
          : Math.round((daysBetween(start, today) / totalDays) * 100);
  const daysLeft =
    deadlineT == null ? null : daysBetween(today, deadlineT);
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

/** Deadline sort: dated projects first by date; projects without a
 *  deadline (締切なし) always sort after dated ones. */
function byDeadline(a: Project, b: Project): number {
  const at = a.deadline ? parseD(a.deadline) : Number.POSITIVE_INFINITY;
  const bt = b.deadline ? parseD(b.deadline) : Number.POSITIVE_INFINITY;
  return at - bt || a.id - b.id;
}

/** Sub-projects (小項目) hanging directly under a project. */
function childrenOf(projects: Project[], id: number): Project[] {
  return projects.filter((p) => p.parentId === id).sort(byDeadline);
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
   *  null when the project has no deadline (締切なし). */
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
  // No deadline: never judged 締切超過 / 遅れ注意 / 問題なし — the row
  // shows 締切なし instead (phase-date delay is judged elsewhere).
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

/** Owner filter chips + help button row, shared by ガント・判定・報告・作品・アイデア. */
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
  gantt: "ガントの説明",
  verdict: "判定の説明",
  report: "報告の説明",
  works: "作品の説明",
  ideas: "アイデアの説明",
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

function ReportHelp() {
  return (
    <>
      <HelpSection heading="報告">
        <p className="text-[var(--dim)]">
          報告は、進み具合を文章で残す記録です。新しい報告が上に来ます。
        </p>
      </HelpSection>
      <HelpSection heading="工程と進捗を添える">
        <p className="text-[var(--dim)]">
          報告に作品と工程と進捗（%）を添えると、その工程の進捗が報告した数字に更新されます。進捗を100%にすると工程は完了になります。
        </p>
      </HelpSection>
      <HelpSection heading="削除">
        <p className="text-[var(--dim)]">
          報告は1件ずつ削除できます。削除した報告は元に戻せません。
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

function IdeasHelp() {
  return (
    <>
      <HelpSection heading="アイデア">
        <p className="text-[var(--dim)]">
          アイデアには締切がありません。締切や応募先が決まったアイデアは、「作品にする」ボタンで作品にできます。
        </p>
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

function HelpModal({ tab, onClose }: { tab: Tab; onClose: () => void }) {
  return (
    <Modal title={HELP_TITLE[tab]} onClose={onClose}>
      <div className="space-y-5 text-sm leading-relaxed text-[var(--text)]">
        {tab === "gantt" && <GanttHelp />}
        {tab === "verdict" && <VerdictHelp />}
        {tab === "report" && <ReportHelp />}
        {tab === "works" && <WorksHelp />}
        {tab === "ideas" && <IdeasHelp />}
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
  // No deadline (締切なし) shows as an empty date field; saving with
  // the field empty sends NULL again, a date sends that date.
  const [deadline, setDeadline] = useState(project.deadline ?? "");
  const [venue, setVenue] = useState(project.venue);
  const [note, setNote] = useState(project.note);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Guarded deletion: the first deleteProject call (no token) returns
  // the target breakdown and a one-time token; only the second call,
  // with that token, actually deletes (into the trash, restorable).
  const [deletePreview, setDeletePreview] = useState<{
    confirmToken: string;
    expiresAt: string;
    breakdown: NonNullable<
      ApiResponse<typeof api, "deleteProject">["breakdown"]
    >;
  } | null>(null);
  const [deleteError, setDeleteError] = useState("");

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
        deadline: deadline === "" ? null : deadline,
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
  const delPreview = useMutation({
    mutationFn: async () => await api.deleteProject({ id: project.id }),
    onSuccess: (res) => {
      if (res.needsConfirmation && res.confirmToken && res.breakdown) {
        setDeletePreview({
          confirmToken: res.confirmToken,
          expiresAt: res.expiresAt ?? "",
          breakdown: res.breakdown,
        });
        setDeleteError("");
      }
    },
    onError: () => setDeleteError("削除の影響を確認できませんでした。"),
  });
  const del = useMutation({
    mutationFn: async () =>
      await api.deleteProject({
        id: project.id,
        confirmToken: deletePreview?.confirmToken,
      }),
    onSuccess: (res) => {
      if (res.deleted) {
        invalidate();
        onClose();
      }
    },
    onError: () =>
      setDeleteError(
        "削除できませんでした。確認の有効期限が切れている場合は、影響を確認し直してください。",
      ),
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
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              required
            />
          </Field>
        </div>
        {deadline !== "" && deadline < startDate && (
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
        {confirmDelete && deletePreview && (
          <div className="rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-sm text-[var(--text)]">
            <p className="font-semibold">削除の対象と影響</p>
            <ul className="mt-1 space-y-0.5 text-[var(--dim)]">
              <li>作品: {deletePreview.breakdown.title}</li>
              <li>工程: {deletePreview.breakdown.phaseCount}件</li>
              <li>
                小項目: {deletePreview.breakdown.childCount}件（その工程{" "}
                {deletePreview.breakdown.childPhaseCount}件）
              </li>
              <li>実測: {deletePreview.breakdown.measurementCount}件</li>
              <li>報告: {deletePreview.breakdown.reportCount}件</li>
            </ul>
            <p className="mt-1 text-xs text-[var(--dim)]">
              削除しても控えが残り、元に戻せます。確認の有効期限:{" "}
              {new Date(deletePreview.expiresAt).toLocaleTimeString("ja-JP")}
            </p>
          </div>
        )}
        {deleteError && (
          <p className="text-sm text-[var(--danger)]">{deleteError}</p>
        )}
        <div className="flex items-center gap-2 pt-1">
          <button type="submit" className={btnPrimary} disabled={save.isPending}>
            保存
          </button>
          <button type="button" className={btnGhost} onClick={onClose}>
            キャンセル
          </button>
          {confirmDelete ? (
            deletePreview ? (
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
                className={btnDanger}
                disabled={delPreview.isPending}
                onClick={() => delPreview.mutate()}
              >
                削除の影響を確認する
              </button>
            )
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
        .sort(byDeadline),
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
    // Bar end: the deadline when there is one; for 締切なし projects
    // the latest phase end date (phase dates drive the bar instead),
    // falling back to the start date.
    const barEnd = project.deadline
      ? parseD(project.deadline)
      : Math.max(
          parseD(project.startDate),
          ...phases.flatMap((p) =>
            p.projectId === project.id && p.endDate
              ? [parseD(p.endDate)]
              : [],
          ),
        );
    const width = Math.max(
      10,
      (daysBetween(parseD(project.startDate), barEnd) + 1) * pxPerDay,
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
        {project.deadline ? `締切 ${fmtJP(project.deadline)}` : "締切なし"}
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
  // No-deadline projects have daysLeft null: they sort after dated
  // ones (nearest deadline first among the dated).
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

/** 報告: free-text progress log. A report may name a project and a
 *  phase; with a progress value it also sets that phase's progress
 *  (the server applies the status side effects). The owner filter
 *  applies through the report's project; reports without a project
 *  appear only under 全部. */
function ReportView({
  reports,
  projects,
  phases,
  filter,
  onFilterChange,
  onHelp,
}: {
  reports: Report[];
  projects: Project[];
  phases: Phase[];
  filter: OwnerFilter;
  onFilterChange: (f: OwnerFilter) => void;
  onHelp: () => void;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [textError, setTextError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [projectId, setProjectId] = useState<number | null>(null);
  const [phaseId, setPhaseId] = useState<number | null>(null);
  const [progress, setProgress] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(
    null,
  );
  const [deleteError, setDeleteError] = useState("");

  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );
  const phaseById = useMemo(
    () => new Map(phases.map((p) => [p.id, p])),
    [phases],
  );

  const visible = reports
    .filter((r) => {
      if (filter === "all") return true;
      if (r.projectId == null) return false;
      return projectById.get(r.projectId)?.owner === filter;
    })
    .slice()
    .reverse();

  const phasesOfProject = useMemo(
    () =>
      projectId == null
        ? []
        : phases
            .filter((p) => p.projectId === projectId)
            .slice()
            .sort((a, b) => a.sortOrder - b.sortOrder),
    [phases, projectId],
  );

  const add = useMutation({
    mutationFn: async () => {
      const progressNum =
        phaseId != null && progress.trim() !== ""
          ? Number(progress)
          : null;
      return await api.addReport({
        text: text.trim(),
        projectId,
        phaseId,
        progress:
          progressNum != null && Number.isFinite(progressNum)
            ? Math.min(100, Math.max(0, Math.round(progressNum)))
            : null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      setText("");
      setProgress("");
      setSaveError("");
    },
    onError: (e) => setSaveError(e.message),
  });

  const del = useMutation({
    mutationFn: async (id: number) => await api.deleteReport({ id }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      setConfirmDeleteId(null);
      setDeleteError("");
    },
    onError: (e) => setDeleteError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) {
      setTextError("報告の内容を入力してください");
      return;
    }
    setTextError("");
    add.mutate();
  };

  const fmtWhen = (iso: string) => {
    const d = new Date(iso);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    return `${d.getFullYear()}/${mm}/${dd} ${hh}:${mi}`;
  };

  return (
    <div>
      <FilterBar filter={filter} onChange={onFilterChange} onHelp={onHelp} />
      <form
        noValidate
        onSubmit={submit}
        className="mb-5 space-y-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-3"
      >
        <div className="flex gap-2">
          <input
            {...FIELDS.addReport.text}
            aria-label="報告の内容"
            className={`${inputCls} min-w-0 flex-1`}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (e.target.value.trim()) setTextError("");
            }}
            placeholder="進み具合を書く"
          />
          <button
            type="submit"
            className={`${btnPrimary} shrink-0`}
            disabled={add.isPending}
          >
            報告する
          </button>
        </div>
        {textError && (
          <p className="text-sm text-[var(--danger)]">{textError}</p>
        )}
        <div className="grid grid-cols-3 gap-3">
          <Field label="作品（任意）">
            <select
              aria-label="報告の作品"
              className={inputCls}
              value={projectId == null ? "" : String(projectId)}
              onChange={(e) => {
                const v = e.target.value;
                setProjectId(v === "" ? null : Number(v));
                setPhaseId(null);
                setProgress("");
              }}
            >
              <option value="">なし</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label="工程（任意）">
            <select
              aria-label="報告の工程"
              className={inputCls}
              value={phaseId == null ? "" : String(phaseId)}
              disabled={projectId == null}
              onChange={(e) => {
                const v = e.target.value;
                setPhaseId(v === "" ? null : Number(v));
              }}
            >
              <option value="">なし</option>
              {phasesOfProject.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="進捗%（任意）">
            <input
              {...FIELDS.addReport.progress}
              aria-label="報告する進捗"
              type="number"
              className={`${inputCls} num`}
              value={progress}
              disabled={phaseId == null}
              onChange={(e) => setProgress(e.target.value)}
              placeholder="0〜100"
            />
          </Field>
        </div>
        {saveError && (
          <p className="text-sm text-[var(--danger)]">{saveError}</p>
        )}
      </form>

      {deleteError && (
        <p className="mb-3 text-sm text-[var(--danger)]">{deleteError}</p>
      )}
      {reports.length === 0 ? (
        <p className="text-sm text-[var(--dim)]">まだ報告はありません。</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-[var(--dim)]">
          この担当の報告はありません。
        </p>
      ) : (
        <ul className="divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          {visible.map((r) => {
            const project =
              r.projectId != null ? projectById.get(r.projectId) : undefined;
            const phase =
              r.phaseId != null ? phaseById.get(r.phaseId) : undefined;
            return (
              <li key={r.id} className="px-3 py-3">
                <div className="flex items-start gap-2">
                  <p className="min-w-0 flex-1 text-base text-[var(--text)]">
                    {r.text}
                  </p>
                  {confirmDeleteId === r.id ? (
                    <button
                      type="button"
                      className="shrink-0 text-sm font-semibold text-[var(--danger)]"
                      aria-label={`報告「${r.text}」を本当に削除する`}
                      disabled={del.isPending}
                      onClick={() => del.mutate(r.id)}
                    >
                      本当に削除する
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="shrink-0 text-sm text-[var(--dim)]"
                      aria-label={`報告「${r.text}」を削除`}
                      onClick={() => {
                        setConfirmDeleteId(r.id);
                        setDeleteError("");
                      }}
                    >
                      削除
                    </button>
                  )}
                </div>
                <p className="num mt-1 text-xs text-[var(--dim)]">
                  {fmtWhen(r.createdAt)}
                  {project && <> ・ {project.title}</>}
                  {phase && <> ・ {phase.name}</>}
                  {r.progressAfter != null && (
                    <> ・ 進捗 {r.progressAfter}%</>
                  )}
                </p>
              </li>
            );
          })}
        </ul>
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
  // Parent without a deadline (締切なし): the sub-project also starts
  // as 締切なし — never invent a date from NULL. A dated parent lends
  // its deadline as the initial value, as before.
  const [noDeadline, setNoDeadline] = useState(parent.deadline == null);
  const [deadline, setDeadline] = useState(parent.deadline ?? "");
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
        <div>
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
              required={!noDeadline}
              disabled={noDeadline}
            />
          </Field>
          <label className="mt-1 flex items-center gap-1 text-sm text-[var(--text)]">
            <input
              type="checkbox"
              aria-label="小項目の締切なし"
              checked={noDeadline}
              onChange={(e) => {
                setNoDeadline(e.target.checked);
                if (e.target.checked) setDeadline("");
                setDeadlineError("");
              }}
              className="h-4 w-4"
            />
            締切なし
          </label>
        </div>
      </div>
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
  today,
  defaultOpen,
  onEditProject,
  onPhaseTap,
  onAddPhase,
}: {
  project: Project;
  allProjects: Project[];
  phases: Phase[];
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
            {project.deadline ? `締切 ${fmtJP(project.deadline)}` : "締切なし"}
            　全体 {progress}%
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

          {(kids.length > 0 || showSubForm) && (
            <div className="mt-3 border-t border-dashed border-[var(--border)] pt-1">
              {kids.map((kid) => (
                <ProjectSection
                  key={kid.id}
                  project={kid}
                  allProjects={allProjects}
                  phases={phases}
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
        // No deadline: phase templates are created without dates — the
        // deadline is never used to assign phase dates.
        phases:
          !noDeadline && assignDates
            ? splitRange(startDate, deadline, TEMPLATES[template].phases, owner)
            : namesOnly(TEMPLATES[template].phases, owner),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      setTitle("");
      setVenue("");
      setNote("");
      setSaveError("");
      setNoDeadline(false);
      setDeadline(fmtD(todayT() + 60 * DAY));
      setDeadlineError("");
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
              required={!noDeadline}
              disabled={noDeadline}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm text-[var(--text)]">
            <input
              type="checkbox"
              aria-label="締切なし"
              checked={noDeadline}
              onChange={(e) => {
                setNoDeadline(e.target.checked);
                // Toggling never leaves a stale date behind: checking
                // clears the field, unchecking leaves it empty so a
                // date must be entered before saving.
                if (e.target.checked) setDeadline("");
                setDeadlineError("");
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
                    checked={!noDeadline && assignDates}
                    onChange={(e) => setAssignDates(e.target.checked)}
                    disabled={noDeadline}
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
          {!noDeadline && deadline !== "" && deadline < startDate && (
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

function IdeaModal({
  idea,
  onClose,
  onConvert,
}: {
  idea: Idea;
  onClose: () => void;
  onConvert: (idea: Idea) => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(idea.title);
  const [titleError, setTitleError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [kind, setKind] = useState<IdeaKind>(idea.kind);
  const [owner, setOwner] = useState<Owner>(idea.owner);
  const [memo, setMemo] = useState(idea.memo);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["state"] });
  const save = useMutation({
    mutationFn: async () =>
      await api.updateIdea({
        id: idea.id,
        title: title.trim(),
        kind,
        owner,
        memo: memo.trim(),
      }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setSaveError(e.message),
  });
  const del = useMutation({
    mutationFn: async () => await api.deleteIdea({ id: idea.id }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
  });

  return (
    <Modal title="アイデアを編集" onClose={onClose}>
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
        <Field label="メモ">
          <textarea
            aria-label="メモ"
            className={inputCls}
            rows={3}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
          />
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
          <button
            type="button"
            className={btnGhost}
            onClick={() => onConvert(idea)}
          >
            作品にする
          </button>
          {confirmDelete ? (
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
          )}
        </div>
      </form>
    </Modal>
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
        // No deadline: phase templates are created without dates — the
        // deadline is never used to assign phase dates.
        phases:
          !noDeadline && assignDates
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
              required={!noDeadline}
              disabled={noDeadline}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-[var(--text)]">
          <input
            type="checkbox"
            aria-label="締切なし"
            checked={noDeadline}
            onChange={(e) => {
              setNoDeadline(e.target.checked);
              // Toggling never leaves a stale date behind: checking
              // clears the field, unchecking leaves it empty so a
              // date must be entered before saving.
              if (e.target.checked) setDeadline("");
              setDeadlineError("");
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
              checked={!noDeadline && assignDates}
              onChange={(e) => setAssignDates(e.target.checked)}
              disabled={noDeadline}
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
  filter,
  onFilterChange,
  onHelp,
  onEditIdea,
}: {
  ideas: Idea[];
  filter: OwnerFilter;
  onFilterChange: (f: OwnerFilter) => void;
  onHelp: () => void;
  onEditIdea: (idea: Idea) => void;
}) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [titleError, setTitleError] = useState("");
  const [saveError, setSaveError] = useState("");

  const visible = ideas.filter(
    (i) => filter === "all" || i.owner === filter,
  );

  const add = useMutation({
    mutationFn: async () =>
      await api.addIdea({
        title: title.trim(),
        kind: "other",
        owner: "joint",
        memo: "",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["state"] });
      setTitle("");
      setSaveError("");
    },
    onError: (e) => setSaveError(e.message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setTitleError("タイトルを入力してください");
      return;
    }
    setTitleError("");
    add.mutate();
  };

  return (
    <div>
      <FilterBar filter={filter} onChange={onFilterChange} onHelp={onHelp} />
      <form noValidate onSubmit={submit} className="mb-5">
        <div className="flex gap-2">
          <input
            {...FIELDS.addIdea.title}
            aria-label="アイデアのタイトル"
            className={`${inputCls} min-w-0 flex-1`}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (e.target.value.trim()) setTitleError("");
            }}
            placeholder="アイデアのタイトルを書く"
          />
          <button
            type="submit"
            className={`${btnPrimary} shrink-0`}
            disabled={add.isPending}
          >
            追加
          </button>
        </div>
        {titleError && (
          <p className="mt-2 text-sm text-[var(--danger)]">{titleError}</p>
        )}
        {saveError && (
          <p className="mt-2 text-sm text-[var(--danger)]">{saveError}</p>
        )}
      </form>

      {ideas.length === 0 ? (
        <p className="text-sm text-[var(--dim)]">まだアイデアはありません。</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-[var(--dim)]">
          この担当のアイデアはありません。
        </p>
      ) : (
        <ul className="divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          {visible.map((idea) => (
            <li key={idea.id}>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 px-3 py-3 text-left"
                aria-label={`${idea.title}を編集`}
                onClick={() => onEditIdea(idea)}
              >
                <OwnerDot owner={idea.owner} />
                <span className="min-w-0 flex-1 text-base font-medium text-[var(--text)]">
                  {idea.title}
                </span>
                <span className="shrink-0 text-xs text-[var(--dim)]">
                  {IDEA_KIND_LABEL[idea.kind]}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------- App ---------- */

type Tab = "gantt" | "verdict" | "report" | "works" | "ideas";
type DeadlineTab = "gantt" | "verdict" | "report" | "works";
type TopTab = "deadline" | "ideas";
const DEADLINE_TABS: { key: DeadlineTab; label: string }[] = [
  { key: "gantt", label: "ガント" },
  { key: "verdict", label: "判定" },
  { key: "report", label: "報告" },
  { key: "works", label: "作品" },
];
const TOP_TABS: { key: TopTab; label: string }[] = [
  { key: "deadline", label: "締切管理" },
  { key: "ideas", label: "アイデア" },
];
function isDeadlineTab(t: Tab): t is DeadlineTab {
  return (
    t === "gantt" || t === "verdict" || t === "report" || t === "works"
  );
}
function topTabOf(t: Tab): TopTab {
  if (t === "ideas") return "ideas";
  return "deadline";
}

export function App() {
  const [tab, setTab] = useState<Tab>("gantt");
  const [lastDeadlineTab, setLastDeadlineTab] =
    useState<DeadlineTab>("gantt");
  const topTab = topTabOf(tab);

  useEffect(() => {
    if (isDeadlineTab(tab)) setLastDeadlineTab(tab);
  }, [tab]);

  const selectTopTab = (next: TopTab) => {
    if (next === "deadline") setTab(lastDeadlineTab);
    else setTab("ideas");
  };
  const [filter, setFilter] = useState<OwnerFilter>("all");
  const [helpOpen, setHelpOpen] = useState(false);
  const [editingPhase, setEditingPhase] = useState<{
    projectId: number;
    phase: Phase | null;
  } | null>(null);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [editingIdea, setEditingIdea] = useState<Idea | null>(null);
  const [convertingIdea, setConvertingIdea] = useState<Idea | null>(null);
  const [focusProjectId, setFocusProjectId] = useState<number | null>(null);
  const today = todayT();

  const state = useQuery({
    queryKey: ["state"],
    queryFn: () => api.getState({}),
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
                className={`flex-1 rounded-[var(--radius)] px-3 py-2 text-base font-bold ${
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

      <main className="mx-auto max-w-4xl px-3 pt-4 pb-10 sm:px-4">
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
                projects={state.data.projects}
                phases={state.data.phases}
                filter={filter}
                onFilterChange={setFilter}
                onHelp={openHelp}
              />
            )}
            {tab === "works" && (
              <WorksView
                projects={state.data.projects}
                phases={state.data.phases}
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
                filter={filter}
                onFilterChange={setFilter}
                onHelp={openHelp}
                onEditIdea={setEditingIdea}
              />
            )}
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
      {editingIdea && (
        <IdeaModal
          idea={editingIdea}
          onClose={() => setEditingIdea(null)}
          onConvert={(idea) => {
            setEditingIdea(null);
            setConvertingIdea(idea);
          }}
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
    </div>
  );
}
