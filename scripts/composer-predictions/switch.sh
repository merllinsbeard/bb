#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BB="${BB_COMMAND:-$HOME/.local/share/bb/bin/bb}"
STATE="${PREDICTIONS_STATE:-$HOME/.local/state/composer-predictions}"
FORKS=(composer-predictions codex-predictions claude-predictions)
declare -A BUILTIN=([codex-predictions]=provider-codex [claude-predictions]=provider-claude-code)

plugins() { "$BB" plugin list --json; }

field() {
  plugins | python3 -c '
import json, sys
found = json.load(sys.stdin)
found = found if isinstance(found, list) else found["plugins"]
plugin = next((p for p in found if p["id"] == sys.argv[1]), {})
print(plugin.get(sys.argv[2], "missing"))' "$1" "$2"
}

read_settings() {
  "$BB" plugin config "$1" --json | python3 -c '
import json, sys
for key, value in json.load(sys.stdin)["values"].items():
    if value is not None and value != "":
        print(key, value if isinstance(value, str) else json.dumps(value), sep="\t")'
}

write_settings() {
  local key value
  while IFS=$'\t' read -r key value; do
    [ -z "$key" ] || "$BB" plugin config "$1" set "$key" "$value" >/dev/null
  done
}

start() {
  if [ "$(field "$1" status)" = missing ]; then
    "$BB" plugin install "$ROOT/plugins/$1" --yes >/dev/null
  else
    "$BB" plugin enable "$1" >/dev/null
  fi
  running "$1"
}

running() {
  local id
  for id in "$@"; do
    [ "$(field "$id" status)" = running ] || return 1
  done
}

codex_writes() {
  "$BB" settings ai-services show --json | python3 -c '
import json, sys
for task, choice in json.load(sys.stdin)["selections"].items():
    if choice.get("pluginId") in ("provider-codex", "codex-predictions"):
        print(task)' |
    while read -r task; do
      "$BB" settings ai-services set "$task" codex >/dev/null
    done
}

app_version() { "$BB" --version; }

answers() {
  local thread reply
  thread="$("$BB" thread spawn --project proj_personal --visibility hidden \
    --title "Composer predictions check" --permission-mode accept-edits \
    --provider "$1" --model "$2" --reasoning-level low \
    --prompt "Reply with the single word READY." --json |
    python3 -c 'import json, sys; data = json.load(sys.stdin); print(data.get("thread", data)["id"])')"
  "$BB" thread wait "$thread" --timeout 90 >/dev/null || true
  reply="$("$BB" thread output "$thread" || true)"
  "$BB" thread delete "$thread" --yes >/dev/null || true
  [[ "$reply" == *READY* ]]
}

fall_back() {
  off
  "$BB" push-notifications send --title "Подсказки в bb выключены" --body "$1" >/dev/null || true
}

guard() {
  [ -f "$STATE/on" ] && plugins >/dev/null 2>&1 || return 0
  local attempt version
  for attempt in 1 2 3; do
    ! running "${FORKS[@]}" || break
    [ "$attempt" -lt 3 ] || {
      fall_back "Наш плагин не запустился, вернул встроенные Codex и Claude."
      return 0
    }
    sleep 15
  done
  version="$(app_version)"
  [ "$version" != "$(cat "$STATE/on")" ] || return 0
  if answers codex gpt-6-luna && answers claude-code claude-haiku-5-5; then
    echo "$version" >"$STATE/on"
    echo "checked with bb $version"
  else
    fall_back "После обновления bb агенты не ответили, вернул встроенные Codex и Claude."
  fi
}

off() {
  rm -f "$STATE/on"
  local fork
  for fork in "${FORKS[@]}"; do
    [ "$(field "$fork" status)" = missing ] ||
      "$BB" plugin disable "$fork" >/dev/null || true
    [ -z "${BUILTIN[$fork]:-}" ] || "$BB" plugin enable "${BUILTIN[$fork]}" >/dev/null
  done
  running provider-codex provider-claude-code
  codex_writes
  echo "built-in plugins are back"
}

on() {
  mkdir -p "$STATE"
  local fork builtin settings
  for fork in "${FORKS[@]}"; do
    builtin="${BUILTIN[$fork]:-}"
    settings=""
    if [ -n "$builtin" ] && running "$builtin"; then
      settings="$(read_settings "$builtin")"
      "$BB" plugin disable "$builtin" >/dev/null
    fi
    if ! start "$fork" || ! write_settings "$fork" <<<"$settings"; then
      echo "$fork did not start" >&2
      off
      return 1
    fi
  done
  codex_writes
  app_version >"$STATE/on"
  echo "predictions are on"
}

case "${1:-}" in
  on) on ;;
  off) off ;;
  guard) guard ;;
  *) echo "usage: switch.sh on|off|guard" >&2; exit 2 ;;
esac
