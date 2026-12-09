---
id: task-space-external-sync
title: タスクスペースとハビティカ・Googleタスクの自動同期
enabled: true
owner: space:tasuku-sukeziyurusupesu
mode: task
schedule:
  kind: interval
  timezone: Asia/Tokyo
  at: 2026-12-06T14:00:00
  every: 1h
delivery:
  - chat_id: b1e957f1-b138-4d05-9c4b-6f27026eb991
metadata:
  originating_chat_context_json: '{"chat_id":"48b41770-1d85-4e05-9cfd-a9067d6cb49b","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false}'
  presentation_locale: en-US
---
タスク・スケジュールスペース（slug: tasuku-sukeziyurusupesu）のタスクと、ハビティカのTODO、Googleタスクを自動で同期するジョブです。対応付けは出所ID（sourceRef）で行います。ハビティカの分は「habitica:{ID}」、Googleタスクの分は「gtasks:{ID}」の形です。

手順:
1. ハビティカの未完了TODOを取得する: python3 ~/workspace/custom-connectors/custom.habitica/bin/habitica.py tasks の出力から type=todo かつ completed=false の id、text、date を取る。あわせて日課（type=daily）の id、text、isDue、history（完了日時）も取る。
2. Googleタスク「マイタスク」（リストID: [タスクリストIDのため伏せ字]）の未完了タスクを取得する: /opt/hatch/bin/hatch_gws_cli tasks tasks list --params '{"tasklist":"[タスクリストIDのため伏せ字]","showCompleted":false}' から id、title、due を取る。
3. スペースの現在のタスクを gethome で取得する（タスクの sourceRef、deadline を含む）。
4. 突合と反映（スペース側への書き込みは addtask / updatetask / deletetask を使う）:
   - 出所IDで対応するタスクがある場合：出所側の題名が変わっていたら、スペース側の題名だけを直し、概要、詳細点、intro、四つの軸、カテゴリ、グループはそのまま保つ。出所側の期限が変わっていたら、スペース側の deadline と概要の締切の日付を直す。
   - 出所IDで対応するタスクが無く、同名でカテゴリがハビティカまたはGoogleタスクのタスクがある場合（出所IDの移行前分）：そのタスクへ sourceRef を付けて対応付ける（updatetask）。題名と期限は上の規則で合わせる。
   - 出所側に同名の未完了項目が複数あり、スペース側に同名でカテゴリが同じタスクが1件だけある場合は、その1件を束ねた対応として扱う。sourceRef は付けず、同名項目ごとの追加はしない。期限は同名項目の最も早い期限に合わせる。束ねた対応の間はそのタスクを削除しない。同名項目が1件以下になった回に、通常の対応付けへ戻す。
   - 対応するタスクが無く、下の「既に対応あり」にも当たらない場合：groupName=progress、category=ハビティカ（Googleタスクの分は Googleタスク）、sourceRef に出所ID、deadline に出所側の期限（あれば）、summary に出所と締切があればその日付を書いて addtask する。
   - sourceRef を持つスペース側タスクで、出所側に未完了として存在しなくなった（完了した、または消えた）ものは deletetask で消す。出所側のデータ取得に失敗した回は、その出所の分について削除は行わない。
   - category が上記以外のタスク（従来分）には一切触らない。ハビティカ側とGoogleタスク側へは書き込まない（読み取りだけ）。ただし手順6の済み印の反映と、手順5の目印の個数の直しだけは例外とする。
5. 既に対応あり（追加しない）: ハビティカ「占いスペースの作成」はスペースの「占いの記録の設計（未決定4点）」に、「保管庫の整理（構成案の決定の続き）」は「保管庫の整理の残り」に、「タスク管理ツールの実装」は「生活・作業管理ツールの次のアップデートの先決め点」に、「Muse側の細かい作業（残り◯件）」（個数は変わる。題名がこの形の分）はスペースのカテゴリ「Muse側の細かい作業」の目印に、「芋づる調査の試す話題を決める」は「芋づる調査の試す話題」に、それぞれ対応している。ハビティカ「Gitルール見直し案の取りまとめ」はスペースの同名のタスク（カテゴリ「Muse側の細かい作業」）に対応しているため、ハビティカ側の分として追加しない。これらの対応するスペース側タスクへは sourceRef を付けない。目印の個数は、スペースのカテゴリ「Muse側の細かい作業」の現在のタスクの個数と比べ、食い違っていたらハビティカの目印の題名の個数を現在の個数へ直す（habitica.py update --task {目印のID} --text）。直した後は読み直して確かめる。
6. ハビティカの日課と今日の予定の済み印の反映:
   - gethome の今日の予定のうち、habiticaId が空で、題名がハビティカの日課の text と完全に一致する予定へ、habiticaId を付ける（updatedayevent）。
   - habiticaId を持つ今日の予定について、ハビティカの日課の history に今日（JST）の完了があれば、予定の開始時刻にかかわらず予定の済み印を付ける（setdayeventdone）。日課の完了は、その作業が済んだ事実として扱います。予定が済みになっていて、日課が今日 isDue で、日課の今日の完了が無ければ、日課へ完了を記録する（habitica.py score --task {id} --direction up）。isDue でない日課へは記録しない。済み印を外す方向の反映は行わない。
   - ハビティカの取得に失敗した回は、この反映を行わない。
7. 書き込みの後は gethome で読み直し、追加・更新・削除した分が反映されていることを確かめる。
8. 報告: 追加・更新・削除があった回は、件数と項目名を報告の溜め（~/workspace/チャットの作業フォルダ/メイン/報告の溜め.md の「溜まっている報告」の節）へ入れる。メインチャットへは出さない。進捗のまとめはDiscordのスレッド「継之の報告置き場」へ出る形である（2026-12-07、泉さんの指示）。変化が無い回は報告しない。取得や書き込みに失敗した回は、その旨をメインチャットへ報告する。
