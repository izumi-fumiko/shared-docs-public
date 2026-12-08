---
id: gantt-expl-copy-verify-20261208
title: えくぷり写しの共有除外の確認（今夜23時）
enabled: true
owner: goal:gantt-chart-for-izumi-and-oshida-s-creative-works
mode: task
schedule:
  kind: runonce
  timezone: Asia/Tokyo
  at: 2026-12-08T23:05:00
delivery:
  - chat_id: d1d9372e-0cc3-4472-b17b-deaf9b3207bd
metadata:
  tags: [cron:exact-time]
  originating_chat_context_json: '{"chat_id":"d1d9372e-0cc3-4472-b17b-deaf9b3207bd","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false}'
  presentation_locale: en-US
---
今夜23:00:00の定時実行（えくぷり保管庫への一方向コピー cron gantt-copy-to-expllllly と、ガント実測の夜間取り込み cron gantt-measurement-intake）の後、2026-12-08の監査修正の4点を確認する検証です。背景は、ガントの正本をメイン保管庫「ガント共有版/data.json」へ移し、泉さんの決定により「七日間の買い物」（作品id 9）を expllllly への共有対象から外したことです。確認の4点は泉さんの指示で確定しています。

確認すること:
1. 写しの内容：PCへSSHで接続し（接続方法は ~/workspace/goals/gantt-chart-for-izumi-and-oshida-s-creative-works/hidden_files/audit-fix-2026-12-08/ 配下のスクリプトと作業記録に従う）、I:\expllllly\ガント共有版\data.json と「作品の締切と判定.md」を読みます。両方に七日間の買い物が現れていないこと、既存8作品（id 1、3、4、5、6、7、8、10）の見え方が移行前（2026-12-08 03:22の写し）と同じこと、ファイルの更新日時が今夜23:00以降であることを確かめます。あわせて、メイン保管庫「ガント共有版/data.json」に作品id 9が残っていることを確かめます。
2. actor：タスク・スケジュールスペース（slug: tasuku-sukeziyurusupesu）の実測の履歴を読み、今夜の写しの書き込みに actor「時彦（写し）」が入っていることを確かめます。今夜の取り込みで実測の行に変化が無く、書き込み自体が起きていない場合は、検証用の行を1件、actor「時彦（写し）」と現在の版数と idempotencyKey を付けて addmeasurement で入れ、履歴へ actor が入ることを確かめた後、deletemeasurement で外して4行へ戻し、読み直して確かめます。検証用の行は、作品1、担当 oshida、名前「検証用（今夜の確認）」、到達日2026-12-08、暦日数1、書かなかった日数0、根拠「2026-12-08今夜の確認のための検証行」とします。
3. 二重実行防止：同じ idempotencyKey の再送で二重に書かれていないことを、履歴と版数で確かめます。今夜の写しで鍵が使われた場合は、その鍵の再送が二重実行として止まることを確かめます。検証用の行を入れた場合は、同じ鍵でもう一度送り、版数が変わらないことを確かめます。
4. 3か所の一致：メイン保管庫「ガント共有版/data.json」、ガントスペース（slug: gantotiyatoxing-sukeziyuruguan-li-2）、タスク・スケジュールスペースの、作品・工程・実測・報告の件数と、2026-12-08に変更した項目（作品1のメモ、作品2の題名と開始日とメモ、作品9のメモ、工程4と30の完了の扱い）が一致することを、読み直して確かめます。

報告: 確認の結果を、実行日時、検証環境、操作内容、読み直し結果の形で、渡のチャット（chat_id 816714c0-bef4-4cca-a2a5-f69ac2a32ed7）へ送ります。あわせて、このチャット（時彦）へも同じ結果を報告します。4点が確認できたら、その旨を明記します。新たな修正が必要になった場合は、修正の前に既存データのバックアップと影響範囲の確認を先に行い、その結果も報告に含めます。確認の過程で、検証用の行の追加と削除以外はファイルとデータを変更しません。
