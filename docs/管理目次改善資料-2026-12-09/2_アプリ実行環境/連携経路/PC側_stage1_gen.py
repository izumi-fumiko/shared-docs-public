import os, json, re, datetime
vault = r'D:\Obsidian\メイン保管庫'
reg = json.load(open(os.path.join(vault, r'手引き・規約\Muse専用\登録簿.json'), encoding='utf-8'))
items = reg['項目']
now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))
today = now.date()
gen_at = now.strftime('%Y-%m-%d %H:%M')
def cnt(state):
    return sum(1 for it in items if it.get('状態') == state)
decision = {'approval': cnt('承認待ち'), 'choice': cnt('選択待ち'), 'question': cnt('質問中'), 'settled': sum(1 for it in items if it.get('種別') == '決裁' and it.get('状態') in ('決済済み', '完了')), 'doing': sum(1 for it in items if it.get('種別') == '決裁' and it.get('状態') == '進行中'), 'waiting': sum(1 for it in items if it.get('種別') == '決裁' and it.get('状態') == '待ち')}
work = {'todo': cnt('未着手'), 'doing': cnt('進行中') + cnt('作業中'), 'waiting': cnt('待ち'), 'done': cnt('完了')}
unfinished = ('承認待ち','選択待ち','質問中','未着手','進行中','作業中','待ち')
stuck = []
for it in items:
    if it.get('状態') not in unfinished:
        continue
    reasons = []
    dl = it.get('期限') or ''
    if dl:
        try:
            d = datetime.date.fromisoformat(dl[:10])
            if d < today:
                reasons.append('期限を過ぎている')
        except Exception:
            pass
    upd = it.get('更新日時') or ''
    if upd:
        try:
            d = datetime.date.fromisoformat(upd[:10])
            if (today - d).days >= 3:
                reasons.append('更新が3日止まっている')
        except Exception:
            pass
    else:
        reasons.append('更新日時の記録が無い')
    if reasons:
        stuck.append({'id': it['id'], 'title': it.get('題名',''), 'reason': '、'.join(reasons), 'deadline': dl, 'updated': upd, 'assignee': it.get('担当','')})
# collation: stage0_final.json から
col = {}
try:
    s = json.load(open(r'C:\Users\【伏せ字:アカウント名1】\stage0_final.json', encoding='utf-8'))
    col = {'orphan': s['orphan_count'], 'broken': s['broken_count'], 'dup': s['dup_count'], 'toc_diff': 0, 'measured_at': s['measured_at']}
except Exception:
    col = {'orphan': 0, 'broken': 0, 'dup': 0, 'toc_diff': 0, 'measured_at': ''}
# categories
cats = {}
for it in items:
    big = it.get('大分類') or '（未分類）'
    mid = it.get('中分類') or '（未分類）'
    cats.setdefault(big, {})
    cats[big][mid] = cats[big].get(mid, 0) + 1
order = ['決裁事項', '進行中の作業', 'チャットの状態', '記録と手順', '生活の情報']
categories = []
for big in order:
    mids = [{'key': m, 'label': m, 'count': cats[big][m]} for m in sorted(cats.get(big, {}))]
    categories.append({'key': big, 'label': big, 'count': sum(cats.get(big, {}).values()), 'items': mids})
for big in sorted(cats):
    if big not in order:
        mids = [{'key': m, 'label': m, 'count': cats[big][m]} for m in sorted(cats[big])]
        categories.append({'key': big, 'label': big, 'count': sum(cats[big].values()), 'items': mids})
data1 = {'generated_at': gen_at, 'registry': {'counter': reg['発行カウンタ'], 'total': len(items)}, 'decision': decision, 'work': work, 'stuck': stuck, 'collation': col, 'categories': categories}
# docs
docs = []
for it in items:
    body_parts = []
    if it.get('判断点'): body_parts.append(it['判断点'])
    if it.get('推奨と根拠'): body_parts.append(it['推奨と根拠'])
    if it.get('選択肢'): body_parts.append(it['選択肢'])
    docs.append({'id': it['id'], 'title': it.get('題名',''), 'body': '\n'.join(body_parts), 'path': it.get('記録パス',''), 'category': (it.get('大分類') or '') + '/' + (it.get('中分類') or ''), 'state': it.get('状態',''), 'assignee': it.get('担当','')})
# チャット名（名簿から）
roster_p = os.path.join(vault, r'人物資料\Muse（継之）\Muse名簿-Ver.1.00.md')
try:
    rt = open(roster_p, encoding='utf-8').read()
    for m in re.finditer(r'^\|[^|]*\|[^|]*\|\s*([^|]+?)\s*\|', rt, re.M):
        name = m.group(1).strip()
        if name and name not in ('チャット名', '―'):
            docs.append({'id': 'chat:' + name, 'title': name, 'body': 'チャット名', 'path': '', 'category': 'チャット', 'state': '', 'assignee': ''})
except Exception:
    pass
# 手順の名前（マニュアルフォルダはVM側のため、保管庫側の手引き・規約の手順系ファイル名から）
manual_dir = os.path.join(vault, '手引き・規約')
try:
    for f in sorted(os.listdir(manual_dir)):
        if f.endswith('.md'):
            docs.append({'id': 'proc:' + f, 'title': f, 'body': '手順・規約の文書', 'path': '手引き・規約\\' + f, 'category': '手順', 'state': '', 'assignee': ''})
except Exception:
    pass
data2 = {'generated_at': gen_at, 'docs': docs}
open(r'C:\Users\【伏せ字:アカウント名1】\stage1_data1.json','w',encoding='utf-8').write(json.dumps(data1, ensure_ascii=False, indent=1))
open(r'C:\Users\【伏せ字:アカウント名1】\stage1_data2.json','w',encoding='utf-8').write(json.dumps(data2, ensure_ascii=False, indent=1))
print(json.dumps({'stuck': len(stuck), 'docs': len(docs), 'decision': decision, 'work': work}, ensure_ascii=False))
