#!/usr/bin/env bash
set -euo pipefail
source "$HATCH_HOOK_RUNTIME"

# デスクトップ版ツールのホーム3ファイルの変更をSSHで検知する。
# ファイル側の変更で wake する。スペース側の変更はスクリプトから見えないため、
# 前回の wake から3時間経ったら、スペース側の変更を拾うために wake する。
STATE_DIR="$HOME/hooks/state"
STATE_FILE="$STATE_DIR/space-desktop-sync-watch.state"
mkdir -p "$STATE_DIR"

SSH_OPTS=(-o UserKnownHostsFile=/home/hatch/.ssh/known_hosts -o "ProxyCommand=nc -X connect -x 【伏せ字:プロキシ名1】 %h %p" -i /home/hatch/.ssh/id_ed25519 -o ConnectTimeout=10)

HASHES=$(ssh "${SSH_OPTS[@]}" muse@【伏せ字:IPアドレス1】 "powershell -NoProfile -Command \"\$d='D:\Obsidian\メイン保管庫\ツール\生活・作業管理ツール\Ver.4_ホームと機能選択\保存データ'; foreach (\$n in @('ホーム状態データ.json','ホームおすすめデータ.json','ホームタスクデータ.json')) { \$p=Join-Path \$d \$n; if (Test-Path -LiteralPath \$p) { Write-Output (Get-FileHash -LiteralPath \$p -Algorithm SHA256).Hash } else { Write-Output 'missing' } }\"" 2>/dev/null || echo "ssh-failed")

if [[ "$HASHES" == "ssh-failed" ]]; then
  log "ssh failed" '{}'
  silent "PCへ接続できず、ファイルの変更を確認できませんでした" '{}'
  exit 0
fi

CURRENT=$(printf '%s' "$HASHES" | sha256sum | cut -d' ' -f1)
NOW=$(date +%s)

PREV_HASH=""
LAST_WAKE=""
if [[ -f "$STATE_FILE" ]]; then
  PREV_HASH=$(sed -n '1p' "$STATE_FILE")
  LAST_WAKE=$(sed -n '2p' "$STATE_FILE")
fi

if [[ -z "$PREV_HASH" ]]; then
  if [[ "${HATCH_HOOK_DRY_RUN:-0}" != "1" ]]; then
    printf '%s\n%s\n' "$CURRENT" "$NOW" > "$STATE_FILE"
  fi
  wake "初回の基準を記録し、同期を1回行います" '{}'
elif [[ "$CURRENT" != "$PREV_HASH" ]]; then
  if [[ "${HATCH_HOOK_DRY_RUN:-0}" != "1" ]]; then
    printf '%s\n%s\n' "$CURRENT" "$NOW" > "$STATE_FILE"
  fi
  wake "デスクトップ版ツールのファイルが変わりました" '{}'
elif [[ -n "$LAST_WAKE" ]] && (( NOW - LAST_WAKE >= 10800 )); then
  if [[ "${HATCH_HOOK_DRY_RUN:-0}" != "1" ]]; then
    printf '%s\n%s\n' "$CURRENT" "$NOW" > "$STATE_FILE"
  fi
  wake "前回の同期から3時間経ち、スペース側の変更を拾います" '{}'
else
  silent "ファイルに変更はありません" '{}'
fi
