#!/usr/bin/env bash
# 構文チェック・import の解決・同梱物のハッシュ照合・単体テストを、使い捨てのコンテナの中で回す。
#
#   bash scripts/test.sh                 全部
#   bash scripts/test.sh --only check    構文・import・ハッシュだけ（速い）
#   bash scripts/test.sh --only test     単体テストだけ
#   bash scripts/test.sh --grep 日食     名前に当たるテストだけ（node --test --test-name-pattern）
#   bash scripts/test.sh --long          長いテスト（tests/long/。元期から 1000 年離れた日食・月食・月。約 1 分）も回す。
#                                        ほかの引数と組み合わせられる（--only check の時は、テストを回さないので効かない）
#
# コンテナはネットワークなし・読み取り専用のマウント・非 root・全 capability なし。ホストでは docker を呼ぶだけ。
set -eu
cd "$(dirname "$0")/.."
. scripts/_images.sh
ROOT=$(pwd -W 2>/dev/null || pwd)
need_image "$NODE_IMAGE"

only=all
grep_pat=
files='tests/*.test.mjs'
while [ $# -gt 0 ]; do
  case "$1" in
    --only)
      case "${2:-}" in
        check|test) only=$2 ;;
        *) echo "--only には check か test を指定する（指定: ${2:-なし}）" >&2; exit 2 ;;
      esac
      shift 2 ;;
    --grep) grep_pat=$2; shift 2 ;;
    --long) files='tests/*.test.mjs tests/long/*.test.mjs'; shift ;;
    *) echo "不明な引数: $1" >&2; exit 2 ;;
  esac
done

run() {
  MSYS_NO_PATHCONV=1 docker run --rm --pull never --network none --label "$DOCKER_LABEL" \
    --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 \
    -v "$ROOT:/work:ro" -w /work "$NODE_IMAGE" "$@"
}

if [ "$only" = all ] || [ "$only" = check ]; then
  run node --experimental-vm-modules --no-warnings tools/check.mjs
fi
if [ "$only" = all ] || [ "$only" = test ]; then
  if [ -n "$grep_pat" ]; then
    # $files の glob は node --test がコンテナの中で展開する。ホストの shell では展開させない（set -f）で、空白で分けて渡す
    set -f
    # shellcheck disable=SC2086
    run node --test --test-name-pattern "$grep_pat" $files
    set +f
  else
    set -f
    # shellcheck disable=SC2086
    run node --test $files
    set +f
  fi
fi
