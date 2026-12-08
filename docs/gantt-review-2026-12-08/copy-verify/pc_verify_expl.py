import json, base64, sys, hashlib

DST = r"I:\expllllly\ガント共有版\data.json"
SUM = r"I:\expllllly\ガント共有版\作品の締切と判定.md"

d = json.load(open(DST, encoding="utf-8"))
summary = open(SUM, encoding="utf-8").read()
result = {
    "project_ids": sorted([str(p["id"]) for p in d["projects"]], key=int),
    "project_titles": [p["title"] for p in d["projects"]],
    "measurements": len(d["measurements"]),
    "reports": len(d["reports"]),
    "summary_has_nanoka": "七日間の買い物" in summary,
    "summary_sha256": hashlib.sha256(open(SUM, "rb").read()).hexdigest(),
    "summary_text": summary,
}
sys.stdout.write(base64.b64encode(json.dumps(result, ensure_ascii=False).encode()).decode())
