---
id: contact-folder-check
title: 連絡フォルダの定時確認と統合
enabled: true
owner: goal:daily-diary-sorting
mode: task
schedule:
  kind: daily
  timezone: Asia/Tokyo
  time: 01:00:00
delivery:
  - chat_id: 【伏せ字:UUID1】
metadata:
  originating_chat_context_json: '{"chat_id":"【伏せ字:UUID1】","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false,"device_id":"【伏せ字:UUID2】"}'
  presentation_locale: ja-JP
---
毎日、日誌の分別の後に行う、連絡フォルダの定期確認と統合です。

手順：
1. まず ~/workspace/連絡フォルダ/運用ルール-メインが統合と整理を担当-5.00.md の最新版を読む。ルールはこのファイルが唯一の置き場所で、この回の実行は開始時点の版で統一し、途中で変わっても切り替えない。
2. ~/workspace/連絡フォルダ/ 全体（直下と、各宛先フォルダ）を見て、前回の確認以降に増えた・変わった連絡を洗い出す。前回確認の記録は ~/workspace/goals/daily-diary-sorting/hidden_files/contact-check-state.md に残し、毎回更新する。
3. 「メイン宛」フォルダの日付ファイルにある未統合の項目を、内容に応じて適切な場所（記録のルールファイル、目標ファイル、日誌、人物ファイルなど）へ統合する。統合した項目には、連絡ファイル側に統合先を明記する。統合先の判断がつかない項目は、勝手に統合せず要判断として残す。
4. 状態ボードも確認し、完了済みの項目が締切確認などに影響する場合は、その旨を報告に含める。
5. 報告はメインチャットへ。統合したもの、泉さんの判断が要るもの、未処理の残件を分けて短く書く。新しい連絡が無ければ、報告は不要。
6. トラブル時（実行の失敗、チャット送信の不調、ファイルの競合や破損、判断のつかない項目の滞留）は、運用ルールファイルの「連絡の定時確認と、トラブル時の手順」の節に従う。原則は、処理を進めず、まず泉さんに報告して確認を取ること。再実行や復元を含め、処理は泉さんの確認後にする。発生した経緯は、その日の日誌に書く。
