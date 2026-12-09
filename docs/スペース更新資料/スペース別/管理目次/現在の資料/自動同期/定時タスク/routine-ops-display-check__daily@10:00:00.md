---
id: routine-ops-display-check
title: 定型の運用の表示の照合
enabled: true
owner: space:tasuku-sukeziyurusupesu
mode: task
schedule:
  kind: daily
  timezone: Asia/Tokyo
  time: 10:00:00
delivery:
  - chat_id: 48b41770-1d85-4e05-9cfd-a9067d6cb49b
metadata:
  tags: [cron:exact-time]
  originating_chat_context_json: '{"chat_id":"48b41770-1d85-4e05-9cfd-a9067d6cb49b","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false}'
  presentation_locale: en-US
---
定型の運用の表示の決め（泉さんの決定、2026-12-08）の照合を行います。暦の担当の運用は、問題が起きていない条件を全部満たしたときだけ泉さんのタスクの一覧（タスク・スケジュールスペースのタスクタブ）に表示せず、1つでも満たさない場合は満たさなかった条件と一緒に表示します。条件の指定は、暦の作業フォルダ（~/workspace/チャットの作業フォルダ/スケジュール調整/）の「定型の運用の表示の決め-1.00.md」にあります。まずこの文書を読み直してください。

手順:
1. 文書の運用ごとに、実行の記録（cron.runs）、照合の対象（スペースの gethome、状態ボード、デスクトップ側ファイル、前回同期の記録、ハビティカとGoogleタスクの現在の一覧、登録簿、名簿の3か所（メイン保管庫のMuse名簿ファイル、名簿スペースの listroster の返り））、未処理の候補を確かめます。登録簿とMuse名簿ファイルはSSHで読みます（muse@[接続先アドレスのため伏せ字]、ProxyCommand nc -X connect -x hatch-egress-proxy:3130 %h %p、鍵 /home/hatch/.ssh/id_ed25519）。
2. 条件を全部満たす運用は、スペースのカテゴリ「定型の運用」のタスクがあれば消します（非表示）。
3. 条件を満たさない運用は、カテゴリ「定型の運用」のタスクを1件置き、概要に満たさなかった条件を具体的に書きます。既にある場合は概要を今の状態へ直します。
4. 表示を直したら、gethome でタスクタブの表示を読み直して確かめます。
4の補足. 名簿の古い項目（最終更新が24時間を超えた作業中の項目と、3日を超えた項目）があれば、チャット名と話題と最終更新の一覧を、その日のメインチャットへの連絡（~/workspace/連絡フォルダ/メイン宛の連絡-YYYY-MM-DD.md）へ出します。古さそのものは表示の条件には入れません。
5. 報告は暦の報告置き場（Discordスレッド [DiscordのIDのため伏せ字]）へ出します。泉さんの判断や操作が要る失敗が出たときだけ、泉さんのチャットへ出します。

照合の対象が取れないときは、その運用の条件は満たさないものとして表示し、取れなかった分を概要に書きます。
