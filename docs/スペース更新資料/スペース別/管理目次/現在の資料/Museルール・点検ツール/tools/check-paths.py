#!/usr/bin/env python3
"""ファイルの置き場所の点検。

使い方:
  python3 check-paths.py [ファイル] [--vault]
  python3 check-paths.py --diff ファイルA ファイルB
入力が無い場合は標準入力から読む。パスは1行に1つ。

候補として出すもの（判断はしない）:
- --vault のとき: 先頭のフォルダが Muse でないパス。Claude フォルダは個別に示す。
- rules 配下のファイルで、ファイル名に版（-1.00 の形）が付いていないもの。
- --diff のとき: A にだけあるパスと B にだけあるパスと、両方の件数。
"""
import re
import sys


def read_paths(path):
    if path:
        lines = open(path, encoding="utf-8").read().splitlines()
    else:
        lines = sys.stdin.read().splitlines()
    return [ln.strip() for ln in lines if ln.strip()]


def main() -> int:
    argv = sys.argv[1:]
    if "--diff" in argv:
        rest = [a for a in argv if a != "--diff"]
        a = set(read_paths(rest[0]))
        b = set(read_paths(rest[1]))
        only_a = sorted(a - b)
        only_b = sorted(b - a)
        print(f"A の件数: {len(a)} / B の件数: {len(b)}")
        print(f"A にだけある: {len(only_a)} 件")
        for p in only_a:
            print(f"- {p}")
        print(f"B にだけある: {len(only_b)} 件")
        for p in only_b:
            print(f"- {p}")
        return 0

    vault = "--vault" in argv
    files = [a for a in argv if not a.startswith("--")]
    paths = read_paths(files[0] if files else None)

    found = []
    for p in paths:
        top = p.strip("/").split("/")[0]
        if vault:
            if top == "Claude":
                found.append(f"{p}：Claude フォルダ")
            elif top != "Muse":
                found.append(f"{p}：先頭のフォルダが Muse ではない（{top}）")
        if "/rules/" in p or p.startswith("rules/"):
            name = p.rsplit("/", 1)[-1]
            if not re.search(r"-\d+\.\d{2}\.md$", name):
                found.append(f"{p}：ルールファイル名に版（-1.00 の形）が無い")

    print(f"候補: {len(found)} 件")
    for line in found:
        print(f"- {line}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
