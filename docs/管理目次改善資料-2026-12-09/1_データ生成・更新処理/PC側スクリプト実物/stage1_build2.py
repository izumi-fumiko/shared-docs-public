import os, json, datetime
vault = r'D:\Obsidian\メイン保管庫'
reg = json.load(open(os.path.join(vault, r'手引き・規約\Muse専用\登録簿.json'), encoding='utf-8'))
items = reg['項目']
now = datetime.datetime.now()
docs = []
for it in items:
    p = (it.get('記録パス') or '').replace('\\', '/')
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
chats = ['継之（メインチャット）','澪（情報の一時置き場）','渡（自宅PCを繋ぐ検討_2）','暦（スケジュール調整）','時彦（ガント共有版の相談）','蔵之（Git運用の相談）','紡（連絡用Discordの管理）','玄音（オカルト・宗教の話）','観之（人物の分析）','富之（金銭の管理）','理之（勉強）','創（創作）','渉之（Xの英語リプライ翻訳・返信案）','潮音（金子さんの投稿取得）','数之（実測値の分析）','司（蔵書管理）','典之（管理目次スペースの運用）','点検・棚卸し（定型作業）','確認事項の提示・追跡']
for c in chats:
    docs.append({'id': 'chat:' + c, '題名': c, '本文': c, '記録パス': '', '大分類': 'チャットの状態', '状態': '', '担当': ''})
base = os.path.join(vault, '手引き・規約')
proc = 0
for root, dirs, fs in os.walk(base):
    for f in fs:
        if f.endswith('.md') and '手順' in f:
            proc += 1
            docs.append({'id': 'procedure:' + f, '題名': f[:-3], '本文': f[:-3], '記録パス': os.path.relpath(os.path.join(root, f), vault), '大分類': '記録と手順', '状態': '', '担当': ''})
data2 = {'generated_at': now.isoformat(), 'docs': docs}
open(r'C:\Users\muse\stage1_data2.json','w',encoding='utf-8').write(json.dumps(data2, ensure_ascii=False))
summary = {'docs': len(docs), 'docs_items': sum(1 for d in docs if d['id'].startswith('R')), 'docs_chats': len(chats), 'docs_procedures': proc, 'with_body': sum(1 for d in docs if d['id'].startswith('R') and len(d['本文']) > 50)}
open(r'C:\Users\muse\stage1_summary2.json','w',encoding='utf-8').write(json.dumps(summary, ensure_ascii=False, indent=1))
print('ok')
