---
id: vaultview-export
title: 保管庫閲覧ページの静的書き出し更新
enabled: true
owner: goal:goal-14
mode: task
schedule:
  kind: interval
  timezone: Asia/Tokyo
  at: 2026-12-09T20:33:10
  every: 10m
delivery:
  - chat_id: 【伏せ字:UUID8】
metadata:
  tags: [cron:automatic-interval-anchor]
  originating_chat_context_json: '{"chat_id":"【伏せ字:UUID8】","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false,"device_id":"【伏せ字:UUID7】"}'
  presentation_locale: ja-JP
---
保管庫閲覧ページ（スマホ閲覧用）の静的書き出しを更新する定時作業です。担当は渡です。

1. メインPCへのSSH接続を確認します。接続コマンドは次です。
ssh -o UserKnownHostsFile=/home/hatch/.ssh/known_hosts -o "ProxyCommand=nc -X connect -x 【伏せ字:プロキシ名1】 %h %p" -i /home/hatch/.ssh/id_ed25519 muse@【伏せ字:IPアドレス1】
接続できない場合は、更新を行わず、失敗として記録し、メインチャットへ報告してください。

2. PC側で書き出しを実行します。
C:\Users\muse\envs\twscrape\python.exe C:\Users\muse\vault-view\vault_export.py
結果（C:\Users\muse\vault_export.json）をscpで取得し、files、changed_notes、removed、secsを確認します。実行が失敗した場合は、失敗としてメインチャットへ報告してください。

3. 稼働を確認します。PC側で http://【伏せ字:IPアドレス1】:8787/vaultview/ を取得し、200で「メイン保管庫」が含まれることを確認します。確認できない場合は、失敗としてメインチャットへ報告してください。

4. 報告の扱い：成功した通常の回は、チャットへの報告は出しません。失敗した回だけ、メインチャットへ報告してください。

禁止事項：保管庫のファイルそのものは変更しません。書き出し先（C:\Users\muse\chat-relay\vaultview）以外の場所へ書きません。
