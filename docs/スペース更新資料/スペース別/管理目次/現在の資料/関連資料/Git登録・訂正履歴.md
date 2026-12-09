# Git登録・訂正履歴

今回の保管庫・フォルダ・リポジトリの取り違えに関係するコミットの記録です。GitHub側を読み直して確認した事実を記録します。

## コミット一覧

| コミットID | リポジトリ | ブランチ | 内容 |
|---|---|---|---|
| c7ebbcc9fe8bb67e615853b4ae6e9b7950689ec8 | izumi-fumiko/Obsidian-Main2（非公開） | main | 誤記と訂正漏れに関係するファイル一式の登録。変更20件（新規10件、更新10件）。push済み |
| 76b6b1587e6c（短縮） | izumi-fumiko/Obsidian-Main2 | main | c7ebbcc9 の後に泉さんがpushした時点の先端。c7ebbcc9 はその親として履歴に入っている |
| ddd8ca0b7303494577511f46aa660603b37b4a8a | izumi-fumiko/Obsidian-Main2 | main | c7ebbcc9 の取り消しコミット。push済み。取り消しにより Muse/TOOLS.md は存在せず、Muse/AGENTS.md は登録前の内容に戻っている |
| d9b96c760bcb34395d4a25e83b5ab3802cd0ff51 | izumi-fumiko/shared-docs-public（公開） | main | docs/誤記と訂正漏れの関係ファイル/ 配下へ28件を追加。指定26件と、追加された日次メモリ2件（memory/2026-11-01.md、memory/2026-11-03.md） |
| 0aade71452b75a2e14d1bf1c3cb0b265dd643389 | izumi-fumiko/shared-docs-public | main | 日次メモリ1件（2026-11-01.md）の削除 |
| d00f7b3fca5fc10685faa655a777a7a0527cecc4 | izumi-fumiko/shared-docs-public | main | 日次メモリ1件（2026-11-03.md）の削除。作業開始時点のHEAD |
| 04ecdbae365b9c973c33f8329c697ffe7f3530e1 | izumi-fumiko/shared-docs-public | main | スペース確認資料の伏せ字への修正と手順書の規則追加。変更11ファイル |
| 4bdad9135e513069cedb4129be470034837128b9 | izumi-fumiko/shared-docs-public | main | スペース確認資料の更新記録.md の保存の欄の記録。変更1ファイル |
| 2d913f0f5276fb46b80ec953bc2182dec5371110 | izumi-fumiko/shared-docs-public | main | ルールファイルの更新（保管庫・フォルダ・リポジトリの区別と保存先の決め方、名称の確認）。変更は docs/AGENTS.md と docs/wording-1.00.md の2件 |

## 伏せ字修正12ファイルの内訳

「伏せ字修正が12ファイルに反映された」という報告と、「4bdad913の変更ファイルは1件」という調査報告は、どちらも実際のコミットと一致します。数え方の違いです。

- 04ecdbae の変更11ファイル：手順書2件（GPT・CodeX向け確認資料の作成手順.md、Muse向け運用手順.md）、構成一覧.md、更新記録.md、確認結果.md、App.tsx 3件（現在の資料、変更前、変更後）、actions.ts 3件（現在の資料、変更前、変更後）
- 4bdad913 の変更1ファイル：更新記録.md
- 合計12件

修正前の内容はGit履歴上の旧コミット（a9643af5、c9aadcce）に残っています。履歴の書き換えは行われていません。

## 誤記資料28件の内訳

d9b96c76 の28件の内訳は、指定26件（AGENTS.md、TOOLS.md、tools配下7件、rules配下9件、PC操作の手順-2.00.md、設計と考え方-2026-11-21.md、点検の手順-1.00.md、点検の運用記録.md、点検候補記録.json、GOAL.md、2026-11-03の残存ファイル一覧のJSON）と、追加された日次メモリ2件です。日次メモリ2件は 0aade714 と d00f7b3f で削除され、現在のツリーには存在しません。履歴には残っています。

## メイン保管庫のGit状態（2026-12-09 16:02時点の確認）

- PC側：ローカルHEADと origin/main はどちらも ddd8ca0b。未コミットの変更5件と未追跡1件（デイリーノート-2026年12月09日.md）
- GitHub側：mainの先端は 04ac7b2b（vault backup: 2026-12-09 16:02:35）。履歴は 04ac7b2b、a3413641（マージコミット）、5c171b2b、ddd8ca0b、76b6b158、c7ebbcc9 の順。取り消しコミット ddd8ca0b はリモートに反映されている
- PC側はGitHub側より3コミット遅れており、PC側はまだ取り込んでいない
- Muse/AGENTS.md はGitHub側とPC側のどちらにも存在する（131行、~/AGENTS.md とは別の内容）。Muse/TOOLS.md はどちらにも存在しない
