// 管理目次 — 段階1（外側の形と入口と検索）+ 段階2（項目と決裁）
// + 段階3（既存スペースの画面の組み込み）
//
// 画面の切り替え状態は URL ハッシュに持つ:
//   #/                        入口
//   #/category/<key>          大分類のページ（その分類の既定の画面）
//   #/category/<key>/<sub>    大分類の中で切り替えた画面
//                             （作業: list/task/gantt、生活: today/reading/
//                              shopping/stores、記録: list/memo、
//                              決裁: swipe/button/past でタブを指定）
//   #/search?q=<語>           検索結果
//   #/item/<id>               項目の画面
// 戻る操作と再読み込みで同じ場所に戻れる。
//
// 表示する件数はすべて反映された生成データの値をそのまま出す。
// 画面側で数え直すことはしない。例外は段階3で新しく足した
// チャットの状態の登録簿の待ちの集計だけで、項目データから数える。

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiRequest, type ApiResponse } from "./api";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";

const FIELDS = actionFields<typeof Actions>();

type HomeResponse = ApiResponse<typeof api, "gethome">;
type HomeData = NonNullable<HomeResponse["data"]>;
type Category = HomeData["categories"][number];
type StuckItem = HomeData["stuck"][number];
type SearchResponse = ApiResponse<typeof api, "search">;
type SearchResultItem = SearchResponse["results"][number];
type ItemsResponse = ApiResponse<typeof api, "listitems">;
type Item = ItemsResponse["items"][number];
type CharLimits = HomeResponse["char_limits"];
type RejectionEntry = HomeResponse["rejected"]["entries"][number];

// 文字数の表示と超過の判定に使う情報一式。gethome が返す現在の上限と、
// 直近の反映で受け付けなかった項目の記録。
type LimitInfo = {
  limits: CharLimits;
  rejectedEntries: RejectionEntry[];
};

function limitInfoOf(home: HomeResponse): LimitInfo {
  return { limits: home.char_limits, rejectedEntries: home.rejected.entries };
}

function rejectionsForItem(info: LimitInfo, itemId: string): RejectionEntry[] {
  return info.rejectedEntries.filter((e) => e.registry_id === itemId);
}

type Route =
  | { view: "home" }
  | { view: "category"; key: string; sub?: string }
  | { view: "search"; q: string }
  | { view: "item"; id: string };

const FALLBACK_CATEGORIES: { key: string; label: string }[] = [
  { key: "決裁事項", label: "決裁事項" },
  { key: "進行中の作業", label: "進行中の作業" },
  { key: "チャットの状態", label: "チャットの状態" },
  { key: "記録と手順", label: "記録と手順" },
  { key: "生活の情報", label: "生活の情報" },
];

const HEADER_OFFSET = "calc(3.25rem + env(safe-area-inset-top, 0px))";

function parseRoute(hashValue?: string): Route {
  const raw = (hashValue ?? window.location.hash).replace(/^#/, "");
  const qIndex = raw.indexOf("?");
  const path = qIndex === -1 ? raw : raw.slice(0, qIndex);
  const query = qIndex === -1 ? "" : raw.slice(qIndex + 1);
  if (path === "/search") {
    const q = new URLSearchParams(query).get("q") ?? "";
    return { view: "search", q };
  }
  if (path.startsWith("/category/")) {
    const rest = path.slice("/category/".length);
    const slash = rest.indexOf("/");
    const rawKey = slash === -1 ? rest : rest.slice(0, slash);
    const rawSub = slash === -1 ? undefined : rest.slice(slash + 1);
    let key = rawKey;
    try {
      key = decodeURIComponent(rawKey);
    } catch {
      key = rawKey;
    }
    let sub: string | undefined;
    if (rawSub) {
      try {
        sub = decodeURIComponent(rawSub);
      } catch {
        sub = rawSub;
      }
    }
    return { view: "category", key, sub };
  }
  if (path.startsWith("/item/")) {
    const id = path.slice("/item/".length);
    try {
      return { view: "item", id: decodeURIComponent(id) };
    } catch {
      return { view: "item", id };
    }
  }
  return { view: "home" };
}

const NAVIGATE_EVENT = "app-navigate";

// 画面内の移動は a 要素の既定動作に依存せず、この関数でルート状態を
// 直接切り替える。あわせて URL のハッシュを同期し、戻る・進むや
// 再読み込みでも同じ画面が出る形を保つ。ハッシュ代入で発火する
// hashchange は同じルートへの切り替えとして冪等に扱われる。
function navigate(target: string) {
  const normalized = target.startsWith("#") ? target : `#${target}`;
  window.dispatchEvent(
    new CustomEvent<string>(NAVIGATE_EVENT, { detail: normalized }),
  );
  if (window.location.hash !== normalized) {
    window.location.hash = normalized;
  }
}

function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute());
  useEffect(() => {
    const onChange = () => setRoute(parseRoute());
    const onNavigate = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (typeof detail === "string") {
        setRoute(parseRoute(detail));
      } else {
        setRoute(parseRoute());
      }
    };
    window.addEventListener("hashchange", onChange);
    window.addEventListener("popstate", onChange);
    window.addEventListener(NAVIGATE_EVENT, onNavigate);
    return () => {
      window.removeEventListener("hashchange", onChange);
      window.removeEventListener("popstate", onChange);
      window.removeEventListener(NAVIGATE_EVENT, onNavigate);
    };
  }, []);
  return route;
}

function categoryHref(key: string, sub?: string): string {
  const base = `#/category/${encodeURIComponent(key)}`;
  return sub ? `${base}/${encodeURIComponent(sub)}` : base;
}

// 段階3: 分類の下へ置く既存スペース。対象スペースの slug は構築計画の
// 対応表の通り。Dream日別まとめ、旧版アーカイブ2件（タスク可視化（仮）、
// ガントチャート型スケジュール管理の旧版）、チャット中継は置かない。
type SubTab = { id: string; label: string; slug?: string };

const WORK_SUBS: SubTab[] = [
  { id: "list", label: "作業項目の一覧" },
  { id: "task", label: "タスク・スケジュール", slug: "tasuku-sukeziyurusupesu" },
  { id: "gantt", label: "ガント", slug: "gantotiyatoxing-sukeziyuruguan-li-2" },
];

const LIFE_SUBS: SubTab[] = [
  { id: "today", label: "今日の予定と状態" },
  { id: "reading", label: "読書管理", slug: "du-shu-guan-li" },
  { id: "shopping", label: "買い物メモ", slug: "mai-iwu-memo" },
  { id: "stores", label: "近隣店舗", slug: "jin-lin-dian-pu-noying-ye-zhuang-tai" },
];

const RECORD_SUBS: SubTab[] = [
  { id: "list", label: "記録項目の一覧" },
  { id: "memo", label: "手順メモ", slug: "shou-shun-memo" },
];

const CHAT_SPACE_SLUG = "ming-bo-zhuang-tai-supesu";

// 既存スペースはプラットフォームのスペース配信経路（/spaces/v2/<slug>/）
// で表示する。埋め込みが表示されない環境では、同じ経路へのリンクから
// 元のスペースを開ける。
function spaceUrl(slug: string): string {
  return `/spaces/v2/${slug}/`;
}

function itemHref(id: string): string {
  return `#/item/${encodeURIComponent(id)}`;
}

// チャットへの移動は名簿スペースのロジックを流用する。
// 機器の判定:ブラウザの名乗り(userAgent)に Android、iPhone、iPad、iPod、
// Mobile のいずれかが入っていればスマホ。Macintosh と名乗りながらタッチ点が
// 複数ある場合(iPadなど)もスマホ側に寄せる。それ以外はPC。
// スマホ:中継ページ経由で開く (中継ページが hatch://thread/<UUID> へ移動する)。
// PC:中継ページを経由せず https://muse.ai/thread/<UUID> を直接開く。
// 開き方はどちらも名前付きタブ(muse-chat)で固定する。スペースはシェルの
// 枠(iframe)の中で表示され、枠からのトップ遷移は許可されていないため。
const RELAY_PAGE_URL = "http://[接続先アドレスのため伏せ字]:8787/chat-relay.html";
const MUSE_THREAD_URL = "https://muse.ai/thread";

function isMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent ?? "";
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  if (ua.includes("Macintosh") && navigator.maxTouchPoints > 1) return true;
  return false;
}

function chatJumpUrl(uuid: string): string {
  return isMobileDevice()
    ? `${RELAY_PAGE_URL}#${uuid}`
    : `${MUSE_THREAD_URL}/${uuid}`;
}

// 決裁の操作を出せる状態。決済済み・完了の項目には操作を出さない。
const DECISION_OPEN_STATES = ["承認待ち", "選択待ち", "質問中"];

// 決裁事項のタブ。URL ハッシュの末尾（#/category/決裁事項/<tab>）でも指定する。
type DecisionTab = "swipe" | "button" | "past";

type SortKey = "registered" | "deadline" | "updated" | "completed";

const SORT_LABELS: Record<SortKey, string> = {
  registered: "登録順",
  deadline: "期限順",
  updated: "更新の新しい順",
  completed: "完了日の新しい順",
};

function sortItems(items: Item[], key: SortKey): Item[] {
  const arr = [...items];
  if (key === "deadline") {
    // 期限の無い項目は後ろへ置く。
    arr.sort((a, b) => {
      if (a.deadline === "" && b.deadline === "") return 0;
      if (a.deadline === "") return 1;
      if (b.deadline === "") return -1;
      return a.deadline < b.deadline ? -1 : a.deadline > b.deadline ? 1 : 0;
    });
  } else if (key === "updated") {
    arr.sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
  } else if (key === "completed") {
    arr.sort((a, b) => {
      if (a.completed_on === "" && b.completed_on === "") return 0;
      if (a.completed_on === "") return 1;
      if (b.completed_on === "") return -1;
      return a.completed_on < b.completed_on
        ? 1
        : a.completed_on > b.completed_on
          ? -1
          : 0;
    });
  }
  return arr;
}

