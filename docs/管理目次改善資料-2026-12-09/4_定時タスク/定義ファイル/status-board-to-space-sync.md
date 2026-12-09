---
id: status-board-to-space-sync
title: 今日の予定と状態の朝の点検
enabled: true
owner: space:tasuku-sukeziyurusupesu
mode: task
schedule:
  kind: daily
  timezone: Asia/Tokyo
  time: 09:00:00
delivery: []
metadata:
  tags: [cron:exact-time]
  originating_chat_context_json: '{"chat_id":"【伏せ字:UUID1】","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false,"device_id":"【伏せ字:UUID7】"}'
  presentation_locale: ja-JP
---
タスク・スケジュールスペースの朝の点検を行うジョブです。今日の予定が入っていること、状態の行が状態ボードと一致していること、読書の表示が読書管理と一致していることを確かめます。入浴と就寝・起床は管理の対象にしない（2026-12-09、泉さんの決定）。状態ボードやスペースに入浴と就寝・起床の行が残っていても、比べる対象にしない。

手順：
1. タスク・スケジュールスペース（slug: tasuku-sukeziyurusupesu）の gethome を実行し、todayEvents（当日JSTの今日の予定）を確認する。当日分が0件の場合、その日の予定がスペースへ入っていない抜けとして、メインチャットへ知らせる。
2. 状態ボード（~/workspace/連絡フォルダ/状態ボード.md）の現在の状態の値を読み、スペースの状態の行の値と比べる。比べる行は、所在、勤務（value、subValue、overtime の構造化された形）、メイン保管庫の状態、専用ブラウザである。ボードの値の文は、末尾の「・残業」を overtime、末尾の括弧の中身を subValue、残りを value として読み分けて比べる。
3. ずれがある行は、ボードの値をスペースへ書いて直す（updatestatusline。勤務の行は value、subValue、overtime を分けて渡す）。直した後は gethome で読み直して一致を確かめ、直した行と両側の値をメインチャットへ報告する。直せなかった場合は、その内容をメインチャットへ報告する。
4. 読書の表示を確かめる。読書管理スペース（du-shu-guan-li）の listitems を読み、ペース計画があり期限が今日以降の作品について、読書管理側が返す todayTargetEpisode と remainingEpisodes を、スペースの「読書の今日の分」の文と比べる。ずれがある場合は、読書同期の直しは読書の今日の分の同期（30分間隔）が担うため、このジョブでは直さず、ずれの内容をメインチャットへ報告する。
5. 失敗した場合は、その内容をメインチャットへ報告する。ずれも失敗も無い回は知らせない。
