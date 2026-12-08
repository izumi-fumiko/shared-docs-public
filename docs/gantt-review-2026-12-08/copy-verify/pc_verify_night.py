import json, base64, sys, hashlib, os
from datetime import datetime, timezone, timedelta
JST=timezone(timedelta(hours=9))
def info(path):
    st=os.stat(path)
    return {"path":path,"mtime_jst":datetime.fromtimestamp(st.st_mtime,JST).isoformat(),"size":st.st_size,"sha256":hashlib.sha256(open(path,"rb").read()).hexdigest()}
DST=r"I:\expllllly\ガント共有版\data.json"
SUM=r"I:\expllllly\ガント共有版\作品の締切と判定.md"
SRC=r"D:\Obsidian\メイン保管庫\ガント共有版\data.json"
dst=json.load(open(DST,encoding="utf-8"))
src=json.load(open(SRC,encoding="utf-8"))
summary=open(SUM,encoding="utf-8").read()
def proj(d):
    return {str(p["id"]):p for p in d.get("projects",[])}
def counts(d):
    return {"projects":len(d.get("projects",[])),"phases":len(d.get("phases",[])),"measurements":len(d.get("measurements",[])),"reports":len(d.get("reports",[])),"ideas":len(d.get("ideas",[]))}
def details(d):
    ps=proj(d)
    ph={str(x["id"]):x for x in d.get("phases",[])}
    return {
      "p1_note": ps.get("1",{}).get("note"),
      "p2": {k:ps.get("2",{}).get(k) for k in ["title","startDate","note","start","beginDate"] if k in ps.get("2",{})},
      "p2_full_keys": sorted(ps.get("2",{}).keys()),
      "p9_note": ps.get("9",{}).get("note") if "9" in ps else None,
      "phase4": ph.get("4"),
      "phase30": ph.get("30"),
    }
result={
 "dst_info":info(DST),"sum_info":info(SUM),"src_info":info(SRC),
 "dst_counts":counts(dst),"src_counts":counts(src),
 "dst_ids":sorted(proj(dst).keys(),key=int),
 "src_ids":sorted(proj(src).keys(),key=int),
 "dst_titles":{k:v.get("title") for k,v in proj(dst).items()},
 "src_titles":{k:v.get("title") for k,v in proj(src).items()},
 "dst_has_nanoka_text": "七日間の買い物" in open(DST,encoding="utf-8").read(),
 "summary_has_nanoka": "七日間の買い物" in summary,
 "summary_text":summary,
 "dst_details":details(dst),
 "src_details":details(src),
 "dst_projects":dst.get("projects"),
 "src_projects":src.get("projects"),
 "dst_phases":dst.get("phases"),
 "src_phases":src.get("phases"),
 "dst_measurements":dst.get("measurements"),
 "src_measurements":src.get("measurements"),
 "dst_reports":dst.get("reports"),
 "src_reports":src.get("reports"),
}
sys.stdout.write(base64.b64encode(json.dumps(result,ensure_ascii=False).encode()).decode())
