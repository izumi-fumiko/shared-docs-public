// Widget: a glanceable slice of the home tab — Izumi's current status,
// the top recommendation, and the nearest prize deadline. Reads the same
// actions the app uses; no scrolling, no forms.

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { widgetSize } from "./spaceTarget";

function daysLeft(deadline: string): number {
  const [y = 1970, m = 1, d = 1] = deadline.split("-").map(Number);
  const target = new Date(y, m - 1, d);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

function fmtDeadline(deadline: string): string {
  const [y = 1970, m = 1, d = 1] = deadline.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("ja-JP", {
    month: "numeric",
    day: "numeric",
    weekday: "short",
  });
}

export function Widget() {
  const state = useQuery({
    queryKey: ["state"],
    queryFn: () => api.getState({}),
  });
  const home = useQuery({
    queryKey: ["home"],
    queryFn: () => api.getHome({}),
  });
  const size = widgetSize ?? "small";
  const large = size === "large";
  const medium = size === "medium" || large;

  if (state.isPending || home.isPending) {
    return (
      <div className="grid h-screen w-screen place-items-center p-3 text-center text-sm text-[var(--dim)]">
        読み込み中…
      </div>
    );
  }
  if (state.isError || home.isError || !state.data || !home.data) {
    return (
      <div className="grid h-screen w-screen place-items-center p-3 text-center text-sm text-[var(--dim)]">
        読み込みに失敗しました
      </div>
    );
  }

  const statusLines = home.data.statusLines.filter(
    (l) => l.groupName === "人の状態",
  );
  const topRec = home.data.recommendations[0] ?? null;
  const nearestPrize =
    state.data.projects
      .filter(
        (p): p is typeof p & { deadline: string } =>
          p.status === "active" &&
          p.parentId == null &&
          p.venue.trim() !== "" &&
          p.deadline != null,
      )
      .sort((a, b) => (a.deadline < b.deadline ? -1 : a.deadline > b.deadline ? 1 : a.id - b.id))[0] ?? null;

  return (
    <div
      className="flex h-screen w-screen flex-col justify-center gap-2 overflow-hidden p-3"
      data-widget-size={size}
    >
      {medium && statusLines.length > 0 && (
        <p className="text-xs leading-relaxed text-[var(--dim)]">
          {statusLines.map((l) => `${l.label}：${l.value}`).join("／")}
        </p>
      )}
      {topRec && (
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-[var(--accent)]">
            {topRec.badge || "いちばんおすすめ"}
          </p>
          <p
            className={`font-bold text-[var(--text)] ${
              large
                ? "truncate text-xl"
                : medium
                  ? "truncate text-base"
                  : "line-clamp-2 text-base"
            }`}
          >
            {topRec.title}
          </p>
          {large && topRec.body && (
            <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-[var(--dim)]">
              {topRec.body}
            </p>
          )}
        </div>
      )}
      {nearestPrize && (
        <div className="min-w-0">
          <p className="text-[11px] font-bold text-[var(--dim)]">
            一番近い賞：{nearestPrize.venue}
          </p>
          <p
            className={`text-sm font-semibold text-[var(--text)] ${
              size === "small" ? "line-clamp-2" : "truncate"
            }`}
          >
            {nearestPrize.title}
          </p>
          <p className="text-xs text-[var(--dim)]">
            {fmtDeadline(nearestPrize.deadline)}（
            {daysLeft(nearestPrize.deadline) < 0
              ? `${-daysLeft(nearestPrize.deadline)}日超過`
              : `あと${daysLeft(nearestPrize.deadline)}日`}
            ）
          </p>
        </div>
      )}
      {!topRec && !nearestPrize && (
        <p className="text-sm text-[var(--dim)]">表示する項目がありません</p>
      )}
    </div>
  );
}
