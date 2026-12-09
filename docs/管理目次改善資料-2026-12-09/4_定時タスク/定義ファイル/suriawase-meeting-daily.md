---
id: suriawase-meeting-daily
title: 擦り合わせ会議（毎朝8時）
enabled: false
owner: goal:information-network-meeting-and-organization-information-cleanup
mode: task
schedule:
  kind: daily
  timezone: Asia/Tokyo
  time: 08:00:00
delivery:
  - chat_id: 【伏せ字:UUID1】
metadata:
  tags: [cron:exact-time]
  originating_chat_context_json: '{"chat_id":"【伏せ字:UUID1】","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false,"device_id":"【伏せ字:UUID4】"}'
  presentation_locale: ja-JP
---
擦り合わせ会議を開く定時タスクです。泉さんの指示で、擦り合わせ会議は毎朝8時に開きます（会議室は21時から8時まで使わない決めのため、8時に開く形です）。

手順：
1. 紡（連絡用Discordの管理）のチャットへ、会議の開会を依頼します。会議用フォーラムにスレッド「擦り合わせ会議-YYYY-MM-DD」（その日の日付）を立て、登録ファイルの "broadcast" へ登録してから、呼びかけの投稿を出す形です。
2. 各チャットの投稿の形は、チャット名、区分、話題（待ちの相手付き）、タスク、未報告の仕事です。
3. 集まった投稿は、継之がまとめてメインチャットへ出します。未報告の仕事は報告の溜めへ足し、名簿への反映は暦が行います。
4. 名簿への反映の後、暦は名簿・状態スペースの listroster と、反映した各チャットの getchatdetail で読み直し、集計の内容と一致することを確かめます。一致しない場合は、反映を直してから読み直しを繰り返します。
5. 会議室の状態の値は、会議の開始と終了に伴って会議側が変えます（開始で「使用中」、終了で時間帯の値へ戻す）。

代替手順（Discordの会議スレッドが開けない場合）：
- 会議スレッドを作成できない、または投稿できない場合は、各チャットが自チャットへ会議の投稿（チャット名、区分、話題、タスク、未報告の仕事）を出します。
- 継之が各チャットの投稿を集計し、暦へ渡します。暦は名簿へ反映し、手順4の読み直しで照合します。
- Discordが復旧した後は、紡が会議スレッドを作成し、集まった投稿を投稿して照合し、閉会の投稿を出してスレッドを閉じます。
