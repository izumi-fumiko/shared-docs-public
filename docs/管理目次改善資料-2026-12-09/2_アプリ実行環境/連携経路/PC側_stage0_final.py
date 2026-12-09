import os, json, re, datetime
from collections import Counter
vault = r'D:\Obsidian\メイン保管庫'
reg = json.load(open(os.path.join(vault, r'手引き・規約\Muse専用\登録簿.json'), encoding='utf-8'))
items = reg['項目']
reg_ids = {it['id'] for it in items}
# 孤立と重複
id_to_files = {}
fm_re = re.compile(r'^登録ID:\s*(.+)$', re.M)
list_re = re.compile(r'R\d{6}')
scanned = 0
for root, dirs, fs in os.walk(vault):
    if '.git' in root.split(os.sep):
        continue
    for f in fs:
        if not f.endswith('.md'):
            continue
        p = os.path.join(root, f)
        try:
            text = open(p, encoding='utf-8').read(2000)
        except Exception:
            continue
        scanned += 1
        if not text.startswith('---'):
            continue
        end = text.find('\n---', 3)
        if end < 0:
            continue
        fm = text[:end]
        m = fm_re.search(fm)
        if m:
            ids = list_re.findall(m.group(1)) or list_re.findall(fm)
            for i in ids:
                id_to_files.setdefault(i, []).append(os.path.relpath(p, vault))
orphans = {i: fs for i, fs in id_to_files.items() if i not in reg_ids}
# IDの重複の数え方（2026-12-08、継之の判定）：登録簿の記録パスが指すファイル同士の重複を数える。
# 前身の文書として付けたファイル（本文に「前身の文書としての付け方」の節がある分）は重複として数えない。
rec_path = {}
for it in items:
    rp = it.get('記録パス', '')
    if rp and not rp.startswith('VM:'):
        rec_path[it['id']] = os.path.normpath(rp)
all_id_files = {}
for root, dirs, fs in os.walk(vault):
    if '.git' in root.split(os.sep):
        continue
    for f in fs:
        if not f.endswith('.md'):
            continue
        p = os.path.join(root, f)
        try:
            text = open(p, encoding='utf-8-sig').read()
        except Exception:
            continue
        m = fm_re.search(text)
        if not m:
            continue
        ids = list_re.findall(m.group(1))
        if not ids:
            continue
        rel = os.path.relpath(p, vault)
        is_pred = '前身の文書としての付け方' in text
        for i in ids:
            if is_pred and os.path.normpath(rel) != rec_path.get(i):
                continue
            all_id_files.setdefault(i, []).append(rel)
dups = {i: fs for i, fs in all_id_files.items() if len(fs) > 1}
# リンク切れ（保管庫相対と絶対パス。VM:は別途VM側で確認済みとして分ける）
broken = []
vm_paths = []
for it in items:
    rp = it.get('記録パス', '')
    if not rp:
        continue
    if rp.startswith('VM:'):
        vm_paths.append({'id': it['id'], 'path': rp})
        continue
    p = rp if os.path.isabs(rp) else os.path.join(vault, rp)
    if not os.path.exists(p):
        broken.append({'id': it['id'], 'path': rp})
# IDの欠番（削除分）
nums = sorted(int(i[1:]) for i in reg_ids)
gaps = [f'R{n:06d}' for n in range(1, reg['発行カウンタ'] + 1) if n not in nums]
# 重さの内訳
idx_p = os.path.join(vault, r'やるべきこと\00_やるべきこと目次.md')
idx_text = open(idx_p, encoding='utf-8').read()
out = {
 'measured_at': datetime.datetime.now().isoformat(),
 'scanned_md': scanned,
 'id_kinds': len(id_to_files),
 'orphan_count': len(orphans), 'orphans': orphans,
 'dup_count': len(dups), 'dups': dups,
 'broken_count': len(broken), 'broken': broken,
 'vm_paths': vm_paths,
 'gaps': gaps,
 'counter': reg['発行カウンタ'],
 'item_count': len(items),
 'by_state': dict(Counter(it.get('状態','') for it in items)),
 'by_major': dict(Counter(it.get('大分類','') for it in items)),
 'by_owner': dict(Counter(it.get('担当','') for it in items)),
 'reg_size': os.path.getsize(os.path.join(vault, r'手引き・規約\Muse専用\登録簿.json')),
 'index_size': os.path.getsize(idx_p),
 'index_lines': idx_text.count('\n'),
 'index_listed': idx_text.count('- [['),
 'completed_filled': sum(1 for it in items if it.get('完了日')),
 'completed_empty': sum(1 for it in items if not it.get('完了日')),
 'measure_log': open(r'C:\Users\【伏せ字:アカウント名1】\oldvault_measure2.log', encoding='utf-8').read() if os.path.exists(r'C:\Users\【伏せ字:アカウント名1】\oldvault_measure2.log') else '',
}
open(r'C:\Users\【伏せ字:アカウント名1】\stage0_final.json','w',encoding='utf-8').write(json.dumps(out, ensure_ascii=False, indent=1))
print('ok')
