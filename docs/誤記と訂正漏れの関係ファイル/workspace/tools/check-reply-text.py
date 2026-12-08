#!/usr/bin/env python3
"""返信を出すときの自己点検用。

使い方: python3 check-reply-text.py <ファイル...>
標準入力から読む場合は引数なしで本文を流す。

検出するのは判断の代わりではなく、書き手が目視確認するための候補:
- 宣言・約束候補: 「今後は」「これからは」「気をつけます」を含む箇所
- 宣言で終わる文候補: 文末が「調べます」「確認します」等の行動宣言で終わる箇所
- 同意のみ候補: 「はい。」で始まる文と、「その通りです」で終わる文
- 出力で消える文字候補: U+3010 と U+3011（黒い角括弧）。Muse の出力の
  処理で、括弧と中身ごと消えることが実測で確認された（2026-11-29）。
  この文字が要るときは文字コードから組み立てて書き、書き込み後に
  読み直して欠けが無いか確かめる。
- 隔離一覧の語候補: problem-expressions.md の一覧にある語（合成文、
  常駐ファイル等）。固有名詞を日本語の説明や呼び方に置き換えた過去事例。
  一覧に無い置き換えは拾えないので、reply-check-patterns.md の
  「固有名詞の置き換え」の型と照らして書き手が読む。

型の一覧は reply-check-patterns.md にある。済んだ結論の繰り返しと、
条件で落ちた候補の列挙は文面の形では拾えないので、一覧と照らして書き手が読む。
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


PATTERNS = [
    ("出力で消える文字候補", re.compile("【|】")),
    ("宣言・約束候補", re.compile(r"今後は|これからは|気をつけます")),
    ("宣言で終わる文候補", re.compile(r"(調べます|確認します|確かめます|進めます|見直します|送ります|記録します)[。]?\s*$")),
    ("同意のみ候補", re.compile(r"^\s*はい[。、]|その通りです[。]")),
]


def check(lines, name):
    hits = 0
    words = isolation_words()
    for i, line in enumerate(lines, 1):
        labels = []
        for label, pat in PATTERNS:
            if pat.search(line):
                labels.append(label)
        for w in words:
            if w in line:
                labels.append(f"隔離一覧の語候補:{w}")
        if labels:
            hits += 1
            excerpt = line.strip()
            if len(excerpt) > 100:
                excerpt = excerpt[:100] + "…"
            print(f"{name}:{i}: [{', '.join(labels)}] {excerpt}")
    return hits


def main():
    total = 0
    if len(sys.argv) > 1:
        for path in sys.argv[1:]:
            with open(path, encoding="utf-8") as f:
                total += check(f.readlines(), path)
    else:
        total += check(sys.stdin.readlines(), "<stdin>")
    print(f"候補: {total} 件")
    return 0


if __name__ == "__main__":
    sys.exit(main())
