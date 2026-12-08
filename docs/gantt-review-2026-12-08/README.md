# ガント現行ファイル一覧（GPT確認用、2026-12-08）

このフォルダのファイルは、2026-12-08時点の現行ファイルをそのまま写したものである。省略・要約・書き換えはしていない。各ファイルの実際の保存先と、現在稼働している版は次の通りである。

2026-12-08 23:59の泉さんの指示による締切任意化の修正で、タスク・スケジュールスペースとガントスペースの実装ファイルを修正後の版へ更新した（修正の記録は docs/締切任意化の修正記録-2026-12-08.md）。更新したファイルとSHA-256は次の通りである。

- `task-space/schema.ts`：8dd0fc20049de784997de1703522572da422f6ab9cc92aeea7c64acc47affaca
- `task-space/actions.ts`：e37470376312d105ee991014990ffb55ab619dd49ab5fac3b6e7d878bcc7e530
- `task-space/App.tsx`：34d8fe2c1cde91f853d516e01e0acc129cdc24a6ae0f3d61772e19c404ae891a
- `task-space/Widget.tsx`：9ed9b79f9e3f66297216759123b12593c36f33161404313baff499e2386ffce5
- `task-space/0029_allow_null_project_deadline.sql`（新規）：c288d5619ce15fb283fd9e2c02448c9a8734104c0ee30145d2f26b4cb4af9ba0
- `gantt-space/schema.ts`：acfccd129653b2212554e7937af8e520bef91c06863997617f8d0d9334d311f6
- `gantt-space/actions.ts`：f8abfe98d7967195754f7a01849d63d127a008337e5b16df3ebc3a95e915d54b
- `gantt-space/App.tsx`（新規）：bf2c324a6d66493887195cbfebfd722fb65e96085285718adf039e68ea903486
- `gantt-space/0012_make_project_deadline_nullable.sql`（新規）：2ba3c3189339090a54eeeb6ae17c70500af4e0322ed6c1ad25f7c5884bca9314

プラグイン（設置版0.6.2）、data.json、写しの作成・検証の処理のファイルは変更していない。

## プラグイン（ガント共有版）

- `plugin-gantt-shared-prototype/main.js`
  - 実際の保存先：メイン保管庫 `.obsidian/plugins/gantt-shared-prototype/main.js`（PC上 `D:\Obsidian\メイン保管庫\.obsidian\plugins\gantt-shared-prototype\main.js`）
  - 現在稼働している版：0.6.2（設置版。Obsidianが読み込むのはこの版である）
  - SHA-256：8026cd53f34870bac87ae13872d2ad3f52ebe64b8743fc98c40ad0a18ec6563c
- `plugin-gantt-shared-prototype/manifest.json`
  - 実際の保存先：メイン保管庫 `.obsidian/plugins/gantt-shared-prototype/manifest.json`
  - 現在稼働している版：0.6.2
  - SHA-256：1127e61ab213c7605768e24844bdae8eda7e42e1baa7b7f5ca3a2caf20e84432
- 配布用の写しはメイン保管庫 `ガント共有版/gantt-shared-prototype/` にあり、その版は0.7.1である（manifest.jsonで確認）。設置版0.6.2とは版がずれている。

## データ

- `data.json`
  - 実際の保存先：メイン保管庫 `ガント共有版/data.json`（PC上 `D:\Obsidian\メイン保管庫\ガント共有版\data.json`）
  - 現在の版：作品10件、工程37件、実測4件、報告2件。「七日間の買い物」の締切を外した後の版である（deadlineはnull）
  - SHA-256：e6397a6f0e17e9b29c5a460be537431b2dc5403f416a6ec1e821eb92f9b8fc92
  - Git：PC側コミット dcdeaa1a3d1a4a6f550ac2321bfe3368ccc0af7f、リモート側コミット 9a98a77bf51971c7118c9796eaedbf29b0ed8d0e（izumi-fumiko/Obsidian-Main2、ブロブ一致を確認済み）

## タスク・スケジュールスペースの実装

スペース名はタスク・スケジュールスペース（slug: tasuku-sukeziyurusupesu、platformVersion 33）。実測一覧の版数は7である。実装ファイルの実際の保存先は `~/workspace/ts-spaces/tasuku-sukeziyurusupesu/` 配下である。

