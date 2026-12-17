# Data Plan

## Context provenance
- `表示のデータは外部の生成の走査が登録簿から作り、このスペースの反映の操作で入れる形にします。画面側で件数を計算し直さず、反映されたデータをそのまま出します。` (verbatim build request; the artifact never recomputes counts client-side — it renders imported payloads verbatim)
- `切り替えの状態は画面の住所（URLハッシュ）に持ち、戻る操作と再読み込みで同じ場所に戻れる形にします。` (verbatim build request; navigation state lives in the URL hash)
- `大分類は5つ：決裁事項、進行中の作業、チャットの状態、記録と手順、生活の情報。` (verbatim build request; fixed five top-level categories in the menu)
- Action contracts (importdata / importsearch / importtoday / gethome / search) are specified verbatim in the build request, including exact argument shapes; they are the only data channels.

## Tested sources
No external HTTP/API sources. All data enters through the artifact's own server actions, invoked by the external generator (the user's agent) after the build. Storage is the artifact's own ctx.db:
- `home_payload` single-row table: the latest importdata JSON (generated_at, registry, decision, work, stuck, collation, categories) stored verbatim.
- `search_docs` table: one row per imported doc (id, title, body, path, category, state, assignee) plus an import marker row carrying generated_at; importsearch replaces the full set.
- `today_payload` single-row table: latest importtoday JSON (fetched_at, today, state).
- `items` table (stage 2): one row per imported item (id, title, kind, category, subcategory, state, assignee, assignee_chat_uuid, waiting_on, deadline, updated, completed_on, decision_point, recommendation, options / included_ops / excluded_ops as JSON, blocked_by, record_path, record_url) plus an `items_import` marker row carrying generated_at; importitems replaces the full set and never touches decision records. `seq` preserves registration order for the 登録順 sort.
- `decisions` table (stage 2): one row per decision operation recorded via recorddecision (registry_id, op, reason, choice, created_at, reflected, cancelled). Rows are never deleted: undo sets cancelled = 1 (canceldecision), reflection sets reflected = 1 (markreflected). listdecisions returns unreflected, uncancelled rows for the assignee chats / reflecting agent; gethome reports their count as pending_decisions.
- `items_batch_state` / `items_batch_received` / `items_staging` tables (batch import): staging for importitemsbatch. The caller splits 生成データ3 into batches (about 30 items each, split decided on the generator side) because a single importitems call carrying all 142 items exceeded the caller's output limit. importitemsbatch takes generated_at, batch (1-based), total_batches, and items (same item shape as importitems). Staging is keyed by generated_at: a batch with a new generated_at discards any incomplete staging of the previous generation; re-sending the same batch overwrites that batch's staged items; `items_batch_received` markers count arrived batches (so even an empty batch counts). Only when the received count reaches total_batches are the staged items (ordered by batch, then position within the batch, duplicate ids keeping their first occurrence) written over the `items` table and the `items_import` marker updated to that generated_at, and the staging area cleared. Until completion, listitems/gethome keep serving the previous item data untouched, so a batch sequence that fails midway leaves the previous data in place. The action returns { batch, received_batches, completed }. importitems (single-call full replace) is unchanged.
- `refresh_record` table (staleness stage): single row (id = 1) holding the latest refresh/collation result recorded via recordrefresh by the scheduled refresh task (kanri-mokuji-refresh): generated_at, import_result (成功/失敗), collation_result (一致/不一致/失敗/未実施), detail, recorded_at (server-stamped ISO instant), and last_ok_collation_at (recorded_at of the latest record whose collation_result was 一致, kept separately and never overwritten by non-一致 records). gethome returns it as `refresh` (null when no record) plus a derived `search_state`: 異常 when the latest record has import failure / collation mismatch / collation failure, else 未反映 when the search index is missing or its generated_at differs from the current home data's generated_at, else 最新. The home screen additionally computes staleness client-side: generated_at (verbatim string, parsed as JST — both "2026-12-08 16:03" and ISO 8601 forms) older than 2 hours shows the stale warning; an anomaly record takes priority over the stale warning. The 「データの状態」section's 生成日時 row shows the displayed home data's generated_at (生成データ1) and the staleness check uses that same value; the refresh record's own generated_at is shown separately in a 「更新記録の生成日時」row. When home data is not imported, the 生成日時 row shows 「まだ反映されていません」 and no stale warning is shown.
- Chat navigation for 詳細説明が欲しい reuses the roster space's (名簿・状態スペース, slug ming-bo-zhuang-tai-supesu) measured logic, copied from its client constants: PC opens `https://muse.ai/thread/<UUID>` directly; mobile opens the relay page `http://[接続先アドレスのため伏せ字]:8787/chat-relay.html#<UUID>` (the relay navigates to hatch://thread/<UUID>); both use the named tab `muse-chat`. The assignee chat UUID comes from the item's assignee_chat_uuid field (empty when the assignee is the user herself). record_url arrives as `obsidian://open?vault=[保管庫名のため伏せ字]&file=…` and is used verbatim as the record link; when empty, only record_path is shown.
- `record_url` derivation (edit 2026-12-08): record_url is a deterministic function of record_path, and long percent-encoded URLs were being truncated when the generator copied them. The generator now sends record_url empty, and importitems / importitemsbatch build it server-side at save time via `buildRecordUrl` in actions.ts: a non-empty record_url is kept verbatim; an empty record_path or one starting with `VM:` keeps record_url empty; otherwise the URL is `obsidian://open?vault=<encodeURIComponent("[保管庫名のため伏せ字]")>&file=<path>` where the path has `\` converted to `/`, a trailing `.md` stripped, and each `/`-separated segment percent-encoded (UTF-8, encodeURIComponent) with `/` preserved. Verified byte-for-byte against the brief's example (やるべきこと\Muse担当\やるべきこと-いずみ文子-20261206-すり合わせの決定確認事項.md). The built value is stored, so listitems and the item screen link use it.

## Edit 2026-12-08: 決裁事項の件数に進行中・待ちを追加
- The home screen's 決裁事項 counts now also show 進行中 and 待ち, read from `decision.doing` / `decision.waiting` in the importdata payload (registry totals: 承認待ち5・選択待ち18・質問中0・決着済み25・進行中2・待ち3 = 53). In `homeDataSchema` the two fields are `z.number().default(0)`, so payloads generated before they existed (no doing/waiting) parse and display as 0. Existing four counts' wording, color, placement, and order are unchanged; the two new counts use the same BigCount form in the same grid.

## Edit 2026-12-09: トップ画面から決裁タブへの遷移修正
- 決裁事項のタブを URL で指定できるようにした: `#/category/決裁事項/swipe` = スワイプ、`.../button` = ボタン選択、`.../past` = 過去の決定。`CategoryView` が末尾の sub を `DecisionView` の `urlTab` として渡し、URL 指定がある場合は件数による初期タブ切替をしない。タブを画面内で切り替えると URL も更新され、戻る・進む・再読み込みでも URL と表示タブが一致する。sub 無し（`#/category/決裁事項`）は従来の初期表示動作のまま。
- トップ画面の決裁件数カードの遷移先: 承認待ち→swipe、選択待ち→button、質問中→button、決着済み（従来の「決着済み：N件」の文言・配置のままリンク化）→past。進行中・待ちはリンクにせず、破線枠＋薄い数字で押せない見た目に区別。件数・文言・順序・集計方法は変更なし（生成データの値をそのまま表示）。
- スワイプの抽出条件を変更: 大分類「決裁事項」かつ状態「承認待ち」のみ（中分類「承認」では絞り込まない）。これで状態「承認待ち」の5件（R000087・R000089・R000103・R000123・R000126、中分類「承認状態の確認」の2件を含む）が対象になる。ボタン選択（中分類「選択」かつ状態「選択待ち」、または状態「質問中」）と過去の決定の抽出条件は変更なし。
- ハッシュルートが変わったら画面上部へ戻す。スクロールはウィンドウではなくスペースのルート要素（`[data-generated-space-root]`、position:fixed で overflow:auto のコンテナ）側で起きるため、その要素を `scrollTo(0, 0)` する（タブ切替を含む）。データ・生成処理・決裁操作の処理には変更なし。

