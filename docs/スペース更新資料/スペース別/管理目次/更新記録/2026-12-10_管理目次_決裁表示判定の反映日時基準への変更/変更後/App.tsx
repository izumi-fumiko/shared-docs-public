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
//   #/category/決裁事項/button?f=choice    ボタン画面を状態「選択待ち」で絞り込み
//   #/category/決裁事項/button?f=question  ボタン画面を状態「質問中」で絞り込み
//                             （?f= 無しは全部。絞り込みもハッシュに持つ）
//   #/search?q=<語>           検索結果
//   #/item/<id>               項目の画面
//   #/work/new                新規作業の登録（変更申請の作成）
//   #/item/<id>/apply/<mode>  項目への変更申請の作成
//                             （edit=変更、complete=完了申請、
//                              cancel=取消・統合、reopen=再開）
//   #/changes?s=<状態>        変更申請の一覧（処理状態で絞り込み可）
//   #/change/<申請ID>         変更申請の画面（内容と履歴）
// 戻る操作と再読み込みで同じ場所に戻れる。
//
// 表示する件数はすべて反映された生成データの値をそのまま出す。
// 画面側で数え直すことはしない。例外は段階3で新しく足した
// チャットの状態の登録簿の待ちの集計だけで、項目データから数える。
//
// 内部の変数や処理の状態（生成時刻、カウンタ、照合の件数、検索の件数、
// 項目の総数、反映や照合の状態、文字数上限の設定、受け付けなかった
// 項目の一覧）は画面に出さない。確認は操作の戻り値や記録で行う。
// 画面に出すのは判断に使う分（件数と内訳、題名、判断点、推奨と根拠、
// 選択肢、今日の予定と状態、記録へのリンク等）だけ。文字数の表示は
// 上限を超えた欄にだけ出す。項目の状態は判断に使う情報として、
// 状態ごとに色分けした印（StateBadge）でカードと項目画面に出す。
//
// 項目画面は区分（何の作業か／決めること／選択肢／推奨と根拠／前提情報／
// 経緯／入力欄）に分け、各区分を見出しで開閉できる形にする。文面は
// 1文ごとに改行して出す。
//
// タスクの性質と表示の分離（第2段階）: 通常作業一覧は表示の条件
// （状態・主体・性質・表示方法・表示開始日）で絞り、別枠の一覧
// （長期タスク・定期タスク・保留中のタスク・参照用の項目・確認日が
// 到来した項目）を同じ画面に並べる。主体が外部の項目は表示対象から
// 除外し、通常一覧にも別枠の一覧にも出さない（項目データ自体は
// 残し、項目画面を直接開いた場合は表示する）。新規登録と変更申請
// では主体・性質・表示方法・表示開始日・次回確認日・親タスクを
// 設定できる。未設定の項目は表示方法=通常・主体=自分・性質=通常と
// みなして表示の判定だけを行い、登録簿やDBへは書き戻さない。

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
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
type DecisionHistoryResponse = ApiResponse<typeof api, "listdecisionhistory">;
type DecisionHistoryRecord = DecisionHistoryResponse["decisions"][number];

// 決裁の表示判定に使う、画面が取得した決裁の記録のまとめ。
// pendingIds は未反映・未取消の決裁記録 (listdecisions) の登録IDの集合で、
// 送信済みの項目を決裁対象の一覧から外す根拠。history は反映済みを含む
// 全記録 (listdecisionhistory) で、生成がまだ追いついていない反映済み
// 記録の守りに使う。ready は両方の取得が終わったかどうか。
type DecisionViewData = {
  pendingIds: Set<string>;
  history: DecisionHistoryRecord[];
  ready: boolean;
};
type CharLimits = HomeResponse["char_limits"];

// 文字数の超過の判定に使う情報。gethome が返す現在の上限だけを持つ。
// 受け付けなかった項目の記録は画面に出さず、gethome の戻り値で確認する。
type LimitInfo = {
  limits: CharLimits;
};

function limitInfoOf(home: HomeResponse): LimitInfo {
  return { limits: home.char_limits };
}

type Route =
  | { view: "home" }
  | { view: "category"; key: string; sub?: string; query: string }
  | { view: "search"; q: string }
  | { view: "item"; id: string }
  | { view: "worknew" }
  | { view: "workapply"; id: string; mode: string }
  | { view: "workchanges"; query: string }
  | { view: "workchange"; id: number };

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
    return { view: "category", key, sub, query };
  }
  if (path === "/work/new") {
    return { view: "worknew" };
  }
  if (path === "/changes") {
    return { view: "workchanges", query };
  }
  if (path.startsWith("/change/")) {
    const id = Number(path.slice("/change/".length));
    if (Number.isInteger(id) && id > 0) {
      return { view: "workchange", id };
    }
    return { view: "workchanges", query: "" };
  }
  if (path.startsWith("/item/")) {
    const rest = path.slice("/item/".length);
    const segments = rest.split("/");
    const rawId = segments[0] ?? "";
    let id = rawId;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      id = rawId;
    }
    const rawMode = segments[1] === "apply" ? segments[2] : undefined;
    if (rawMode) {
      let mode = rawMode;
      try {
        mode = decodeURIComponent(rawMode);
      } catch {
        mode = rawMode;
      }
      return { view: "workapply", id, mode };
    }
    return { view: "item", id };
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
  { id: "vault", label: "保管庫閲覧" },
];

// 保管庫のスマホ閲覧ページ（泉さんのPC側の閲覧専用ページ、Tailscale経由）。
// 泉さんがブックマークを忘れても管理目次から辿れるよう、生活の情報の
// 切り替えに置く。URLは泉さんの指示のまま。
const VAULT_VIEW_URL = "http://[接続先アドレスのため伏せ字]:8790/";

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

function workApplyHref(id: string, mode: string): string {
  return `#/item/${encodeURIComponent(id)}/apply/${mode}`;
}

// 検索索引の記録（proc:）を開くリンク。組み立てはサーバー側の
// buildRecordUrl と同じ形（記録パスから obsidian:// のリンクを作る）。
// パスが空、または VM: で始まる場合はリンクを作らない（空文字を返す）。
function recordLinkFromPath(recordPath: string): string {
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

// ボタン画面の状態での絞り込み。URL ハッシュの ?f= で指定する
// （choice = 選択待ち、question = 質問中、all = 全部 = ?f= 無し）。
type ButtonFilter = "choice" | "question" | "all";

function buttonFilterHref(key: string, filter: ButtonFilter): string {
  const base = categoryHref(key, "button");
  return filter === "all" ? base : `${base}?f=${filter}`;
}

// 決裁の送信・取消が成功したときに、決裁に関わる取得をまとめて
// 更新対象にする。画面の件数と一覧が、サーバー側の決裁の記録を
// 根拠に直ちに更新されるようにするため。
function invalidateDecisionQueries(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ["gethome"] });
  void queryClient.invalidateQueries({ queryKey: ["listitems"] });
  void queryClient.invalidateQueries({ queryKey: ["listdecisions"] });
  void queryClient.invalidateQueries({ queryKey: ["listdecisionhistory"] });
}

// データの日時文字列を時刻 (ミリ秒) に読む。生成日時は
// "2026-12-08 16:03" の形 (日本時間) と ISO 8601 の形の両方があり、
// 帯域指定が無いものは日本時間として読む。決裁の記録日時は
// ISO 8601 (UTC) で入る。読めない場合は null。
function parseDataTimestamp(value: string): number | null {
  const v = value.trim();
  if (v === "") return null;
  const hasTz = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(v);
  let normalized = v.replace(" ", "T");
  if (!hasTz) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
      normalized = `${normalized}T00:00:00+09:00`;
    } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized)) {
      normalized = `${normalized}:00+09:00`;
    } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(normalized)) {
      normalized = `${normalized}+09:00`;
    }
  }
  const t = Date.parse(normalized);
  return Number.isNaN(t) ? null : t;
}

// 決裁事項の分類 (スワイプ / ボタン / 過去の決定 / おすすめ) と
// 件数を、決裁の記録で除外した後の項目から計算する。
//
// 除外の判定:
// - 未反映・未取消の決裁記録がある項目は送信済みとして、通常の
//   決裁対象一覧 (スワイプ・ボタン・おすすめ) から外す。決裁の記録は
//   サーバー側に残るため、再読み込み後も外れたままになる。
// - 反映済みでも、項目データの生成日時が決裁の反映日時より前である
//   間は、生成がまだその決裁を反映していないものとして扱う:
//   「進める」「不要になった」は過去の決定へ寄せ、「改善を求める」
//   「詳細説明が欲しい」は未決の一覧へ戻さず除外を続ける。
//   反映日時は reflected_at (markreflected が記録)。reflected_at が
//   無い既存の反映済み記録は、従来どおり記録日時で代用する。
//   比較を記録日時でなく反映日時にするのは、登録簿への反映が生成
//   より後に行われた場合 (記録日時 < 生成日時 < 反映日時) に守りが
//   外れて反映済みの項目が未決へ再表示されるのを防ぐため。
// - 生成日時が反映日時より後になったら、項目の状態だけで判定する
//   (従来の分類どおり)。
// 過去の決定の分類条件 (種別が決裁で、状態が決済済み・完了) は
// 従来のまま維持し、上記の寄せだけを加える。
type DecisionLists = {
  swipeItems: Item[];
  buttonItems: Item[];
  pastItems: Item[];
  recommended: Item[];
  approval: number;
  choice: number;
  question: number;
  settled: number;
  // 決裁事項の大分類の件数から引く分。未決の分類に入るのに除外され、
  // 過去の決定にも入らない項目の数 (二重に数えない)。
  hiddenCount: number;
};

function computeDecisionLists(
  items: Item[],
  view: DecisionViewData,
  itemsGeneratedAt: string | null,
): DecisionLists {
  const genMs =
    itemsGeneratedAt !== null ? parseDataTimestamp(itemsGeneratedAt) : null;

  // 項目ごとに、未取消の反映済み記録のうち最新のものを選ぶ。
  const latestReflectedByItem = new Map<string, DecisionHistoryRecord>();
  for (const rec of view.history) {
    if (!rec.reflected || rec.cancelled) continue;
    const prev = latestReflectedByItem.get(rec.registry_id);
    if (!prev || rec.id > prev.id) {
      latestReflectedByItem.set(rec.registry_id, rec);
    }
  }
  // 生成がまだ追いついていない反映済み記録の守り。
  const staleSettledIds = new Set<string>(); // 過去の決定へ寄せる
  const staleHiddenIds = new Set<string>(); // 未決へ戻さず除外を続ける
  for (const [itemId, rec] of latestReflectedByItem) {
    // 比較の基準は反映日時。reflected_at が無い既存の記録は記録日時。
    const reflectedMs = parseDataTimestamp(rec.reflected_at ?? rec.created_at);
    if (reflectedMs === null) continue;
    // 生成日時が反映日時より後なら、生成は決裁を反映済み。
    if (genMs !== null && genMs > reflectedMs) continue;
    if (rec.op === "進める" || rec.op === "不要になった") {
      staleSettledIds.add(itemId);
    } else {
      staleHiddenIds.add(itemId);
    }
  }

  const isOpenTarget = (i: Item) =>
    !view.pendingIds.has(i.id) &&
    !staleSettledIds.has(i.id) &&
    !staleHiddenIds.has(i.id);

  const all = items.filter((i) => i.category === "決裁事項");
  const swipeItems = all.filter(
    (i) => i.state === "承認待ち" && isOpenTarget(i),
  );
  const buttonItems = all.filter(
    (i) =>
      ((i.subcategory === "選択" && i.state === "選択待ち") ||
        i.state === "質問中") &&
      isOpenTarget(i),
  );
  const pastItems = items.filter(
    (i) =>
      i.kind === "決裁" &&
      (i.state === "決済済み" || i.state === "完了" || staleSettledIds.has(i.id)),
  );
  const recommended = all
    .filter(
      (i) =>
        DECISION_OPEN_STATES.includes(i.state) &&
        i.recommendation !== "" &&
        isOpenTarget(i),
    )
    .slice(0, 3);
  const openClassified = all.filter(
    (i) =>
      i.state === "承認待ち" ||
      (i.subcategory === "選択" && i.state === "選択待ち") ||
      i.state === "質問中",
  );
  const hiddenCount = openClassified.filter(
    (i) => !isOpenTarget(i) && !staleSettledIds.has(i.id),
  ).length;

  return {
    swipeItems,
    buttonItems,
    pastItems,
    recommended,
    approval: swipeItems.length,
    choice: buttonItems.filter((i) => i.state === "選択待ち").length,
    question: buttonItems.filter((i) => i.state === "質問中").length,
    settled: pastItems.length,
    hiddenCount,
  };
}

