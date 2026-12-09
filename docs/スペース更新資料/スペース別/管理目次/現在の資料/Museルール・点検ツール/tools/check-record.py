#!/usr/bin/env python3
"""記録文の点検。

使い方: python3 check-record.py [ファイル]
入力が無い場合は標準入力から読む。

候補として出すもの（判断はしない）:
- 裸の「本人」。『本人』と二重かぎ括弧で書いた言及は除く。
- problem-expressions.md の隔離一覧にある語。
- 「その2つ」のような、数字で数える曖昧な指示語。
- 書式（~/workspace/作業の仕組み/雛形/資料と連絡の書式-1.00.md）:
  URL が単独の行に置かれていない行、投稿の URL があるのに
  「投稿者：」「投稿日時：」の項目が無い文書、日時の行で
  YYYY-MM-DD HH:MM の形でない書き方。
- 出力で消える文字: U+3010 と U+3011（黒い角括弧）。Muse の出力の
  処理で、括弧と中身ごと消えることが実測で確認された（2026-11-29）。
"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def isolation_words():
    path = os.path.join(HERE, "problem-expressions.md")
    words = []
    for line in open(path, encoding="utf-8"):
        m = re.match(r"- ([^：]+)：", line)
        if m:
            words.append(m.group(1).strip())
    return words


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if args:
        text = open(args[0], encoding="utf-8").read()
    else:
        text = sys.stdin.read()

    found = []
    if "【" in text or "】" in text:
        found.append("出力で消える文字の候補：U+3010/U+3011（黒い角括弧）が含まれている")
    # 『本人』 の言及を取り除いてから、裸の「本人」を探す
    scrubbed = text.replace("『本人』", "")
    for m in re.finditer("本人", scrubbed):
        s = max(0, m.start() - 15)
        found.append(f"本人：…{scrubbed[s:m.end() + 15]}…")
    for w in isolation_words():
        if w in text:
            found.append(f"隔離一覧の語：{w}")
    for m in re.finditer(r"その[0-9０-９]+(つ|件|人|回)", text):
        found.append(f"曖昧な指示語の候補：{m.group(0)}")
    # 書式: URL は単独の行に置く
    for line in text.splitlines():
        if "http://" in line or "https://" in line:
            stripped = line.strip()
            if not re.fullmatch(r"https?://\S+", stripped):
                found.append(f"URLが単独の行に無い候補：{stripped[:60]}")
    # 書式: 投稿の URL がある文書には投稿者と投稿日時の項目が要る
    if re.search(r"https?://\S*(x\.com|twitter\.com)/\S*/status/", text):
        if "投稿者：" not in text:
            found.append("書式の候補：投稿のURLがあるのに「投稿者：」の項目が無い")
        if "投稿日時：" not in text:
            found.append("書式の候補：投稿のURLがあるのに「投稿日時：」の項目が無い")
    # 書式: 日時は YYYY-MM-DD HH:MM の形
    for line in text.splitlines():
        if "日時" in line and not re.search(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}", line):
            if re.search(r"\d", line):
                found.append(f"日時の書式の候補：{line.strip()[:60]}")

    print(f"候補: {len(found)} 件")
    for line in found:
        print(f"- {line}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