function SortSelect({
  value,
  onChange,
  includeCompleted,
}: {
  value: SortKey;
  onChange: (key: SortKey) => void;
  includeCompleted?: boolean;
}) {
  const keys: SortKey[] = includeCompleted
    ? ["registered", "deadline", "updated", "completed"]
    : ["registered", "deadline", "updated"];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2 text-sm">
        並び順
        <select
          aria-label="並び順"
          value={value}
          onChange={(e) => onChange(e.target.value as SortKey)}
          className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
        >
          {keys.map((k) => (
            <option key={k} value={k}>
              {SORT_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <span className="text-xs text-[var(--dim)]">既定の並び：登録順</span>
    </div>
  );
}

function findCategory(data: HomeData, key: string): Category | undefined {
  return data.categories.find((c) => c.key === key || c.label === key);
}

type MenuCategory = {
  key: string;
  label: string;
  count: number | null;
  items: { key: string; label: string; count: number | null }[];
};

function menuCategories(home: HomeResponse | undefined): MenuCategory[] {
  if (home?.data) {
    return home.data.categories.map((c) => ({
      key: c.key,
      label: c.label,
      count: c.count,
      items: c.items.map((i) => ({ key: i.key, label: i.label, count: i.count })),
    }));
  }
  return FALLBACK_CATEGORIES.map((c) => ({
    key: c.key,
    label: c.label,
    count: null,
    items: [],
  }));
}

function isActiveCategory(route: Route, cat: MenuCategory): boolean {
  return route.view === "category" && (route.key === cat.key || route.key === cat.label);
}

function MenuTree({
  categories,
  route,
  generatedAt,
  onNavigate,
}: {
  categories: MenuCategory[];
  route: Route;
  generatedAt: string | null;
  onNavigate?: () => void;
}) {
  return (
    <nav aria-label="大分類メニュー" className="flex h-full flex-col">
      <div className="flex-1">
        {categories.map((cat) => {
          const active = isActiveCategory(route, cat);
          return (
            <div key={cat.key} className="mb-1">
              <button
                type="button"
                onClick={() => {
                  navigate(categoryHref(cat.key));
                  onNavigate?.();
                }}
                aria-current={active ? "page" : undefined}
                className={`flex w-full items-baseline justify-between gap-2 px-4 py-3 text-left text-[15px] font-bold ${
                  active ? "border-l-4 border-[var(--warn)]" : "border-l-4 border-transparent"
                }`}
                style={{ background: "var(--band)", color: "var(--band-text)" }}
              >
                <span>{cat.label}</span>
                {cat.count !== null && (
                  <span className="text-lg tabular-nums">{cat.count}</span>
                )}
              </button>
              {cat.items.length > 0 && (
                <ul className="border-b border-[var(--border)] py-1">
                  {cat.items.map((item) => (
                    <li key={item.key}>
                      <button
                        type="button"
                        onClick={() => {
                          navigate(categoryHref(cat.key));
                          onNavigate?.();
                        }}
                        className="flex w-full items-baseline justify-between gap-2 py-2 pr-4 pl-8 text-left text-sm text-[var(--text)]"
                      >
                        <span>{item.label}</span>
                        <span className="font-semibold tabular-nums">{item.count}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
      {generatedAt && (
        <p className="px-4 py-3 text-xs text-[var(--dim)]">生成日時：{generatedAt}</p>
      )}
    </nav>
  );
}

function SearchBox({ initial, dark }: { initial: string; dark?: boolean }) {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    setValue(initial);
  }, [initial]);
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = value.trim();
    if (!q) return;
    navigate(`/search?q=${encodeURIComponent(q)}`);
  };
  return (
    <form onSubmit={onSubmit} className="flex min-w-0 flex-1 items-center gap-2" role="search">
      <input
        type="search"
        aria-label="記録を検索"
        placeholder="記録の題名と本文を検索"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className={
          dark
            ? "min-w-0 flex-1 rounded-md border border-white/25 bg-white/10 px-3 py-1.5 text-[15px] text-white placeholder:text-white/50"
            : "min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-[15px] text-[var(--text)]"
        }
      />
      <button
        type="submit"
        className={
          dark
            ? "shrink-0 rounded-md bg-white px-3 py-1.5 text-sm font-bold text-black"
            : "shrink-0 rounded-md bg-[var(--band)] px-3 py-1.5 text-sm font-bold text-[var(--band-text)]"
        }
      >
        検索
      </button>
    </form>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="mt-8 mb-3 border-b-2 border-[var(--band)] pb-1 text-lg font-bold first:mt-0">
      {children}
    </h2>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4 text-[15px] leading-relaxed">
      {children}
    </div>
  );
}

function BigCount({
  label,
  value,
  href,
}: {
  label: string;
  value: number;
  href?: string;
}) {
  const inner = (muted: boolean) => (
    <>
      <span className="block text-sm text-[var(--dim)]">{label}</span>
      <span
        className={`mt-1 block text-4xl font-bold tabular-nums sm:text-5xl${
          muted ? " text-[var(--dim)]" : ""
        }`}
      >
        {value}
      </span>
    </>
  );
  if (href) {
    return (
      <button
        type="button"
        onClick={() => navigate(href)}
        className="block w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-left"
      >
        {inner(false)}
      </button>
    );
  }
  // リンクでない件数は、押せないことが見た目で分かるように、破線の枠と
  // 薄い数字でリンクのカードと区別する。
  return (
    <div
      aria-disabled="true"
      className="block rounded-lg border border-dashed border-[var(--border)] bg-[var(--bg)] px-3 py-3"
    >
      {inner(true)}
    </div>
  );
}

function StuckRow({ item }: { item: StuckItem }) {
  const overdue = item.reason.includes("期限");
  const meta = [
    item.deadline ? `期限：${item.deadline}` : null,
    item.updated ? `更新：${item.updated}` : null,
    item.assignee ? `担当：${item.assignee}` : null,
  ].filter((v): v is string => v !== null);
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[15px] font-semibold">{item.title}</span>
        {item.reason && (
          <span
            className="rounded px-2 py-0.5 text-xs font-bold"
            style={
              overdue
                ? { background: "var(--warn-bg)", color: "var(--warn)" }
                : { background: "var(--bg)", color: "var(--dim)" }
            }
          >
            {item.reason}
          </span>
        )}
      </div>
      {meta.length > 0 && (
        <p className="mt-1 text-sm text-[var(--dim)]">{meta.join("　")}</p>
      )}
    </li>
  );
}

function CollationTile({ label, value }: { label: string; value: number }) {
  const bad = value > 0;
  return (
    <div
      className="rounded-lg border px-3 py-3"
      style={{
        borderColor: "var(--border)",
        background: bad ? "var(--warn-bg)" : "var(--surface)",
      }}
    >
      <span className="block text-sm text-[var(--dim)]">{label}</span>
      {bad ? (
        <span
          className="mt-1 block text-3xl font-bold tabular-nums"
          style={{ color: "var(--warn)" }}
        >
          {value}
          <span className="ml-1 text-base font-semibold">件</span>
        </span>
      ) : (
        <span
          className="mt-1 block text-xl font-bold"
          style={{ color: "var(--ok)" }}
        >
          正常（0件）
        </span>
      )}
    </div>
  );
}

function TodayBlock({ home }: { home: HomeResponse }) {
  return (
    <section>
      <SectionTitle>今日の予定と現在の状態</SectionTitle>
      {!home.today_imported ? (
        <Notice>今日の予定はまだ取得されていません。</Notice>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <h3 className="text-sm font-bold text-[var(--dim)]">今日の予定</h3>
            <div className="mt-2 text-[15px] leading-relaxed">
              {home.today === null ? (
                <p>—</p>
              ) : typeof home.today === "string" ? (
                <p className="whitespace-pre-line">{home.today}</p>
              ) : (
                <ul className="list-disc space-y-1 pl-5">
                  {home.today.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              )}
            </div>
            {home.today_fetched_at && (
              <p className="mt-3 text-xs text-[var(--dim)]">
                取得日時：{home.today_fetched_at}
              </p>
            )}
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <h3 className="text-sm font-bold text-[var(--dim)]">現在の状態</h3>
            <p className="mt-2 text-[15px] leading-relaxed whitespace-pre-line">
              {home.state ?? "—"}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

type RefreshRecord = NonNullable<HomeResponse["refresh"]>;

// 生成時刻の文字列を日本時間として解釈する。「2026-12-08 16:03」の形
// （タイムゾーン無し）は日本時間の壁時計として読み、ISO 8601 で
// タイムゾーン付きの形はその指定に従う。
function parseGeneratedAt(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const naive =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (naive) {
    // JST は UTC+9。
    return Date.UTC(
      Number(naive[1]),
      Number(naive[2]) - 1,
      Number(naive[3]),
      Number(naive[4]) - 9,
      Number(naive[5]),
      Number(naive[6] ?? 0),
    );
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

// サーバーが付けた記録時刻（ISO 8601、UTC）を日本時間の表示にする。
function formatInstantJst(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
}

const STALE_THRESHOLD_MS = 2 * 60 * 60 * 1000;

// 最新の更新の記録から異常の文面を作る。異常でなければ null。
function refreshAnomalyText(refresh: RefreshRecord | null): string | null {
  if (!refresh) return null;
  let base: string | null = null;
  if (refresh.import_result === "失敗") {
    base = "反映に失敗しています。";
  } else if (refresh.collation_result === "不一致") {
    base = "照合で不一致があります。";
  } else if (refresh.collation_result === "失敗") {
    base = "照合に失敗しています。";
  }
  if (base === null) return null;
  return refresh.detail ? `${base}${refresh.detail}` : base;
}

function WarnBanner({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="mb-4 rounded-lg border px-4 py-3 text-[15px] font-bold"
      style={{
        borderColor: "var(--warn)",
        background: "var(--warn-bg)",
        color: "var(--warn)",
      }}
    >
      {children}
    </div>
  );
}

function DataStatus({ home }: { home: HomeResponse }) {
  const refresh = home.refresh;
  const anomaly = refreshAnomalyText(refresh);
  const generatedAt = home.data ? home.data.generated_at : null;
  const generatedMs = generatedAt ? parseGeneratedAt(generatedAt) : null;
  const stale =
    generatedMs !== null && Date.now() - generatedMs > STALE_THRESHOLD_MS;
  return (
    <section>
      <SectionTitle>データの状態</SectionTitle>
      {anomaly ? (
        <WarnBanner>{anomaly}</WarnBanner>
      ) : stale && generatedAt ? (
        <WarnBanner>
          データが古い可能性があります。生成日時：{generatedAt}
        </WarnBanner>
      ) : null}
      {refresh === null ? (
        <Notice>
          <p>更新の記録はまだありません</p>
          <p className="mt-1 text-sm">
            生成日時：{generatedAt ?? "まだ反映されていません"}
          </p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            検索索引の状態：{home.search_state}
          </p>
        </Notice>
      ) : (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
          <dl className="space-y-1.5 text-[15px]">
            <div className="flex flex-wrap gap-x-2">
              <dt className="shrink-0 font-bold text-[var(--dim)]">生成日時</dt>
              <dd>{generatedAt ?? "まだ反映されていません"}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="shrink-0 font-bold text-[var(--dim)]">
                更新記録の生成日時
              </dt>
              <dd>{refresh.generated_at}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="shrink-0 font-bold text-[var(--dim)]">反映結果</dt>
              <dd>
                {refresh.import_result}（記録日時：
                {formatInstantJst(refresh.recorded_at)}）
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="shrink-0 font-bold text-[var(--dim)]">照合結果</dt>
              <dd>{refresh.collation_result}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="shrink-0 font-bold text-[var(--dim)]">
                最終正常照合時刻
              </dt>
              <dd>
                {refresh.last_ok_collation_at
                  ? formatInstantJst(refresh.last_ok_collation_at)
                  : "まだありません"}
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="shrink-0 font-bold text-[var(--dim)]">
                検索索引の状態
              </dt>
              <dd
                className="font-bold"
                style={
                  home.search_state === "異常"
                    ? { color: "var(--warn)" }
                    : undefined
                }
              >
                {home.search_state}
              </dd>
            </div>
            {refresh.detail !== "" && (
              <div className="flex flex-wrap gap-x-2">
                <dt className="shrink-0 font-bold text-[var(--dim)]">詳細</dt>
                <dd className="whitespace-pre-line">{refresh.detail}</dd>
              </div>
            )}
          </dl>
        </div>
      )}
    </section>
  );
}

function CharLimitsSection({ home }: { home: HomeResponse }) {
  const queryClient = useQueryClient();
  const limits = home.char_limits;
  const rejected = home.rejected;
  const [decisionPoint, setDecisionPoint] = useState(
    String(limits.decision_point),
  );
  const [recommendation, setRecommendation] = useState(
    String(limits.recommendation),
  );
  const [option, setOption] = useState(String(limits.option));
  const [formError, setFormError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  // 設定が他で変わったら入力欄も追随させる。
  useEffect(() => {
    setDecisionPoint(String(limits.decision_point));
    setRecommendation(String(limits.recommendation));
    setOption(String(limits.option));
  }, [limits.decision_point, limits.recommendation, limits.option]);

  const saveMutation = useMutation({
    mutationFn: async (args: ApiRequest<typeof api, "setcharlimits">) =>
      await api.setcharlimits(args),
    onError: (error) => {
      setSavedNote(null);
      setFormError(
        error instanceof Error ? error.message : "保存に失敗しました。",
      );
    },
    onSuccess: () => {
      setFormError(null);
      setSavedNote("文字数の上限を保存しました。");
      void queryClient.invalidateQueries({ queryKey: ["gethome"] });
    },
  });

  const parseField = (value: string): number | null => {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const n = Number(trimmed);
    return n >= 1 && n <= 100000 ? n : null;
  };

  const onSave = () => {
    const dp = parseField(decisionPoint);
    const rec = parseField(recommendation);
    const opt = parseField(option);
    if (dp === null || rec === null || opt === null) {
      setSavedNote(null);
      setFormError("上限は1以上の整数で入力してください。");
      return;
    }
    setFormError(null);
    saveMutation.mutate({
      decision_point: dp,
      recommendation: rec,
      option: opt,
    });
  };

  const numberInputClass =
    "w-28 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-[15px] text-[var(--text)]";

  return (
    <section>
      <SectionTitle>文字数の上限</SectionTitle>
      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <p className="text-[15px] leading-relaxed">
          現在の上限：判断点 {limits.decision_point}字／推奨と根拠{" "}
          {limits.recommendation}字／選択肢 1件 {limits.option}字
        </p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          上限を超える項目は、項目データの反映で受け付けられません（前の文面が保持されます）。文字数はコードポイントの数で、改行も1文字として数えます。
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="block text-sm font-bold">
            判断点の上限
            <input
              {...FIELDS.setcharlimits.decision_point}
              type="number"
              inputMode="numeric"
              aria-label="判断点の上限"
              value={decisionPoint}
              onChange={(e) => setDecisionPoint(e.target.value)}
              className={`${numberInputClass} mt-1 block`}
            />
          </label>
          <label className="block text-sm font-bold">
            推奨と根拠の上限
            <input
              {...FIELDS.setcharlimits.recommendation}
              type="number"
              inputMode="numeric"
              aria-label="推奨と根拠の上限"
              value={recommendation}
              onChange={(e) => setRecommendation(e.target.value)}
              className={`${numberInputClass} mt-1 block`}
            />
          </label>
          <label className="block text-sm font-bold">
            選択肢（1件）の上限
            <input
              {...FIELDS.setcharlimits.option}
              type="number"
              inputMode="numeric"
              aria-label="選択肢（1件）の上限"
              value={option}
              onChange={(e) => setOption(e.target.value)}
              className={`${numberInputClass} mt-1 block`}
            />
          </label>
          <button
            type="button"
            onClick={onSave}
            disabled={saveMutation.isPending}
            className={BTN_PRIMARY}
          >
            上限を保存
          </button>
        </div>
        {formError && (
          <p className="mt-2 text-sm font-bold" style={{ color: "var(--warn)" }}>
            {formError}
          </p>
        )}
        {savedNote && <p className="mt-2 text-sm">{savedNote}</p>}
      </div>

      <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <h3 className="text-[15px] font-bold">
          直近の反映で受け付けなかった項目
        </h3>
        {rejected.count === 0 ? (
          <p className="mt-1 text-[15px]">
            直近の反映で受け付けなかった項目はありません。
          </p>
        ) : (
          <>
            <p className="mt-1 text-[15px]">
              {rejected.count}件の項目が、文字数の上限を超えたため受け付けられませんでした。受け付けなかった項目は前の文面が保持されています。
              {rejected.generated_at &&
                `（反映の生成日時：${rejected.generated_at}）`}
            </p>
            <ul className="mt-2 divide-y divide-[var(--border)]">
              {rejected.entries.map((e, i) => (
                <li
                  key={i}
                  className="flex flex-wrap items-baseline gap-x-3 py-2 text-[15px]"
                >
                  <span className="font-bold">登録ID：{e.registry_id}</span>
                  <span>{e.field}</span>
                  <span
                    className="font-bold"
                    style={{ color: "var(--warn)" }}
                  >
                    {e.char_count}字（上限{e.limit}字を超過）
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

function HomeView({ home }: { home: HomeResponse }) {
  const data = home.data;
  const decisionKey = data ? findCategory(data, "決裁事項")?.key : undefined;
  const decisionHref = (tab: "swipe" | "button" | "past") =>
    decisionKey ? categoryHref(decisionKey, tab) : undefined;
  return (
    <div>
      <DataStatus home={home} />
      <CharLimitsSection home={home} />
      {!home.imported || !data ? (
        <Notice>
          <p className="font-bold">生成データはまだ反映されていません。</p>
          <p className="mt-1 text-[var(--dim)]">
            外部の生成の走査が登録簿から作ったデータが、反映の操作で入るとここに表示されます。
          </p>
        </Notice>
      ) : (
        <>
          <section>
            <SectionTitle>決裁事項</SectionTitle>
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              <BigCount
                label="承認待ち"
                value={data.decision.approval}
                href={decisionHref("swipe")}
              />
              <BigCount
                label="選択待ち"
                value={data.decision.choice}
                href={decisionHref("button")}
              />
              <BigCount
                label="質問中"
                value={data.decision.question}
                href={decisionHref("button")}
              />
              <BigCount label="進行中" value={data.decision.doing} />
              <BigCount label="待ち" value={data.decision.waiting} />
            </div>
            <p className="mt-2 text-sm text-[var(--dim)]">
              {decisionHref("past") ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = decisionHref("past");
                    if (target) navigate(target);
                  }}
                  className="min-h-0 underline"
                >
                  決着済み：{data.decision.settled}件
                </button>
              ) : (
                <>決着済み：{data.decision.settled}件</>
              )}
            </p>
          </section>

          <section>
            <SectionTitle>進行中の作業</SectionTitle>
            <div className="grid grid-cols-4 gap-2 sm:gap-3">
              {(
                [
                  ["未着手", data.work.todo],
                  ["進行中", data.work.doing],
                  ["待ち", data.work.waiting],
                  ["完了", data.work.done],
                ] as const
              ).map(([label, value]) => (
                <div
                  key={label}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2"
                >
                  <span className="block text-xs text-[var(--dim)]">{label}</span>
                  <span className="mt-0.5 block text-2xl font-bold tabular-nums">
                    {value}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section>
            <SectionTitle>停滞項目</SectionTitle>
            {data.stuck.length === 0 ? (
              <Notice>停滞項目はありません。</Notice>
            ) : (
              <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                {data.stuck.map((item) => (
                  <StuckRow key={item.id} item={item} />
                ))}
              </ul>
            )}
          </section>

          <section>
            <SectionTitle>照合</SectionTitle>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
              <CollationTile label="孤立" value={data.collation.orphan} />
              <CollationTile label="リンク切れ" value={data.collation.broken} />
              <CollationTile label="IDの重複と再利用" value={data.collation.dup} />
              <CollationTile label="目次のずれ" value={data.collation.toc_diff} />
            </div>
            <p className="mt-2 text-sm text-[var(--dim)]">
              測定日時：{data.collation.measured_at}
            </p>
          </section>

          <p className="mt-8 text-xs text-[var(--dim)]">
            生成日時：{data.generated_at}　登録簿：{data.registry.total}件（カウンタ{" "}
            {data.registry.counter}）
          </p>
        </>
      )}

      <TodayBlock home={home} />
    </div>
  );
}

function SubTabs({
  categoryKey,
  subs,
  active,
}: {
  categoryKey: string;
  subs: SubTab[];
  active: string;
}) {
  return (
    <div
      className="mt-4 flex flex-wrap gap-2"
      role="group"
      aria-label="この分類の画面の切り替え"
    >
      {subs.map((s) => (
        <button
          type="button"
          key={s.id}
          onClick={() => navigate(categoryHref(categoryKey, s.id))}
          aria-current={active === s.id ? "page" : undefined}
          className={`rounded-md px-3 py-1.5 text-sm font-bold ${
            active === s.id
              ? "bg-[var(--band)] text-[var(--band-text)]"
              : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
          }`}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}

function ExternalSpacePanel({
  slug,
  label,
}: {
  slug: string;
  label: string;
}) {
  // 埋め込み（iframe）は検証環境で既存スペース側が表示できなかったため、
  // 仕様の予備形であるリンク形式にする。リンク先はプラットフォームの
  // スペース配信経路で、既存スペースの画面そのものが開く。新しいタブで
  // 開くので、タブを閉じれば管理目次のこの画面に戻れる（戻る経路）。
  const url = spaceUrl(slug);
  return (
    <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
      <p className="text-[15px] leading-relaxed">
        「{label}」の画面は、既存スペースの画面そのものを開きます。表示と操作は既存スペースのままです。
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="rounded-md bg-[var(--accent)] px-4 py-2 text-[15px] font-bold text-[var(--on-accent)]"
        >
          {label}を開く
        </a>
        <span className="text-sm text-[var(--dim)]">
          新しいタブで開きます。タブを閉じると管理目次に戻ります。
        </span>
      </div>
    </div>
  );
}

// チャットの状態: 登録簿（項目データ）側の待ちの集計。
// これは保持リストで新しく足すことが決まった分で、項目データから数える。
// 未完了 = 状態が「完了」でも「決済済み」でもない項目。
function RegistryWaitingSummary({
  itemsData,
}: {
  itemsData: ItemsResponse | undefined;
}) {
  if (!itemsData) {
    return <p className="mt-4 text-[15px] text-[var(--dim)]">読み込み中…</p>;
  }
  if (!itemsData.imported) {
    return (
      <div className="mt-4">
        <Notice>
          <p className="font-bold">項目データはまだ反映されていません。</p>
          <p className="mt-1 text-[var(--dim)]">
            反映されると、登録簿側の待ちの集計がここに表示されます。
          </p>
        </Notice>
      </div>
    );
  }
  const unfinished = itemsData.items.filter(
    (i) => i.state !== "完了" && i.state !== "決済済み",
  );
  const waiting = unfinished.filter((i) => i.waiting_on.trim() !== "");
  const izumiWaiting = waiting.filter(
    (i) => i.waiting_on.includes("[個人名のため伏せ字（漢字表記）]") || i.waiting_on.includes("[個人名のため伏せ字（かなが表記）]"),
  );
  const countBy = (pick: (i: Item) => string) => {
    const map = new Map<string, number>();
    for (const i of waiting) {
      const k = pick(i);
      if (k.trim() === "") continue;
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return [...map.entries()].sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
    );
  };
  const byWaitingOn = countBy((i) => i.waiting_on);
  const byAssignee = countBy((i) => i.assignee);
  const countList = (entries: [string, number][]) =>
    entries.length === 0 ? (
      <p className="mt-2 text-[15px]">該当する項目はありません。</p>
    ) : (
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {entries.map(([name, count]) => (
          <li
            key={name}
            className="flex items-baseline justify-between gap-3 py-2"
          >
            <span className="text-[15px]">{name}</span>
            <span className="text-xl font-bold tabular-nums">{count}</span>
          </li>
        ))}
      </ul>
    );
  return (
    <section>
      <SectionTitle>登録簿の待ちの集計</SectionTitle>
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
          <span className="block text-sm text-[var(--dim)]">
            待ちのある未完了の項目
          </span>
          <span className="mt-1 block text-4xl font-bold tabular-nums">
            {waiting.length}
          </span>
        </div>
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-3">
          <span className="block text-sm text-[var(--dim)]">
            うち待ちの相手が[個人名のため伏せ字（漢字表記）]さんの項目
          </span>
          <span className="mt-1 block text-4xl font-bold tabular-nums">
            {izumiWaiting.length}
          </span>
        </div>
      </div>
      <div className="mt-4 grid gap-6 sm:grid-cols-2">
        <div>
          <h3 className="text-[15px] font-bold">待ちの相手ごと</h3>
          {countList(byWaitingOn)}
        </div>
        <div>
          <h3 className="text-[15px] font-bold">担当ごと</h3>
          {countList(byAssignee)}
        </div>
      </div>
      <div
        className="mt-4 rounded-lg border px-4 py-3 text-sm leading-relaxed"
        style={{ borderColor: "var(--border)", background: "var(--surface)" }}
      >
        <p className="font-bold">数え方の注記と照合のずれ</p>
        <p className="mt-1">
          登録簿の集計は、項目データの未完了の項目のうち「待ちの相手」が入っているものを、待ちの相手と担当の名前で数えたものです。名簿の集計は、下の名簿の画面が各チャットの話題とタスクごとに数えたもので、数え方が違うため件数が一致しないことがあります。上の登録簿の集計と名簿の画面の集計が食い違う場合は、それが照合のずれです。
        </p>
        {itemsData.generated_at && (
          <p className="mt-1 text-[var(--dim)]">
            項目データの生成日時：{itemsData.generated_at}
          </p>
        )}
      </div>
    </section>
  );
}

function RecordList({ itemsData }: { itemsData: ItemsResponse | undefined }) {
  const [sort, setSort] = useState<SortKey>("registered");
  if (!itemsData) {
    return <p className="mt-4 text-[15px] text-[var(--dim)]">読み込み中…</p>;
  }
  if (!itemsData.imported) {
    return (
      <div className="mt-4">
        <Notice>
          <p className="font-bold">項目データはまだ反映されていません。</p>
          <p className="mt-1 text-[var(--dim)]">
            反映されると、記録と手順の項目の一覧がここに表示されます。
          </p>
        </Notice>
      </div>
    );
  }
  const items = sortItems(
    itemsData.items.filter((i) => i.category === "記録と手順"),
    sort,
  );
  return (
    <div className="mt-3">
      <SortSelect value={sort} onChange={setSort} includeCompleted />
      {items.length === 0 ? (
        <p className="mt-4 text-[15px]">記録と手順の項目はありません。</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {items.map((item) => (
            <WorkCard key={item.id} item={item} />
          ))}
        </ul>
      )}
    </div>
  );
}

function CategoryHeader({
  label,
  count,
}: {
  label: string;
  count: number;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-[var(--band)] pb-2">
      <h1 className="text-2xl font-bold">{label}</h1>
      <p className="text-lg">
        合計 <span className="text-4xl font-bold tabular-nums">{count}</span>{" "}
        件
      </p>
    </div>
  );
}

function CategoryView({
  home,
  routeKey,
  sub,
  itemsData,
}: {
  home: HomeResponse;
  routeKey: string;
  sub?: string;
  itemsData: ItemsResponse | undefined;
}) {
  const data = home.data;
  if (!home.imported || !data) {
    return (
      <Notice>
        <p className="font-bold">生成データはまだ反映されていません。</p>
        <p className="mt-1 text-[var(--dim)]">
          反映されると、この分類の中分類ごとの件数と項目の一覧が表示されます。
        </p>
      </Notice>
    );
  }
  const cat = findCategory(data, routeKey);
  if (!cat) {
    return (
      <Notice>
        「{routeKey}」は反映された生成データにありません。左のメニューから分類を選んでください。
      </Notice>
    );
  }
  if (cat.label === "決裁事項") {
    const urlTab: DecisionTab | undefined =
      sub === "swipe" || sub === "button" || sub === "past" ? sub : undefined;
    return <DecisionView home={home} itemsData={itemsData} urlTab={urlTab} />;
  }
  if (cat.label === "進行中の作業") {
    const active = WORK_SUBS.some((s) => s.id === sub) ? (sub as string) : "list";
    const activeSub = WORK_SUBS.find((s) => s.id === active);
    return (
      <div>
        <CategoryHeader label={cat.label} count={cat.count} />
        <SubTabs categoryKey={cat.key} subs={WORK_SUBS} active={active} />
        {active === "list" ? (
          <WorkList itemsData={itemsData} />
        ) : activeSub?.slug ? (
          <ExternalSpacePanel slug={activeSub.slug} label={activeSub.label} />
        ) : null}
      </div>
    );
  }
  if (cat.label === "チャットの状態") {
    return (
      <div>
        <CategoryHeader label={cat.label} count={cat.count} />
        <RegistryWaitingSummary itemsData={itemsData} />
        <section>
          <SectionTitle>名簿・状態</SectionTitle>
          <ExternalSpacePanel slug={CHAT_SPACE_SLUG} label="名簿・状態" />
        </section>
      </div>
    );
  }
  if (cat.label === "記録と手順") {
    const active = RECORD_SUBS.some((s) => s.id === sub) ? (sub as string) : "list";
    const activeSub = RECORD_SUBS.find((s) => s.id === active);
    return (
      <div>
        <CategoryHeader label={cat.label} count={cat.count} />
        <SubTabs categoryKey={cat.key} subs={RECORD_SUBS} active={active} />
        {active === "list" ? (
          <RecordList itemsData={itemsData} />
        ) : activeSub?.slug ? (
          <ExternalSpacePanel slug={activeSub.slug} label={activeSub.label} />
        ) : null}
      </div>
    );
  }
  if (cat.label === "生活の情報") {
    const active = LIFE_SUBS.some((s) => s.id === sub) ? (sub as string) : "today";
    const activeSub = LIFE_SUBS.find((s) => s.id === active);
    return (
      <div>
        <CategoryHeader label={cat.label} count={cat.count} />
        <SubTabs categoryKey={cat.key} subs={LIFE_SUBS} active={active} />
        {active === "today" ? (
          <TodayBlock home={home} />
        ) : activeSub?.slug ? (
          <ExternalSpacePanel slug={activeSub.slug} label={activeSub.label} />
        ) : null}
      </div>
    );
  }
  return (
    <div>
      <CategoryHeader label={cat.label} count={cat.count} />
      {cat.items.length === 0 ? (
        <p className="mt-4 text-[15px] text-[var(--dim)]">中分類の項目はありません。</p>
      ) : (
        <ul className="mt-2 divide-y divide-[var(--border)]">
          {cat.items.map((item) => (
            <li
              key={item.key}
              className="flex items-baseline justify-between gap-3 py-3"
            >
              <span className="text-[15px]">{item.label}</span>
              <span className="text-2xl font-bold tabular-nums">{item.count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const BTN_PRIMARY =
  "rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-bold text-[var(--on-accent)]";
const BTN =
  "rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold text-[var(--text)]";
const BTN_LINK = "px-1 py-1.5 text-sm font-bold underline";

function OpsSections({ item }: { item: Item }) {
  // 含まれる操作・含まれない操作は「進める」で実施される操作と実施されない
  // 操作を示す欄。中身がある項目だけ欄を出す。
  if (item.included_ops.length === 0 && item.excluded_ops.length === 0) {
    return null;
  }
  return (
    <div className="mt-2 space-y-2 text-sm">
      {item.included_ops.length > 0 && (
        <div>
          <p className="font-bold text-[var(--dim)]">含まれる操作（「進める」で実施）</p>
          <ul className="list-disc pl-5">
            {item.included_ops.map((op) => (
              <li key={op}>{op}</li>
            ))}
          </ul>
        </div>
      )}
      {item.excluded_ops.length > 0 && (
        <div>
          <p className="font-bold text-[var(--dim)]">含まれない操作（「進める」で実施しない）</p>
          <ul className="list-disc pl-5">
            {item.excluded_ops.map((op) => (
              <li key={op}>{op}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// 文字数 = コードポイントの数（改行も1文字）。サーバー側の判定と同じ数え方。
function charCountOf(value: string): number {
  return [...value].length;
}

// 欄の文字数の表示。上限を超えている欄は警告色で「上限N字を超過」と出す。
function FieldCount({ value, limit }: { value: string; limit: number }) {
  const count = charCountOf(value);
  if (count > limit) {
    return (
      <span
        className="ml-1 text-xs font-bold whitespace-nowrap"
        style={{ color: "var(--warn)" }}
      >
        （{count}字・上限{limit}字を超過）
      </span>
    );
  }
  return (
    <span className="ml-1 text-xs whitespace-nowrap text-[var(--dim)]">
      （{count}字／上限{limit}字）
    </span>
  );
}

// 直近の反映でこの項目が受け付けられなかった場合の注記。表示されている
// 文面は前の項目データのものであることを、超えた欄と合わせて示す。
function RejectionNote({ entries }: { entries: RejectionEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <div
      role="alert"
      className="mt-2 rounded-md border px-3 py-2 text-sm leading-relaxed"
      style={{
        borderColor: "var(--warn)",
        background: "var(--warn-bg)",
        color: "var(--warn)",
      }}
    >
      <p className="font-bold">
        直近の反映で、この項目の新しい文面は受け付けられませんでした（文字数の上限を超過）。表示は前の文面のままです。
      </p>
      <ul className="mt-1 list-disc pl-5">
        {entries.map((e, i) => (
          <li key={i}>
            {e.field}：{e.char_count}字（上限{e.limit}字を超過）
          </li>
        ))}
      </ul>
    </div>
  );
}

function CardBody({ item, limitInfo }: { item: Item; limitInfo?: LimitInfo }) {
  const summary =
    item.recommendation !== "" ? item.recommendation : item.decision_point;
  const itemRejections = limitInfo
    ? rejectionsForItem(limitInfo, item.id)
    : [];
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-base font-bold">{item.title}</h3>
        {item.deadline !== "" && (
          <span
            className="rounded px-2 py-0.5 text-xs font-bold"
            style={{ background: "var(--warn-bg)", color: "var(--warn)" }}
          >
            締切：{item.deadline}
          </span>
        )}
      </div>
      {summary !== "" && (
        <p className="mt-1 text-[15px] leading-relaxed">
          {summary}
          {limitInfo && item.recommendation !== "" && (
            <FieldCount
              value={item.recommendation}
              limit={limitInfo.limits.recommendation}
            />
          )}
        </p>
      )}
      <dl className="mt-2 space-y-1 text-sm">
        {item.decision_point !== "" && (
          <div className="flex gap-2">
            <dt className="shrink-0 font-bold text-[var(--dim)]">決めること</dt>
            <dd>
              {item.decision_point}
              {limitInfo && (
                <FieldCount
                  value={item.decision_point}
                  limit={limitInfo.limits.decision_point}
                />
              )}
            </dd>
          </div>
        )}
        {(item.options.length > 0 || item.record_url !== "") && (
          <div className="flex gap-2">
            <dt className="shrink-0 font-bold text-[var(--dim)]">案と材料</dt>
            <dd>
              {item.options.map((opt, i) => (
                <span key={i}>
                  {i > 0 && "／"}
                  {opt}
                  {limitInfo && (
                    <FieldCount value={opt} limit={limitInfo.limits.option} />
                  )}
                </span>
              ))}
              {item.options.length > 0 && item.record_url !== "" && "　"}
              {item.record_url !== "" && (
                <a
                  href={item.record_url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  材料の記録
                </a>
              )}
            </dd>
          </div>
        )}
        <div className="flex gap-2">
          <dt className="shrink-0 font-bold text-[var(--dim)]">状態</dt>
          <dd>
            {item.state}（担当：{item.assignee}）
          </dd>
        </div>
      </dl>
      <RejectionNote entries={itemRejections} />
      <OpsSections item={item} />
    </>
  );
}

type RecordArgs = ApiRequest<typeof api, "recorddecision">;

function DecisionOps({
  item,
  onActedChange,
  hideDetailLink,
  limitInfo,
}: {
  item: Item;
  onActedChange?: (id: string, acted: boolean) => void;
  hideDetailLink?: boolean;
  limitInfo?: LimitInfo;
}) {
  const queryClient = useQueryClient();
  const [acted, setActed] = useState<{ decisionId: number; op: string } | null>(
    null,
  );
  const [form, setForm] = useState<"improve" | "discard" | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [choice, setChoice] = useState("");
  const [choiceError, setChoiceError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const recordMutation = useMutation({
    mutationFn: async (args: RecordArgs) => await api.recorddecision(args),
  });
  const cancelMutation = useMutation({
    mutationFn: async (args: { decision_id: number }) =>
      await api.canceldecision(args),
  });

  const finish = (decisionId: number, op: string) => {
    setActed({ decisionId, op });
    setForm(null);
    onActedChange?.(item.id, true);
    void queryClient.invalidateQueries({ queryKey: ["gethome"] });
  };

  const doAdvance = () => {
    if (item.options.length > 0 && choice === "") {
      setChoiceError("案を選んでください。");
      return;
    }
    setChoiceError(null);
    recordMutation.mutate(
      { registry_id: item.id, op: "進める", reason: "", choice },
      { onSuccess: (data) => finish(data.id, "進める") },
    );
  };

  const doReasonOp = (op: "改善を求める" | "不要になった") => {
    if (reason.trim() === "") {
      setReasonError("理由を入力してください。");
      return;
    }
    setReasonError(null);
    recordMutation.mutate(
      { registry_id: item.id, op, reason, choice: "" },
      { onSuccess: (data) => finish(data.id, op) },
    );
  };

  const doAsk = () => {
    recordMutation.mutate(
      { registry_id: item.id, op: "詳細説明が欲しい", reason: "", choice: "" },
      {
        onSuccess: (data) => {
          finish(data.id, "詳細説明が欲しい");
          if (item.assignee_chat_uuid === "") {
            setNote("担当は[個人名のため伏せ字（漢字表記）]さんのため、チャットへの移動はありません。");
          }
        },
      },
    );
  };

  const doUndo = () => {
    if (!acted) return;
    cancelMutation.mutate(
      { decision_id: acted.decisionId },
      {
        onSuccess: () => {
          setActed(null);
          setNote(null);
          onActedChange?.(item.id, false);
          void queryClient.invalidateQueries({ queryKey: ["gethome"] });
        },
      },
    );
  };

  if (acted) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
        <span className="text-[15px] font-bold">
          「{acted.op}」として決裁の記録に残しました
        </span>
        <button
          type="button"
          onClick={doUndo}
          disabled={cancelMutation.isPending}
          className={BTN}
        >
          取り消す
        </button>
        {note && <p className="w-full text-sm text-[var(--dim)]">{note}</p>}
      </div>
    );
  }

  return (
    <div>
      {item.options.length > 0 && (
        <fieldset className="mt-3">
          <legend className="text-sm font-bold text-[var(--dim)]">案</legend>
          <div className="mt-1 space-y-1">
            {item.options.map((opt) => (
              <label key={opt} className="flex items-center gap-2 text-[15px]">
                <input
                  type="radio"
                  name={`choice-${item.id}`}
                  value={opt}
                  checked={choice === opt}
                  onChange={() => setChoice(opt)}
                />
                <span>
                  {opt}
                  {limitInfo && (
                    <FieldCount value={opt} limit={limitInfo.limits.option} />
                  )}
                </span>
              </label>
            ))}
          </div>
          {choiceError && (
            <p className="mt-1 text-sm" style={{ color: "var(--warn)" }}>
              {choiceError}
            </p>
          )}
        </fieldset>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={doAdvance}
          disabled={recordMutation.isPending}
          className={BTN_PRIMARY}
        >
          進める
        </button>
        <button
          type="button"
          onClick={() => {
            setForm(form === "improve" ? null : "improve");
            setReasonError(null);
          }}
          aria-expanded={form === "improve"}
          className={BTN}
        >
          改善を求める
        </button>
        {item.assignee_chat_uuid !== "" ? (
          <a
            href={chatJumpUrl(item.assignee_chat_uuid)}
            target="muse-chat"
            rel="noreferrer"
            onClick={doAsk}
            className={BTN}
          >
            詳細説明が欲しい
          </a>
        ) : (
          <button
            type="button"
            onClick={doAsk}
            disabled={recordMutation.isPending}
            className={BTN}
          >
            詳細説明が欲しい
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setForm(form === "discard" ? null : "discard");
            setReasonError(null);
          }}
          aria-expanded={form === "discard"}
          className={BTN}
        >
          不要になった
        </button>
        {!hideDetailLink && (
          <button
            type="button"
            onClick={() => navigate(itemHref(item.id))}
            className={BTN_LINK}
          >
            詳細を見る
          </button>
        )}
      </div>
      {form && (
        <div className="mt-3">
          <label
            className="block text-sm font-bold"
            htmlFor={`reason-${item.id}-${form}`}
          >
            {form === "improve" ? "だめな理由または改善案" : "不要になった理由"}
          </label>
          <textarea
            id={`reason-${item.id}-${form}`}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[15px] text-[var(--text)]"
          />
          {reasonError && (
            <p className="mt-1 text-sm" style={{ color: "var(--warn)" }}>
              {reasonError}
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() =>
                doReasonOp(form === "improve" ? "改善を求める" : "不要になった")
              }
              disabled={recordMutation.isPending}
              className={BTN_PRIMARY}
            >
              担当者へ送る
            </button>
            <button type="button" onClick={() => setForm(null)} className={BTN}>
              やめる
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function DecisionCard({
  item,
  onActedChange,
  limitInfo,
}: {
  item: Item;
  onActedChange?: (id: string, acted: boolean) => void;
  limitInfo?: LimitInfo;
}) {
  // 操作が終わったカードは全体をグレーアウトする (取り消しは可能)。
  const [greyed, setGreyed] = useState(false);
  const handleActedChange = (id: string, acted: boolean) => {
    setGreyed(acted);
    onActedChange?.(id, acted);
  };
  return (
    <li className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
      <div className={greyed ? "opacity-50" : undefined}>
        <CardBody item={item} limitInfo={limitInfo} />
        <DecisionOps
          item={item}
          onActedChange={handleActedChange}
          limitInfo={limitInfo}
        />
      </div>
    </li>
  );
}

function SwipeView({
  items,
  limitInfo,
}: {
  items: Item[];
  limitInfo?: LimitInfo;
}) {
  const queryClient = useQueryClient();
  const [doneIds, setDoneIds] = useState<Set<string>>(new Set());
  const [last, setLast] = useState<{
    item: Item;
    decisionId: number;
    op: string;
  } | null>(null);
  const [showReason, setShowReason] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [dragX, setDragX] = useState(0);
  const dragRef = useRef<{ startX: number; active: boolean }>({
    startX: 0,
    active: false,
  });
  const timerRef = useRef<number | null>(null);

  const recordMutation = useMutation({
    mutationFn: async (args: RecordArgs) => await api.recorddecision(args),
  });
  const cancelMutation = useMutation({
    mutationFn: async (args: { decision_id: number }) =>
      await api.canceldecision(args),
  });

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const current = items.find((i) => !doneIds.has(i.id));
  const currentIndex = current ? items.indexOf(current) : items.length;

  const advance = (item: Item, decisionId: number, op: string) => {
    setDoneIds((prev) => new Set(prev).add(item.id));
    setLast({ item, decisionId, op });
    setShowReason(false);
    setReason("");
    setReasonError(null);
    setDragX(0);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setLast(null), 6000);
    void queryClient.invalidateQueries({ queryKey: ["gethome"] });
  };

  const doAdvance = (item: Item) => {
    recordMutation.mutate(
      { registry_id: item.id, op: "進める", reason: "", choice: "" },
      { onSuccess: (data) => advance(item, data.id, "進める") },
    );
  };

  const doImprove = (item: Item) => {
    if (reason.trim() === "") {
      setReasonError("理由を入力してください。");
      return;
    }
    setReasonError(null);
    recordMutation.mutate(
      { registry_id: item.id, op: "改善を求める", reason, choice: "" },
      { onSuccess: (data) => advance(item, data.id, "改善を求める") },
    );
  };

  const doAsk = (item: Item) => {
    recordMutation.mutate(
      { registry_id: item.id, op: "詳細説明が欲しい", reason: "", choice: "" },
      { onSuccess: (data) => advance(item, data.id, "詳細説明が欲しい") },
    );
  };

  const doUndo = () => {
    if (!last) return;
    const target = last;
    cancelMutation.mutate(
      { decision_id: target.decisionId },
      {
        onSuccess: () => {
          setDoneIds((prev) => {
            const next = new Set(prev);
            next.delete(target.item.id);
            return next;
          });
          setLast(null);
          void queryClient.invalidateQueries({ queryKey: ["gethome"] });
        },
      },
    );
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (showReason) return;
    dragRef.current = { startX: e.clientX, active: true };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    if (!dragRef.current.active) return;
    setDragX(e.clientX - dragRef.current.startX);
  };
  const onPointerUp = (item: Item) => (e: ReactPointerEvent) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    const dx = e.clientX - dragRef.current.startX;
    if (dx >= 90) {
      doAdvance(item);
    } else if (dx <= -90) {
      setShowReason(true);
      setDragX(0);
    } else {
      setDragX(0);
    }
  };

  if (items.length === 0) {
    return <p className="mt-4 text-[15px]">スワイプで決裁する項目はありません。</p>;
  }

  return (
    <div className="mt-3">
      <p className="text-sm text-[var(--dim)]">
        右へスワイプ：進める／左へスワイプ：改善を求める（理由の入力欄が開きます）
      </p>
      {current ? (
        <div className="mt-3">
          <div
            key={current.id}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp(current)}
            onPointerCancel={() => {
              dragRef.current.active = false;
              setDragX(0);
            }}
            style={{ transform: `translateX(${dragX}px)`, touchAction: "pan-y" }}
            className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4 select-none"
          >
            <CardBody item={current} limitInfo={limitInfo} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigate(itemHref(current.id))}
                className={BTN_LINK}
              >
                詳細を見る
              </button>
              {current.assignee_chat_uuid !== "" ? (
                <a
                  href={chatJumpUrl(current.assignee_chat_uuid)}
                  target="muse-chat"
                  rel="noreferrer"
                  onClick={() => doAsk(current)}
                  className={BTN_LINK}
                >
                  詳細説明が欲しい
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => doAsk(current)}
                  disabled={recordMutation.isPending}
                  className={BTN_LINK}
                >
                  詳細説明が欲しい
                </button>
              )}
            </div>
          </div>
          {!showReason ? (
            <div className="mt-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowReason(true)}
                className={BTN}
              >
                ← 改善を求める
              </button>
              <span className="text-sm text-[var(--dim)]">
                {currentIndex + 1} / {items.length} 件目
              </span>
              <button
                type="button"
                onClick={() => doAdvance(current)}
                disabled={recordMutation.isPending}
                className={BTN_PRIMARY}
              >
                進める →
              </button>
            </div>
          ) : (
            <div className="mt-3">
              <label
                className="block text-sm font-bold"
                htmlFor="swipe-reason"
              >
                だめな理由または改善案
              </label>
              <textarea
                id="swipe-reason"
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[15px] text-[var(--text)]"
              />
              {reasonError && (
                <p className="mt-1 text-sm" style={{ color: "var(--warn)" }}>
                  {reasonError}
                </p>
              )}
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => doImprove(current)}
                  disabled={recordMutation.isPending}
                  className={BTN_PRIMARY}
                >
                  担当者へ送る
                </button>
                <button
                  type="button"
                  onClick={() => setShowReason(false)}
                  className={BTN}
                >
                  やめる
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="mt-3 text-[15px]">スワイプの項目はすべて処理しました。</p>
      )}
      {last && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
          <span className="text-[15px]">
            「{last.item.title}」を「{last.op}」として記録しました
          </span>
          <button
            type="button"
            onClick={doUndo}
            disabled={cancelMutation.isPending}
            className={BTN}
          >
            取り消す
          </button>
        </div>
      )}
    </div>
  );
}

function ButtonListView({
  items,
  limitInfo,
}: {
  items: Item[];
  limitInfo?: LimitInfo;
}) {
  const [actedIds, setActedIds] = useState<Set<string>>(new Set());
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const visible = items.filter((i) => !dismissed.has(i.id));
  const actedVisibleCount = visible.filter((i) => actedIds.has(i.id)).length;

  const handleActedChange = (id: string, acted: boolean) => {
    setActedIds((prev) => {
      const next = new Set(prev);
      if (acted) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const cleanup = () => {
    // 画面上の一覧から片付けるだけ。内部データ(決裁の記録)は残す。
    setDismissed((prev) => {
      const next = new Set(prev);
      actedIds.forEach((id) => next.add(id));
      return next;
    });
    setActedIds(new Set());
  };

  return (
    <div className="mt-3">
      {visible.length === 0 ? (
        <p className="text-[15px]">項目はありません。</p>
      ) : (
        <ul className="space-y-3">
          {visible.map((item) => (
            <DecisionCard
              key={item.id}
              item={item}
              onActedChange={handleActedChange}
              limitInfo={limitInfo}
            />
          ))}
        </ul>
      )}
      {actedVisibleCount > 0 && (
        <button
          type="button"
          onClick={cleanup}
          className="bottom-safe-offset-5 fixed right-4 z-40 rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-bold text-[var(--on-accent)] shadow-lg"
        >
          掃除（{actedVisibleCount}件を片付ける）
        </button>
      )}
    </div>
  );
}

function DecisionView({
  home,
  itemsData,
  urlTab,
}: {
  home: HomeResponse;
  itemsData: ItemsResponse | undefined;
  urlTab?: DecisionTab;
}) {
  const [tabChoice, setTabChoice] = useState<DecisionTab | null>(null);
  const [sort, setSort] = useState<SortKey>("registered");
  const data = home.data;
  const cat = data ? findCategory(data, "決裁事項") : undefined;

  // URL のタブ指定が変わったら画面内の選択は破棄する。指定が無くなった
  // （戻る操作でタブ無しの URL に戻った等）場合は、従来の初期表示動作
  // （件数による決定）に戻すため。
  useEffect(() => {
    setTabChoice(null);
  }, [urlTab]);

  // タブを切り替えたら URL も対応する値に更新する。URL が変わると
  // ハッシュ変更の通知で画面全体が再描画され、urlTab も追随する。
  const handleTabSelect = (t: DecisionTab) => {
    setTabChoice(t);
    const target = categoryHref(cat?.key ?? "決裁事項", t);
    navigate(target);
  };

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-[var(--band)] pb-2">
        <h1 className="text-2xl font-bold">決裁事項</h1>
        {cat && (
          <p className="text-lg">
            合計 <span className="text-4xl font-bold tabular-nums">{cat.count}</span>{" "}
            件
          </p>
        )}
      </div>
      <p className="mt-2 text-sm text-[var(--dim)]">
        未反映の決裁の記録：{home.pending_decisions}件
        {itemsData?.generated_at &&
          `　項目データの生成日時：${itemsData.generated_at}`}
      </p>
      {!itemsData ? (
        <p className="mt-4 text-[15px] text-[var(--dim)]">読み込み中…</p>
      ) : !itemsData.imported ? (
        <div className="mt-4">
          <Notice>
            <p className="font-bold">項目データはまだ反映されていません。</p>
            <p className="mt-1 text-[var(--dim)]">
              反映されると、決裁の項目の一覧がここに表示されます。
            </p>
          </Notice>
        </div>
      ) : (
        <DecisionBody
          itemsData={itemsData}
          urlTab={urlTab}
          tabChoice={tabChoice}
          onTabSelect={handleTabSelect}
          sort={sort}
          setSort={setSort}
          limitInfo={limitInfoOf(home)}
        />
      )}
    </div>
  );
}

function DecisionBody({
  itemsData,
  urlTab,
  tabChoice,
  onTabSelect,
  sort,
  setSort,
  limitInfo,
}: {
  itemsData: ItemsResponse;
  urlTab?: DecisionTab;
  tabChoice: DecisionTab | null;
  onTabSelect: (t: DecisionTab) => void;
  sort: SortKey;
  setSort: (s: SortKey) => void;
  limitInfo: LimitInfo;
}) {
  const all = itemsData.items.filter((i) => i.category === "決裁事項");
  // スワイプは状態が「承認待ち」の項目すべて。中分類では絞り込まない
  // （トップ画面の「承認待ち」の件数と対象を一致させるため）。
  const swipeItems = sortItems(
    all.filter((i) => i.state === "承認待ち"),
    sort,
  );
  const buttonItems = sortItems(
    all.filter(
      (i) =>
        (i.subcategory === "選択" && i.state === "選択待ち") ||
        i.state === "質問中",
    ),
    sort,
  );
  const pastItems = sortItems(
    itemsData.items.filter(
      (i) =>
        i.kind === "決裁" && (i.state === "決済済み" || i.state === "完了"),
    ),
    sort,
  );
  const recommended = all
    .filter((i) => DECISION_OPEN_STATES.includes(i.state) && i.recommendation !== "")
    .slice(0, 3);
  // URL でタブが指定されている場合はそれを優先し、件数で切り替えない。
  // 指定が無い場合は従来どおり、画面内の選択→スワイプ対象の有無の順。
  const tab =
    urlTab ?? tabChoice ?? (swipeItems.length > 0 ? "swipe" : "button");

  const tabButton = (key: DecisionTab, label: string, count: number) => (
    <button
      type="button"
      aria-pressed={tab === key}
      onClick={() => onTabSelect(key)}
      className={`rounded-md px-3 py-1.5 text-sm font-bold ${
        tab === key
          ? "bg-[var(--band)] text-[var(--band-text)]"
          : "border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
      }`}
    >
      {label}（{count}件）
    </button>
  );

  return (
    <div>
      {recommended.length > 0 && (
        <section>
          <SectionTitle>おすすめ</SectionTitle>
          <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
            {recommended.map((item) => (
              <li key={item.id} className="px-4 py-3">
                <button type="button" onClick={() => navigate(itemHref(item.id))} className="text-left text-[15px] font-semibold underline">
                  {item.title}
                </button>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
                  {item.recommendation}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2" role="group" aria-label="決裁の形式">
          {tabButton("swipe", "スワイプ", swipeItems.length)}
          {tabButton("button", "ボタン", buttonItems.length)}
          {tabButton("past", "過去の決定", pastItems.length)}
        </div>
        <SortSelect value={sort} onChange={setSort} includeCompleted={tab === "past"} />
      </div>
      {tab === "swipe" && <SwipeView items={swipeItems} limitInfo={limitInfo} />}
      {tab === "button" && (
        <ButtonListView items={buttonItems} limitInfo={limitInfo} />
      )}
      {tab === "past" &&
        (pastItems.length === 0 ? (
          <p className="mt-4 text-[15px]">過去の決定はありません。</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {pastItems.map((item) => (
              <li
                key={item.id}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4"
              >
                <CardBody item={item} limitInfo={limitInfo} />
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => navigate(itemHref(item.id))}
                    className={BTN_LINK}
                  >
                    詳細を見る
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

function WorkCard({ item }: { item: Item }) {
  return (
    <li className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="text-base font-bold">{item.title}</h3>
        {item.deadline !== "" && (
          <span
            className="rounded px-2 py-0.5 text-xs font-bold"
            style={{ background: "var(--warn-bg)", color: "var(--warn)" }}
          >
            締切：{item.deadline}
          </span>
        )}
      </div>
      <dl className="mt-2 space-y-1 text-sm">
        <div className="flex gap-2">
          <dt className="shrink-0 font-bold text-[var(--dim)]">状態</dt>
          <dd>
            {item.state}（担当：{item.assignee}）
          </dd>
        </div>
        {item.waiting_on !== "" && (
          <div className="flex gap-2">
            <dt className="shrink-0 font-bold text-[var(--dim)]">待ちの相手</dt>
            <dd>{item.waiting_on}</dd>
          </div>
        )}
        {item.blocked_by !== "" && (
          <div className="flex gap-2">
            <dt className="shrink-0 font-bold text-[var(--dim)]">止めている作業</dt>
            <dd>{item.blocked_by}</dd>
          </div>
        )}
        {item.completed_on !== "" && (
          <div className="flex gap-2">
            <dt className="shrink-0 font-bold text-[var(--dim)]">完了日</dt>
            <dd>{item.completed_on}</dd>
          </div>
        )}
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {item.assignee_chat_uuid !== "" && (
          <a
            href={chatJumpUrl(item.assignee_chat_uuid)}
            target="muse-chat"
            rel="noreferrer"
            className={BTN}
          >
            質問する
          </a>
        )}
        <button
          type="button"
          onClick={() => navigate(itemHref(item.id))}
          className={BTN_LINK}
        >
          詳細を見る
        </button>
      </div>
    </li>
  );
}

function WorkList({
  itemsData,
}: {
  itemsData: ItemsResponse | undefined;
}) {
  const [sort, setSort] = useState<SortKey>("registered");
  const items = itemsData
    ? sortItems(
        itemsData.items.filter((i) => i.category === "進行中の作業"),
        sort,
      )
    : [];
  return (
    <div>
      {!itemsData ? (
        <p className="mt-4 text-[15px] text-[var(--dim)]">読み込み中…</p>
      ) : !itemsData.imported ? (
        <div className="mt-4">
          <Notice>
            <p className="font-bold">項目データはまだ反映されていません。</p>
            <p className="mt-1 text-[var(--dim)]">
              反映されると、作業項目の一覧がここに表示されます。
            </p>
          </Notice>
        </div>
      ) : (
        <div className="mt-3">
          <SortSelect value={sort} onChange={setSort} includeCompleted />
          {items.length === 0 ? (
            <p className="mt-4 text-[15px]">作業項目はありません。</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {items.map((item) => (
                <WorkCard key={item.id} item={item} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-24 shrink-0 font-bold text-[var(--dim)]">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function ItemView({
  itemsData,
  id,
  home,
}: {
  itemsData: ItemsResponse | undefined;
  id: string;
  home: HomeResponse;
}) {
  if (!itemsData) {
    return <p className="text-[15px] text-[var(--dim)]">読み込み中…</p>;
  }
  if (!itemsData.imported) {
    return (
      <Notice>
        <p className="font-bold">項目データはまだ反映されていません。</p>
        <p className="mt-1 text-[var(--dim)]">
          反映されると、項目の画面が表示されます。
        </p>
      </Notice>
    );
  }
  const item = itemsData.items.find((i) => i.id === id);
  if (!item) {
    return (
      <Notice>
        「{id}」の項目は反映された項目データにありません。左のメニューから分類を選んでください。
      </Notice>
    );
  }
  const isDecision = item.kind === "決裁";
  const showOps = isDecision && DECISION_OPEN_STATES.includes(item.state);
  const limitInfo = limitInfoOf(home);
  const itemRejections = rejectionsForItem(limitInfo, item.id);
  return (
    <div>
      <h1 className="text-2xl font-bold">{item.title}</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        登録ID：{item.id}　分類：{item.category}／{item.subcategory}
      </p>
      <RejectionNote entries={itemRejections} />
      {item.deadline !== "" && (
        <p className="mt-2">
          <span
            className="rounded px-2 py-0.5 text-xs font-bold"
            style={{ background: "var(--warn-bg)", color: "var(--warn)" }}
          >
            締切：{item.deadline}
          </span>
        </p>
      )}
      <dl className="mt-4 space-y-2 text-[15px]">
        <DetailRow label="状態">{item.state}</DetailRow>
        <DetailRow label="担当">{item.assignee}</DetailRow>
        {item.waiting_on !== "" && (
          <DetailRow label="待ちの相手">{item.waiting_on}</DetailRow>
        )}
        {item.deadline !== "" && <DetailRow label="期限">{item.deadline}</DetailRow>}
        <DetailRow label="更新">{item.updated}</DetailRow>
        {item.completed_on !== "" && (
          <DetailRow label="完了日">{item.completed_on}</DetailRow>
        )}
        {isDecision && item.decision_point !== "" && (
          <DetailRow label="判断点">
            {item.decision_point}
            <FieldCount
              value={item.decision_point}
              limit={limitInfo.limits.decision_point}
            />
          </DetailRow>
        )}
        {isDecision && item.recommendation !== "" && (
          <DetailRow label="推奨と根拠">
            {item.recommendation}
            <FieldCount
              value={item.recommendation}
              limit={limitInfo.limits.recommendation}
            />
            {item.record_url !== "" && (
              <>
                {"　"}
                <a
                  href={item.record_url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  根拠の記録を開く
                </a>
              </>
            )}
          </DetailRow>
        )}
        {item.options.length > 0 && (
          <DetailRow label="選択肢">
            <ul className="list-disc pl-5">
              {item.options.map((opt) => (
                <li key={opt}>
                  {opt}
                  <FieldCount value={opt} limit={limitInfo.limits.option} />
                </li>
              ))}
            </ul>
          </DetailRow>
        )}
        {item.blocked_by !== "" && (
          <DetailRow label="止めている作業">{item.blocked_by}</DetailRow>
        )}
      </dl>
      <OpsSections item={item} />
      <section>
        <SectionTitle>記録へのリンク</SectionTitle>
        {item.record_url !== "" && (
          <p>
            <a
              href={item.record_url}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              記録を開く
            </a>
          </p>
        )}
        <p className="mt-1 text-sm text-[var(--dim)]">
          記録パス：{item.record_path}
        </p>
        <p className="mt-2 text-sm text-[var(--dim)]">
          詳細と経緯は保管庫の記録に置かれています。
        </p>
      </section>
      {item.assignee_chat_uuid !== "" && (
        <p className="mt-4">
          <a
            href={chatJumpUrl(item.assignee_chat_uuid)}
            target="muse-chat"
            rel="noreferrer"
            className={BTN}
          >
            担当チャットへ移動
          </a>
        </p>
      )}
      {showOps && (
        <section>
          <SectionTitle>決裁の操作</SectionTitle>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
            <DecisionOps item={item} hideDetailLink limitInfo={limitInfo} />
          </div>
        </section>
      )}
    </div>
  );
}

function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-sm bg-yellow-200 px-0.5 text-inherit dark:bg-yellow-500/40">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

function SearchResultRow({ item, q }: { item: SearchResultItem; q: string }) {
  return (
    <li className="px-4 py-3">
      <p className="text-[15px] font-semibold">
        <Highlight text={item.title} q={q} />
      </p>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        <Highlight text={item.excerpt} q={q} />
      </p>
      <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[var(--dim)]">
        <span>登録ID：{item.id}</span>
        {item.path && <span>{item.path}</span>}
        {item.category && <span>分類：{item.category}</span>}
        {item.state && <span>状態：{item.state}</span>}
      </p>
    </li>
  );
}

function SearchView({ q }: { q: string }) {
  const searchQuery = useQuery({
    queryKey: ["search", q],
    queryFn: () => api.search({ q }),
    enabled: q.trim().length > 0,
  });

  if (q.trim().length === 0) {
    return (
      <Notice>
        上の検索欄に語を入れて検索すると、記録の題名と本文から引いた結果がここに出ます。
      </Notice>
    );
  }
  if (searchQuery.isPending) {
    return <p className="text-[15px] text-[var(--dim)]">検索中…</p>;
  }
  if (searchQuery.error) {
    return (
      <Notice>
        検索に失敗しました。もう一度お試しください。
        <span className="mt-1 block text-sm text-[var(--dim)]">
          {String(searchQuery.error)}
        </span>
      </Notice>
    );
  }
  const data: SearchResponse = searchQuery.data;
  if (!data.imported) {
    return (
      <Notice>
        <p className="font-bold">検索の索引はまだ反映されていません。</p>
        <p className="mt-1 text-[var(--dim)]">
          生成データ2（検索用）が反映されると、記録の題名と本文を検索できます。
        </p>
      </Notice>
    );
  }
  return (
    <div>
      <h1 className="text-xl font-bold">「{q}」の検索結果</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {data.results.length}件
        {data.results.length >= 50 && "（50件まで表示）"}
        {data.generated_at && `　索引の生成日時：${data.generated_at}`}
      </p>
      {data.results.length === 0 ? (
        <p className="mt-4 text-[15px]">一致する記録はありません。</p>
      ) : (
        <ul className="mt-3 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
          {data.results.map((item) => (
            <SearchResultRow key={item.id} item={item} q={q} />
          ))}
        </ul>
      )}
    </div>
  );
}

export function App() {
  const route = useRoute();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const homeQuery = useQuery({
    queryKey: ["gethome"],
    queryFn: () => api.gethome({}),
  });
  const home = homeQuery.data;
  const categories = menuCategories(home);
  const itemsQuery = useQuery({
    queryKey: ["listitems"],
    queryFn: () => api.listitems({}),
  });

  useEffect(() => {
    setDrawerOpen(false);
    // 画面が切り替わったら前の画面のスクロール位置を引き継がず、
    // 画面上部から表示する。スクロールはスペースのルート要素
    // （[data-generated-space-root]、position:fixed で overflow:auto の
    // コンテナ）側で起きるため、その要素を上部へ戻す。同じ画面内の
    // タブ切替（ハッシュ末尾の変化）でも同様。念のためウィンドウ側も戻す。
    document.querySelector("[data-generated-space-root]")?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  }, [route]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  const searchInitial = route.view === "search" ? route.q : "";
  const activeCategoryLabel =
    route.view === "category" && home?.data
      ? (findCategory(home.data, route.key)?.label ?? route.key)
      : null;
  const wideLayout =
    route.view === "category" &&
    (activeCategoryLabel === "チャットの状態" ||
      route.sub === "task" ||
      route.sub === "gantt" ||
      route.sub === "reading" ||
      route.sub === "shopping" ||
      route.sub === "stores" ||
      route.sub === "memo");

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header
        className="fixed inset-x-0 top-0 z-40"
        style={{
          background: "var(--band)",
          color: "var(--band-text)",
          paddingTop: "env(safe-area-inset-top, 0px)",
        }}
      >
        <div className="flex h-[3.25rem] items-center gap-2 px-3 sm:gap-3 sm:px-4">
          <button
            type="button"
            aria-label="メニューを開く"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
            className="shrink-0 rounded-md border border-white/30 px-3 py-1.5 text-sm font-bold tracking-wider lg:hidden"
          >
            MENU
          </button>
          <button
            type="button"
            onClick={() => navigate("#/")}
            aria-current={route.view === "home" ? "page" : undefined}
            className="shrink-0 px-2 py-1.5 text-[15px] font-bold"
          >
            入口
          </button>
          <SearchBox initial={searchInitial} dark />
        </div>
      </header>

      {/* PC: 常時表示の左メニュー */}
      <aside
        className="fixed bottom-0 left-0 z-30 hidden w-72 overflow-y-auto border-r border-[var(--border)] bg-[var(--surface)] lg:block"
        style={{ top: HEADER_OFFSET }}
      >
        <MenuTree
          categories={categories}
          route={route}
          generatedAt={home?.data ? home.data.generated_at : null}
        />
      </aside>

      {/* スマホ: 引き出しメニュー */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="メニューを閉じる"
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 h-full w-full bg-black/50"
          />
          <div className="pt-safe absolute inset-y-0 left-0 w-72 max-w-[85vw] overflow-y-auto bg-[var(--surface)] shadow-xl">
            <div className="flex items-center justify-between px-4 py-3">
              <span className="text-sm font-bold text-[var(--dim)]">メニュー</span>
              <button
                type="button"
                aria-label="メニューを閉じる"
                onClick={() => setDrawerOpen(false)}
                className="rounded-md border border-[var(--border)] px-3 py-1 text-sm font-bold"
              >
                閉じる
              </button>
            </div>
            <MenuTree
              categories={categories}
              route={route}
              generatedAt={home?.data ? home.data.generated_at : null}
              onNavigate={() => setDrawerOpen(false)}
            />
          </div>
        </div>
      )}

      <main className="lg:ml-72" style={{ paddingTop: HEADER_OFFSET }}>
        <div
          className={`mx-auto w-full px-4 pt-4 pb-10 sm:px-6 ${
            wideLayout ? "max-w-6xl" : "max-w-3xl"
          }`}
        >
          {homeQuery.isPending ? (
            <p className="text-[15px] text-[var(--dim)]">読み込み中…</p>
          ) : homeQuery.error ? (
            <Notice>
              データの読み込みに失敗しました。再読み込みしてください。
              <span className="mt-1 block text-sm text-[var(--dim)]">
                {String(homeQuery.error)}
              </span>
            </Notice>
          ) : home ? (
            route.view === "home" ? (
              <HomeView home={home} />
            ) : route.view === "category" ? (
              <CategoryView
                home={home}
                routeKey={route.key}
                sub={route.sub}
                itemsData={itemsQuery.data}
              />
            ) : route.view === "item" ? (
              <ItemView itemsData={itemsQuery.data} id={route.id} home={home} />
            ) : (
              <>
                {home.search_state === "異常" && (
                  <WarnBanner>
                    {refreshAnomalyText(home.refresh) ??
                      "検索索引の状態が異常です。"}
                  </WarnBanner>
                )}
                <SearchView q={route.q} />
              </>
            )
          ) : null}
        </div>
      </main>
    </div>
  );
}
