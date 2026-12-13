#!/usr/bin/env bash
# 画面の確認。Playwright 公式イメージの中の Chromium でページを開き、コンソールのエラー・CSP 違反・外部への通信が
# 無いことを確かめて、shots/（管理外）にスクリーンショットを撮る。引数は tools/e2e.mjs の冒頭を参照。
#
#   bash scripts/e2e.sh                         決まった場面を全部
#   bash scripts/e2e.sh --only boot,saturn      選んだ場面だけ
#   bash scripts/e2e.sh --shot 'x=?t=2030-06-01T08:07Z&jump=1&focus=3'   その場の場面を撮る → shots/x.png
#
# コンテナはネットワークなし・リポジトリは読み取り専用・書けるのは shots/ だけ。ホストでは docker を呼ぶだけ。
set -eu
cd "$(dirname "$0")/.."
. scripts/_images.sh
ROOT=$(pwd -W 2>/dev/null || pwd)
need_image "$PW_IMAGE"
mkdir -p shots

MSYS_NO_PATHCONV=1 docker run --rm --pull never --network none --label "$DOCKER_LABEL" \
  --cap-drop ALL --security-opt no-new-privileges --user pwuser -e HOME=/tmp \
  -v "$ROOT:/work:ro" -v "$ROOT/shots:/shots" -w /work \
  "$PW_IMAGE" node tools/e2e.mjs "$@"