## Edit 2026-12-09: 文字数の上限（判断点・推奨と根拠・選択肢）
- 泉さんの決定（2026-12-09）: 登録簿の判断点は300字まで、推奨と根拠は150字まで、選択肢は1項目80字まで。超えた書き込みは受け付けない。決裁の理由と題名は対象外。
- `char_limits` table (single row id = 1): decision_point / recommendation / option_value. Absent until set; readers fall back to the defaults 300 / 150 / 80. New actions: `getcharlimits` returns the current values; `setcharlimits` takes the three limits per field (integers 1..100000) and stores them. Character count = number of code points, newline counts as one (`[...s].length` server- and client-side).
- Enforcement lives only in the item imports: `importitems` and the completing replacement of `importitemsbatch` check each incoming item against the limits in force at that moment. A refused item keeps its previous row verbatim (same id) or is dropped when the previous data has no such id; other items import normally. Both actions return the rejections as `rejected: [{ registry_id, field, char_count, limit }]` (field = 判断点 / 推奨と根拠 / 選択肢（N件目）); importitemsbatch returns `rejected: []` until completion. importitems' response is now `{ ok, rejected }` (the ok flag is unchanged).
- `rejected_items` table: the latest completed item import's rejections (registry_id, field, char_count, limit_value, generated_at), fully replaced on every completed item import. gethome returns them as `rejected: { count (distinct refused items), generated_at, entries }` plus `char_limits`. The home screen shows the current limits, a settings form (setcharlimits), and the latest rejections list (or 「直近の反映で受け付けなかった項目はありません」). Item screens and decision cards show per-field character counts with the limit, warn-colored 「上限N字を超過」 when over, and a rejection note on items the latest import refused (their displayed text is the previous text). Counts elsewhere are still never recomputed client-side; only these field character counts are new.

