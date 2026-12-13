#!/usr/bin/env bash
# 手元で見るための静的サーバー。ES モジュールは file:// では動かないので、これで配信して
# http://127.0.0.1:8000/ を開く。Ctrl+C で止めるとコンテナも消える。
#
#   bash scripts/serve.sh          ポート 8000
#   bash scripts/serve.sh 8080     ポートを変える
#
# コンテナはリポジトリを読み取り専用でマウントし、この PC の中（127.0.0.1）にだけ公開する。
set -eu
cd "$(dirname "$0")/.."
. scripts/_images.sh
ROOT=$(pwd -W 2>/dev/null || pwd)
PORT=${1:-8000}
need_image "$NODE_IMAGE"

echo "http://127.0.0.1:${PORT}/ を開いてください（Ctrl+C で止める）"
MSYS_NO_PATHCONV=1 docker run --rm --pull never --init --label "$DOCKER_LABEL" \
  --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 \
  -p "127.0.0.1:${PORT}:8000" -v "$ROOT:/work:ro" -w /work \
  "$NODE_IMAGE" node tools/serve.mjs /work 8000
