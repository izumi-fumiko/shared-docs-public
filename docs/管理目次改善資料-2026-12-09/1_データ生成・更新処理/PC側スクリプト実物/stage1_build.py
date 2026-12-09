import os, json, re, datetime
vault = r'D:\Obsidian\メイン保管庫'
reg = json.load(open(os.path.join(vault, r'手引き・規約\Muse専用\登録簿.json'), encoding='utf-8'))
items = reg['項目']
now = datetime.datetime.now()
today = now.date()
done_states = ('完了', '決済済み')
# 生成データ1
decision_states = ('承認待ち', '選択待ち', '質問中', '決済済み')
decision = {s: sum(1 for it in items if it.get('大分類') == '決裁事項' and it.get('状態') == s) for s in decision_states}
work = {s: sum(1 for it in items if it.get('状態') == s) for s in ('未着手', '進行中', '待ち', '完了')}
stuck = []
for it in items:
    if it.get('状態') in done_states:
        continue
    reason = None
    dl = it.get('期限') or ''
    if dl:
        try:
            d = datetime.date.fromisoformat(dl[:10])
            if d < today:
                reason = '期限超過'
        except ValueError:
            pass
    if reason is None:
        upd = it.get('更新日時') or it.get('作成日時') or ''
        if upd:
            try:
                d = datetime.date.fromisoformat(upd[:10])
                if (today - d).days >= 3:
                    reason = '停滞'
            except ValueError:
                pass
        else:
            reason = '停滞'
    if reason:
        stuck.append({'id': it['id'], '題名': it.get('題名',''), '理由': reason, '期限': dl, '更新日時': it.get('更新日時',''), '担当': it.get('担当','')})
cats = {}
for big in ('決裁事項', '進行中の作業', 'チャットの状態', '記録と手順', '生活の情報'):
    sub = {}
    for it in items:
        if it.get('大分類') == big:
            sub[it.get('中分類','')] = sub.get(it.get('中分類',''), 0) + 1
    cats[big] = {'件数': sum(sub.values()), '中分類': sub}
scan = json.load(open(r'C:\Users\muse\stage0_final.json', encoding='utf-8'))
data1 = {
 'generated_at': now.isoformat(),
 'registry': {'発行カウンタ': reg['発行カウンタ'], '項目数': len(items)},
 'decision': decision,
 'work': work,
 'stuck': stuck,
 'collation': {'孤立': scan['orphan_count'], 'リンク切れ': scan['broken_count'], 'IDの重複と再利用': scan['dup_count'], '目次のずれ': 0, '測定日時': scan['measured_at']},
 'categories': cats,
}
open(r'C:\Users\muse\stage1_data1.json','w',encoding='utf-8').write(json.dumps(data1, ensure_ascii=False, indent=1))
# 生成データ2
docs = []
for it in items:
    p = it.get('記録パス') or ''
    if not p.startswith('やるべきこと/'):
        continue
    body = ''
    full = os.path.join(vault, p.replace('/', os.sep))
    if os.path.exists(full):
        t = open(full, encoding='utf-8').read()
        if t.startswith('---'):
            end = t.find('\n---', 3)
            if end > 0:
                t = t[end+4:]
        body = t.strip()
    extra = '\n'.join(x for x in (it.get('題名',''), it.get('判断点',''), it.get('推奨と根拠','')) if x)
    docs.append({'id': it['id'], '題名': it.get('題名',''), '本文': (extra + '\n' + body).strip(), '記録パス': p, '大分類': it.get('大分類',''), '状態': it.get('状態',''), '担当': it.get('担当','')})
# チャット名17
chats = ['継之（メインチャット）','澪（情報の一時置き場）','渡（自宅PCを繋ぐ検討_2）','暦（スケジュール調整）','時彦（ガント共有版の相談）','蔵之（Git運用の相談）','紡（連絡用Discordの管理）','玄音（オカルト・宗教の話）','観之（人物の分析）','富之（金銭の管理）','理之（勉強）','創（創作）','渉之（Xの英語リプライ翻訳・返信案）','潮音（金子さんの投稿取得）','数之（実測値の分析）','司（蔵書管理）','典之（管理目次スペースの運用）','点検・棚卸し（定型作業）','確認事項の提示・追跡']
for c in chats:
    docs.append({'id': 'chat:' + c, '題名': c, '本文': c, '記録パス': '', '大分類': 'チャットの状態', '状態': '', '担当': ''})
# 手順ファイルの題名
base = os.path.join(vault, '手引き・規約')
for root, dirs, fs in os.walk(base):
    for f in fs:
        if f.endswith('.md') and '手順' in f:
            docs.append({'id': 'procedure:' + f, '題名': f[:-3], '本文': f[:-3], '記録パス': os.path.relpath(os.path.join(root, f), vault), '大分類': '記録と手順', '状態': '', '担当': ''})
data2 = {'generated_at': now.isoformat(), 'docs': docs}
open(r'C:\Users\muse\stage1_data2.json','w',encoding='utf-8').write(json.dumps(data2, ensure_ascii=False))
summary = {'decision': decision, 'work': work, 'stuck_count': len(stuck), 'stuck_reasons': {'期限超過': sum(1 for s in stuck if s['理由']=='期限超過'), '停滞': sum(1 for s in stuck if s['理由']=='停滞')}, 'docs': len(docs), 'docs_items': sum(1 for d in docs if d['id'].startswith('R'))}
open(r'C:\Users\muse\stage1_summary.json','w',encoding='utf-8').write(json.dumps(summary, ensure_ascii=False, indent=1))
print('ok')
