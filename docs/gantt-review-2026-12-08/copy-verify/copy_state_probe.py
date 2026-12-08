import os, json, base64, sys, hashlib
DST_DIR = r"I:\expllllly\ガント共有版"
def sha(p):
    return hashlib.sha256(open(p, "rb").read()).hexdigest() if os.path.exists(p) else None
def sha_summary_norm(p):
    if not os.path.exists(p):
        return None
    lines = open(p, encoding="utf-8").read().splitlines()
    lines = [l for l in lines if not l.startswith("更新日時:")]
    return hashlib.sha256("\n".join(lines).encode("utf-8")).hexdigest()
plugin_dir = os.path.join(DST_DIR, "gantt-shared-prototype")
plugin = {}
if os.path.isdir(plugin_dir):
    for name in sorted(os.listdir(plugin_dir)):
        fp = os.path.join(plugin_dir, name)
        if os.path.isfile(fp):
            plugin[name] = sha(fp)
projects = None
titles = None
dp = os.path.join(DST_DIR, "data.json")
if os.path.exists(dp):
    d = json.load(open(dp, encoding="utf-8"))
    projects = len(d.get("projects") or [])
    titles = [p.get("title") for p in (d.get("projects") or [])]
result = {
    "data_sha256": sha(dp),
    "summary_sha256": sha(os.path.join(DST_DIR, "作品の締切と判定.md")),
    "summary_norm_sha256": sha_summary_norm(os.path.join(DST_DIR, "作品の締切と判定.md")),
    "plugin": plugin,
    "projects": projects,
    "titles": titles,
}
sys.stdout.write(base64.b64encode(json.dumps(result, ensure_ascii=False).encode()).decode())
