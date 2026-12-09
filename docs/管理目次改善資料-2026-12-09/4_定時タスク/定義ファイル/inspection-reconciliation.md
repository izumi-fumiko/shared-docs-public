---
id: inspection-reconciliation
title: 点検スクリプトの自動発動（定期の照合）
enabled: true
mode: task
schedule:
  kind: interval
  timezone: Asia/Tokyo
  at: 2026-12-07T19:30:00
  every: 30m
delivery:
  - chat_id: 【伏せ字:UUID1】
metadata:
  originating_chat_context_json: '{"chat_id":"【伏せ字:UUID1】","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false}'
  presentation_locale: en-US
---
点検スクリプト5つの自動発動の定時タスクです（2026-12-07、泉さんの指示）。保存時刻と点検記録の時刻を照らし、点検より新しい変更を通します。

手順は次の通りです。

1. python3 ~/workspace/tools/run-inspections.py を実行します。対象は、ルールファイル（AGENTS.md、~/workspace/rules/配下、連絡フォルダの運用ルールファイル、~/workspace/tools/reply-check-patterns.md）へのcheck-rule-text.py、記録ファイルへのcheck-record.py、定時タスクの定義ファイルへのcheck-schedule.py、作業フォルダのファイル一覧の差分へのcheck-paths.pyです。点検の記録は管理目次の運用記録（~/workspace/チャットの作業フォルダ/管理目次スペースの運用/点検の運用記録.md）へ残ります。
2. 未処理の候補が出た場合は、候補ごとに処理します。処理は、直すか、例外として残す理由を書くかです。ルールファイルの文面の直しは、泉さんがいるメインチャットの会話の中で行う決めのため、この定時タスクでは文面を直さず、候補を報告の溜め（~/workspace/チャットの作業フォルダ/メイン/報告の溜め.md）へ判断が要る項目として入れ、候補記録の処理状態を判断待ちとします。判断待ちの候補は、点検作業としては未完了のまま管理しますが、この定時タスクの1回の実行は、走査と記録と報告の溜めへの投入が終われば完了です。判断待ちの候補が残っていること自体は、実行の失敗ではありません。
3. 記録ファイルと定時タスクの定義の候補は、内容を確認し、直せる分は直して再点検し、処理の結果を運用記録へ残します。直す判断が要る分は、報告の溜めへ判断が要る項目として入れます。
4. 未処理の候補が無い場合は、何も出さずに終わります。

check-reply-text.pyは、返信を出す前に書き手が通し、記録を残す形です。この定時タスクの対象には入りません。
