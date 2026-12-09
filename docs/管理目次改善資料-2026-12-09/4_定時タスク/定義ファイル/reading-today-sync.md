---
id: reading-today-sync
title: 読書の今日の分の同期
enabled: true
owner: space:tasuku-sukeziyurusupesu
mode: task
schedule:
  kind: interval
  timezone: Asia/Tokyo
  at: 2026-12-08T16:45:00
  every: 30m
delivery: []
metadata:
  tags: [cron:exact-time]
  originating_chat_context_json: '{"chat_id":"【伏せ字:UUID1】","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false}'
  presentation_locale: en-US
---
読書の表示同期です。読書管理スペース（du-shu-guan-li）が計算の正本であり、タスク・スケジュールスペース（tasuku-sukeziyurusupesu）は計算結果を表示します。手順の正本は ~/workspace/チャットの作業フォルダ/メイン/Space横断監査/修正作業/読書同期の手順-2026-12-08.md です。

手順：
1. 読書管理スペースの listitems を実行します。応答の schemaVersion が 2 でない場合、または各作品に todayTargetEpisode と remainingEpisodes が無い場合は、書き込まずに止め、メインチャットへその旨を報告して終了します。
2. 「読書の今日の分」を写します。対象は todayTargetEpisode が null でない作品です。タスク・スケジュールスペースの setReadingToday へ、作品ごとに {title, text} を渡します。text は「今日は{todayTargetEpisode}話まで（残り{remainingEpisodes}話）」とします。対象が無い場合は空の配列を渡します。書き込みには expectedVersion（gethome の versions.readingToday）と actor "agent:reading-today-sync" を付けます。版数が競合した場合は gethome を読み直して1回だけ再実行します。
3. 趣味タブを写します。全登録作品を対象とし、次の規則で setReadingProgress の entries を組み立てます。並びは、期限のある作品、無料分の作品、読了した作品の順です。書き込みには expectedVersion（gethome の versions.readingProgress）と actor "agent:reading-today-sync" を付けます。
   - todayTargetEpisode が null でない作品は groupName を deadline とします。currentChapter は readEpisode、goalChapter は paceTargetEpisode、progressText は「{readEpisode}話まで読了（残り{remainingEpisodes}話）」、todayGoalText は「今日は{todayTargetEpisode}話まで」、deadlineText は最新のペース計画の deadline から「{年}年{月}月{日}日まで」、paceText は「今日の目安{todayTargetEpisode}話まであと{todayTargetEpisode−readEpisode}話」、note は作品の解放予定から分かる無料公開の範囲を書きます。
   - 期限の確定しない無料分の作品（manualFreeEpisode が readEpisode より大きく、todayTargetEpisode が null）は groupName を free とします。currentChapter は readEpisode、goalChapter は manualFreeEpisode、progressText は readEpisode が 0 のとき「進み具合は未記録」、それ以外は「{readEpisode}話まで読了」、note は作品のメモ（note）をそのまま使います。
   - 読了した作品（readEpisode が manualFreeEpisode 以上で、todayTargetEpisode が null）は groupName を finished とします。currentChapter と goalChapter は readEpisode、progressText は「読了済み（{readEpisode}/{readEpisode}話）」、note は作品のメモ（note）をそのまま使います。
   - updatedAt は現在の日本時間（Asia/Tokyo）を ISO 8601 で書きます。
4. おすすめの読書の分を写します。タスク・スケジュールスペースの gethome で recommendations と versions.recommendations を読み、title が「遊☆戯☆王を読むこと」の項目があれば、その項目の body だけを遊戯王の正本の値で組み立て直し、recommendations 全体を setrecommendations で書き戻します。body は「王の記憶編が無料公開中です。{readEpisode}話まで読了で、残り{remainingEpisodes}話です。{deadlineの月}月{deadlineの日}日23:59まで、1日{dailyGoalLogの今日の値}話ほどのペースです。今日（{今日の月}月{今日の日}日）の分は{todayTargetEpisode}話までが目安で、あと{todayTargetEpisode−readEpisode}話です。」とします。他の項目と他のおすすめ項目は読み取った値をそのまま戻します。書き込みには expectedVersion（versions.recommendations）と actor "agent:reading-today-sync" を付けます。版数が競合した場合は gethome を読み直して1回だけ再実行します。遊戯王の todayTargetEpisode が null の場合はこの手順を行いません。
5. 読み直して照合します。gethome と getstate を実行し、readingToday の文面、趣味タブの各作品の currentChapter と goalChapter と paceText、おすすめの body が、手順2〜4で写した値と一致することを確認します。一致しない場合は手順2〜4を1回だけ再実行し、再び読み直します。それでも一致しない場合は、メインチャットへ不一致の内容を報告します。
6. 報告は、失敗、不一致、schemaVersion の停止のときだけメインチャットへ出します。正常に終わった場合は報告しません。