- `task-space/actions.ts`（`server/src/actions.ts`）：作品の登録・更新（createproject、updateproject）と実測の反映（setmeasurements等）の実装。SHA-256：e6319ca8b4975fade2956b50f82110ffefbc7f7a96d7259b51b97e450ec4a1a2
- `task-space/schema.ts`（`server/src/schema.ts`）：作品と締切の列の定義。SHA-256：7eefb704fdb0218d4709dd3c21752166fcb8a34375edf5fe7076d61c7592485e
- `task-space/App.tsx`（`client/src/App.tsx`）：締切表示と残り日数計算を含む画面の実装。SHA-256：451289d372b99d466d66790485e64d0963ae9252ee4ba11eb4f3e4ad2e0a174e
- `task-space/Widget.tsx`（`client/src/Widget.tsx`）：ウィジェット側の締切表示の実装。SHA-256：4f215b863a7dcbb51af55ef9671506cc5141e29facab3fa23fa55123c4cf052a

## ガントスペースの実装

スペース名はガントチャート型スケジュール管理（slug: gantotiyatoxing-sukeziyuruguan-li-2、platformVersion 33）。実測一覧の版数は7、ハッシュは1a9784cc1ddbc44425ef19bbc35ec5ce763f5135400f2ffc025caf2bcf24b7fcである。実装ファイルの実際の保存先は `~/workspace/ts-spaces/gantotiyatoxing-sukeziyuruguan-li-2/` 配下である。

- `gantt-space/actions.ts`（`server/src/actions.ts`）：作品の登録・更新と実測の反映（setmeasurements、版数確認と二重実行防止付き）の実装。SHA-256：9c1cb8fb941f611eb8eaaa86ddea1fd744941a461d77b99e1eaab930371496c8
- `gantt-space/schema.ts`（`server/src/schema.ts`）：作品と締切の列の定義。SHA-256：1e52bdd6adb56dcbeaf04e2d3a992073fda23352755de646403d467674575f48

## 写しの作成・検証の処理

実際の保存先は `~/workspace/goals/gantt-chart-for-izumi-and-oshida-s-creative-works/` 配下である。

- `copy-verify/gantt-copy-to-expllllly__daily@23:00:00.md`（`crons/daily/`）：えくぷり保管庫への一方向コピーの定時タスク定義（毎日23:00:00）。SHA-256：569accc88478e71dfcd0413bd35f8368717f93cb4ee227406c0a6e0b3f569738
- `copy-verify/gantt-measurement-intake__daily@23:00:00.md`（`crons/daily/`）：実測の夜間取り込みの定時タスク定義（毎日23:00:00）。SHA-256：4690299f7e492a67d9e959558afa536d251a5ad477f6a1bb67a82bc5788459bf
- `copy-verify/gantt-expl-copy-verify-20261208__runonce@2026-12-08T23:05:00.md`（`crons/runonce/`）：写しの検証の1回実行の定時タスク定義（2026-12-08 23:05:00、実行済み）。SHA-256：c3a5b794a08716a83d738ae4c22f88ee4391aa0d5180687c6f7d8a07ec316096
- `copy-verify/copy_to_expl.py`（`hidden_files/copy_to_expl.py`）：えくぷり保管庫への写しを作成するスクリプト（PCへ送って実行する）。SHA-256：d4c871ffbe9099d24895adc53f52fd2cb3b4f881634a9faabfa95c0d567860db
- `copy-verify/copy_state_probe.py`（`hidden_files/copy_state_probe.py`）：写しの状態を調べるスクリプト。SHA-256：99c7efc5d13eacd7f9cba41ef40359ba7ed75dc7b0a79d97499a32cd79659379
- `copy-verify/pc_verify_expl.py`（`hidden_files/audit-fix-2026-12-08/pc_verify_expl.py`）：写しの検証スクリプト。SHA-256：0b571eacdde0fe363e9a7d4c2800f4e06654bde43a98242c7c2cc8dc1ebbb592
- `copy-verify/pc_verify_night.py`（`hidden_files/audit-fix-2026-12-08/pc_verify_night.py`）：夜間検証のスクリプト。SHA-256：2a0fefb45e99127b50637aeaab0a675b254dfbe17a62b5c628a4ea12cd590761

## 締切なしの扱いの現在の状態（2026-12-08）

- data.jsonでは「七日間の買い物」のdeadlineをnullとした。プラグイン0.6.2はdeadlineが無い作品を「締切なし」と表示する形になっている。
- 両スペースのupdateprojectとcreateprojectはdeadlineを必須の日付文字列としており、nullは「Deadline: Required.」で拒否される。両スペースでは締切なしにできないため、表示上の締切2026-12-10が残っている。2010-12-10は3か所すべてから外した。
- メモは3か所で同じ文面にした。応募を取りやめた経緯をメモに残した。
