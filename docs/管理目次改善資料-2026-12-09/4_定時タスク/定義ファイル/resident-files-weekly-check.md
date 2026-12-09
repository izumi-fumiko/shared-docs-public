---
id: resident-files-weekly-check
title: 常駐ファイルの週次点検（日曜・読み取り専用）
enabled: true
owner: goal:goal-2
mode: task
schedule:
  kind: weekly
  timezone: Asia/Tokyo
  time: 21:00:00
  dow: [Sun]
delivery:
  - chat_id: 【伏せ字:UUID1】
metadata:
  tags: [cron:exact-time]
  originating_chat_context_json: '{"chat_id":"【伏せ字:UUID1】","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false,"device_id":"【伏せ字:UUID7】"}'
  presentation_locale: ja-JP
---
常駐ファイルの週次点検を行う。対象は、毎回の会話に読み込まれる次の9件だけである。

- ~/MEMORY.md
- ~/AGENTS.md
- ~/TOOLS.md
- ~/USER.md
- ~/SOUL.md
- ~/IDENTITY.md
- ~/memory/people/INDEX.md
- ~/memory/groups/INDEX.md
- ~/dreams/alignment/derived/ALIGNMENT_SYNTHESIS.md

## 絶対条件
- 読み取り専用である。対象ファイルを含め、いかなるファイルも編集・削除・移動しない。
- 点検結果の報告だけを行い、整理の実施はしない。実施は、泉さんがメインチャットで承認した分だけを、メインチャットで文面を示して行う。

## 点検項目（固定）
1. 各ファイルの字数と、常駐全体の合計字数を測る。基準は2026-11-16の実測で、全体58,671字（MEMORY.md 19,458字、ALIGNMENT_SYNTHESIS.md 20,206字、AGENTS.md 9,030字、TOOLS.md 4,641字、人物索引2,867字、TOOLS以外の小さいファイルは USER.md 680字、SOUL.md 1,005字、IDENTITY.md 253字、グループ索引531字）。前回報告からの増減も出す（初回は基準との比較）。
2. 節ごとの大きさを測り、1,500字を超える節を候補として挙げる。
3. ファイル同士の文字列の重複（20字単位）を測る。
4. 古い項目の候補を挙げる：日付が過ぎた予定・申し送り、完了済みの作業が現行の状態として書かれている箇所、指す先のファイルが存在しないポインタ。
5. 専用ファイルへ移せる細部の候補を挙げる：特定の作業のときだけ要る参照情報が常駐に残っている箇所。

## 報告
- メインチャットへ短く報告する。各ファイルの字数と前回からの増減、候補の一覧（ファイル名、節、字数、候補の種類）だけを書く。候補が無ければ、その旨だけを報告する。
- 候補は候補として書く。泉さんの判断を前提にし、実施の可否を点検側で決めない。
