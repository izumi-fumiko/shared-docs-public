---
id: kanri-mokuji-refresh
title: 管理目次スペースの生成・反映・照合
enabled: true
owner: space:guan-li-mu-ci
mode: task
schedule:
  kind: interval
  timezone: Asia/Tokyo
  at: 2026-12-08T17:00:00
  every: 1h
delivery:
  - chat_id: b1e957f1-b138-4d05-9c4b-6f27026eb991
metadata:
  originating_chat_context_json: '{"chat_id":"816714c0-bef4-4cca-a2a5-f69ac2a32ed7","origin_provider":"main","chat_kind":"direct","provider":"main","event_kind":"message","require_mention":false}'
  presentation_locale: en-US
---
管理目次スペース（slug: guan-li-mu-ci）の表示データを、登録簿の最新状態へそろえる定時作業です。担当は渡です。次の手順を順に行ってください。

1. メインPCへのSSH接続を確認します。接続コマンドは次です。
ssh -o UserKnownHostsFile=/home/hatch/.ssh/known_hosts -o "ProxyCommand=nc -X connect -x hatch-egress-proxy:3130 %h %p" -i /home/hatch/.ssh/id_ed25519 muse@[接続先アドレスのため伏せ字]
接続できない場合は、反映を行わず、失敗として記録し、メインチャットへ報告してください。古い生成データでの反映は行いません。recordrefresh アクションが公開されている場合は、generated_at（現在の生成データの生成時刻）、import_result「失敗」、collation_result「未実施」、detail に接続失敗の内容を記録します。

2. PC側で照合と生成を実行します。
C:\Users\muse\envs\twscrape\python.exe C:\Users\muse\stage0_final.py
C:\Users\muse\envs\twscrape\python.exe C:\Users\muse\stage1_gen.py
C:\Users\muse\envs\twscrape\python.exe C:\Users\muse\stage1_items.py
生成データは C:\Users\muse\stage1_data1.json、stage1_data2.json、stage1_data3.json です。scpで取得し、~/workspace/チャットの作業フォルダ/管理目次スペースの運用/生成データ1_importdata.json、生成データ2_importsearch.json、生成データ3_importitems.json へ置き直します。置き直す前に、現在の生成データを同フォルダの控え（生成データ1-前回.json、生成データ2-前回.json、生成データ3-前回.json）へ写します。生成データ3の record_url は空で渡し、スペース側が record_path から組み立てます。

3. 巻き戻し防止の確認をします。artifact.invoke_action の gethome（slug: guan-li-mu-ci）で現在の generated_at を読み、新しい生成データの generated_at が現在のものより新しい場合だけ反映します。新しくない場合は反映せず、記録だけ残します。

4. 反映します。importdata へ生成データ1を、importsearch へ生成データ2を渡します。項目データは importitemsbatch で分割して渡します。生成データ3の items を10件ずつの束に分け、各束について generated_at、batch（束の番号、1から）、total_batches（束の総数）、items（その束の項目）を渡し、最後の束で completed が真になることを確認します。内容は改変しません。反映のどれかが失敗した場合は、recordrefresh へ import_result「失敗」、collation_result「未実施」、detail に失敗の内容を記録し、失敗として扱います。

5. 今日の予定と状態を更新します。タスク・スケジュールスペース（slug: tasuku-sukeziyurusupesu）の gethome から当日の予定（todayEvents）と読書の今日の分（readingToday）を読み、状態ボード（~/workspace/連絡フォルダ/状態ボード.md）の「現在の状態」節から所在、入浴、就寝・起床、同居人の勤務、メイン保管庫の状態を読みます。importtoday へ、today（「HH:MM 題名」または「HH:MM-HH:MM 題名」の文字列の配列）、state（「所在：…／入浴：…／就寝・起床：…／勤務：…／メイン保管庫の状態：…／読書：…」の形）、fetched_at（現在の日時、JST）を渡します。

6. 読み直して照合します。gethome を再び実行し、registry.counter と registry.total、decision の各件数、collation の4件数と measured_at、search_imported が true であること、today_fetched_at が今回の取得時刻であることを、新しい生成データと比べます。listitems で項目数と決裁の内訳（承認待ち、選択待ち、質問中、決済済み）が生成データ3と一致することに加え、全項目の全欄が生成データ3と一致することを確かめます。record_url は、record_path から組み立てた値（区切りは「/」、末尾の.mdは外す、パーセント符号化。record_path が「VM:」で始まる場合と空の場合は空）と比べます。食い違いがある場合は、その回を不一致として記録し、生成をやり直して反映し直します。やり直しても食い違う場合は、失敗としてメインチャットへ報告してください。

7. 結果を記録します。recordrefresh アクションへ、generated_at（生成データの生成時刻）、import_result（「成功」または「失敗」）、collation_result（「一致」「不一致」「失敗」「未実施」のいずれか）、detail（不一致の箇所や失敗の内容。成功時は空）を渡して記録します。登録簿の実測と一致しない場合は collation_result を「不一致」とし、失敗として記録し、メインチャットへ報告してください。

8. 記録を残します。~/workspace/チャットの作業フォルダ/管理目次スペースの運用/反映記録.md へ、実行日時、生成時刻、カウンタ、決裁件数、検索の件数、項目の件数、照合結果（一致／不一致と内容）を1行追記します。

9. 報告の扱い：照合が一致した通常の回は、チャットへの報告は出しません。接続失敗、反映失敗、照合不一致の回だけ、メインチャットへ報告してください。

禁止事項：登録簿そのものは変更しません。生成データの数値を手で直しません。古い生成データで反映しません。