## Edit 2026-12-09: 内部の値を画面に出さない（設定と状態の画面は作らない）
- 泉さんの追加指示（2026-12-09）: 当初計画の「設定と状態」画面（#/settings）への移設は取りやめ。内部の変数や処理の状態は画面全体のどこにも出さない。サーバー側の処理・記録・操作（gethome / getcharlimits / setcharlimits の戻り値を含む）は一切変更なし。保存データも変更なし。
- 入口画面から外した表示: データの状態の欄（生成日時、更新記録の生成日時、反映結果、照合結果、最終正常照合時刻、検索索引の状態、詳細、古さの警告、異常表示）、文字数の上限の欄（現在値と変更入力）、受け付けなかった項目の件数と一覧、照合の4件数と測定日時、生成日時・登録簿総数・カウンタの行。メニュー末尾の生成日時も外した。残す分: 決裁事項の件数と内訳、進行中の作業の件数と内訳、停滞項目、今日の予定、現在の状態、大分類のメニュー。
- 検索画面: 結果件数と索引の生成日時の行、索引の状態表示（未反映・異常の文面、異常バナー）、結果行の記録パスを外した。結果の項目（題名、抜粋、登録ID、分類、状態）は残す。
- 項目画面: 記録パスの文字列と受け付けなかった項目の注記を外した。状態、担当、待ちの相手、期限、更新、完了日、判断点、推奨と根拠、選択肢、止めている作業、記録へのリンク、決裁の操作は残す。
- 決裁事項の画面: 見出しの合計件数と「未反映の決裁の記録／項目データの生成日時」の行を外した。各分類ページの見出しの合計件数も外した（項目の総数を出さない）。
- チャットの状態: 登録簿の待ちの集計は残し、「数え方の注記と照合のずれ」の説明文と項目データの生成日時を外した。
- 今日の予定: 取得日時の表示を外した。予定と現在の状態は残す。
- 文字数表示（項目画面・決裁カード）: 上限の範囲内では何も出さず、上限を超えた欄にだけ警告色で「（N字・上限M字を超過）」を出す形に変更（FieldCount）。上限の仕組みと判定は変更なし。

## Edit 2026-12-09: 項目画面の区分（折りたたみ）と新しい欄
- 泉さんの指示（2026-12-09）: 項目画面を7区分（何の作業か／決めること／選択肢／推奨と根拠／前提情報／経緯／入力欄）に分け、各区分を見出しで開閉できる形にする。初期は 何の作業か・決めること・選択肢・推奨と根拠・入力欄 が開き、前提情報・経緯が閉じる。文面は「。」で文を分けて1文ごとに改行して出す。
- 新しい欄: `items` と `items_staging` に summary（何の作業か）/ prerequisites（前提情報）/ history（経緯）/ recommended_option（推奨する選択肢の記号、例「A」）を追加（migration 0007、全て text default ''）。itemSchema では4欄とも `z.string().default("")` とし、欄の無い生成データも従来通り取り込める。listitems の戻り値にも含む。新しい欄は文字数上限の対象ではない。既存項目の前提情報・経緯は空のまま（文面の移し替えは各担当の書き直しとして後から行う）。生成側（stage1_items.py）への欄の追加は生成担当と調整する分で、このスペースの取り込み側は受け付け可能にしてある。
- 表示: 何の作業か は summary を出し、空の場合は題名・種別・大分類・状態・担当から作った2文を出す。選択肢は1件ごとのカードで分け、recommended_option（無ければ recommendation の「推奨はA」の形から読み取った記号）に当たる選択肢へ「推奨」の印を付ける。推奨と根拠は recommendation の最初の文を推奨として先に置き、残りの文を箇条書きで最大3点出す。前提情報・経緯は空の項目では区分ごと出さない。状態・担当・待ちの相手・期限・更新・完了日・止めている作業・記録へのリンクは画面上部に短く出す。決裁でない項目では 決めること・選択肢・推奨と根拠・入力欄 の区分は出さない。決裁カード（CardBody / DecisionOps）の表示と操作は変更なし。

## Edit 2026-12-09: 推奨と根拠の5文目以降の表示
- 泉さんの指示（2026-12-09）: 項目画面の「推奨と根拠」区分で、文面の5文目以降が表示されずに落ちていた。従来は最初の文を推奨、2〜4文目を根拠の箇条書き（最大3点）として出し、それ以降を出していなかった。
- 修正: 5文目以降がある場合は箇条書きの後に1文ごとに改行して全部出す（`recSentences.slice(4)` を段落として列挙）。文の分割（splitSentences）、折りたたみ、選択肢のカード、入力欄の条件、文字数表示、保存データには変更なし。決裁カード側の表示（全文をそのまま出す形）も変更なし。

## Edit 2026-12-09: ボタン画面の状態での絞り込みと状態の印
- 泉さんの指摘（2026-12-09）: トップ画面の選択待ちのカードと質問中のカードのどちらを選んでも同じ一覧が出ていた。ボタン画面へ状態で絞り込む切り替え（選択待ち／質問中／全部）を付け、切り替えの状態は URL ハッシュに持つ: `#/category/決裁事項/button?f=choice`（選択待ち）、`?f=question`（質問中）、パラメータ無し（全部）。絞り込みはボタン画面の従来の対象（中分類が選択かつ状態が選択待ちの項目と、状態が質問中の項目）の中で行い、状態だけで分ける。トップ画面の選択待ちのカードは `?f=choice` へ、質問中のカードは `?f=question` へ進む。決裁事項画面のタブからボタン画面へ進んだ場合は全部を出す。絞り込んだ結果が0件の場合はその旨（「選択待ちの項目はありません。」等）を出す。承認待ち→スワイプ、決着済み→過去の決定の遷移と、スワイプ・過去の決定の抽出条件は変更なし。件数表示は生成データの値のまま、元データの状態・中分類は書き換えない。parseRoute は分類ルートでもクエリ文字列を保持し、CategoryView が `f` を読んで DecisionView へ渡す（クライアント側の表示変更のみ、保存データと操作は変更なし）。
- あわせて泉さんの追加の指摘（2026-12-09）: 各項目の状態が見て分かる形にする。決裁事項のカード（スワイプ・ボタン・過去の決定すべて、CardBody の状態行）と作業項目の一覧のカード（WorkCard の状態行）と項目画面の上部（題名の横と状態の行）に、状態の言葉そのままの印（StateBadge）を出す。色は theme.css の `--state-*` トークンで状態グループごとに分ける: 判断待ち（承認待ち・選択待ち・質問中）= `--state-pending`（目立つ橙）、進んでいる（進行中・作業中）= `--state-active`（青）、止まっている（待ち）= `--state-waiting`（紫）、終わった（決済済み・完了）= `--state-done`（緑、--ok と同値）、その他（未着手など）= `--state-neutral`。同じ状態は同じ色。ボタン画面の絞り込みの切り替えも、選ばれているものに対応する状態の色（背景・枠・色の点）で示し、「全部」は従来の選択中タブと同じ黒帯の色にする。状態は泉さんが判断に使う情報であり、内部の変数の表示禁止とは別扱いで出す。

