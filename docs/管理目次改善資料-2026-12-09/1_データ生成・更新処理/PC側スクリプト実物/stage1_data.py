import os, json, re, datetime
vault = r'D:\Obsidian\メイン保管庫'
reg = json.load(open(os.path.join(vault, r'手引き・規約\Muse専用\登録簿.json'), encoding='utf-8'))
items = reg['項目']
# 決裁事項の内訳：状態別
decision = [it for it in items if it.get('大分類') == '決裁事項']
by_state = {}
for it in decision:
    by_state[it.get('状態','')] = by_state.get(it.get('状態',''), 0) + 1
# 停滞候補：未完了で更新日時が古い順
done_states = ('完了', '決済済み')
open_items = [it for it in items if it.get('状態') not in done_states]
def upd(it):
    return it.get('更新日時') or ''
open_sorted = sorted(open_items, key=upd)
# 検索索引：記録ファイルの本文
index = []
missing_body = []
for it in items:
    entry = {'id': it['id'], '題名': it.get('題名',''), '判断点': it.get('判断点',''), '推奨と根拠': it.get('推奨と根拠',''),
             '担当': it.get('担当',''), '状態': it.get('状態',''), '大分類': it.get('大分類',''), '中分類': it.get('中分類',''),
             '記録パス': it.get('記録パス',''), '本文': ''}
    p = it.get('記録パス') or ''
    if p and not p.startswith('VM:'):
        full = os.path.join(vault, p.replace('/', os.sep))
        if os.path.exists(full):
            entry['本文'] = open(full, encoding='utf-8').read()
        else:
            missing_body.append(it['id'])
    index.append(entry)
out = {
 'generated_at': datetime.datetime.now().isoformat(),
 'decision_total': len(decision),
 'decision_by_state': by_state,
 'open_count': len(open_items),
 'oldest_open': [{'id': it['id'], '題名': it.get('題名',''), '状態': it.get('状態',''), '更新日時': upd(it), '担当': it.get('担当','')} for it in open_sorted[:20]],
 'index_items': len(index),
 'index_with_body': sum(1 for e in index if e['本文']),
 'missing_body': missing_body,
}
open(r'C:\Users\muse\stage1_probe.json','w',encoding='utf-8').write(json.dumps(out, ensure_ascii=False, indent=1))
open(r'C:\Users\muse\stage1_index.json','w',encoding='utf-8').write(json.dumps(index, ensure_ascii=False))
print('ok')
