---
id: uncollected-sweep-1500
title: 未回収リストの定時確認（15時）
enabled: true
mode: task
schedule:
  kind: daily
  timezone: Asia/Tokyo
  time: 15:00:00
delivery:
  - chat_id: 【伏せ字:UUID1】
metadata:
  tags: [cron:exact-time]
  originating_chat_context_json: '{"chat_id":"【伏せ字:UUID1】","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false,"device_id":"【伏せ字:UUID4】"}'
  presentation_locale: ja-JP
---
チャット運用システムの未回収リストの定時確認です。

手順：
1. ~/workspace/チャットの作業フォルダ/メイン/仕組みの文書/チャット運用システム/システムの仕組み.md の「回収の運用」の節と、~/workspace/チャットの作業フォルダ/メイン/仕組みの文書/チャット運用システム/未回収リスト.md を読む。
2. 未回収の項目が無ければ、報告せずに終了する。
3. 未回収の項目ごとに、対象のチャットの直近のターンを読み、あわせて連絡フォルダのメイン宛のその日のファイル（~/workspace/連絡フォルダ/メイン宛/、当日の日付のファイル）を読む。
4. 返事が届いていた項目は、未回収リスト.md で回収済みへ移し、届いた形（メインチャットへ直接、または連絡フォルダのメイン宛ファイル）と時刻を書く。
5. 読んでも返事が無い項目は、その場で対象のチャットへ催促を送る。催促の内容は、どの通達・連絡への返事がまだ届いていないか、返事はメインチャットへ直接送ること、の2点。
6. 報告はメインチャットへ。回収できた項目と、催促を送った項目だけを短く書く。変化が無ければ報告は不要。
7. ルールファイル（~/AGENTS.md、~/workspace/rules/ 配下、連絡フォルダの運用ルールファイル）は編集しない。