## Edit 2026-12-09: 検索結果の行から移動できる形
- 泉さんの指摘（2026-12-09）: 検索結果の行に移動の操作が無く、項目へ飛べなかった。検索結果の各行全体をクリック処理を持つボタンにし、右端に「›」の印とホバー背景で選べることが分かる形にした。文面（題名、抜粋、登録ID、分類、状態）と、結果件数・索引の状態を出さない形は変更なし。
- 移動先は登録IDで分ける: Rで始まる項目は項目画面（`#/item/<登録ID>`、`navigate` 経由でハッシュ同期するため戻る操作で検索結果へ戻れる）。`proc:` で始まる記録は、検索索引の path からクライアント側で記録リンクを組み立てて新しいタブで開く（組み立てはサーバー側 `buildRecordUrl` と同じ形: `obsidian://open?vault=[保管庫名のため伏せ字]&file=<パス符号化>`、`.md` 除去・`\`→`/`・区切りごとの符号化。VM: 始まりはリンク無し）。path が空の記録は「記録と手順」分類の記録項目の一覧（`#/category/記録と手順/list`）へ。`chat:` で始まるチャット名は「チャットの状態」の画面へ。保存データ・検索の対象・他の画面の操作は変更なし。

## Edit 2026-12-09: 生活の情報へ「保管庫閲覧」の切り替えを追加
- 泉さんの指示（2026-12-09）: 保管庫のスマホ閲覧ページへのリンクを管理目次から開ける形にする。リンク先は泉さん指定の `http://[接続先アドレスのため伏せ字]:8790/`（Tailscale経由、PC側の閲覧専用ページ）で、そのまま使う。
- 置き場所: 生活の情報の大分類の切り替え（LIFE_SUBS）の末尾に id `vault`・表示名「保管庫閲覧」を追加。選ぶとリンクパネルが出て、「保管庫閲覧を開く」が外部リンクとして新しいタブで開く。リンクの近くに「PCが起動しTailscaleに接続している間だけ開けます。」と短く書く。既存の切り替え（今日の予定と状態・読書管理・買い物メモ・近隣店舗）と保存データは変更なし。

## Edit 2026-12-09: 項目画面とカードの並びと全幅表示
- 泉さんの指摘（2026-12-09）: 画面がギチギチで読みにくい。項目画面上部の欄（DetailRow）を、ラベルを左に横置きして本文を右の狭い列に入れる形から、ラベルを本文の上に置き本文を全幅で出す形に変更。区分（FoldSection）の順序は 何の作業か→決めること→選択肢→推奨と根拠→前提情報→経緯→入力欄 のまま（従来通りこの順）。文ごとの間隔を少し広げた。
- 決裁カード（CardBody: スワイプ・ボタン・過去の決定・おすすめで共用）の並びを変更: 題名→状態の印（StateBadge と担当）→「決めること」の見出し付きで判断点の最初の文（要約）→見出し「推奨と根拠」付きで推奨と根拠の全文→「案と材料」。従来の、推奨の段落が題名の直下に見出しなしで出る形と、判断点の全文表示はやめた。作業カード（WorkCard）も 題名→状態の印→要約（summary、無ければ判断点の最初の文）の順にし、残りの欄（待ちの相手・止めている作業・完了日）はラベルを上に置く形にした。
- 保持: 折りたたみ（前提情報・経緯は初期は閉じる）、選択肢カードと推奨の印、1文ごとの改行、推奨と根拠の文の出し方、文字数表示（上限超過の欄だけ）、状態の色分け、絞り込み、検索からの移動、保存データ・操作は変更なし（クライアント側の表示変更のみ）。

