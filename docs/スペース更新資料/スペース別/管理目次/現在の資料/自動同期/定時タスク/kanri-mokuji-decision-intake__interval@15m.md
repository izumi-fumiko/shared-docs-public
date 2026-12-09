---
id: kanri-mokuji-decision-intake
title: 管理目次 決裁の記録の取り込み
enabled: true
owner: space:guan-li-mu-ci
mode: task
schedule:
  kind: interval
  timezone: Asia/Tokyo
  at: 2026-12-08T17:30:00
  every: 15m
delivery:
  - chat_id: b1e957f1-b138-4d05-9c4b-6f27026eb991
metadata:
  originating_chat_context_json: '{"chat_id":"404dafff-fac0-43bb-8316-e7008fa7a4ad","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false}'
  presentation_locale: en-US
---
管理目次スペース（slug: guan-li-mu-ci）の決裁の記録の取り込みを行う。

手順：
1. artifact.invoke_action で guan-li-mu-ci の listdecisions を実行し、未反映（reflectedがfalse）の決裁の記録の一覧を取得する。未反映が0件なら、何も報告せずに終了する。
2. 取り込み記録ファイル ~/workspace/チャットの作業フォルダ/管理目次スペースの運用/決裁取り込み記録.json を読む（無ければ空として扱う）。記録の形は、決裁の記録のIDをキーに、伝達日時、伝達先、再伝達回数を持つ。
3. 未反映の各記録について、artifact.invoke_action で guan-li-mu-ci の listitems を実行し、registry_id で項目を引き、担当（assignee）と担当チャットのUUID（assignee_chat_uuid）を確認する。
4. 伝達の判定：
   - 取り込み記録に伝達の記録が無い記録は、担当チャットへ伝達する。
   - 伝達済みで、伝達から2時間以上経っても未反映のままの記録は、再伝達する（取り込みに失敗した記録の再試行）。再伝達回数を数える。
   - 伝達済みで2時間未満の記録は、伝達しない。
5. 伝達は chat.send_message で担当チャットへ送る。文面には、決裁の記録のID、登録ID、項目の題名、操作（進める／改善を求める／詳細説明が欲しい／不要になった）、理由、選んだ案、記録日時を含める。あわせて、登録簿への反映の形を書く。登録簿の項目のキーは「id」である。進めるは決済済みへ移し実施の指示を出す。改善を求めるは選択待ちまたは質問中へ戻し理由を記録へ残す。詳細説明が欲しいは質問中へ移し、登録IDから記録を開いてその項目の文脈で話し始める。不要になったは決済済みへ移し理由を判断点へ書く。反映の順序は、登録簿へ反映し、登録簿を読み直して状態が変わったことを確認してから、artifact.invoke_action で guan-li-mu-ci の markreflected（decision_id は決裁の記録のID）を実行する形とする。読み直しで状態が変わっていない場合は markreflected を実行せず、失敗の内容をメインチャット（継之）へ報告するよう伝える。反映済みになった分は、渡の再生成で画面へ戻る。
6. 担当チャットのUUIDが空の記録（担当が泉さんの分や、チャットに対応しない担当の分）は、メインチャット（継之）へ報告する。
7. 伝達したら、取り込み記録ファイルへ伝達日時と伝達先と再伝達回数を書き込む。
8. 報告：伝達した記録がある場合だけ、メインチャットへ、伝達した記録のIDと登録IDと担当と操作を報告する。伝達が無い場合は報告しない。

二重取り込みの防止：反映済みの記録は listdecisions に出ないため、同じ記録を2回反映する形にはならない。伝達の重複は取り込み記録ファイルで防ぐ。取り込みに失敗した記録は未反映のまま残り、2時間後の再伝達で再試行できる。
