#!/usr/bin/env python3
"""予定・定時タスク登録の結果テキストの点検。

使い方: python3 check-schedule.py [ファイル] [--year YYYY]
入力が無い場合は標準入力から読む。

候補として出すもの（判断はしない）:
- 時刻 HH:MM の分の値が5の倍数でないもの（意図のない区切りの悪い時刻の候補）
- 時刻 HH:MM:SS の秒の値が0でないもの（設定時に仕組み側が埋めた秒の候補）
- 「M月D日（曜）」の日付と曜日の対が、実際の曜日と合わないもの
"""
import re
import sys
from datetime import date

WEEKDAYS = "月火水木金土日"  # date.weekday(): 月=0


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    year = None
    if "--year" in sys.argv:
        year = int(sys.argv[sys.argv.index("--year") + 1])
    if args:
        text = open(args[0], encoding="utf-8").read()
    else:
        text = sys.stdin.read()

    if year is None:
        m = re.search(r"(20\d{2})年", text)
        year = int(m.group(1)) if m else date.today().year

    found = []
    for m in re.finditer(r"(\d{1,2}):(\d{2})", text):
        hh, mm = int(m.group(1)), int(m.group(2))
        if 0 <= hh <= 23 and 0 <= mm <= 59 and mm % 5 != 0:
            found.append(f"時刻 {m.group(0)}：分が5の倍数ではない")
    for m in re.finditer(r"(\d{1,2}):(\d{2}):(\d{2})", text):
        hh, mm, ss = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 0 <= hh <= 23 and 0 <= mm <= 59 and 0 <= ss <= 59 and ss != 0:
            found.append(f"時刻 {m.group(0)}：秒が0ではない")
    for m in re.finditer(r"(\d{1,2})月(\d{1,2})日[（(]([月火水木金土日])[）)]", text):
        mo, d, wd = int(m.group(1)), int(m.group(2)), m.group(3)
        try:
            actual = WEEKDAYS[date(year, mo, d).weekday()]
        except ValueError:
            found.append(f"{mo}月{d}日：存在しない日付")
            continue
        if actual != wd:
            found.append(f"{mo}月{d}日（{wd}）：実際の曜日は（{actual}）")
    for m in re.finditer(r"(20\d{2})-(\d{1,2})-(\d{1,2})[（(]([月火水木金土日])[）)]", text):
        y, mo, d, wd = int(m.group(1)), int(m.group(2)), int(m.group(3)), m.group(4)
        try:
            actual = WEEKDAYS[date(y, mo, d).weekday()]
        except ValueError:
            found.append(f"{y}-{mo}-{d}：存在しない日付")
            continue
        if actual != wd:
            found.append(f"{y}-{mo}-{d}（{wd}）：実際の曜日は（{actual}）")

    print(f"候補: {len(found)} 件")
    for line in found:
        print(f"- {line}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