## Edit 2026-12-09: スワイプ画面の下スワイプで次の項目へ
- 泉さんの指示（2026-12-09）: 決裁のスワイプ画面（承認待ちのカード表示）で、カードの上で下方向へスワイプすると表示するカードが次の項目へ進む形にした。下スワイプでは決裁の記録（recorddecision）は呼ばず、取り消しの表示も出さない。表示だけを送る。
- 実装: SwipeView に表示送り専用の skippedIds（state）を持ち、current は doneIds と skippedIds のどちらにも入っていない最初の項目。判定はカード要素の上の操作だけ: ポインター操作（pointerup で縦の移動量 dy が横スワイプと同じ閾値90以上、かつ dy が横の移動量より大きい場合）とタッチ操作（touchstart／touchend で同じ判定。縦方向はブラウザのスクロールに取られて pointercancel になるため併用）。最後の項目では何もしない（先頭へ戻らない）。表示位置（N / 件数 件目）は currentIndex からそのまま更新される。
- 案内文は「右へスワイプ：進める／左へスワイプ：改善を求める（理由の入力欄が開きます）／下へスワイプ：次の項目へ」に変更。
- 保持: 右スワイプ（進める）・左スワイプ（改善を求める）の判定と閾値90、下部のボタン、決裁の記録と取り消しの仕組み、項目の並び順、保存データは変更なし（クライアント側の表示変更のみ）。

## Edit 2026-12-10: 通常作業管理の第1段階（DBとサーバー操作のみ、画面は変更なし）
- 泉さんが転送したGPTの指示による第1段階。画面（App.tsx）は変更なし。適用したマイグレーションは **0008**（`drizzle/0008_add_work_changes_tables.sql`）。
- 新テーブル `work_changes`（変更申請）: id（変更申請ID）、registry_id（対象の登録ID、新規登録時は NULL）、op（操作の種類）、change_content（変更内容）、reason（変更理由）、source（申請元）、applicant（申請者）、submitted_at（申請日時、サーバー側で付与）、base_updated（申請時点の対象項目の updated をサーバー側で記録する照合用情報）、status（申請中／処理中／反映済み／競合／失敗／取消済み）、processing_started_at、applied_at、applied_registry_id（反映後の登録ID）、collation_result、failure_detail（失敗・競合の内容）、completion_content / completion_condition / completion_evidence / completion_method（完了申請用）。
- 新テーブル `work_change_events`（履歴）: id、change_id、event_type、actor、detail、recorded_at。追記のみで上書き・削除しない。
- 新操作: submitworkchange / listworkchanges（状態で絞り込み可）/ getworkchange / cancelworkchange（申請中のみ）/ markworkchangeprocessing（申請中→処理中）/ revertworkchange（処理中→申請中、理由必須・履歴記録・処理開始日時を空に戻す）/ markworkchangeapplied（入力に反映後の登録IDと照合結果が必須、照合結果が「一致」でない場合は拒否。申請中・処理中のみ。新規登録の申請では registry_id にも反映後の登録IDを記録）/ markworkchangefailed（result=競合／失敗を区別、内容必須、終了した申請には記録不可）/ recordworkchangeevent（履歴へ1件追記、処理状態は変えない。存在しない申請ID・空の種類・内容は拒否）。
- submitworkchange の検証: 操作の種類は9種の列挙のみ。決裁の項目（kind=決裁）への申請は拒否。存在しない登録IDは拒否。新規作業の登録で登録IDを指定すると拒否（採番は申請側で行わない）。状態の変更は new_state 必須で、対象は未着手・作業中・進行中・待ちのみ（完了は完了申請経由、決裁専用の状態は不可、完了済み項目の状態変更と同状態への変更も拒否）。完了申請は完了した内容・完了条件・根拠・確認方法の4点が必須で、申請だけでは items を変更しない。完了した作業の再開は完了状態の項目のみ。
- importitems / importitemsbatch は work_changes / work_change_events に触れない（従来通り items 系だけを置き換える）ため、処理途中の申請は定時更新で消えない。既存操作の形と動きは変更なし。
- サンドボックスで確認済み: 申請登録、決裁項目・存在しないID・完了申請の必須欠落の拒否、一覧・個別取得と履歴、取消（申請中のみ）、処理開始→申請中への差し戻し（理由が履歴に残り処理開始日時が空に戻る）、処理中でない申請への差し戻し拒否、recordworkchangeevent の追記（状態不変）と存在しないIDの拒否、照合結果が一致でない場合の反映済み化拒否と一致時の反映済み化（新規登録への登録ID記録）、競合と失敗の区別記録、importitemsbatch 完了後も申請と履歴が残ること、既存の決裁操作（recorddecision / canceldecision / listdecisions / markreflected）が従来通り動くこと。

## Edit 2026-12-10: 通常作業管理の第2段階（画面の追加、サーバー側は変更なし）
- 第1段階の操作（submitworkchange / listworkchanges / getworkchange / cancelworkchange 等）を使う画面を App.tsx に追加。サーバー側・DB・マイグレーションは変更なし。
- 新しいハッシュルート: `#/work/new`（新規作業の登録。登録IDは送らない）、`#/item/<id>/apply/<mode>`（edit=変更申請〈操作の種類5種から選択、状態の変更は new_state 必須〉、complete=完了申請〈4入力必須、申請だけでは完了にならない旨を明記〉、cancel=作業の取消・統合、reopen=完了した作業の再開）、`#/changes?s=<状態>`（変更申請の一覧、処理状態で絞り込み）、`#/change/<申請ID>`（個別の申請：内容・処理状態・競合/失敗の内容・履歴を時系列表示、申請中は cancelworkchange で取消可）。
- 入口: 作業項目の一覧（WorkList）の「新規作業を登録する」「変更申請の処理状況を見る」と、項目画面の「変更申請」区分（変更申請・完了申請・取消統合・再開の作成ボタンと、その項目への変更申請の一覧。個別画面へのリンクで履歴も見られる）。
- 決裁の項目（kind=決裁）には通常作業の変更申請の操作を出さない。申請画面でも決裁項目は拒否表示のみ。反映済みでない申請は「まだ登録簿へ反映されていません」と表示し、反映済みのときだけ反映日時・反映後の登録ID・照合結果を出す。申請元は「管理目次画面」、申請者は「泉さん」で固定して送る。生成時刻や件数などの内部表示は追加していない（処理状態は判断に使う情報として表示）。

