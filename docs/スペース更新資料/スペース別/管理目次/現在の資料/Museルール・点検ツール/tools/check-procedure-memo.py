#!/usr/bin/env python3
"""手順メモのスペースと控えファイルの一致点検。

スペース（ts-spaces/shou-shun-memo/index.html）のメモと、
控えファイル（プロジェクト/スペース/手順メモ/手順メモ-Ver1.00-控え-2026-12-03.md）の
メモを照合し、件数・題名・本文の食い違いを候補として出す。

使い方: python3 check-procedure-memo.py [対象ファイル]
対象ファイルの引数は点検の仕組みとの互換のため受け取るだけで、
照合は常にスペースと控えの組で行う。
"""
import html
import os
import re
import sys

HOME = os.path.expanduser("~")
SPACE_HTML = os.path.join(HOME, "workspace/ts-spaces/shou-shun-memo/index.html")
BACKUP_MD = os.path.join(
    HOME, "workspace/プロジェクト/スペース/手順メモ/手順メモ-Ver1.00-控え-2026-12-03.md")


def normalize(text):
    text = html.unescape(text)
    text = re.sub(r"<[^>]+>", "", text)
    text = text.replace("`", "")
    text = re.sub(r"\s+", "", text)
    return text


def parse_space(path):
    text = open(path, encoding="utf-8").read()
    items = {}
    for m in re.finditer(
            r'<article class="memo" data-memo>(.*?)</article>', text, re.S):
        article = m.group(1)
        tm = re.search(r'<span class="memo-title">(.*?)</span>', article, re.S)
        if not tm:
            continue
        title = html.unescape(tm.group(1)).strip()
        fields = re.findall(r'<p class="field-text">(.*?)</p>', article, re.S)
        when = fields[0] if len(fields) > 0 else ""
        body = fields[1] if len(fields) > 1 else ""
        items[title] = (normalize(when), normalize(body))
    lead = re.search(r"全(\d+)件", text)
    return items, int(lead.group(1)) if lead else None


def parse_backup(path):
    text = open(path, encoding="utf-8").read()
    items = {}
    for m in re.finditer(
            r"#### \d+\. (.+?)\n\n- 使うとき：(.*?)\n- 中身：(.*?)(?=\n#### |\n### |\n## |\Z)",
            text, re.S):
        title = m.group(1).strip()
        items[title] = (normalize(m.group(2)), normalize(m.group(3)))
    head = re.search(r"中身（(\d+)件）", text)
    return items, int(head.group(1)) if head else None


def main():
    candidates = []
    if not os.path.exists(SPACE_HTML):
        print("候補： 1件")
        print(f"- 候補： スペースの実体がありません（{SPACE_HTML}）")
        return
    if not os.path.exists(BACKUP_MD):
        print("候補： 1件")
        print(f"- 候補： 控えファイルがありません（{BACKUP_MD}）")
        return
    space, space_count = parse_space(SPACE_HTML)
    backup, backup_count = parse_backup(BACKUP_MD)
    if space_count is not None and space_count != len(space):
        candidates.append(
            f"スペースの件数表示（全{space_count}件）と実件数（{len(space)}件）が違います")
    if backup_count is not None and backup_count != len(backup):
        candidates.append(
            f"控えの件数表示（{backup_count}件）と実件数（{len(backup)}件）が違います")
    for title in space:
        if title not in backup:
            candidates.append(f"控えに無いメモ： {title}")
        elif space[title] != backup[title]:
            candidates.append(f"本文が食い違うメモ： {title}")
    for title in backup:
        if title not in space:
            candidates.append(f"スペースに無いメモ： {title}")
    if candidates:
        print(f"候補： {len(candidates)}件")
        for c in candidates:
            print(f"- 候補： {c}")
    else:
        print(f"候補なし（スペースと控えは{len(space)}件で一致）")


if __name__ == "__main__":
    main()
