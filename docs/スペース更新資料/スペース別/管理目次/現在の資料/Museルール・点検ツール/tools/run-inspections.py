#!/usr/bin/env python3
"""点検スクリプト5つの自動発動（定期の照合）。

使い方: python3 run-inspections.py

対象の変更は、内容のハッシュとファイル一覧の差分で検知する
（2026-12-08、GPTの点検結果を受けて改めた）。
点検実行ごとに実行記録を残し、候補ごとに処理状態を記録する。
未処理の候補と実行失敗がある間は、作業を完了として扱わない。

対象と発動条件（2026-12-07、泉さんの指示）:
- check-rule-text.py: ルールファイルが変わるたび
- check-record.py: 記録ファイルの作成と更新のたび
- check-paths.py: ファイル一覧の差分（新規・削除・移動）のたび
- check-schedule.py: 定時タスクの定義ファイルが変わるたび
- check-reply-text.py: 返信の送信前に reply-gate.py で通す
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from inspection_common import (
    BASE_DIR, CANDIDATES_PATH, EXECUTIONS_PATH, HOME, TARGETS_PATH,
    count_candidates, file_hash, freshness_check, load_json, now_str,
    record_execution, register_candidates, run_script, save_json,
    unresolved_candidates,
)

RECORD_PATH = os.path.join(BASE_DIR, "点検の運用記録.md")


def append_record(lines):
    os.makedirs(os.path.dirname(RECORD_PATH), exist_ok=True)
    with open(RECORD_PATH, "a", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def collect_rule_files():
    files = [os.path.join(HOME, "AGENTS.md"),
             os.path.join(HOME, "workspace/tools/reply-check-patterns.md")]
    rules_dir = os.path.join(HOME, "workspace/rules")
    for name in sorted(os.listdir(rules_dir)):
        if name.endswith(".md"):
            files.append(os.path.join(rules_dir, name))
    contact = os.path.join(HOME, "workspace/連絡フォルダ")
    if os.path.isdir(contact):
        for name in sorted(os.listdir(contact)):
            if name.endswith(".md") and ("運用" in name or "ルール" in name):
                files.append(os.path.join(contact, name))
    return [f for f in files if os.path.exists(f)]


def collect_record_files():
    files = []
    main_dir = os.path.join(HOME, "workspace/チャットの作業フォルダ/メイン")
    if os.path.isdir(main_dir):
        for name in sorted(os.listdir(main_dir)):
            if name.endswith(".md"):
                files.append(os.path.join(main_dir, name))
    contact = os.path.join(HOME, "workspace/連絡フォルダ")
    if os.path.isdir(contact):
        for name in sorted(os.listdir(contact)):
            if name.endswith(".md"):
                files.append(os.path.join(contact, name))
    return files


def collect_cron_files():
    files = []
    for root, _dirs, names in os.walk(os.path.join(HOME, "workspace/cron.d")):
        if "_archive" in root:
            continue
        for name in names:
            if name.endswith(".md"):
                files.append(os.path.join(root, name))
    goals = os.path.join(HOME, "workspace/goals")
    if os.path.isdir(goals):
        for root, _dirs, names in os.walk(goals):
            if "crons" in root:
                for name in names:
                    if name.endswith(".md"):
                        files.append(os.path.join(root, name))
    return sorted(set(files))


def collect_workspace_paths():
    base = os.path.join(HOME, "workspace/チャットの作業フォルダ")
    paths = []
    if os.path.isdir(base):
        for root, _dirs, names in os.walk(base):
            for name in names:
                paths.append(os.path.relpath(os.path.join(root, name), HOME))
    return sorted(paths)


def main():
    executions = load_json(EXECUTIONS_PATH, [])
    candidates = load_json(CANDIDATES_PATH, [])
    targets_state = load_json(TARGETS_PATH, {"files": {}, "paths_snapshot": []})
    files_state = targets_state.setdefault("files", {})
    started_at = now_str()
    record_lines = [f"## 点検の実行 {started_at} JST"]
    failures = []

    def inspect_group(type_name, script, paths):
        # 対象状態はファイルと点検スクリプトの組で持つ（2026-12-08修正）。
        # ファイル単独のキーでは、ルール文と記録の両対象に入るファイル
        # （連絡フォルダの運用ルールファイル）が実行のたびに変更扱いになり、
        # 変更のない候補が重複登録された。
        changed = []
        for p in paths:
            key = os.path.relpath(p, HOME)
            h = file_hash(p)
            prev = files_state.get(key + "\t" + script)
            if prev and prev.get("hash") == h:
                continue
            changed.append(p)
        if not changed:
            return
        total_candidates = 0
        for p in changed:
            key = os.path.relpath(p, HOME)
            h = file_hash(p)
            out, err, rc = run_script(script, [p])
            if rc != 0 and not out:
                failures.append((key, script, err or "実行失敗"))
                record_lines.append(f"- 実行失敗： {key}／点検： {script}／{err}")
                continue
            n = count_candidates(out)
            total_candidates += n
            first = (key + "\t" + script) not in files_state
            files_state[key + "\t" + script] = {
                "hash": h, "inspected_at": now_str(),
                "script": script, "candidates": n}
            handling = "既存分（初回照合）" if first and n > 0 else (
                "未処理" if n > 0 else "候補なし")
            record_lines.append(
                f"- 対象： {key}／点検： {script}／候補： {n}件／処理： {handling}")
            if n > 0 and not first:
                entry = record_execution(
                    executions, type_name, script, [p], n, n, "正常終了", started_at)
                register_candidates(candidates, entry["id"], p, script, out)
        entry = record_execution(
            executions, type_name, script, changed, total_candidates,
            len(unresolved_candidates(candidates)), "正常終了", started_at)
        record_lines.append(f"- 点検実行： {entry['id']}（{type_name}）")

    inspect_group("ルール文", "check-rule-text.py", collect_rule_files())
    inspect_group("記録", "check-record.py", collect_record_files())
    inspect_group("予定", "check-schedule.py", collect_cron_files())
    # 手順メモのスペースと控えの一致（2026-12-08、監査#24の修正）
    inspect_group("手順メモ", "check-procedure-memo.py", [
        os.path.join(HOME, "workspace/ts-spaces/shou-shun-memo/index.html"),
        os.path.join(HOME, "workspace/プロジェクト/スペース/手順メモ/"
                           "手順メモ-Ver1.00-控え-2026-12-03.md"),
    ])

    current_paths = collect_workspace_paths()
    prev_paths = targets_state.get("paths_snapshot", [])
    if current_paths != prev_paths:
        added = [p for p in current_paths if p not in prev_paths]
        removed = [p for p in prev_paths if p not in current_paths]
        if added or removed:
            out, err, rc = run_script("check-paths.py", [],
                                      stdin_text="\n".join(added))
            n = count_candidates(out)
            first_paths = not prev_paths
            handling = "既存分（初回照合）" if first_paths and n > 0 else (
                "未処理" if n > 0 else "候補なし")
            record_lines.append(
                f"- 対象： 作業フォルダのファイル一覧（追加{len(added)}件、"
                f"削除{len(removed)}件）／点検： check-paths.py／候補： {n}件／処理： "
                + handling)
            if n > 0 and not first_paths:
                entry = record_execution(
                    executions, "パス", "check-paths.py", [], n, n,
                    "正常終了", started_at)
                register_candidates(
                    candidates, entry["id"], "作業フォルダのファイル一覧",
                    "check-paths.py", out)
        targets_state["paths_snapshot"] = current_paths

    # 承認状態の照合（2026-12-07、泉さんの承認）
    for p in collect_rule_files():
        key = os.path.relpath(p, HOME)
        text = open(p, encoding="utf-8").read()
        has_state = "承認状態:" in text[:500]
        age_h = (time.time() - os.path.getmtime(p)) / 3600
        if not has_state and age_h > 24:
            record_lines.append(
                f"- 問題事項： {key} に承認状態の項目がありません"
                f"（作成から{age_h:.0f}時間）")
            failures.append((key, "承認状態の照合", "承認状態の項目がありません"))
        elif not has_state:
            record_lines.append(
                f"- 猶予： {key} に承認状態の項目がありません（24時間以内）")

    # 記録の鮮度判定
    all_targets = collect_rule_files() + collect_record_files() + collect_cron_files()
    valid, reasons = freshness_check(executions, targets_state, all_targets)
    if valid:
        record_lines.append("- 記録の鮮度： 有効")
    else:
        record_lines.append("- 記録の鮮度： 要再点検")
        for r in reasons:
            record_lines.append(f"  - {r}")

    unresolved = unresolved_candidates(candidates)
    if len(record_lines) == 1:
        record_lines.append("- 変更のある対象はありませんでした。")
    append_record(record_lines)
    save_json(EXECUTIONS_PATH, executions)
    save_json(CANDIDATES_PATH, candidates)
    save_json(TARGETS_PATH, targets_state)

    problems = []
    if failures:
        problems.append(f"実行失敗・問題事項： {len(failures)}件")
        for key, script, msg in failures:
            problems.append(f"- {key}（{script}）：{msg}")
    if unresolved:
        problems.append(f"未処理の候補： {len(unresolved)}件")
        for c in unresolved[:20]:
            problems.append(f"- {c['id']}（{c['target']}）：{c['content']}")
    if problems:
        print("\n".join(problems))
        return 1
    print("未処理の候補と実行失敗はありません。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
