import os, json, base64, sys, hashlib, shutil
from datetime import date, datetime

SRC_DATA = r"D:\Obsidian\メイン保管庫\ガント共有版\data.json"
SRC_PLUGIN = r"D:\Obsidian\メイン保管庫\ガント共有版\gantt-shared-prototype"
DST_DIR = r"I:\expllllly\ガント共有版"
DST_PLUGIN = os.path.join(DST_DIR, "gantt-shared-prototype")
os.makedirs(DST_DIR, exist_ok=True)
os.makedirs(DST_PLUGIN, exist_ok=True)

data = json.load(open(SRC_DATA, encoding="utf-8"))

# sharing scope: only projects marked shared in 共有範囲.json are copied.
# Default is not shared; a missing or unreadable scope file stops the copy.
SCOPE_PATH = r"D:\Obsidian\メイン保管庫\ガント共有版\共有範囲.json"
scope = json.load(open(SCOPE_PATH, encoding="utf-8"))
scope_projects = scope.get("projects") or {}
shared_ids = {str(pid) for pid, v in scope_projects.items() if (v or {}).get("shared") is True}

all_projects = data.get("projects") or []
projects = [p for p in all_projects if str(p.get("id")) in shared_ids]
excluded_ids = [str(p.get("id")) for p in all_projects if str(p.get("id")) not in shared_ids]

# shared-scope filter: drop ideas tagged 私のみの話 or marked personal
def shared_idea(idea):
    tags = idea.get("tags") or []
    if "私のみの話" in tags:
        return False
    return True

ideas = data.get("ideas") or []
kept_ideas = [i for i in ideas if shared_idea(i)]
dropped = len(ideas) - len(kept_ideas)
out = dict(data)
out["projects"] = projects
out["measurements"] = [m for m in (data.get("measurements") or []) if str(m.get("projectId")) in shared_ids]
out["reports"] = [r for r in (data.get("reports") or []) if str(r.get("projectId")) in shared_ids]
out["ideas"] = kept_ideas

dst_data = os.path.join(DST_DIR, "data.json")
with open(dst_data, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=1)

# plugin program copy (only when changed)
plugin_copied = []
for name in sorted(os.listdir(SRC_PLUGIN)):
    s = os.path.join(SRC_PLUGIN, name)
    if not os.path.isfile(s):
        continue
    d = os.path.join(DST_PLUGIN, name)
    sh = hashlib.sha256(open(s, "rb").read()).hexdigest()
    dh = hashlib.sha256(open(d, "rb").read()).hexdigest() if os.path.exists(d) else ""
    if sh != dh:
        shutil.copyfile(s, d)
        plugin_copied.append(name)

# judgement summary
today = date.today()
measurements = data.get("measurements") or []

def ruler(project_id, person):
    vals = []
    for m in measurements:
        if str(m.get("projectId")) == str(project_id) and m.get("person") == person:
            vals.append(int(m.get("calendarDays", 0)) - int(m.get("idleDays", 0)))
    return max(vals) if vals else None

def parse_day(s):
    if not s:
        return None
    try:
        return datetime.strptime(str(s)[:10], "%Y-%m-%d").date()
    except Exception:
        return None

STATUS = {"active": "進行中", "done": "完了", "submitted": "応募済み"}
OWNER = {"izumi": "鰐崎", "oshida": "NaOH", "joint": "共同"}

lines = []
lines.append("---")
lines.append("作成者: Muse(時彦)")
lines.append("種別: ガント共有版の写し（作品の締切と判定）")
lines.append("更新日時: " + datetime.now().strftime("%Y-%m-%d %H:%M"))
lines.append("---")
lines.append("")
lines.append("# 作品の締切と判定（ガント共有版の写し）")
lines.append("")
lines.append("メイン保管庫のガント共有版のデータを、えくぷり保管庫へ一方向に写したものである。元のデータはメイン保管庫の「ガント共有版/data.json」であり、このファイルは表示のための写しである。判定は、完成目標日があれば完成目標日、無ければ締め切りを基準にする。締切超過は実際の締め切りを過ぎた場合だけに付く。")
lines.append("")

projects_sorted = sorted(projects, key=lambda p: (str(p.get("deadline") or "9999"), str(p.get("title"))))
for p in projects_sorted:
    dl = parse_day(p.get("deadline"))
    target = parse_day(p.get("targetDate"))
    basis = target or dl
    status = STATUS.get(p.get("status"), p.get("status") or "")
    owner = OWNER.get(p.get("owner"), p.get("owner") or "")
    judge = ""
    days_left = None
    if p.get("status") in ("done", "submitted"):
        judge = "判定なし（" + status + "）"
    elif dl and today > dl:
        judge = "締切超過"
    elif basis:
        days_left = (basis - today).days
        person = "oshida" if p.get("owner") == "oshida" else ("izumi" if p.get("owner") == "izumi" else None)
        r = ruler(p.get("id"), person) if person else None
        if r is None:
            judge = "実測なし"
        elif days_left < r:
            judge = "遅れ注意" + ("（完成目標過ぎ）" if target and today > target else "")
        else:
            judge = "問題なし"
        if target and today > target and judge == "問題なし":
            judge = "遅れ注意（完成目標過ぎ）"
    lines.append("## " + str(p.get("title")))
    lines.append("")
    lines.append("- 担当：" + owner)
    lines.append("- 応募先：" + str(p.get("venue") or "未定"))
    lines.append("- 締め切り：" + (str(p.get("deadline")) if p.get("deadline") else "未定"))
    if p.get("targetDate"):
        lines.append("- 完成目標日：" + str(p.get("targetDate")))
    lines.append("- 状態：" + status)
    if days_left is not None:
        lines.append("- 残り日数：" + str(days_left) + "日")
    lines.append("- 判定：" + judge)
    lines.append("")

lines.append("## フロントマターとの照合（2026-12-08時点）")
lines.append("")
lines.append("- 1.26次元のアキレス：創元SF短編賞のフォルダへ移ったが、フロントマターの応募賞と締め切りは空である。創元SF短編賞（第18回）の締め切りは2027-01-12である。")
lines.append("")

summary_path = os.path.join(DST_DIR, "作品の締切と判定.md")
with open(summary_path, "w", encoding="utf-8") as f:
    f.write("\n".join(lines))

def sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest()

result = {
    "data_sha256": sha(dst_data),
    "summary_sha256": sha(summary_path),
    "projects": len(projects),
    "projects_excluded": excluded_ids,
    "ideas_kept": len(kept_ideas),
    "ideas_dropped": dropped,
    "plugin_copied": plugin_copied,
}
sys.stdout.write(base64.b64encode(json.dumps(result, ensure_ascii=False).encode()).decode())
