import os, json, hashlib, shutil
vault = r'D:\Obsidian\メイン保管庫'
idx_p = os.path.join(vault, r'やるべきこと\00_やるべきこと目次.md')
cur = open(idx_p, 'rb').read()
new = open(r'C:\Users\muse\目次_生成.md', 'rb').read()
out = {'cur_hash': hashlib.sha256(cur).hexdigest(), 'new_hash': hashlib.sha256(new).hexdigest()}
# 現在の目次が取得時点から変わっていないか：生成日時行の確認
out['cur_head'] = cur.decode('utf-8')[:300]
shutil.copyfile(r'C:\Users\muse\目次_生成.md', idx_p)
after = open(idx_p, 'rb').read()
out['after_hash'] = hashlib.sha256(after).hexdigest()
out['match'] = out['after_hash'] == out['new_hash']
# リンク解決の確認：目次内のリンク先の実在
import re
text = after.decode('utf-8')
links = re.findall(r'\[\[([^\]|]+)', text)
missing = []
for lk in links:
    p = os.path.join(vault, lk.replace('/', os.sep) + '.md')
    if not os.path.exists(p):
        missing.append(lk)
out['links'] = len(links)
out['missing_links'] = missing
open(r'C:\Users\muse\stage0_place.json','w',encoding='utf-8').write(json.dumps(out, ensure_ascii=False, indent=1))
print('ok')
