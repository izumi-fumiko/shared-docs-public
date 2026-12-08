#!/usr/bin/env python3
"""ルール文を書くときの自己点検用。

使い方: python3 check-rule-text.py <ファイル...>
標準入力から読む場合は引数なしで本文を流す。

ルールの書き方の決め（foundations-1.00.md）は、ルール文には現在の内容だけを書き、
具体例は禁止する対象を特定するときだけ書く、という形である。
このスクリプトは、その形から外れやすい書き方を候補として出す。
検出は判断の代わりではなく、書き手が目視確認するための候補である。

候補の種類:
- 対比形: 「ではなく」「だけでなく」「のではない」などの対比の並びと、
  「AかBかの2択」の形を含む箇所。現在の内容を、対比の相手との差で
  説明していないかを確認する。
- 具体例候補: 。を含む引用文（「……。」）を含む箇所。具体例が、
  禁止する対象の特定ではなく、説明の代わりになっていないかを確認する。
- 禁止の形候補: 「しない」「させない」「ないように」「ないこと」
  「てはならない」「てはいけない」「禁止」「避ける」などの、
  やることを定める文が禁止の形で書かれていないかを確認する候補。
  本当に禁止すること自体が内容の文と、禁止対象を特定するための文は、
  候補として出ても対象として残してよい。

候補が0件であることは、文面が決めた形に合っていることの証明にはならない。
書き手は foundations の「ルールの書き方」と照らして文面を読む。
最終判断は書き手が行う。
"""
import re
import sys

PATTERNS = [
    (
        "対比形",
        re.compile(
            r"ではなく|だけでなく|のではない|ものではない|そのものではない"
            r"|か[^。]{0,24}かの(?:2択|二択|どちらか)"
        ),
    ),
    ("具体例候補", re.compile(r"「[^」]*[。][^」]*」")),
    (
        "禁止の形候補",
        re.compile(
            r"しない|させない|ないように|ないこと|てはならない|てはいけない|禁止|避ける"
            r"|(?:わ|か|が|さ|ざ|た|だ|な|ば|ぱ|ま|や|ら)ない"
        ),
    ),
]


def load_problem_terms():
    """problem-expressions.md の一覧から、過去事例の語を読む。

    一覧の項目は「- 語：説明」の形。禁止の言及として出てくる場合もあるので、
    検出はあくまで目視確認の候補。
    """
    import os

    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "problem-expressions.md")
    terms = []
    try:
        with open(path, encoding="utf-8") as f:
            in_list = False
            for line in f:
                if line.startswith("## 一覧"):
                    in_list = True
                    continue
                if in_list and line.startswith("- ") and "：" in line:
                    terms.append(line[2:].split("：", 1)[0].strip())
    except OSError:
        pass
    return terms


PROBLEM_TERMS = load_problem_terms()


def check(lines, name):
    hits = 0
    for i, line in enumerate(lines, 1):
        labels = []
        for label, pat in PATTERNS:
            if pat.search(line):
                labels.append(label)
        for term in PROBLEM_TERMS:
            if term and term in line:
                labels.append(f"既出の問題表現: {term}")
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