## Edit 2026-12-10: タスクの性質と表示の分離 第1段階（DBとサーバー操作のみ、画面は変更なし）
- GPT指示（2026-12-10、泉さんが転送）による第1段階。設計は ~/workspace/チャットの作業フォルダ/管理目次スペースの運用/タスクの性質と表示の分離-設計-2026-12-10.md の「典之（管理目次アプリ）」の節。画面（App.tsx / api.ts）は変更なし。適用したマイグレーションは **0009**（`drizzle/0009_add_item_classification_and_display_fields.sql`、ALTER TABLE のみで既存データ保持）。
- `items` と `items_staging` へ6列を追加（responsibility 主体 / task_nature 性質 / display_policy 表示方法 / display_from 表示開始日 / review_at 次回確認日 / parent_item_id 親タスクID、全て text default ''）。itemSchema では6欄とも `z.string().default("")` とし、欄の無い生成データは空文字で取り込む。listitems の戻り値に含み、responsibility / task_nature / display_policy の絞り込みを追加。
- `work_changes` へ変更後の値の6列を追加（new_responsibility / new_task_nature / new_display_policy / new_display_from / new_review_at / new_parent_item_id、全て text null可）。null は「この申請では変えない」、空文字は「未設定へ戻す」。
- submitworkchange へ6項目の任意入力を追加し検証する: 列挙値（responsibility=self/external/shared/空、task_nature=regular/long_term/recurring/reference/空、display_policy=normal/before_deadline/on_review_date/dedicated_only/空）、日付形式（display_from / review_at は実在する暦日の YYYY-MM-DD または空）、親タスクIDは items に存在する登録IDのみ・自己参照禁止。新操作「分類と表示の変更」を追加（6項目のうち少なくとも1つが必須、状態・期限・担当は変えない）。「新規作業の登録」でも6項目を受け付ける。listworkchanges / getworkchange の返却に6項目を含む。
- importitems / importitemsbatch は work_changes / work_change_events に触れない（従来通り）。決裁の操作（recorddecision / canceldecision / listdecisions / markreflected）は変更なし。
- サンドボックスで確認済み: マイグレーション0009適用と既存データ保持（項目185件は新6項目が空文字、変更申請11件は new_* が null）、6項目なし項目の空文字取り込み、6項目付き取り込み（importitems・importitemsbatch 両方）の値の往復、listitems の3絞り込み、「分類と表示の変更」の申請作成と6項目なしの拒否、列挙値・日付形式・実在しない暦日・存在しない親ID・自己参照の拒否、空文字（未設定へ戻す）の受け付け、「新規作業の登録」での6項目受け付け、全件取り込み後の変更申請と履歴の保持、決裁操作の従来動作。

## Edit 2026-12-10: タスクの性質と表示の分離 第2段階（画面の追加、サーバー側は変更なし）
- 第1段階の6項目（responsibility / task_nature / display_policy / display_from / review_at / parent_item_id）を使う画面を App.tsx に追加。サーバー側・DB・マイグレーションは変更なし。api.ts は型が actions から自動で流れるため変更なし。
- 通常作業一覧（WorkList）は設計「表示の条件」で絞る: 状態が進行中・未着手、主体が external でない、性質が long_term・reference でない、表示方法が normal（表示開始日が未設定か今日以前）または before_deadline（表示開始日が今日以前。未設定の場合は期限が今日から7日以内）。今日は日本時間の暦日。未設定の項目は normal / self / regular とみなして判定だけを行い書き戻さない。
- 別枠の一覧6つを同じ画面に並べる（未完了のみ、重複可）: 外部のタスク（responsibility=external）、長期タスク（long_term、子タスクの完了数で進捗と次回確認日を表示）、定期タスク（recurring）、保留中のタスク（状態=待ち）、参照用の項目（reference）、確認日が到来した項目（review_at が今日以前）。
- 新規登録画面と変更申請画面（edit）に ClassificationFields（主体・タスクの性質・表示方法・表示開始日・次回確認日・親タスク）を追加。親タスクは task_nature=long_term の項目から選ぶ（変更申請では自分自身を除外）。変更申請では現在の値で初期化し、異なる項目だけを申請に含める。操作「分類と表示の変更」を追加し、変更内容が空欄のときは変更前後から文面を自動生成する（change_content の必須属性はこの操作のときだけ外す。サーバー側の min(1) は自動生成文で満たす）。
- 項目画面に6項目の表示を追加（未設定の欄は出さない。親タスクは題名と登録IDのリンク）。変更申請の個別画面にも変更後の6項目を表示。絞り込み（主体・タスクの性質・表示方法）はサーバー側 listitems の条件で読み直す。
- 実画面で確認済み: 試験項目14件（サンドボックスのみ）で通常一覧の出し分け、別枠6一覧、長期の進捗と次回確認日、絞り込み2種、新規登録と分類変更の申請作成と表示、項目画面の表示と未設定欄の非表示、決裁画面の従来動作。保存データ（185件等）は変更なし。