// 項目の状態の印。状態は泉さんが判断に使う情報なので、言葉そのままに
// 色分けして出す。色の分け方: 承認待ち・選択待ち・質問中は判断待ちの
// 目立つ色、進行中・作業中は進んでいる色、待ちは止まっている色、
// 決済済み・完了は終わった色、それ以外（未着手など）は中立の色。
// 同じ状態は常に同じ色にする。
function stateBadgeColors(state: string): { color: string; background: string } {
  switch (state) {
    case "承認待ち":
    case "選択待ち":
    case "質問中":
      return {
        color: "var(--state-pending)",
        background: "var(--state-pending-bg)",
      };
    case "進行中":
    case "作業中":
      return {
        color: "var(--state-active)",
        background: "var(--state-active-bg)",
      };
    case "待ち":
      return {
        color: "var(--state-waiting)",
        background: "var(--state-waiting-bg)",
      };
    case "決済済み":
    case "完了":
      return { color: "var(--state-done)", background: "var(--state-done-bg)" };
    default:
      return {
        color: "var(--state-neutral)",
        background: "var(--state-neutral-bg)",
      };
  }
}

function StateBadge({ state }: { state: string }) {
  const colors = stateBadgeColors(state);
  return (
    <span
      className="inline-block shrink-0 rounded px-2 py-0.5 text-xs font-bold whitespace-nowrap"
      style={{ background: colors.background, color: colors.color }}
    >
      {state}
    </span>
  );
}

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
  onNavigate,
}: {
  categories: MenuCategory[];
  route: Route;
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

// データの状態（生成日時、反映結果、照合結果、検索索引の状態、
// 古さと異常の判定）と文字数の上限と受け付けなかった項目の記録は、
// 画面に出さない。gethome / getcharlimits の戻り値で確認する。
// 内部の処理（反映、照合の記録、上限の判定と受け付け拒否、古さと
// 異常の判定）はサーバー側にそのまま残っている。

function HomeView({
  home,
  itemsData,
  decisionView,
}: {
  home: HomeResponse;
  itemsData: ItemsResponse | undefined;
  decisionView: DecisionViewData;
}) {
  const data = home.data;
  // 決裁事項の件数 (承認待ち・選択待ち・質問中・決着済み) は、生成
  // データの値をそのまま出さず、送信済みの項目を除外した後の項目
  // から数え直す。項目データがまだ無い・決裁の記録の取得がまだの
  // 場合は、生成データの値を使う。進行中・待ちは従来どおり生成
  // データの値。
  const decisionLists =
    itemsData?.imported && decisionView.ready
      ? computeDecisionLists(
          itemsData.items,
          decisionView,
          itemsData.generated_at,
        )
      : null;
  const decisionKey = data ? findCategory(data, "決裁事項")?.key : undefined;
  const decisionHref = (tab: "swipe" | "button" | "past") =>
    decisionKey ? categoryHref(decisionKey, tab) : undefined;
  // 選択待ち・質問中のカードは、ボタン画面をその状態だけで絞り込んで開く。
  const decisionButtonHref = (filter: ButtonFilter) =>
    decisionKey ? buttonFilterHref(decisionKey, filter) : undefined;
  return (
    <div>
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
                value={decisionLists ? decisionLists.approval : data.decision.approval}
                href={decisionHref("swipe")}
              />
              <BigCount
                label="選択待ち"
                value={decisionLists ? decisionLists.choice : data.decision.choice}
                href={decisionButtonHref("choice")}
              />
              <BigCount
                label="質問中"
                value={decisionLists ? decisionLists.question : data.decision.question}
                href={decisionButtonHref("question")}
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
                  決着済み：{decisionLists ? decisionLists.settled : data.decision.settled}件
                </button>
              ) : (
                <>決着済み：{decisionLists ? decisionLists.settled : data.decision.settled}件</>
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

// 保管庫閲覧: 泉さんのPC側の閲覧専用ページへの外部リンク。
// Tailscale経由のアドレスのため、PCが起動しTailscaleに接続している
// 間だけ開ける。その制限をリンクの近くに短く書く。
function VaultViewPanel() {
  return (
    <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
      <p className="text-[15px] leading-relaxed">
        保管庫のスマホ閲覧ページを開きます。
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <a
          href={VAULT_VIEW_URL}
          target="_blank"
          rel="noreferrer"
          className="rounded-md bg-[var(--accent)] px-4 py-2 text-[15px] font-bold text-[var(--on-accent)]"
        >
          保管庫閲覧を開く
        </a>
        <span className="text-sm text-[var(--dim)]">新しいタブで開きます。</span>
      </div>
      <p className="mt-3 text-sm text-[var(--dim)]">
        PCが起動しTailscaleに接続している間だけ開けます。
      </p>
    </div>
  );
}

// チャットの状態: 登録簿（項目データ）側の待ちの集計。
// これは保持リストで新しく足すことが決まった分で、項目データから数える。
// 未完了 = 状態が「完了」でも「決済済み」でもない項目。
// 主体が外部の作業項目は、表示対象からの除外に合わせて母数から除く。
// 決裁事項の項目は従来通り母数に含める。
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
  // 母数は未完了の項目。主体が外部の作業項目は母数から除く。
  // 決裁事項の項目（種別が決裁）は従来通り含める。
  const unfinished = itemsData.items.filter(
    (i) =>
      i.state !== "完了" &&
      i.state !== "決済済み" &&
      !(i.kind === "作業" && i.responsibility === "external"),
  );
  const waiting = unfinished.filter((i) => i.waiting_on.trim() !== "");
  const izumiWaiting = waiting.filter(
    (i) => i.waiting_on.includes("泉") || i.waiting_on.includes("いずみ"),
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
      <p className="mt-2 text-sm text-[var(--dim)]">
        未完了（完了・決済済み以外）の項目のうち、待ちの相手が入っているものを数えています。主体が外部の作業項目は数えません。
      </p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:gap-3">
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
            うち待ちの相手が泉さんの項目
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

function CategoryHeader({ label }: { label: string }) {
  return (
    <div className="border-b-2 border-[var(--band)] pb-2">
      <h1 className="text-2xl font-bold">{label}</h1>
    </div>
  );
}

function CategoryView({
  home,
  routeKey,
  sub,
  query,
  itemsData,
  decisionView,
}: {
  home: HomeResponse;
  routeKey: string;
  sub?: string;
  query: string;
  itemsData: ItemsResponse | undefined;
  decisionView: DecisionViewData;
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
    // ボタン画面の絞り込みは ?f= で指定する。指定が無い場合は全部。
    const f = new URLSearchParams(query).get("f");
    const urlFilter: ButtonFilter =
      f === "choice" ? "choice" : f === "question" ? "question" : "all";
    return (
      <DecisionView
        home={home}
        itemsData={itemsData}
        decisionView={decisionView}
        urlTab={urlTab}
        urlFilter={urlFilter}
      />
    );
  }
  if (cat.label === "進行中の作業") {
    const active = WORK_SUBS.some((s) => s.id === sub) ? (sub as string) : "list";
    const activeSub = WORK_SUBS.find((s) => s.id === active);
    return (
      <div>
        <CategoryHeader label={cat.label} />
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
        <CategoryHeader label={cat.label} />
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
        <CategoryHeader label={cat.label} />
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
        <CategoryHeader label={cat.label} />
        <SubTabs categoryKey={cat.key} subs={LIFE_SUBS} active={active} />
        {active === "today" ? (
          <TodayBlock home={home} />
        ) : active === "vault" ? (
          <VaultViewPanel />
        ) : activeSub?.slug ? (
          <ExternalSpacePanel slug={activeSub.slug} label={activeSub.label} />
        ) : null}
      </div>
    );
  }
  return (
    <div>
      <CategoryHeader label={cat.label} />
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

// 欄の文字数の表示。上限を超えた欄にだけ、警告色で
// 「N字・上限M字を超過」と出す。範囲内の欄には何も出さない。
function FieldCount({ value, limit }: { value: string; limit: number }) {
  const count = charCountOf(value);
  if (count <= limit) return null;
  return (
    <span
      className="ml-1 text-xs font-bold whitespace-nowrap"
      style={{ color: "var(--warn)" }}
    >
      （{count}字・上限{limit}字を超過）
    </span>
  );
}

// カードの並び: 題名、状態の印、決めることの要約（判断点の最初の文）、
// 見出し付きの推奨と根拠、案と材料の順。推奨の段落を題名の直下に
// 見出しなしで出す形にはしない。各欄はラベルを上に置き本文は全幅で出す。
function CardBody({ item, limitInfo }: { item: Item; limitInfo?: LimitInfo }) {
  const decisionSummary = splitSentences(item.decision_point)[0] ?? "";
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
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <StateBadge state={item.state} />
        <span>担当：{item.assignee}</span>
      </div>
      {decisionSummary !== "" && (
        <div className="mt-3">
          <p className="text-xs font-bold text-[var(--dim)]">決めること</p>
          <p className="mt-0.5 text-[15px] leading-relaxed">
            {decisionSummary}
            {limitInfo && (
              <FieldCount
                value={item.decision_point}
                limit={limitInfo.limits.decision_point}
              />
            )}
          </p>
        </div>
      )}
      {item.recommendation !== "" && (
        <div className="mt-3">
          <p className="text-xs font-bold text-[var(--dim)]">推奨と根拠</p>
          <p className="mt-0.5 text-[15px] leading-relaxed">
            {item.recommendation}
            {limitInfo && (
              <FieldCount
                value={item.recommendation}
                limit={limitInfo.limits.recommendation}
              />
            )}
          </p>
        </div>
      )}
      {(item.options.length > 0 || item.record_url !== "") && (
        <div className="mt-3 text-sm">
          <p className="text-xs font-bold text-[var(--dim)]">案と材料</p>
          <p className="mt-0.5 leading-relaxed">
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
          </p>
        </div>
      )}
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
    invalidateDecisionQueries(queryClient);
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
            setNote("担当は泉さんのため、チャットへの移動はありません。");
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
          // 取消が記録されると、決裁の記録の再取得でこの項目は
          // 送信済みの集合から外れ、決裁対象の条件を満たす間は
          // 一覧へ戻る。
          invalidateDecisionQueries(queryClient);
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
  // 下スワイプで表示だけを送った項目。決裁の記録はせず、doneIds とは別に持つ。
  const [skippedIds, setSkippedIds] = useState<Set<string>>(new Set());
  const dragRef = useRef<{ startX: number; startY: number; active: boolean }>({
    startX: 0,
    startY: 0,
    active: false,
  });
  const touchRef = useRef<{ startX: number; startY: number; active: boolean }>({
    startX: 0,
    startY: 0,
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

  const current = items.find(
    (i) => !doneIds.has(i.id) && !skippedIds.has(i.id),
  );
  const currentIndex = current ? items.indexOf(current) : items.length;

  // 下スワイプ: 表示するカードを次の項目へ送るだけ。決裁は記録しない。
  // 最後の項目では何もしない（先頭へは戻らない）。
  const skipItem = (item: Item) => {
    if (items.indexOf(item) >= items.length - 1) return;
    setSkippedIds((prev) => new Set(prev).add(item.id));
    setDragX(0);
  };

  const advance = (item: Item, decisionId: number, op: string) => {
    setDoneIds((prev) => new Set(prev).add(item.id));
    setLast({ item, decisionId, op });
    setShowReason(false);
    setReason("");
    setReasonError(null);
    setDragX(0);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setLast(null), 6000);
    invalidateDecisionQueries(queryClient);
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
          // 取消が記録されると、決裁の記録の再取得でこの項目は
          // 送信済みの集合から外れ、決裁対象の条件を満たす間は
          // 一覧へ戻る。
          invalidateDecisionQueries(queryClient);
        },
      },
    );
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (showReason) return;
    dragRef.current = { startX: e.clientX, startY: e.clientY, active: true };
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    if (!dragRef.current.active) return;
    setDragX(e.clientX - dragRef.current.startX);
  };
  const onPointerUp = (item: Item) => (e: ReactPointerEvent) => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (dy >= 90 && dy > Math.abs(dx)) {
      skipItem(item);
    } else if (dx >= 90) {
      doAdvance(item);
    } else if (dx <= -90) {
      setShowReason(true);
      setDragX(0);
    } else {
      setDragX(0);
    }
  };

  // タッチでは縦方向の操作はブラウザ側のスクロールに取られて
  // pointercancel になるため、下スワイプはタッチ操作でも判定する。
  const onTouchStart = (e: ReactTouchEvent) => {
    if (showReason) return;
    const t = e.touches[0];
    if (!t) return;
    touchRef.current = { startX: t.clientX, startY: t.clientY, active: true };
  };
  const onTouchEnd = (item: Item) => (e: ReactTouchEvent) => {
    if (!touchRef.current.active) return;
    touchRef.current.active = false;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - touchRef.current.startX;
    const dy = t.clientY - touchRef.current.startY;
    if (dy >= 90 && dy > Math.abs(dx)) {
      skipItem(item);
    }
  };

  if (items.length === 0) {
    return <p className="mt-4 text-[15px]">スワイプで決裁する項目はありません。</p>;
  }

  return (
    <div className="mt-3">
      <p className="text-sm text-[var(--dim)]">
        右へスワイプ：進める／左へスワイプ：改善を求める（理由の入力欄が開きます）／下へスワイプ：次の項目へ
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
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd(current)}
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
  emptyMessage,
}: {
  items: Item[];
  limitInfo?: LimitInfo;
  emptyMessage?: string;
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
        <p className="text-[15px]">{emptyMessage ?? "項目はありません。"}</p>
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
  decisionView,
  urlTab,
  urlFilter,
}: {
  home: HomeResponse;
  itemsData: ItemsResponse | undefined;
  decisionView: DecisionViewData;
  urlTab?: DecisionTab;
  urlFilter: ButtonFilter;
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

  // 絞り込みを切り替えたら URL も対応する値に更新する（ボタン画面の
  // URL になるため、タブもボタンに揃う）。全部は ?f= 無しの形にする。
  const handleFilterSelect = (f: ButtonFilter) => {
    navigate(buttonFilterHref(cat?.key ?? "決裁事項", f));
  };

  return (
    <div>
      <div className="border-b-2 border-[var(--band)] pb-2">
        <h1 className="text-2xl font-bold">決裁事項</h1>
      </div>
      {!itemsData || !decisionView.ready ? (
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
          decisionView={decisionView}
          urlTab={urlTab}
          tabChoice={tabChoice}
          onTabSelect={handleTabSelect}
          buttonFilter={urlFilter}
          onFilterSelect={handleFilterSelect}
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
  decisionView,
  urlTab,
  tabChoice,
  onTabSelect,
  buttonFilter,
  onFilterSelect,
  sort,
  setSort,
  limitInfo,
}: {
  itemsData: ItemsResponse;
  decisionView: DecisionViewData;
  urlTab?: DecisionTab;
  tabChoice: DecisionTab | null;
  onTabSelect: (t: DecisionTab) => void;
  buttonFilter: ButtonFilter;
  onFilterSelect: (f: ButtonFilter) => void;
  sort: SortKey;
  setSort: (s: SortKey) => void;
  limitInfo: LimitInfo;
}) {
  // 分類と件数は、送信済みの項目を除外した後のデータから計算する
  // (computeDecisionLists)。スワイプは状態が「承認待ち」の項目すべて。
  // 中分類では絞り込まない（トップ画面の「承認待ち」の件数と対象を
  // 一致させるため）。
  const lists = computeDecisionLists(
    itemsData.items,
    decisionView,
    itemsData.generated_at,
  );
  const swipeItems = sortItems(lists.swipeItems, sort);
  const buttonItems = sortItems(lists.buttonItems, sort);
  // ボタン画面の中での状態の絞り込み。対象（選択待ちと質問中）の中で、
  // 選択した状態だけを出す。元データの状態や中分類は書き換えない。
  const filteredButtonItems =
    buttonFilter === "choice"
      ? buttonItems.filter((i) => i.state === "選択待ち")
      : buttonFilter === "question"
        ? buttonItems.filter((i) => i.state === "質問中")
        : buttonItems;
  const pastItems = sortItems(lists.pastItems, sort);
  const recommended = lists.recommended;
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

  // 状態の絞り込みの切り替え。選ばれているものは、対応する状態の色で
  // 塗って枠もその色にし、色の点も付けて、現在の絞り込みが分かる形にする。
  const filterButton = (
    key: ButtonFilter,
    label: string,
    stateWord?: string,
  ) => {
    const selected = buttonFilter === key;
    const colors = stateWord ? stateBadgeColors(stateWord) : undefined;
    return (
      <button
        type="button"
        aria-pressed={selected}
        onClick={() => onFilterSelect(key)}
        className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-bold"
        style={
          selected
            ? {
                background: colors?.background ?? "var(--band)",
                color: colors?.color ?? "var(--band-text)",
                border: `2px solid ${colors?.color ?? "var(--band)"}`,
              }
            : {
                background: "var(--surface)",
                color: "var(--text)",
                border: "2px solid var(--border)",
              }
        }
      >
        {colors && (
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ background: colors.color }}
          />
        )}
        {label}
      </button>
    );
  };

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
        <>
          <div
            className="mt-4 flex flex-wrap items-center gap-2"
            role="group"
            aria-label="状態で絞り込み"
          >
            <span className="text-sm font-bold text-[var(--dim)]">絞り込み</span>
            {filterButton("choice", "選択待ち", "選択待ち")}
            {filterButton("question", "質問中", "質問中")}
            {filterButton("all", "全部")}
          </div>
          <ButtonListView
            items={filteredButtonItems}
            limitInfo={limitInfo}
            emptyMessage={
              buttonFilter === "choice"
                ? "選択待ちの項目はありません。"
                : buttonFilter === "question"
                  ? "質問中の項目はありません。"
                  : undefined
            }
          />
        </>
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

// 作業カードの並びも決裁カードと同じく、題名、状態の印、要約の順。
// 要約は summary（無ければ判断点）の最初の文。各欄はラベルを上に置き
// 本文は全幅で出す。
// --- タスクの性質と表示の分離（表示の判定） ---
//
// 項目の6項目（主体・性質・表示方法・表示開始日・次回確認日・親タスク
// ID）は未設定のとき空文字で届く。表示の判定では、未設定の項目を
// 表示方法=通常（normal）、主体=自分（self）、性質=通常（regular）と
// みなす。判定は画面側だけで行い、登録簿やDBへ書き戻さない。
// 今日の日付は日本時間の暦日とする。

const RESPONSIBILITY_OPTIONS = [
  { value: "self", label: "自分" },
  { value: "external", label: "外部" },
  { value: "shared", label: "共同" },
] as const;

// 作業一覧の主体の絞り込みで選べる選択肢。外部の項目は一覧の表示
// 対象から除外しているため、絞り込みでも「外部」は出さない。
// 項目画面の表示と登録・変更申請の選択肢は RESPONSIBILITY_OPTIONS
// のまま（外部も含む）。
const RESPONSIBILITY_FILTER_OPTIONS = RESPONSIBILITY_OPTIONS.filter(
  (o) => o.value !== "external",
);

const TASK_NATURE_OPTIONS = [
  { value: "regular", label: "通常" },
  { value: "long_term", label: "長期" },
  { value: "recurring", label: "定期" },
  { value: "reference", label: "参照" },
] as const;

const DISPLAY_POLICY_OPTIONS = [
  { value: "normal", label: "通常" },
  { value: "before_deadline", label: "期限前" },
  { value: "on_review_date", label: "確認日" },
  { value: "dedicated_only", label: "専用一覧のみ" },
] as const;

type ClassOption = { value: string; label: string };

function classLabel(options: readonly ClassOption[], value: string): string {
  return options.find((o) => o.value === value)?.label ?? value;
}

// 日本時間の今日を YYYY-MM-DD で返す。
function todayInTokyo(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// 日付文字列の先頭の YYYY-MM-DD を取り出して同じ形にそろえる。
// 日付として読めない場合は null。
function dateKeyOf(value: string): string | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(value.trim());
  if (!m) return null;
  const y = m[1] ?? "";
  const mo = (m[2] ?? "").padStart(2, "0");
  const d = (m[3] ?? "").padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

function addDays(dateKey: string, days: number): string {
  const [y = 1970, mo = 1, d = 1] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function effectiveResponsibility(item: Item): string {
  return item.responsibility === "" ? "self" : item.responsibility;
}

function effectiveTaskNature(item: Item): string {
  return item.task_nature === "" ? "regular" : item.task_nature;
}

function effectiveDisplayPolicy(item: Item): string {
  return item.display_policy === "" ? "normal" : item.display_policy;
}

function isUnfinished(item: Item): boolean {
  return item.state !== "完了" && item.state !== "決済済み";
}

// 表示方法が「期限前」で表示開始日が未設定の項目を出し始める、
// 期限までの日数（実装の既定値）。
const BEFORE_DEADLINE_WINDOW_DAYS = 7;

// 通常作業一覧へ出す条件（設計「表示の条件」の通り）。
// - 状態が進行中または未着手（待ちは保留中の一覧へ出す）
// - 主体が外部ではない（外部は表示対象から除外する。WorkList の
//   baseItems の段階でも除外している）
// - 性質が長期でも参照でもない（長期・参照はそれぞれの一覧へ出す）
// - 表示方法が通常で、表示開始日が未設定か今日以前。または表示方法が
//   期限前で、表示開始日が今日以前（未設定の場合は期限が今日から
//   7日以内に入ったとき）
function showsInWorkList(item: Item, today: string): boolean {
  if (item.state !== "進行中" && item.state !== "未着手") return false;
  if (effectiveResponsibility(item) === "external") return false;
  const nature = effectiveTaskNature(item);
  if (nature === "long_term" || nature === "reference") return false;
  const policy = effectiveDisplayPolicy(item);
  const from =
    item.display_from === "" ? null : dateKeyOf(item.display_from);
  if (policy === "normal") {
    return from === null || from <= today;
  }
  if (policy === "before_deadline") {
    if (item.display_from !== "" && from !== null) return from <= today;
    const deadline = dateKeyOf(item.deadline);
    return (
      deadline !== null &&
      deadline <= addDays(today, BEFORE_DEADLINE_WINDOW_DAYS)
    );
  }
  // 確認日・専用一覧のみは通常一覧へ出さない。
  return false;
}

function WorkCard({
  item,
  progress,
  showReviewDate,
}: {
  item: Item;
  progress?: { total: number; done: number };
  showReviewDate?: boolean;
}) {
  const summarySource = item.summary !== "" ? item.summary : item.decision_point;
  const summary = splitSentences(summarySource)[0] ?? "";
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
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        <StateBadge state={item.state} />
        <span>担当：{item.assignee}</span>
      </div>
      {summary !== "" && (
        <p className="mt-2 text-[15px] leading-relaxed">{summary}</p>
      )}
      {(item.waiting_on !== "" ||
        item.blocked_by !== "" ||
        item.completed_on !== "" ||
        item.review_at !== "" ||
        showReviewDate === true ||
        progress !== undefined) && (
        <dl className="mt-3 space-y-2 text-sm">
          {item.waiting_on !== "" && (
            <div>
              <dt className="text-xs font-bold text-[var(--dim)]">待ちの相手</dt>
              <dd className="mt-0.5">{item.waiting_on}</dd>
            </div>
          )}
          {item.blocked_by !== "" && (
            <div>
              <dt className="text-xs font-bold text-[var(--dim)]">
                止めている作業
              </dt>
              <dd className="mt-0.5">{item.blocked_by}</dd>
            </div>
          )}
          {progress !== undefined && (
            <div>
              <dt className="text-xs font-bold text-[var(--dim)]">進捗</dt>
              <dd className="mt-0.5">
                子タスク {progress.total} 件中 {progress.done} 件完了
              </dd>
            </div>
          )}
          {(item.review_at !== "" || showReviewDate === true) && (
            <div>
              <dt className="text-xs font-bold text-[var(--dim)]">
                次回確認日
              </dt>
              <dd className="mt-0.5">
                {item.review_at !== "" ? item.review_at : "未設定"}
              </dd>
            </div>
          )}
          {item.completed_on !== "" && (
            <div>
              <dt className="text-xs font-bold text-[var(--dim)]">完了日</dt>
              <dd className="mt-0.5">{item.completed_on}</dd>
            </div>
          )}
        </dl>
      )}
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
  // 主体・タスクの性質・表示方法の絞り込み。サーバー側の listitems の
  // 絞り込みを使うため、選ぶたびに条件付きで読み直す。
  const [respFilter, setRespFilter] = useState("");
  const [natureFilter, setNatureFilter] = useState("");
  const [policyFilter, setPolicyFilter] = useState("");
  const filtersActive =
    respFilter !== "" || natureFilter !== "" || policyFilter !== "";
  const filteredQuery = useQuery({
    queryKey: [
      "listitems",
      "work-filters",
      respFilter,
      natureFilter,
      policyFilter,
    ],
    queryFn: async () =>
      await api.listitems({
        category: "進行中の作業",
        ...(respFilter !== "" ? { responsibility: respFilter } : {}),
        ...(natureFilter !== "" ? { task_nature: natureFilter } : {}),
        ...(policyFilter !== "" ? { display_policy: policyFilter } : {}),
      }),
    enabled: filtersActive,
  });

  if (!itemsData) {
    return <p className="mt-4 text-[15px] text-[var(--dim)]">読み込み中…</p>;
  }
  if (!itemsData.imported) {
    return (
      <div className="mt-4">
        <Notice>
          <p className="font-bold">項目データはまだ反映されていません。</p>
          <p className="mt-1 text-[var(--dim)]">
            反映されると、作業項目の一覧がここに表示されます。
          </p>
        </Notice>
      </div>
    );
  }

  const allItems = itemsData.items;
  // 絞り込みが有効な間はサーバー側で絞った結果を、そうでない間は
  // 渡された全項目のうち「進行中の作業」の分を使う。
  // 主体が外部の項目は表示対象から除外する。通常一覧と別枠の一覧は
  // どちらも baseItems から作るため、ここで除外すれば双方に入らない。
  // 項目データ自体は削除しない（項目画面を直接開いた場合は表示する）。
  const baseItems = (
    filtersActive
      ? (filteredQuery.data?.items ?? [])
      : allItems.filter((i) => i.category === "進行中の作業")
  ).filter((i) => effectiveResponsibility(i) !== "external");
  const listLoading = filtersActive && filteredQuery.isPending;
  const today = todayInTokyo();
  const unfinished = baseItems.filter(isUnfinished);
  const normalItems = sortItems(
    baseItems.filter((i) => showsInWorkList(i, today)),
    sort,
  );
  // 別枠の一覧。未完了の項目だけを出し、同じ項目が複数の一覧に
  // 出てよい。
  const sections: {
    id: string;
    title: string;
    emptyText: string;
    items: Item[];
    longTerm?: boolean;
  }[] = [
    {
      id: "long-term",
      title: "長期タスク",
      emptyText: "長期タスクはありません。",
      items: unfinished.filter((i) => effectiveTaskNature(i) === "long_term"),
      longTerm: true,
    },
    {
      id: "recurring",
      title: "定期タスク",
      emptyText: "定期タスクはありません。",
      items: unfinished.filter((i) => effectiveTaskNature(i) === "recurring"),
    },
    {
      id: "waiting",
      title: "保留中のタスク",
      emptyText: "保留中のタスクはありません。",
      items: unfinished.filter((i) => i.state === "待ち"),
    },
    {
      id: "reference",
      title: "参照用の項目",
      emptyText: "参照用の項目はありません。",
      items: unfinished.filter((i) => effectiveTaskNature(i) === "reference"),
    },
    {
      id: "review-due",
      title: "確認日が到来した項目",
      emptyText: "確認日が到来した項目はありません。",
      items: unfinished.filter((i) => {
        const review = dateKeyOf(i.review_at);
        return review !== null && review <= today;
      }),
    },
  ];
  const filterSelect = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    options: readonly ClassOption[],
  ) => (
    <label className="flex items-center gap-2 text-sm">
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
      >
        <option value="">すべて</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="mt-3">
      <div className="mb-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => navigate("#/work/new")}
          className={BTN_PRIMARY}
        >
          新規作業を登録する
        </button>
        <button
          type="button"
          onClick={() => navigate("#/changes")}
          className={BTN}
        >
          変更申請の処理状況を見る
        </button>
      </div>
      <SortSelect value={sort} onChange={setSort} includeCompleted />
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-sm font-bold text-[var(--dim)]">絞り込み</span>
        {filterSelect("主体", respFilter, setRespFilter, RESPONSIBILITY_FILTER_OPTIONS)}
        {filterSelect(
          "タスクの性質",
          natureFilter,
          setNatureFilter,
          TASK_NATURE_OPTIONS,
        )}
        {filterSelect(
          "表示方法",
          policyFilter,
          setPolicyFilter,
          DISPLAY_POLICY_OPTIONS,
        )}
      </div>
      {listLoading ? (
        <p className="mt-4 text-[15px] text-[var(--dim)]">読み込み中…</p>
      ) : (
        <>
          {normalItems.length === 0 ? (
            <p className="mt-4 text-[15px]">作業項目はありません。</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {normalItems.map((item) => (
                <WorkCard key={item.id} item={item} />
              ))}
            </ul>
          )}
          {sections.map((section) => {
            const sectionItems = sortItems(section.items, sort);
            return (
              <section key={section.id}>
                <SectionTitle>{section.title}</SectionTitle>
                {sectionItems.length === 0 ? (
                  <p className="mt-3 text-[15px] text-[var(--dim)]">
                    {section.emptyText}
                  </p>
                ) : (
                  <ul className="mt-3 space-y-3">
                    {sectionItems.map((item) => {
                      const children =
                        section.longTerm === true
                          ? allItems.filter(
                              (c) => c.parent_item_id === item.id,
                            )
                          : [];
                      return (
                        <WorkCard
                          key={item.id}
                          item={item}
                          progress={
                            children.length > 0
                              ? {
                                  total: children.length,
                                  done: children.filter(
                                    (c) => !isUnfinished(c),
                                  ).length,
                                }
                              : undefined
                          }
                          showReviewDate={section.longTerm === true}
                        />
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

// --- 通常作業の変更申請 ---
//
// 作業項目の変更は、項目データを直接書き換えず、変更申請として送る。
// 申請は登録簿側の反映の流れで処理され、「反映済み」になって初めて
// 登録簿へ反映されたことになる。それまでは画面でも反映されたとは
// 表示しない。決裁の項目（種別が決裁）には通常作業の変更申請の
// 操作を出さない（決裁の操作は従来の決裁画面のまま）。

const WORK_CHANGE_SOURCE = "管理目次画面";
const WORK_CHANGE_APPLICANT = "泉さん";

const WORK_CHANGE_STATUSES = [
  "申請中",
  "処理中",
  "反映済み",
  "競合",
  "失敗",
  "取消済み",
] as const;

type WorkChangeStatus = (typeof WORK_CHANGE_STATUSES)[number];
type WorkChangesResponse = ApiResponse<typeof api, "listworkchanges">;
type WorkChange = WorkChangesResponse["changes"][number];
type SubmitWorkChangeArgs = ApiRequest<typeof api, "submitworkchange">;
type WorkChangeOp = SubmitWorkChangeArgs["op"];

// 項目画面の編集で選べる操作の種類。
const EDIT_OPS: WorkChangeOp[] = [
  "題名・説明・分類の変更",
  "担当の変更",
  "状態の変更",
  "待ちの相手の変更",
  "期限の変更",
  "分類と表示の変更",
];

// 状態の変更で選べる変更先。完了への変更は完了申請でのみ扱う。
const WORK_STATE_TARGETS = ["未着手", "作業中", "進行中", "待ち"];

const FIELD_LABEL = "block text-sm font-bold";
const FIELD_INPUT =
  "mt-1 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[15px] text-[var(--text)]";

// 分類と表示の6項目の入力値。空文字は未設定を表す。
type ClassFieldsValue = {
  responsibility: string;
  task_nature: string;
  display_policy: string;
  display_from: string;
  review_at: string;
  parent_item_id: string;
};

const EMPTY_CLASS_FIELDS: ClassFieldsValue = {
  responsibility: "",
  task_nature: "",
  display_policy: "",
  display_from: "",
  review_at: "",
  parent_item_id: "",
};

const CLASS_FIELD_KEYS = Object.keys(
  EMPTY_CLASS_FIELDS,
) as (keyof ClassFieldsValue)[];

// 新規登録画面と変更申請画面で共用する、分類と表示の6項目の入力欄。
// 親タスクは性質が長期の項目から選ぶ。excludeId の項目自身は
// 親タスクの候補から外す。
function ClassificationFields({
  idPrefix,
  items,
  value,
  onChange,
  excludeId,
}: {
  idPrefix: string;
  items: Item[];
  value: ClassFieldsValue;
  onChange: (next: ClassFieldsValue) => void;
  excludeId?: string;
}) {
  const set = (key: keyof ClassFieldsValue, v: string) => {
    const next: ClassFieldsValue = { ...value };
    next[key] = v;
    onChange(next);
  };
  const longTermItems = items.filter(
    (i) => i.task_nature === "long_term" && i.id !== excludeId,
  );
  const selectField = (
    key: "responsibility" | "task_nature" | "display_policy",
    label: string,
    options: readonly ClassOption[],
    unsetLabel: string,
  ) => (
    <div>
      <label className={FIELD_LABEL} htmlFor={`${idPrefix}-${key}`}>
        {label}
      </label>
      <select
        id={`${idPrefix}-${key}`}
        value={value[key]}
        onChange={(e) => set(key, e.target.value)}
        className={FIELD_INPUT}
      >
        <option value="">{unsetLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <fieldset className="rounded-lg border border-[var(--border)] px-4 py-4">
      <legend className="px-1 text-sm font-bold">分類と表示</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        {selectField(
          "responsibility",
          "主体",
          RESPONSIBILITY_OPTIONS,
          "未設定",
        )}
        {selectField(
          "task_nature",
          "タスクの性質",
          TASK_NATURE_OPTIONS,
          "未設定",
        )}
        {selectField(
          "display_policy",
          "表示方法",
          DISPLAY_POLICY_OPTIONS,
          "未設定",
        )}
        <div>
          <label className={FIELD_LABEL} htmlFor={`${idPrefix}-parent`}>
            親タスク
          </label>
          <select
            id={`${idPrefix}-parent`}
            value={value.parent_item_id}
            onChange={(e) => set("parent_item_id", e.target.value)}
            className={FIELD_INPUT}
          >
            <option value="">なし</option>
            {longTermItems.map((i) => (
              <option key={i.id} value={i.id}>
                {i.id}：{i.title}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={FIELD_LABEL} htmlFor={`${idPrefix}-display-from`}>
            表示開始日
          </label>
          <input
            id={`${idPrefix}-display-from`}
            {...FIELDS.submitworkchange.display_from}
            type="date"
            value={value.display_from}
            onChange={(e) => set("display_from", e.target.value)}
            className={FIELD_INPUT}
          />
        </div>
        <div>
          <label className={FIELD_LABEL} htmlFor={`${idPrefix}-review-at`}>
            次回確認日
          </label>
          <input
            id={`${idPrefix}-review-at`}
            {...FIELDS.submitworkchange.review_at}
            type="date"
            value={value.review_at}
            onChange={(e) => set("review_at", e.target.value)}
            className={FIELD_INPUT}
          />
        </div>
      </div>
    </fieldset>
  );
}

// 「分類と表示の変更」で変更内容を空欄のまま送るときに、変更前後の
// 値から記録用の文面を組み立てる。
function composeClassChangeContent(
  item: Item,
  next: ClassFieldsValue,
): string {
  const lines: string[] = [];
  const arrow = (before: string, after: string) =>
    `${before === "" ? "未設定" : before} → ${after === "" ? "未設定" : after}`;
  if (next.responsibility !== item.responsibility) {
    lines.push(
      `主体：${arrow(
        classLabel(RESPONSIBILITY_OPTIONS, item.responsibility),
        classLabel(RESPONSIBILITY_OPTIONS, next.responsibility),
      )}`,
    );
  }
  if (next.task_nature !== item.task_nature) {
    lines.push(
      `性質：${arrow(
        classLabel(TASK_NATURE_OPTIONS, item.task_nature),
        classLabel(TASK_NATURE_OPTIONS, next.task_nature),
      )}`,
    );
  }
  if (next.display_policy !== item.display_policy) {
    lines.push(
      `表示方法：${arrow(
        classLabel(DISPLAY_POLICY_OPTIONS, item.display_policy),
        classLabel(DISPLAY_POLICY_OPTIONS, next.display_policy),
      )}`,
    );
  }
  if (next.display_from !== item.display_from) {
    lines.push(`表示開始日：${arrow(item.display_from, next.display_from)}`);
  }
  if (next.review_at !== item.review_at) {
    lines.push(`次回確認日：${arrow(item.review_at, next.review_at)}`);
  }
  if (next.parent_item_id !== item.parent_item_id) {
    lines.push(
      `親タスクID：${item.parent_item_id === "" ? "なし" : item.parent_item_id} → ${next.parent_item_id === "" ? "なし" : next.parent_item_id}`,
    );
  }
  return lines.join("\n");
}

// 変更申請の処理状態の印。処理状態は泉さんが判断に使う情報なので、
// 状態ごとに色分けして言葉そのままに出す。
function workChangeStatusColors(status: string): {
  color: string;
  background: string;
} {
  switch (status) {
    case "申請中":
      return {
        color: "var(--state-pending)",
        background: "var(--state-pending-bg)",
      };
    case "処理中":
      return {
        color: "var(--state-active)",
        background: "var(--state-active-bg)",
      };
    case "反映済み":
      return { color: "var(--state-done)", background: "var(--state-done-bg)" };
    case "競合":
    case "失敗":
      return { color: "var(--warn)", background: "var(--warn-bg)" };
    default:
      return {
        color: "var(--state-neutral)",
        background: "var(--state-neutral-bg)",
      };
  }
}

function WorkChangeStatusBadge({ status }: { status: string }) {
  const colors = workChangeStatusColors(status);
  return (
    <span
      className="inline-block shrink-0 rounded px-2 py-0.5 text-xs font-bold whitespace-nowrap"
      style={{ background: colors.background, color: colors.color }}
    >
      {status}
    </span>
  );
}

// 申請日時などの時刻は ISO 形式で届くため、日本時間の読みやすい形に
// 直して出す。解釈できない文字列はそのまま出す。
function formatInstant(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function workChangeHref(id: number): string {
  return `#/change/${id}`;
}

function WorkChangeRow({ change }: { change: WorkChange }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => navigate(workChangeHref(change.id))}
        aria-label={`変更申請「${change.op}」を開く`}
        className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left hover:bg-[var(--bg)]"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-semibold">{change.op}</span>
            <WorkChangeStatusBadge status={change.status} />
          </span>
          <span className="mt-1 block text-sm text-[var(--dim)]">
            {change.registry_id
              ? `対象：登録ID ${change.registry_id}`
              : "対象：新規作業"}
            {"　"}
            申請日時：{formatInstant(change.submitted_at)}
          </span>
        </span>
        <span aria-hidden="true" className="shrink-0 text-lg text-[var(--dim)]">
          ›
        </span>
      </button>
    </li>
  );
}

// 項目画面に出す、その項目への変更申請の一覧。対象の登録IDで絞る。
// 申請を選ぶと個別の申請の画面（内容と履歴）が開く。
function ItemWorkChanges({ itemId }: { itemId: string }) {
  const query = useQuery({
    queryKey: ["listworkchanges", ""],
    queryFn: async () => await api.listworkchanges({}),
  });
  if (query.isPending) {
    return (
      <p className="mt-4 text-sm text-[var(--dim)]">変更申請を読み込み中…</p>
    );
  }
  if (query.error) {
    return (
      <p className="mt-4 text-sm" style={{ color: "var(--warn)" }}>
        変更申請の読み込みに失敗しました。
      </p>
    );
  }
  const changes = query.data.changes.filter((c) => c.registry_id === itemId);
  return (
    <div className="mt-5">
      <h3 className="text-sm font-bold">この項目への変更申請</h3>
      {changes.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--dim)]">
          この項目への変更申請はまだありません。
        </p>
      ) : (
        <>
          <ul className="mt-2 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
            {changes.map((c) => (
              <WorkChangeRow key={c.id} change={c} />
            ))}
          </ul>
          <p className="mt-2 text-sm text-[var(--dim)]">
            申請を選ぶと、内容と履歴の画面が開きます。
          </p>
        </>
      )}
    </div>
  );
}

// 新規作業の登録画面。登録IDは申請側では採番せず、空で送る
// （採番は登録簿への反映のときにされる）。
function NewWorkView({ itemsData }: { itemsData: ItemsResponse | undefined }) {
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [category, setCategory] = useState("");
  const [subcategory, setSubcategory] = useState("");
  const [assignee, setAssignee] = useState("");
  const [deadline, setDeadline] = useState("");
  const [waitingOn, setWaitingOn] = useState("");
  const [classFields, setClassFields] =
    useState<ClassFieldsValue>(EMPTY_CLASS_FIELDS);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async (args: SubmitWorkChangeArgs) =>
      await api.submitworkchange(args),
    onError: (e) => setError(e.message),
  });

  const categories = itemsData
    ? [...new Set(itemsData.items.map((i) => i.category))]
    : [];
  const categoryOptions =
    categories.length > 0 ? categories : ["進行中の作業"];
  const effectiveCategory =
    category !== ""
      ? category
      : categoryOptions.includes("進行中の作業")
        ? "進行中の作業"
        : (categoryOptions[0] ?? "進行中の作業");

  const onSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    if (title.trim() === "") {
      setError("題名を入力してください。");
      return;
    }
    if (summary.trim() === "") {
      setError("説明（何の作業か）を入力してください。");
      return;
    }
    if (assignee.trim() === "") {
      setError("担当を入力してください。");
      return;
    }
    setError(null);
    const lines = [
      `題名：${title.trim()}`,
      `説明：${summary.trim()}`,
      `分類：${effectiveCategory}${
        subcategory.trim() !== "" ? `／${subcategory.trim()}` : ""
      }`,
      `担当：${assignee.trim()}`,
    ];
    if (deadline.trim() !== "") lines.push(`期限：${deadline.trim()}`);
    if (waitingOn.trim() !== "") {
      lines.push(`待ちの相手：${waitingOn.trim()}`);
    }
    if (classFields.responsibility !== "") {
      lines.push(
        `主体：${classLabel(RESPONSIBILITY_OPTIONS, classFields.responsibility)}`,
      );
    }
    if (classFields.task_nature !== "") {
      lines.push(
        `性質：${classLabel(TASK_NATURE_OPTIONS, classFields.task_nature)}`,
      );
    }
    if (classFields.display_policy !== "") {
      lines.push(
        `表示方法：${classLabel(DISPLAY_POLICY_OPTIONS, classFields.display_policy)}`,
      );
    }
    if (classFields.display_from !== "") {
      lines.push(`表示開始日：${classFields.display_from}`);
    }
    if (classFields.review_at !== "") {
      lines.push(`次回確認日：${classFields.review_at}`);
    }
    if (classFields.parent_item_id !== "") {
      lines.push(`親タスクID：${classFields.parent_item_id}`);
    }
    mutation.mutate(
      {
        op: "新規作業の登録",
        registry_id: "",
        change_content: lines.join("\n"),
        reason: reason.trim(),
        source: WORK_CHANGE_SOURCE,
        applicant: WORK_CHANGE_APPLICANT,
        ...(classFields.responsibility !== ""
          ? { responsibility: classFields.responsibility }
          : {}),
        ...(classFields.task_nature !== ""
          ? { task_nature: classFields.task_nature }
          : {}),
        ...(classFields.display_policy !== ""
          ? { display_policy: classFields.display_policy }
          : {}),
        ...(classFields.display_from !== ""
          ? { display_from: classFields.display_from }
          : {}),
        ...(classFields.review_at !== ""
          ? { review_at: classFields.review_at }
          : {}),
        ...(classFields.parent_item_id !== ""
          ? { parent_item_id: classFields.parent_item_id }
          : {}),
      },
      {
        onSuccess: (data) => {
          void queryClient.invalidateQueries({
            queryKey: ["listworkchanges"],
          });
          navigate(workChangeHref(data.id));
        },
      },
    );
  };

  return (
    <div>
      <h1 className="text-2xl font-bold">新規作業の登録</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-[var(--dim)]">
        新しい作業の登録を申請します。申請が「反映済み」になるまでは登録簿へ登録されません。登録IDは反映のときに採番されます。
      </p>
      <form onSubmit={onSubmit} className="mt-4 space-y-4">
        <div>
          <label className={FIELD_LABEL} htmlFor="new-work-title">
            題名
          </label>
          <input
            id="new-work-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={FIELD_INPUT}
          />
        </div>
        <div>
          <label className={FIELD_LABEL} htmlFor="new-work-summary">
            説明（何の作業か）
          </label>
          <textarea
            id="new-work-summary"
            rows={4}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            className={FIELD_INPUT}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={FIELD_LABEL} htmlFor="new-work-category">
              分類（大分類）
            </label>
            <select
              id="new-work-category"
              value={effectiveCategory}
              onChange={(e) => setCategory(e.target.value)}
              className={FIELD_INPUT}
            >
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={FIELD_LABEL} htmlFor="new-work-subcategory">
              分類（中分類）
            </label>
            <input
              id="new-work-subcategory"
              type="text"
              value={subcategory}
              onChange={(e) => setSubcategory(e.target.value)}
              className={FIELD_INPUT}
            />
          </div>
        </div>
        <div>
          <label className={FIELD_LABEL} htmlFor="new-work-assignee">
            担当
          </label>
          <input
            id="new-work-assignee"
            type="text"
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            className={FIELD_INPUT}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={FIELD_LABEL} htmlFor="new-work-deadline">
              期限
            </label>
            <input
              id="new-work-deadline"
              type="text"
              placeholder="例：2026-12-20"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className={FIELD_INPUT}
            />
          </div>
          <div>
            <label className={FIELD_LABEL} htmlFor="new-work-waiting">
              待ちの相手
            </label>
            <input
              id="new-work-waiting"
              type="text"
              value={waitingOn}
              onChange={(e) => setWaitingOn(e.target.value)}
              className={FIELD_INPUT}
            />
          </div>
        </div>
        <ClassificationFields
          idPrefix="new-work"
          items={itemsData?.items ?? []}
          value={classFields}
          onChange={setClassFields}
        />
        <div>
          <label className={FIELD_LABEL} htmlFor="new-work-reason">
            変更理由
          </label>
          <textarea
            id="new-work-reason"
            {...FIELDS.submitworkchange.reason}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={FIELD_INPUT}
          />
        </div>
        {error && (
          <p className="text-sm" style={{ color: "var(--warn)" }}>
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={mutation.isPending}
            className={BTN_PRIMARY}
          >
            登録を申請する
          </button>
          <button
            type="button"
            onClick={() => navigate(categoryHref("進行中の作業", "list"))}
            className={BTN}
          >
            作業項目の一覧へ戻る
          </button>
        </div>
      </form>
    </div>
  );
}

// 項目への変更申請の作成画面。mode で申請の種類を分ける:
// edit = 変更（操作の種類を選ぶ）、complete = 完了申請、
// cancel = 作業の取消・統合、reopen = 完了した作業の再開。
function WorkApplyView({
  itemsData,
  id,
  mode,
}: {
  itemsData: ItemsResponse | undefined;
  id: string;
  mode: string;
}) {
  const queryClient = useQueryClient();
  const [op, setOp] = useState<WorkChangeOp>("題名・説明・分類の変更");
  const [newState, setNewState] = useState("");
  const [changeContent, setChangeContent] = useState("");
  const [reason, setReason] = useState("");
  const [completionContent, setCompletionContent] = useState("");
  const [completionCondition, setCompletionCondition] = useState("");
  const [completionEvidence, setCompletionEvidence] = useState("");
  const [completionMethod, setCompletionMethod] = useState("");
  const [error, setError] = useState<string | null>(null);
  // 分類と表示の6項目。対象項目が分かった時点で現在の値で初期化し、
  // それ以降は入力中の値を保持する。
  const [classFields, setClassFields] =
    useState<ClassFieldsValue>(EMPTY_CLASS_FIELDS);
  const classInitForRef = useRef<string | null>(null);
  const foundItem = itemsData?.imported
    ? itemsData.items.find((i) => i.id === id)
    : undefined;
  useEffect(() => {
    if (foundItem && classInitForRef.current !== foundItem.id) {
      classInitForRef.current = foundItem.id;
      setClassFields({
        responsibility: foundItem.responsibility,
        task_nature: foundItem.task_nature,
        display_policy: foundItem.display_policy,
        display_from: foundItem.display_from,
        review_at: foundItem.review_at,
        parent_item_id: foundItem.parent_item_id,
      });
    }
  }, [foundItem]);

  const mutation = useMutation({
    mutationFn: async (args: SubmitWorkChangeArgs) =>
      await api.submitworkchange(args),
    onError: (e) => setError(e.message),
  });

  if (!itemsData) {
    return <p className="text-[15px] text-[var(--dim)]">読み込み中…</p>;
  }
  if (!itemsData.imported) {
    return (
      <Notice>
        <p className="font-bold">項目データはまだ反映されていません。</p>
        <p className="mt-1 text-[var(--dim)]">
          反映されると、変更申請が作成できます。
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
  if (item.kind === "決裁") {
    return (
      <div>
        <h1 className="text-2xl font-bold">変更申請</h1>
        <div className="mt-4">
          <Notice>
            決裁の項目には通常作業の変更申請は作成できません。決裁の操作は「決裁事項」の画面で行ってください。
          </Notice>
        </div>
        <div className="mt-4">
          <button
            type="button"
            onClick={() => navigate(itemHref(item.id))}
            className={BTN}
          >
            項目の画面へ戻る
          </button>
        </div>
      </div>
    );
  }

  const effectiveMode =
    mode === "complete" || mode === "cancel" || mode === "reopen"
      ? mode
      : "edit";
  const heading =
    effectiveMode === "complete"
      ? "完了申請の作成"
      : effectiveMode === "cancel"
        ? "作業の取消・統合の申請"
        : effectiveMode === "reopen"
          ? "完了した作業の再開の申請"
          : "変更申請の作成";

  const backButton = (
    <button
      type="button"
      onClick={() => navigate(itemHref(item.id))}
      className={BTN}
    >
      項目の画面へ戻る
    </button>
  );

  if (effectiveMode === "complete" && item.state === "完了") {
    return (
      <div>
        <h1 className="text-2xl font-bold">{heading}</h1>
        <div className="mt-4">
          <Notice>この作業はすでに完了しています。</Notice>
        </div>
        <div className="mt-4">{backButton}</div>
      </div>
    );
  }
  if (effectiveMode === "reopen" && item.state !== "完了") {
    return (
      <div>
        <h1 className="text-2xl font-bold">{heading}</h1>
        <div className="mt-4">
          <Notice>完了していない作業は再開できません。</Notice>
        </div>
        <div className="mt-4">{backButton}</div>
      </div>
    );
  }

  const submit = (args: SubmitWorkChangeArgs) => {
    mutation.mutate(args, {
      onSuccess: (data) => {
        void queryClient.invalidateQueries({ queryKey: ["listworkchanges"] });
        navigate(workChangeHref(data.id));
      },
    });
  };

  const onSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    const base = {
      registry_id: item.id,
      reason: reason.trim(),
      source: WORK_CHANGE_SOURCE,
      applicant: WORK_CHANGE_APPLICANT,
    };
    if (effectiveMode === "complete") {
      if (
        completionContent.trim() === "" ||
        completionCondition.trim() === "" ||
        completionEvidence.trim() === "" ||
        completionMethod.trim() === ""
      ) {
        setError(
          "完了した内容・完了条件・確認に使える根拠・確認方法のすべてを入力してください。",
        );
        return;
      }
      setError(null);
      const content = [
        `完了した内容：${completionContent.trim()}`,
        `完了条件：${completionCondition.trim()}`,
        `確認に使える根拠：${completionEvidence.trim()}`,
        `確認方法：${completionMethod.trim()}`,
      ].join("\n");
      submit({
        ...base,
        op: "完了申請",
        change_content: content,
        completion_content: completionContent.trim(),
        completion_condition: completionCondition.trim(),
        completion_evidence: completionEvidence.trim(),
        completion_method: completionMethod.trim(),
      });
      return;
    }
    // 現在の値と異なる分類と表示の項目だけを申請に含める
    // （含めない項目は「この申請では変えない」になる）。
    const classArgs: Partial<ClassFieldsValue> = {};
    for (const k of CLASS_FIELD_KEYS) {
      if (classFields[k] !== item[k]) classArgs[k] = classFields[k];
    }
    if (effectiveMode === "edit" && op === "分類と表示の変更") {
      if (Object.keys(classArgs).length === 0) {
        setError(
          "主体・性質・表示方法・表示開始日・次回確認日・親タスクIDのうち、少なくとも1つを変更してください。",
        );
        return;
      }
      setError(null);
      submit({
        ...base,
        op,
        change_content:
          changeContent.trim() !== ""
            ? changeContent.trim()
            : composeClassChangeContent(item, classFields),
        ...classArgs,
      });
      return;
    }
    if (changeContent.trim() === "") {
      setError("変更内容を入力してください。");
      return;
    }
    if (effectiveMode === "edit") {
      if (op === "状態の変更" && newState === "") {
        setError("変更後の状態を選んでください。");
        return;
      }
      setError(null);
      submit({
        ...base,
        op,
        change_content: changeContent.trim(),
        new_state: op === "状態の変更" ? newState : "",
        ...classArgs,
      });
      return;
    }
    setError(null);
    submit({
      ...base,
      op:
        effectiveMode === "cancel"
          ? "作業の取消・統合"
          : "完了した作業の再開",
      change_content: changeContent.trim(),
    });
  };

  return (
    <div>
      <h1 className="text-2xl font-bold">{heading}</h1>
      <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[15px] font-semibold">{item.title}</span>
          <StateBadge state={item.state} />
        </div>
        <dl className="mt-2 space-y-1 text-sm text-[var(--dim)]">
          <p>登録ID：{item.id}</p>
          <p>
            分類：{item.category}／{item.subcategory}
          </p>
          <p>担当：{item.assignee}</p>
          {item.waiting_on !== "" && <p>待ちの相手：{item.waiting_on}</p>}
          {item.deadline !== "" && <p>期限：{item.deadline}</p>}
        </dl>
      </div>
      {effectiveMode === "complete" ? (
        <p className="mt-3 text-[15px] leading-relaxed" style={{ color: "var(--warn)" }}>
          完了申請を送っても、この申請だけでは項目の状態は完了になりません。登録簿への反映が終わり、申請が「反映済み」になって初めて、項目が完了として扱われます。
        </p>
      ) : (
        <p className="mt-3 text-[15px] leading-relaxed text-[var(--dim)]">
          申請が「反映済み」になるまでは、項目の内容は変わりません。
        </p>
      )}
      <form onSubmit={onSubmit} className="mt-4 space-y-4">
        {effectiveMode === "edit" && (
          <>
            <div>
              <label className={FIELD_LABEL} htmlFor="apply-op">
                操作の種類
              </label>
              <select
                id="apply-op"
                value={op}
                onChange={(e) => setOp(e.target.value as WorkChangeOp)}
                className={FIELD_INPUT}
              >
                {EDIT_OPS.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </div>
            {op === "状態の変更" && (
              <div>
                <label className={FIELD_LABEL} htmlFor="apply-new-state">
                  変更後の状態
                </label>
                <select
                  id="apply-new-state"
                  value={newState}
                  onChange={(e) => setNewState(e.target.value)}
                  className={FIELD_INPUT}
                >
                  <option value="">選んでください</option>
                  {WORK_STATE_TARGETS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-sm text-[var(--dim)]">
                  完了への変更は、この画面ではなく完了申請で行ってください。
                </p>
              </div>
            )}
            <ClassificationFields
              idPrefix="apply"
              items={itemsData.items}
              value={classFields}
              onChange={setClassFields}
              excludeId={item.id}
            />
          </>
        )}
        {effectiveMode === "complete" ? (
          <>
            <div>
              <label className={FIELD_LABEL} htmlFor="apply-completion-content">
                完了した内容
              </label>
              <textarea
                id="apply-completion-content"
                {...FIELDS.submitworkchange.completion_content}
                rows={3}
                value={completionContent}
                onChange={(e) => setCompletionContent(e.target.value)}
                className={FIELD_INPUT}
              />
            </div>
            <div>
              <label
                className={FIELD_LABEL}
                htmlFor="apply-completion-condition"
              >
                完了条件
              </label>
              <textarea
                id="apply-completion-condition"
                {...FIELDS.submitworkchange.completion_condition}
                rows={3}
                value={completionCondition}
                onChange={(e) => setCompletionCondition(e.target.value)}
                className={FIELD_INPUT}
              />
            </div>
            <div>
              <label className={FIELD_LABEL} htmlFor="apply-completion-evidence">
                確認に使える根拠
              </label>
              <textarea
                id="apply-completion-evidence"
                {...FIELDS.submitworkchange.completion_evidence}
                rows={3}
                value={completionEvidence}
                onChange={(e) => setCompletionEvidence(e.target.value)}
                className={FIELD_INPUT}
              />
            </div>
            <div>
              <label className={FIELD_LABEL} htmlFor="apply-completion-method">
                確認方法
              </label>
              <textarea
                id="apply-completion-method"
                {...FIELDS.submitworkchange.completion_method}
                rows={3}
                value={completionMethod}
                onChange={(e) => setCompletionMethod(e.target.value)}
                className={FIELD_INPUT}
              />
            </div>
          </>
        ) : (
          <div>
            <label className={FIELD_LABEL} htmlFor="apply-change-content">
              変更内容
            </label>
            <textarea
              id="apply-change-content"
              {...FIELDS.submitworkchange.change_content}
              required={
                !(
                  effectiveMode === "edit" && op === "分類と表示の変更"
                )
              }
              rows={4}
              value={changeContent}
              onChange={(e) => setChangeContent(e.target.value)}
              className={FIELD_INPUT}
            />
            {effectiveMode === "cancel" && (
              <p className="mt-1 text-sm text-[var(--dim)]">
                取り消すのか、別の作業へ統合するのかを書いてください。統合の場合は統合先も書いてください。
              </p>
            )}
            {effectiveMode === "edit" && op === "分類と表示の変更" && (
              <p className="mt-1 text-sm text-[var(--dim)]">
                変更内容は空欄でもかまいません。その場合は分類と表示の変更内容が自動で記録されます。
              </p>
            )}
          </div>
        )}
        <div>
          <label className={FIELD_LABEL} htmlFor="apply-reason">
            変更理由
          </label>
          <textarea
            id="apply-reason"
            {...FIELDS.submitworkchange.reason}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={FIELD_INPUT}
          />
        </div>
        {error && (
          <p className="text-sm" style={{ color: "var(--warn)" }}>
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={mutation.isPending}
            className={BTN_PRIMARY}
          >
            申請する
          </button>
          {backButton}
        </div>
      </form>
    </div>
  );
}

// 変更申請の一覧画面。処理状態での絞り込みは URL ハッシュの ?s= に持つ。
function WorkChangesView({ query }: { query: string }) {
  const s = new URLSearchParams(query).get("s");
  const status: WorkChangeStatus | undefined =
    s !== null && (WORK_CHANGE_STATUSES as readonly string[]).includes(s)
      ? (s as WorkChangeStatus)
      : undefined;
  const listQuery = useQuery({
    queryKey: ["listworkchanges", status ?? ""],
    queryFn: async () =>
      status
        ? await api.listworkchanges({ status })
        : await api.listworkchanges({}),
  });

  const filterButton = (value: WorkChangeStatus | undefined, label: string) => {
    const selected = status === value;
    const colors = value ? workChangeStatusColors(value) : undefined;
    return (
      <button
        type="button"
        aria-pressed={selected}
        onClick={() =>
          navigate(
            value
              ? `#/changes?s=${encodeURIComponent(value)}`
              : "#/changes",
          )
        }
        className="flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-bold"
        style={
          selected
            ? {
                background: colors?.background ?? "var(--band)",
                color: colors?.color ?? "var(--band-text)",
                border: `2px solid ${colors?.color ?? "var(--band)"}`,
              }
            : {
                background: "var(--surface)",
                color: "var(--text)",
                border: "2px solid var(--border)",
              }
        }
      >
        {colors && (
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ background: colors.color }}
          />
        )}
        {label}
      </button>
    );
  };

  return (
    <div>
      <div className="border-b-2 border-[var(--band)] pb-2">
        <h1 className="text-2xl font-bold">変更申請の処理状況</h1>
      </div>
      <p className="mt-3 text-[15px] leading-relaxed text-[var(--dim)]">
        申請は登録簿側で処理されます。「反映済み」になるまでは、変更が登録簿へ反映されたことにはなりません。
      </p>
      <div className="mt-3">
        <button
          type="button"
          onClick={() => navigate("#/work/new")}
          className={BTN_PRIMARY}
        >
          新規作業を登録する
        </button>
      </div>
      <div
        className="mt-4 flex flex-wrap items-center gap-2"
        role="group"
        aria-label="処理状態で絞り込み"
      >
        <span className="text-sm font-bold text-[var(--dim)]">絞り込み</span>
        {filterButton(undefined, "全部")}
        {WORK_CHANGE_STATUSES.map((st) => (
          <span key={st}>{filterButton(st, st)}</span>
        ))}
      </div>
      {listQuery.isPending ? (
        <p className="mt-4 text-[15px] text-[var(--dim)]">読み込み中…</p>
      ) : listQuery.error ? (
        <div className="mt-4">
          <Notice>
            変更申請の読み込みに失敗しました。もう一度お試しください。
            <span className="mt-1 block text-sm text-[var(--dim)]">
              {String(listQuery.error)}
            </span>
          </Notice>
        </div>
      ) : listQuery.data.changes.length === 0 ? (
        <p className="mt-4 text-[15px]">
          {status
            ? `「${status}」の変更申請はありません。`
            : "変更申請はまだありません。"}
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
          {listQuery.data.changes.map((c) => (
            <WorkChangeRow key={c.id} change={c} />
          ))}
        </ul>
      )}
    </div>
  );
}

// 個別の変更申請の画面。申請の内容と、履歴（work_change_events）を
// 時系列で出す。申請中の申請はここから取り消せる。
function WorkChangeDetailView({ changeId }: { changeId: number }) {
  const queryClient = useQueryClient();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const detailQuery = useQuery({
    queryKey: ["getworkchange", changeId],
    queryFn: async () => await api.getworkchange({ change_id: changeId }),
  });
  const cancelMutation = useMutation({
    mutationFn: async () =>
      await api.cancelworkchange({
        change_id: changeId,
        actor: WORK_CHANGE_APPLICANT,
        reason: "",
      }),
    onError: (e) => setCancelError(e.message),
    onSuccess: () => {
      setConfirmingCancel(false);
      setCancelError(null);
      void queryClient.invalidateQueries({
        queryKey: ["getworkchange", changeId],
      });
      void queryClient.invalidateQueries({ queryKey: ["listworkchanges"] });
    },
  });

  if (detailQuery.isPending) {
    return <p className="text-[15px] text-[var(--dim)]">読み込み中…</p>;
  }
  if (detailQuery.error || !detailQuery.data) {
    return (
      <Notice>
        変更申請の読み込みに失敗しました。
        {detailQuery.error && (
          <span className="mt-1 block text-sm text-[var(--dim)]">
            {String(detailQuery.error)}
          </span>
        )}
      </Notice>
    );
  }
  const { change, events } = detailQuery.data;
  const hasCompletion =
    change.completion_content !== "" ||
    change.completion_condition !== "" ||
    change.completion_evidence !== "" ||
    change.completion_method !== "";
  return (
    <div>
      <h1 className="flex flex-wrap items-center gap-3 text-2xl font-bold">
        {change.op}
        <WorkChangeStatusBadge status={change.status} />
      </h1>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => navigate("#/changes")}
          className={BTN}
        >
          変更申請の一覧へ戻る
        </button>
        {change.registry_id && (
          <button
            type="button"
            onClick={() => navigate(itemHref(change.registry_id as string))}
            className={BTN}
          >
            対象の項目を見る
          </button>
        )}
      </div>
      {change.status === "反映済み" ? (
        <div
          className="mt-4 rounded-lg px-4 py-3 text-[15px] leading-relaxed"
          style={{ background: "var(--ok-bg)", color: "var(--ok)" }}
        >
          <p className="font-bold">登録簿へ反映済みです。</p>
          {change.applied_at && (
            <p className="mt-1">反映日時：{formatInstant(change.applied_at)}</p>
          )}
          {change.applied_registry_id !== "" && (
            <p className="mt-1">反映後の登録ID：{change.applied_registry_id}</p>
          )}
          {change.collation_result !== "" && (
            <p className="mt-1">照合結果：{change.collation_result}</p>
          )}
        </div>
      ) : change.status === "取消済み" ? (
        <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[15px] leading-relaxed">
          この申請は取り消し済みです。登録簿へは反映されていません。
        </div>
      ) : change.status === "競合" || change.status === "失敗" ? (
        <div
          className="mt-4 rounded-lg px-4 py-3 text-[15px] leading-relaxed"
          style={{ background: "var(--warn-bg)", color: "var(--warn)" }}
        >
          <p className="font-bold">
            {change.status === "競合" ? "競合の内容" : "失敗の内容"}
          </p>
          <p className="mt-1 whitespace-pre-line">
            {change.failure_detail !== ""
              ? change.failure_detail
              : "内容は記録されていません。"}
          </p>
          <p className="mt-2">この申請は登録簿へ反映されていません。</p>
        </div>
      ) : (
        <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[15px] leading-relaxed">
          この申請はまだ登録簿へ反映されていません。項目の表示は申請前の内容のままです。
        </div>
      )}
      <dl className="mt-4 space-y-3 text-[15px] leading-relaxed">
        <DetailRow label="対象">
          {change.registry_id ? (
            <button
              type="button"
              onClick={() => navigate(itemHref(change.registry_id as string))}
              className="min-h-0 underline"
            >
              登録ID：{change.registry_id}
            </button>
          ) : (
            "新規作業（登録IDは反映のときに採番されます）"
          )}
        </DetailRow>
        <DetailRow label="申請日時">
          {formatInstant(change.submitted_at)}
        </DetailRow>
        <DetailRow label="申請者">{change.applicant}</DetailRow>
        <DetailRow label="申請元">{change.source}</DetailRow>
        <DetailRow label="変更内容">
          <span className="whitespace-pre-line">{change.change_content}</span>
        </DetailRow>
        {change.reason !== "" && (
          <DetailRow label="変更理由">
            <span className="whitespace-pre-line">{change.reason}</span>
          </DetailRow>
        )}
        {change.new_responsibility !== null && (
          <DetailRow label="主体（変更後）">
            {change.new_responsibility === ""
              ? "未設定に戻す"
              : classLabel(RESPONSIBILITY_OPTIONS, change.new_responsibility)}
          </DetailRow>
        )}
        {change.new_task_nature !== null && (
          <DetailRow label="性質（変更後）">
            {change.new_task_nature === ""
              ? "未設定に戻す"
              : classLabel(TASK_NATURE_OPTIONS, change.new_task_nature)}
          </DetailRow>
        )}
        {change.new_display_policy !== null && (
          <DetailRow label="表示方法（変更後）">
            {change.new_display_policy === ""
              ? "未設定に戻す"
              : classLabel(DISPLAY_POLICY_OPTIONS, change.new_display_policy)}
          </DetailRow>
        )}
        {change.new_display_from !== null && (
          <DetailRow label="表示開始日（変更後）">
            {change.new_display_from === ""
              ? "未設定に戻す"
              : change.new_display_from}
          </DetailRow>
        )}
        {change.new_review_at !== null && (
          <DetailRow label="次回確認日（変更後）">
            {change.new_review_at === ""
              ? "未設定に戻す"
              : change.new_review_at}
          </DetailRow>
        )}
        {change.new_parent_item_id !== null && (
          <DetailRow label="親タスク（変更後）">
            {change.new_parent_item_id === ""
              ? "なしに戻す"
              : change.new_parent_item_id}
          </DetailRow>
        )}
        {change.processing_started_at && (
          <DetailRow label="処理開始日時">
            {formatInstant(change.processing_started_at)}
          </DetailRow>
        )}
      </dl>
      {hasCompletion && (
        <>
          <SectionTitle>完了申請の内容</SectionTitle>
          <dl className="space-y-3 text-[15px] leading-relaxed">
            {change.completion_content !== "" && (
              <DetailRow label="完了した内容">
                <span className="whitespace-pre-line">
                  {change.completion_content}
                </span>
              </DetailRow>
            )}
            {change.completion_condition !== "" && (
              <DetailRow label="完了条件">
                <span className="whitespace-pre-line">
                  {change.completion_condition}
                </span>
              </DetailRow>
            )}
            {change.completion_evidence !== "" && (
              <DetailRow label="確認に使える根拠">
                <span className="whitespace-pre-line">
                  {change.completion_evidence}
                </span>
              </DetailRow>
            )}
            {change.completion_method !== "" && (
              <DetailRow label="確認方法">
                <span className="whitespace-pre-line">
                  {change.completion_method}
                </span>
              </DetailRow>
            )}
          </dl>
        </>
      )}
      {change.status === "申請中" && (
        <div className="mt-6">
          {!confirmingCancel ? (
            <button
              type="button"
              onClick={() => {
                setConfirmingCancel(true);
                setCancelError(null);
              }}
              className={BTN}
            >
              この申請を取り消す
            </button>
          ) : (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
              <p className="text-[15px] font-bold">
                この申請を取り消しますか。取り消すと登録簿へは反映されません。
              </p>
              {cancelError && (
                <p className="mt-2 text-sm" style={{ color: "var(--warn)" }}>
                  {cancelError}
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => cancelMutation.mutate()}
                  disabled={cancelMutation.isPending}
                  className={BTN_PRIMARY}
                >
                  取り消す
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingCancel(false)}
                  className={BTN}
                >
                  やめる
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <section>
        <SectionTitle>履歴</SectionTitle>
        {events.length === 0 ? (
          <p className="text-[15px] text-[var(--dim)]">履歴はまだありません。</p>
        ) : (
          <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
            {events.map((ev) => (
              <li key={ev.id} className="px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className="text-[15px] font-bold">{ev.event_type}</span>
                  <span className="text-sm text-[var(--dim)]">
                    {formatInstant(ev.recorded_at)}
                  </span>
                  {ev.actor !== "" && (
                    <span className="text-sm text-[var(--dim)]">
                      {ev.actor}
                    </span>
                  )}
                </div>
                {ev.detail !== "" && (
                  <p className="mt-1 text-[15px] leading-relaxed whitespace-pre-line">
                    {ev.detail}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// 項目画面上部の欄。ラベルは本文の上に置き、本文は全幅で出す
// （ラベルを左に横置きして本文を右の狭い列に入れる形にはしない）。
function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-bold text-[var(--dim)]">{label}</dt>
      <dd className="mt-0.5 min-w-0">{children}</dd>
    </div>
  );
}

// 文面を1文ごとに分ける。「。」で文を切り、改行も区切りとして扱う。
function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line.match(/[^。]+。?/g) ?? [];
    for (const part of parts) {
      const s = part.trim();
      if (s !== "") sentences.push(s);
    }
  }
  return sentences;
}

// 文面を1文ごとに改行して出す。
function SentenceLines({ text }: { text: string }) {
  const sentences = splitSentences(text);
  if (sentences.length === 0) return null;
  return (
    <div className="space-y-2">
      {sentences.map((s, i) => (
        <p key={i}>{s}</p>
      ))}
    </div>
  );
}

// 項目画面の区分。見出しのボタンを押して開閉できる。
function FoldSection({
  title,
  defaultOpen,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen ?? false);
  const panelId = useId();
  return (
    <section>
      <h2 className="mt-8 mb-3 border-b-2 border-[var(--band)] pb-1 text-lg font-bold">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-2 text-left"
        >
          <span aria-hidden="true" className="text-xs text-[var(--dim)]">
            {open ? "▼" : "▶"}
          </span>
          {title}
        </button>
      </h2>
      {open && <div id={panelId}>{children}</div>}
    </section>
  );
}

function normalizeSymbol(raw: string): string {
  const half = raw.replace(/[Ａ-Ｚａ-ｚ]/g, (c) =>
    String.fromCharCode(c.charCodeAt(0) - 0xfee0),
  );
  return half.trim().toUpperCase();
}

// 選択肢の文面の先頭にある記号（「A：」「B.」など）。無い場合は null。
function optionSymbol(option: string): string | null {
  const m = option.match(/^\s*([A-Za-zＡ-Ｚａ-ｚ])\s*[：:．.、)）]/);
  if (!m || !m[1]) return null;
  return normalizeSymbol(m[1]);
}

// 推奨する選択肢の記号。recommended_option があればそれを使い、
// 無ければ推奨と根拠の文面の「推奨はA」の形から読み取る。
function recommendedSymbol(item: Item): string | null {
  if (item.recommended_option.trim() !== "") {
    return normalizeSymbol(item.recommended_option);
  }
  const m = item.recommendation.match(/推奨は\s*([A-Za-zＡ-Ｚａ-ｚ])/);
  if (m && m[1]) return normalizeSymbol(m[1]);
  return null;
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
  const parentItem =
    item.parent_item_id !== ""
      ? itemsData.items.find((i) => i.id === item.parent_item_id)
      : undefined;
  const showOps = isDecision && DECISION_OPEN_STATES.includes(item.state);
  const limitInfo = limitInfoOf(home);
  const recSymbol = recommendedSymbol(item);
  const recSentences = splitSentences(item.recommendation);
  const summaryText =
    item.summary !== ""
      ? item.summary
      : `${item.title}に関する${item.kind}の項目です。${item.category}に分類され、現在の状態は${item.state}、担当は${item.assignee}です。`;
  return (
    <div>
      <h1 className="flex flex-wrap items-center gap-3 text-2xl font-bold">
        {item.title}
        <StateBadge state={item.state} />
      </h1>
      <p className="mt-1 text-sm text-[var(--dim)]">
        登録ID：{item.id}　分類：{item.category}／{item.subcategory}
      </p>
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
      <dl className="mt-4 space-y-3 text-[15px] leading-relaxed">
        <DetailRow label="状態">
          <StateBadge state={item.state} />
        </DetailRow>
        <DetailRow label="担当">{item.assignee}</DetailRow>
        {item.waiting_on !== "" && (
          <DetailRow label="待ちの相手">{item.waiting_on}</DetailRow>
        )}
        {item.deadline !== "" && <DetailRow label="期限">{item.deadline}</DetailRow>}
        <DetailRow label="更新">{item.updated}</DetailRow>
        {item.completed_on !== "" && (
          <DetailRow label="完了日">{item.completed_on}</DetailRow>
        )}
        {item.responsibility !== "" && (
          <DetailRow label="主体">
            {classLabel(RESPONSIBILITY_OPTIONS, item.responsibility)}
          </DetailRow>
        )}
        {item.task_nature !== "" && (
          <DetailRow label="性質">
            {classLabel(TASK_NATURE_OPTIONS, item.task_nature)}
          </DetailRow>
        )}
        {item.display_policy !== "" && (
          <DetailRow label="表示方法">
            {classLabel(DISPLAY_POLICY_OPTIONS, item.display_policy)}
          </DetailRow>
        )}
        {item.display_from !== "" && (
          <DetailRow label="表示開始日">{item.display_from}</DetailRow>
        )}
        {item.review_at !== "" && (
          <DetailRow label="次回確認日">{item.review_at}</DetailRow>
        )}
        {item.parent_item_id !== "" && (
          <DetailRow label="親タスク">
            {parentItem ? (
              <button
                type="button"
                onClick={() => navigate(itemHref(parentItem.id))}
                className="min-h-0 text-left underline"
              >
                {parentItem.title}（{parentItem.id}）
              </button>
            ) : (
              item.parent_item_id
            )}
          </DetailRow>
        )}
        {item.blocked_by !== "" && (
          <DetailRow label="止めている作業">{item.blocked_by}</DetailRow>
        )}
        {item.record_url !== "" && (
          <DetailRow label="記録">
            <a
              href={item.record_url}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              記録を開く
            </a>
          </DetailRow>
        )}
      </dl>
      <OpsSections item={item} />
      <FoldSection title="何の作業か" defaultOpen>
        <div className="text-[15px] leading-relaxed">
          <SentenceLines text={summaryText} />
        </div>
      </FoldSection>
      {isDecision && item.decision_point !== "" && (
        <FoldSection title="決めること" defaultOpen>
          <div className="text-[15px] leading-relaxed">
            <SentenceLines text={item.decision_point} />
            <FieldCount
              value={item.decision_point}
              limit={limitInfo.limits.decision_point}
            />
          </div>
        </FoldSection>
      )}
      {isDecision && item.options.length > 0 && (
        <FoldSection title="選択肢" defaultOpen>
          <div className="space-y-2">
            {item.options.map((opt, i) => {
              const sym = optionSymbol(opt);
              const isRecommended =
                recSymbol !== null && sym !== null && sym === recSymbol;
              return (
                <div
                  key={i}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-[15px] leading-relaxed"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <SentenceLines text={opt} />
                    </div>
                    {isRecommended && (
                      <span
                        className="shrink-0 rounded px-2 py-0.5 text-xs font-bold"
                        style={{ background: "var(--ok-bg)", color: "var(--ok)" }}
                      >
                        推奨
                      </span>
                    )}
                  </div>
                  <FieldCount value={opt} limit={limitInfo.limits.option} />
                </div>
              );
            })}
          </div>
        </FoldSection>
      )}
      {isDecision && item.recommendation !== "" && (
        <FoldSection title="推奨と根拠" defaultOpen>
          <div className="text-[15px] leading-relaxed">
            {recSentences[0] !== undefined && (
              <p className="font-bold">{recSentences[0]}</p>
            )}
            {recSentences.length > 1 && (
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {recSentences.slice(1, 4).map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            )}
            {recSentences.length > 4 && (
              <div className="mt-2">
                {recSentences.slice(4).map((s, i) => (
                  <p key={i}>{s}</p>
                ))}
              </div>
            )}
            <FieldCount
              value={item.recommendation}
              limit={limitInfo.limits.recommendation}
            />
          </div>
        </FoldSection>
      )}
      {item.prerequisites !== "" && (
        <FoldSection title="前提情報">
          <div className="text-[15px] leading-relaxed">
            <SentenceLines text={item.prerequisites} />
          </div>
        </FoldSection>
      )}
      {item.history !== "" && (
        <FoldSection title="経緯">
          <div className="text-[15px] leading-relaxed">
            <SentenceLines text={item.history} />
          </div>
        </FoldSection>
      )}
      {item.assignee_chat_uuid !== "" && (
        <p className="mt-6">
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
        <FoldSection title="入力欄" defaultOpen>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
            <DecisionOps item={item} hideDetailLink limitInfo={limitInfo} />
          </div>
        </FoldSection>
      )}
      {!isDecision && (
        <FoldSection title="変更申請" defaultOpen>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4">
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              変更は申請として送ります。申請が「反映済み」になるまでは、登録簿の内容は変わりません。
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => navigate(workApplyHref(item.id, "edit"))}
                className={BTN_PRIMARY}
              >
                変更申請を作成する
              </button>
              {item.state !== "完了" && (
                <button
                  type="button"
                  onClick={() => navigate(workApplyHref(item.id, "complete"))}
                  className={BTN}
                >
                  完了申請を作成する
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate(workApplyHref(item.id, "cancel"))}
                className={BTN}
              >
                作業の取消・統合を申請する
              </button>
              {item.state === "完了" && (
                <button
                  type="button"
                  onClick={() => navigate(workApplyHref(item.id, "reopen"))}
                  className={BTN}
                >
                  完了した作業の再開を申請する
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate("#/changes")}
                className={BTN_LINK}
              >
                変更申請の一覧を見る
              </button>
            </div>
            <ItemWorkChanges itemId={item.id} />
          </div>
        </FoldSection>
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
  // 行全体を選べるボタンにする。移動先は登録IDの種類で分ける:
  // - R で始まる登録簿の項目は項目画面（#/item/<登録ID>）へ。
  // - proc: で始まる記録は記録へのリンク（obsidian://）を新しいタブで
  //   開く。パスが無い記録は「記録と手順」の記録項目の一覧へ。
  // - chat: で始まるチャット名は「チャットの状態」の画面へ。
  // 画面内の移動は navigate（ハッシュ同期）を使うため、戻る操作で
  // 検索結果（#/search?q=…）へ戻れる。
  const onSelect = () => {
    if (item.id.startsWith("chat:")) {
      navigate(categoryHref("チャットの状態"));
      return;
    }
    if (item.id.startsWith("proc:")) {
      const url = recordLinkFromPath(item.path);
      if (url) {
        window.open(url, "_blank", "noreferrer");
      } else {
        navigate(categoryHref("記録と手順", "list"));
      }
      return;
    }
    navigate(itemHref(item.id));
  };
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-label={`${item.title}を開く`}
        className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left hover:bg-[var(--bg)]"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">
            <Highlight text={item.title} q={q} />
          </span>
          <span className="mt-1 block text-sm leading-relaxed text-[var(--dim)]">
            <Highlight text={item.excerpt} q={q} />
          </span>
          <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[var(--dim)]">
            <span>登録ID：{item.id}</span>
            {item.category && <span>分類：{item.category}</span>}
            {item.state && <span>状態：{item.state}</span>}
          </span>
        </span>
        <span aria-hidden="true" className="shrink-0 text-lg text-[var(--dim)]">
          ›
        </span>
      </button>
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
    return <Notice>検索できる記録はまだありません。</Notice>;
  }
  return (
    <div>
      <h1 className="text-xl font-bold">「{q}」の検索結果</h1>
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
  const itemsQuery = useQuery({
    queryKey: ["listitems"],
    queryFn: () => api.listitems({}),
  });
  // 決裁の記録。listdecisions (未反映・未取消) から送信済みの登録IDの
  // 集合を作り、listdecisionhistory (反映済みを含む全記録) を生成の
  // 追いつき判定に使う。どちらもサーバー側に保存された記録なので、
  // 再読み込み後も同じ判定になる。
  const decisionsQuery = useQuery({
    queryKey: ["listdecisions"],
    queryFn: () => api.listdecisions({}),
  });
  const decisionHistoryQuery = useQuery({
    queryKey: ["listdecisionhistory"],
    queryFn: () => api.listdecisionhistory({}),
  });
  const decisionView: DecisionViewData = {
    pendingIds: new Set(
      (decisionsQuery.data?.decisions ?? []).map((d) => d.registry_id),
    ),
    history: decisionHistoryQuery.data?.decisions ?? [],
    ready: !decisionsQuery.isPending && !decisionHistoryQuery.isPending,
  };
  // 決裁事項の大分類の件数は、送信済みで一覧から外れた項目の分を
  // 生成データの値から引いて調整する (除外と二重に数えない)。
  const categories = menuCategories(home).map((cat) => {
    if (
      (cat.key === "決裁事項" || cat.label === "決裁事項") &&
      cat.count !== null &&
      itemsQuery.data?.imported &&
      decisionView.ready
    ) {
      const { hiddenCount } = computeDecisionLists(
        itemsQuery.data.items,
        decisionView,
        itemsQuery.data.generated_at,
      );
      return { ...cat, count: Math.max(0, cat.count - hiddenCount) };
    }
    return cat;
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
        <MenuTree categories={categories} route={route} />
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
              <HomeView
                home={home}
                itemsData={itemsQuery.data}
                decisionView={decisionView}
              />
            ) : route.view === "category" ? (
              <CategoryView
                home={home}
                routeKey={route.key}
                sub={route.sub}
                query={route.query}
                itemsData={itemsQuery.data}
                decisionView={decisionView}
              />
            ) : route.view === "item" ? (
              <ItemView itemsData={itemsQuery.data} id={route.id} home={home} />
            ) : route.view === "worknew" ? (
              <NewWorkView itemsData={itemsQuery.data} />
            ) : route.view === "workapply" ? (
              <WorkApplyView
                itemsData={itemsQuery.data}
                id={route.id}
                mode={route.mode}
              />
            ) : route.view === "workchanges" ? (
              <WorkChangesView query={route.query} />
            ) : route.view === "workchange" ? (
              <WorkChangeDetailView changeId={route.id} />
            ) : (
              <SearchView q={route.q} />
            )
          ) : null}
        </div>
      </main>
    </div>
  );
}
