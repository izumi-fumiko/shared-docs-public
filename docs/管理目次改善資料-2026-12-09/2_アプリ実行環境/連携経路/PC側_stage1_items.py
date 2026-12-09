import os, json, re, datetime, urllib.parse
vault = r'D:\Obsidian\メイン保管庫'
reg = json.load(open(os.path.join(vault, r'手引き・規約\Muse専用\登録簿.json'), encoding='utf-8'))
items = reg['項目']
now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9)))
gen_at = now.strftime('%Y-%m-%d %H:%M')
UUID = {
 '継之': '【伏せ字:チャットID2】',
 '暦': '【伏せ字:チャットID10】',
 '理之': '【伏せ字:チャットID8】',
 '澪': '【伏せ字:チャットID17】',
 '渡': '【伏せ字:チャットID13】',
 '蔵之': '【伏せ字:チャットID14】',
 '紡': '【伏せ字:チャットID20】',
 '玄音': '【伏せ字:チャットID6】',
 '観之': '【伏せ字:チャットID7】',
 '富之': '【伏せ字:チャットID16】',
 '時彦': '【伏せ字:チャットID19】',
 '創': '【伏せ字:チャットID5】',
 '渉之': '【伏せ字:チャットID15】',
 '潮音': '【伏せ字:チャットID9】',
 '数之': '【伏せ字:チャットID21】',
 '司': '【伏せ字:チャットID11】',
 '典之': '【伏せ字:チャットID3】',
 '点検・棚卸し（定型作業）': '【伏せ字:チャットID12】',
 '確認事項の提示・追跡': '【伏せ字:チャットID18】',
}
OPS = ['進める', '改善を求める', '詳細説明が欲しい', '不要になった']
DECISION_STATES = ('承認待ち', '選択待ち', '質問中')
def split_options(s):
    if not s:
        return []
    parts = re.split(r'(?=[A-Z]：)', s.strip())
    return [p.strip() for p in parts if p.strip()]
def record_url(p):
    if not p or p.startswith('VM:'):
        return ''
    f = p.replace('\\', '/')
    if f.endswith('.md'):
        f = f[:-3]
    return 'obsidian://open?vault=' + urllib.parse.quote('メイン保管庫') + '&file=' + urllib.parse.quote(f)
out = []
for it in items:
    kind = it.get('種別', '')
    state = it.get('状態', '')
    is_decision = (kind == '決裁')
    active = is_decision and state in DECISION_STATES
    out.append({
        'id': it['id'],
        'title': it.get('題名', ''),
        'kind': kind,
        'category': it.get('大分類', ''),
        'subcategory': it.get('中分類', ''),
        'state': state,
        'assignee': it.get('担当', ''),
        'assignee_chat_uuid': UUID.get(it.get('担当', ''), ''),
        'waiting_on': it.get('待ちの相手', ''),
        'deadline': it.get('期限', '') or '',
        'updated': it.get('更新日時', ''),
        'completed_on': it.get('完了日', '') or '',
        'decision_point': it.get('判断点', '') if is_decision else '',
        'summary': it.get('何の作業か', '') or it.get('summary', ''),
        'prerequisites': it.get('前提情報', '') or it.get('prerequisites', ''),
        'history': it.get('経緯', '') or it.get('history', ''),
        'recommendation': it.get('推奨と根拠', '') if is_decision else '',
        'recommended_option': (it.get('推奨の選択肢', '') or it.get('recommended_option', '') or (re.search(r'推奨は([A-Z])', it.get('推奨と根拠', '')).group(1) if is_decision and re.search(r'推奨は([A-Z])', it.get('推奨と根拠', '')) else '')),
        'options': split_options(it.get('選択肢', '')) if (is_decision and it.get('中分類') == '選択') else [],
        'blocked_by': it.get('止めている作業', '') or '',
        'record_path': it.get('記録パス', ''),
        'record_url': '',  # スペース側でrecord_pathから組み立てる（2026-12-08）
        'included_ops': [],
        'excluded_ops': [],
    })
# 文字数上限の確認（2026-12-09、【伏せ字:人名2】の決定：判断点300字、推奨と根拠150字、選択肢1件80字）
LIMITS = {'decision_point': 300, 'recommendation': 150, 'option': 80}
overlimit = []
for o in out:
    if o['kind'] != '決裁':
        continue
    if len(o['decision_point']) > LIMITS['decision_point']:
        overlimit.append({'id': o['id'], 'assignee': o['assignee'], 'field': '判断点', 'len': len(o['decision_point']), 'limit': LIMITS['decision_point']})
    if len(o['recommendation']) > LIMITS['recommendation']:
        overlimit.append({'id': o['id'], 'assignee': o['assignee'], 'field': '推奨と根拠', 'len': len(o['recommendation']), 'limit': LIMITS['recommendation']})
    for opt in o['options']:
        if len(opt) > LIMITS['option']:
            overlimit.append({'id': o['id'], 'assignee': o['assignee'], 'field': '選択肢', 'len': len(opt), 'limit': LIMITS['option'], 'head': opt[:20]})
open(r'C:\Users\【伏せ字:アカウント名1】\stage1_overlimit.json', 'w', encoding='utf-8').write(json.dumps({'generated_at': gen_at, 'overlimit': overlimit}, ensure_ascii=False, indent=1))
data3 = {'generated_at': gen_at, 'items': out}
open(r'C:\Users\【伏せ字:アカウント名1】\stage1_data3.json', 'w', encoding='utf-8').write(json.dumps(data3, ensure_ascii=False, indent=1))
print(json.dumps({'items': len(out), 'decision_active': sum(1 for o in out if o['included_ops']), 'uuid_empty': sum(1 for o in out if not o['assignee_chat_uuid']), 'overlimit': len(overlimit)}, ensure_ascii=False))
