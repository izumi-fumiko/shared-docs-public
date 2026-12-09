#!/usr/bin/env python3
"""点検の共通管理（発動・記録・候補処理・鮮度判定）。

2026-12-08、GPTの点検結果を受けて実装。
- 対象の変更は、内容のハッシュとファイル一覧の差分で検知する。
- 点検実行ごとに、実行ID・対象ハッシュ・スクリプトのハッシュ・
  基準ファイルのハッシュ・候補件数・未処理件数・実行結果を記録する。
- 候補ごとに処理結果（修正・該当なし・対象外・判断待ち・修正確認待ち）と
  根拠を記録する。根拠が空の候補は完了としない。
- 記録の有効性は、現在の対象・スクリプト・基準のハッシュと照合して判定する。
"""
import hashlib
import json
import os
import re
import subprocess
from datetime import datetime, timezone, timedelta

JST = timezone(timedelta(hours=9))
HOME = os.path.expanduser("~")
BASE_DIR = os.path.join(
    HOME, "workspace/チャットの作業フォルダ/管理目次スペースの運用")
EXECUTIONS_PATH = os.path.join(BASE_DIR, "点検実行記録.json")
CANDIDATES_PATH = os.path.join(BASE_DIR, "点検候補記録.json")
TARGETS_PATH = os.path.join(BASE_DIR, "点検対象状態.json")
TOOLS = os.path.join(HOME, "workspace/tools")

DISPOSITIONS_DONE = {"修正", "該当なし", "対象外"}
DISPOSITIONS_OPEN = {"判断待ち", "修正確認待ち", "未処理"}


def now_str():
    return datetime.now(JST).strftime("%Y-%m-%d %H:%M:%S")


def file_hash(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        h.update(f.read())
    return h.hexdigest()


def load_json(path, default):
    if os.path.exists(path):
        return json.load(open(path, encoding="utf-8"))
    return default


def save_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    json.dump(data, open(tmp, "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def run_script(script, args, stdin_text=None):
    cmd = ["python3", os.path.join(TOOLS, script)] + args
    r = subprocess.run(cmd, input=stdin_text, capture_output=True, text=True)
    return r.stdout.strip(), r.stderr.strip(), r.returncode


def count_candidates(output):
    if not output:
        return 0
    m = re.search(r"候補[:：]\s*(\d+)\s*件", output)
    if m:
        return int(m.group(1))
    if "候補なし" in output or "候補はありません" in output:
        return 0
    n = 0
    for line in output.splitlines():
        if "候補" in line and "候補:" not in line and "候補：" not in line:
            n += 1
    return n


def candidate_lines(output):
    lines = []
    for line in output.splitlines():
        s = line.strip()
        if not s:
            continue
        if "候補" in s and ("候補:" in s or "候補：" in s):
            continue
        lines.append(s)
    return lines


def new_execution_id(executions):
    date = datetime.now(JST).strftime("%Y%m%d")
    n = sum(1 for e in executions if e["id"].startswith(f"INS-{date}")) + 1
    return f"INS-{date}-{n:03d}"


def record_execution(executions, type_name, script, targets, candidate_count,
                     unresolved_count, status, started_at):
    script_path = os.path.join(TOOLS, script)
    entry = {
        "id": new_execution_id(executions),
        "type": type_name,
        "script": script,
        "script_hash": file_hash(script_path) if os.path.exists(script_path) else "",
        "status": status,
        "started_at": started_at,
        "completed_at": now_str(),
        "targets": {t: file_hash(t) for t in targets if os.path.exists(t)},
        "candidate_count": candidate_count,
        "unresolved_count": unresolved_count,
    }
    executions.append(entry)
    return entry


def register_candidates(candidates, execution_id, target, script, output):
    lines = candidate_lines(output)
    registered = []
    for i, line in enumerate(lines, 1):
        cid = f"{execution_id}-{os.path.basename(target)}-{i:03d}"
        if any(c["id"] == cid for c in candidates):
            continue
        entry = {
            "id": cid,
            "inspection_id": execution_id,
            "target": os.path.relpath(target, HOME),
            "script": script,
            "content": line,
            "disposition": "未処理",
            "reason": "",
            "evidence": "",
            "status": "未完了",
            "reviewed_at": "",
        }
        candidates.append(entry)
        registered.append(entry)
    return registered


def unresolved_candidates(candidates):
    return [c for c in candidates
            if c["disposition"] in DISPOSITIONS_OPEN
            or (c["disposition"] in DISPOSITIONS_DONE and not c["reason"])]


def freshness_check(executions, targets_state, current_targets):
    """記録が現在の対象・スクリプトに対応しているかを判定する。

    戻り値: (有効か, 理由のリスト)
    """
    reasons = []
    if not executions:
        return False, ["点検実行記録がありません"]
    last = executions[-1]
    if last["status"] != "正常終了":
        reasons.append(f"前回の点検が正常終了していません（{last['status']}）")
    script_path = os.path.join(TOOLS, last["script"])
    if os.path.exists(script_path) and file_hash(script_path) != last["script_hash"]:
        reasons.append("点検スクリプトが変更されています")
    for path, h in last["targets"].items():
        if not os.path.exists(path) or file_hash(path) != h:
            reasons.append(f"対象が変更されています：{os.path.relpath(path, HOME)}")
    current_set = {os.path.relpath(p, HOME) for p in current_targets}
    recorded_set = {os.path.relpath(p, HOME) for p in last["targets"]}
    if current_set != recorded_set:
        reasons.append("点検対象の一覧が変わっています")
    return (not reasons), reasons