## Edit 2026-12-10: 外部主体（responsibility=external）の表示除外（App.tsx のみ、サーバー側は変更なし）
- 出典: GPTの指示（2026-12-10 05:01、泉さんが転送）。アプリ側担当分のみ実施。分類の登録簿への反映と生成側の件数集計の修正は対象外（他担当）。
- WorkList の baseItems を作る段階で responsibility=external の項目を除外（絞り込み有効時・無効時の双方）。通常一覧と別枠一覧はどちらも baseItems から作るため、双方に外部項目が入らない。項目データ自体は削除しない。
- 別枠の「外部のタスク」区分を削除し、別枠は5つ（長期タスク／定期タスク／保留中のタスク／参照用の項目／確認日が到来した項目、見出し文言と順序と空文言は従来通り）。
- WorkList の主体の絞り込みは RESPONSIBILITY_FILTER_OPTIONS（外部を除く）を使う。RESPONSIBILITY_OPTIONS 自体は変更せず、項目画面の分類表示と新規登録・変更申請の「分類と表示」枠では外部も従来通り選べる・表示できる。
- listitems は responsibility 指定時に外部項目を返せる現行の形を維持（サーバー側変更なし）。gethome も変更なし。self / shared / 未設定（self・normal・regular として判定し書き戻さない）の表示条件は従来通り。
- 追加（継之からの追加指示、渡の確認による）: 登録簿の待ちの集計は生成側データには無くアプリ側の集計だったため、集計の所在 client/src/App.tsx の RegistryWaitingSummary（チャットの状態画面の「登録簿の待ちの集計」）でも、母数を作る段階で responsibility=external の作業項目（種別=作業）を除外。決裁事項の項目（種別=決裁）は従来通り母数に含め、他の集計は変更なし。画面に数え方の注記を追加（未完了のうち待ちの相手が入っているものを数え、主体が外部の作業項目は数えない旨）。

## Edit 2026-12-10: 決裁送信後に送信済み項目が一覧へ再表示される問題の修正
- 出典: GPTの指示（2026-12-10、泉さんが転送）。登録簿の元データ・生成・決裁取り込みの経路は変更なし。保存データも変更なし（画面の表示判定と読み取り専用の取得の追加のみ）。
- サーバー側: 新操作 `listdecisionhistory`（読み取り専用）を追加。決裁の記録をすべて（反映済み・取消済みを含む）を reflected / cancelled の印付きで記録順に返す。既存の `listdecisions`（未反映・未取消のみ）の返却と意味、`recorddecision` / `canceldecision` / `markreflected` の関係と順序は変更なし（markreflected は登録簿へ書いて読み直し確認の後にだけ呼ばれる前提を維持）。
- 画面側の非表示判定（`computeDecisionLists` in App.tsx）: App が gethome / listitems に加え listdecisions と listdecisionhistory を取得する。未反映・未取消の記録の registry_id 集合（送信済み）に入る項目を、決裁対象一覧（スワイプ・ボタン・おすすめ）から除外し、一覧と件数は除外後から計算する。過去の決定の分類条件（種別=決裁かつ状態=決済済み・完了）は従来のまま。
- 反映との整合の守り: 反映済みでも項目データの生成日時（listitems の generated_at、日本時間として読む）が決裁の記録日時より前である間は生成が未反映とみなす。「進める」「不要になった」は過去の決定へ寄せ、「改善を求める」「詳細説明が欲しい」は未決へ戻さず除外を続ける。生成日時が記録日時より後になったら項目の状態だけで判定する。
- 送信直後の更新: DecisionOps と SwipeView の決裁成功時と取消成功時に、gethome / listitems / listdecisions / listdecisionhistory をまとめて再取得（`invalidateDecisionQueries`）。取消で記録が取消済みになると項目は送信済みの集合から外れ、決裁対象の条件を満たす間は一覧へ戻る。
- 件数: ホームの決裁件数（承認待ち・選択待ち・質問中・決着済み）は除外後の項目から数え直し、決裁事項の大分類の件数は除外され過去にも入らない項目の分を生成データの値から引く。進行中・待ちと作業件数は従来どおり生成データの値。タブ件数は表示項目数と一致。
- 実画面で確認済み（サンドボックス）: 既存の未反映記録2件（R000016・R000019）と生成未追随の反映済み「改善を求める」（R000086）がボタン一覧から除外され、反映済み「進める」（R000087等）は過去の決定へ寄る（スワイプ0件・ボタン23件・過去45件、ホーム 承認待ち0・選択待ち16・質問中7・決着済み45、大分類74→71）。ライブ操作で、決裁直後に項目が消え件数が23→22・ホーム16→15へ減ること、別画面でも再表示されないこと、項目画面での取消で項目と件数が戻り他方の決裁へ影響しないことを確認。

