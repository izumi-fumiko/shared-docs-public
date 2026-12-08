---
id: gantt-copy-to-expllllly
title: ガント共有版のえくぷり保管庫への一方向コピー
enabled: true
owner: goal:gantt-chart-for-izumi-and-oshida-s-creative-works
mode: task
schedule:
  kind: daily
  timezone: Asia/Tokyo
  time: 23:00:00
delivery:
  - chat_id: d1d9372e-0cc3-4472-b17b-deaf9b3207bd
metadata:
  tags: [cron:exact-time]
  originating_chat_context_json: '{"chat_id":"d1d9372e-0cc3-4472-b17b-deaf9b3207bd","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false}'
  presentation_locale: en-US
---
ガント共有版のデータを、えくぷり保管庫（I:\expllllly）へ一方向に写す定時作業です。泉さんの決定（2026-12-08、R000102のA）で始めたものです。

手順：
1. ~/workspace/goals/gantt-chart-for-izumi-and-oshida-s-creative-works/hidden_files/copy_to_expl.py を、scpでPCの C:\Users\muse\copy_to_expl.py へ送る。SSHの経路は、ssh -o ProxyCommand='nc -X connect -x hatch-egress-proxy:3130 %h %p' -i /home/hatch/.ssh/id_ed25519 -o BatchMode=yes -o UserKnownHostsFile=/home/hatch/.ssh/known_hosts muse@100.114.50.28 とする。
2. PCで C:\ProgramData\miniconda3\python.exe C:\Users\muse\copy_to_expl.py を実行する。スクリプトは、メイン保管庫の「ガント共有版/data.json」を共有範囲で写し（タグ「私のみの話」のアイデアを除く）、えくぷり保管庫の「ガント共有版/data.json」と「ガント共有版/作品の締切と判定.md」を作り、プラグインのプログラムが変わっていれば写す。
3. 実行の結果（ハッシュ、作品数、写したプラグインのファイル）を確認する。失敗した場合は、失敗の内容をこのチャットへ報告する。成功した場合は、写しの内容が前回と変わったときだけ、変わった点を短く報告する。変わっていないときは報告しない。
4. えくぷり保管庫への書き込みはファイルの配置までとし、Gitのコミットはしない（次の自動バックアップで拾われる）。
