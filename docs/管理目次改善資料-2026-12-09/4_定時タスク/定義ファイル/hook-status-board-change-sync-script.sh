#!/usr/bin/env bash
set -euo pipefail
source "$HATCH_HOOK_RUNTIME"

BOARD="$HOME/workspace/連絡フォルダ/状態ボード.md"
STATE_DIR="$HOME/hooks/state"
STATE_FILE="$STATE_DIR/status-board-change.hash"
mkdir -p "$STATE_DIR"

if [[ ! -f "$BOARD" ]]; then
  log "board file missing" '{}'
  silent "状態ボードのファイルが見つかりません" '{}'
  exit 0
fi

CURRENT_HASH="$(python3 - "$BOARD" <<'PYEOF'
import hashlib, sys
text = open(sys.argv[1], encoding="utf-8").read()
lines = text.splitlines()
section = []
in_section = False
for line in lines:
    if line.startswith("## "):
        if in_section:
            break
        if "現在の状態" in line:
            in_section = True
    if in_section:
        section.append(line)
print(hashlib.sha256("\n".join(section).encode("utf-8")).hexdigest())
PYEOF
)"

if [[ ! -f "$STATE_FILE" ]]; then
  if [[ "${HATCH_HOOK_DRY_RUN:-0}" != "1" ]]; then
    printf '%s' "$CURRENT_HASH" > "$STATE_FILE"
  fi
  log "baseline recorded" "{\"hash\":\"$CURRENT_HASH\"}"
  silent "初回の基準を記録しました" '{}'
  exit 0
fi

STORED_HASH="$(cat "$STATE_FILE")"

if [[ "$CURRENT_HASH" == "$STORED_HASH" ]]; then
  silent "現在の状態の節に変化はありません" '{}'
  exit 0
fi

if [[ "${HATCH_HOOK_DRY_RUN:-0}" != "1" ]]; then
  printf '%s' "$CURRENT_HASH" > "$STATE_FILE"
fi
log "section changed" "{\"hash\":\"$CURRENT_HASH\"}"
wake "状態ボードの「現在の状態」の節が書き換えられました" '{"board":"~/workspace/連絡フォルダ/状態ボード.md"}'