## Edit 2026-12-10: 決裁の表示判定の守りを反映日時基準へ変更
- 出典: GPTの指示（2026-12-10、泉さんが転送）。前回の修正（生成日時と記録日時の比較）では、登録簿への反映が生成より後に行われた場合（記録日時＜生成日時＜反映日時）に守りが外れ、反映済みの決裁項目が未決一覧へ再表示される問題が実測で確認されたため、その対策。
- DB: マイグレーション 0010 で decisions テーブルへ reflected_at（text、null可）を追加。既存の決裁記録は削除せず、列追加前に反映済みになった記録は reflected_at が null のまま（画面側は記録日時で代用する従来の形で扱う）。
- サーバー側: `markreflected` は reflected=1 と一緒に reflected_at へ現在時刻（ISO形式）を記録する。`listdecisionhistory` の返却へ reflected_at（文字列または null）を追加。`listdecisions` の返却・意味（未反映・未取消のみ）、`recorddecision` / `canceldecision` の意味と順序は変更なし。
- 画面側の守り（`computeDecisionLists` in App.tsx）: 生成日時との比較基準を「反映日時（reflected_at があればそれ、無ければ記録日時）」へ変更。生成日時が反映日時より前の間は生成未反映として、「進める」「不要になった」は過去の決定へ寄せ、「改善を求める」「詳細説明が欲しい」は除外を続ける扱いは従来通り。生成日時が反映日時より後になったら項目の状態だけで判定する。未反映・未取消の記録がある項目の除外、送信・取消成功時の再取得（invalidateDecisionQueries）、ホーム件数の数え直し、画面の見た目と文言は変更なし。

## Long-term data behavior
- **Refresh policy**: none scheduled. Data changes only when the external generator calls importdata / importsearch / importtoday; each import fully replaces the previous payload of its kind. gethome/search read the stored payloads as-is.
- **Growth**: bounded by the generator's payload sizes; search returns at most 50 results.
- **Ordering**: categories and items render in the order they appear in the imported payload; stuck items render in payload order; search results in doc insertion order.
- **Time semantics**: generated_at / measured_at / fetched_at are opaque timestamp strings supplied by the generator and displayed verbatim (no client-side recomputation or timezone conversion).

## Imagery
Imagery not needed: this is a text-and-count management index (numbers, lists, search excerpts); the brief names no visual subjects.

## Stage 3 (edit 2026-12-08): embedding existing spaces' screens
- Mapping (from the stage-3 brief, verbatim slugs): 進行中の作業 → タスク・スケジュール `tasuku-sukeziyurusupesu`, ガント `gantotiyatoxing-sukeziyuruguan-li-2`; チャットの状態 → 名簿・状態 `ming-bo-zhuang-tai-supesu`; 記録と手順 → 手順メモ `shou-shun-memo`; 生活の情報 → 読書管理 `du-shu-guan-li`, 買い物メモ `mai-iwu-memo`, 近隣店舗の営業状態 `jin-lin-dian-pu-noying-ye-zhuang-tai`. 決裁事項 keeps the stage-2 screen only. Excluded by the user's decision (2026-12-08): Dream日別まとめ `dream-ri-bie-matome` (stays independent), old archives タスク可視化（仮） `tasukuke-shi-hua-jia` and ガント旧版 `gantotiyatoxing-sukeziyuruguan-li`, and the relay page チャット中継 `tiyatutozhong-ji` — none are placed in the menu.
- Pre-embed check performed by the builder: every target slug exists under `~/workspace/ts-spaces/` with a `space.json` whose name matches the brief (verified 2026-12-08); their screens and data are not modified — this stage touches only guan-li-mu-ci's display/navigation.
- Display method: the brief's primary form (iframe embed of `/spaces/v2/<slug>/`, the platform space-serving route) was tried first and verified in the probe: the embedded frame did not render the existing space (broken-frame display in the audit browser, 2026-12-08). Per the brief's fallback clause, the shipped form is therefore a link: each external screen is a link card in the category page pointing at `/spaces/v2/<slug>/`, opening the original space itself in a new tab; closing that tab returns to 管理目次 (the return path). The existing spaces' own screens, data and operations are used as-is; no cross-space data is copied or written.
- In-category switching (hash `#/category/<key>/<sub>`, so back/reload restore the place): 進行中の作業 = list（作業項目の一覧, stage-2）/ task / gantt; 生活の情報 = today（今日の予定と状態, the home TodayBlock）/ reading / shopping / stores; 記録と手順 = list（記録項目の一覧, items filtered to category 記録と手順）/ memo; チャットの状態 has no sub-switch (roster screen plus the registry waiting summary).
- Registry waiting summary (the one new client-side count the brief adds): computed from the already-imported `items` data — unfinished items (state is neither 完了 nor 決済済み) with a non-empty waiting_on, totalled, split by waiting_on and by assignee, plus the subtotal whose waiting_on names 泉さん. The roster's own summary is produced by the roster screen itself (shown on the same page via the embed/link); the page carries a note explaining the two counting methods differ and that a mismatch between them is the 照合のずれ. No roster numbers are fetched or fabricated inside this artifact, because the roster data lives in the other space's own database.

## Rejected approaches
- **Tried**: client-side aggregation of counts from doc rows.
  **Why rejected**: the brief explicitly forbids recomputing counts on the screen side; imported numbers are displayed as-is. (Stage-3 exception: only the new registry waiting summary on the チャットの状態 page counts from item data, as the stage-3 brief explicitly orders.)
- **Tried (stage 1)**: embedding existing spaces' screens in the menu.
  **Why rejected then**: explicitly deferred to a later stage by the stage-1 brief. Stage 3 (above) is that later stage and now implements it.
