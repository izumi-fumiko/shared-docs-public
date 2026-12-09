#!/usr/bin/env python3
"""管理目次スペース（guan-li-mu-ci）読み直し照合（大分類指定）。

使い方:
  python3 collate.py <大分類> <listitems結果JSONファイル>

listitems結果JSONは artifact.invoke_action の listitems
（category 指定）の返却そのもの、または
{"items": [...]} / {"data": {"items": [...]}} / [...] のいずれでもよい。

照合内容:
  - 件数（スペース側／生成データ側）
  - ID集合の一致
  - 24欄すべての欄ごとの値比較。options / included_ops / excluded_ops は
    配列として要素・順序まで比較する。空文字列と null と欄の欠落は区別する。
  - record_url は生成データ3の値（空）ではなく、record_path から組み立てた値と比べる。
    組み立て: "\\" を "/" に置換、末尾の ".md" を外す、セグメントごとに
    パーセント符号化する（urllib.parse.quote, safe="" 相当。"/" は区切りとして残す）。
    record_path が "VM:" で始まる場合と空の場合は空文字列。
    スペース側の record_url は "obsidian://open?vault=...&file=..." 形式のため、
    組み立て値もその形式にする（server/src/actions.ts の buildRecordUrl と同じ）。
"""
import json
import sys
from urllib.parse import quote

GEN_PATH = "/home/hatch/workspace/チャットの作業フォルダ/管理目次スペースの運用/生成データ3_importitems.json"
FIELDS = [
    "id", "title", "kind", "category", "subcategory", "state", "assignee",
    "assignee_chat_uuid", "waiting_on", "deadline", "updated", "completed_on",
    "decision_point", "summary", "prerequisites", "history", "recommendation",
    "recommended_option", "options", "blocked_by", "record_path", "record_url",
    "included_ops", "excluded_ops",
]
MISSING = object()


def build_url(record_path):
    if not record_path or record_path.startswith("VM:"):
        return ""
    p = record_path.replace("\\", "/")
    if p.endswith(".md"):
        p = p[:-3]
    enc = "/".join(quote(seg, safe="") for seg in p.split("/"))
    return "obsidian://open?vault=" + quote("メイン保管庫", safe="") + "&file=" + enc


def fmt(v):
    if v is MISSING:
        return "<欄なし>"
    return repr(v)


def main():
    category = sys.argv[1]
    space_file = sys.argv[2]
    with open(space_file, encoding="utf-8") as f:
        raw = json.load(f)
    if isinstance(raw, dict):
        data = raw.get("data", raw)
        s_items = data.get("items", []) if isinstance(data, dict) else data
    else:
        s_items = raw

    with open(GEN_PATH, encoding="utf-8") as f:
        gen = json.load(f)
    g_items = [it for it in gen["items"] if it.get("category") == category]

    print("category:", category)
    print("generated_at (gen):", gen.get("generated_at"))
    print("space items:", len(s_items), "gen items:", len(g_items))

    s_by_id = {it["id"]: it for it in s_items}
    g_by_id = {it["id"]: it for it in g_items}
    only_space = sorted(set(s_by_id) - set(g_by_id))
    only_gen = sorted(set(g_by_id) - set(s_by_id))
    print("ids only in space:", only_space)
    print("ids only in gen:", only_gen)
    print("id sets equal:", not only_space and not only_gen)

    mismatches = []
    for iid in sorted(set(s_by_id) & set(g_by_id)):
        s = s_by_id[iid]
        g = g_by_id[iid]
        for field in FIELDS:
            sv = s[field] if field in s else MISSING
            if field == "record_url":
                gv = build_url(g.get("record_path", "") or "")
            else:
                gv = g[field] if field in g else MISSING
            if sv is MISSING or gv is MISSING:
                if sv is not gv:
                    mismatches.append((iid, field, sv, gv))
            elif sv != gv:
                mismatches.append((iid, field, sv, gv))
        for field in sorted(set(s.keys()) - set(FIELDS)):
            mismatches.append((iid, field + " (想定外の欄・スペース側のみ)", s[field], MISSING))
        for field in sorted(set(g.keys()) - set(FIELDS)):
            mismatches.append((iid, field + " (想定外の欄・生成データ側のみ)", MISSING, g[field]))

    print("mismatch count:", len(mismatches))
    for iid, field, sv, gv in mismatches:
        print("---", iid, field)
        print("  space:", fmt(sv))
        print("  gen  :", fmt(gv))
    if not mismatches and not only_space and not only_gen and len(s_items) == len(g_items):
        print(category + "の全項目の全欄が一致")


if __name__ == "__main__":
    main()
