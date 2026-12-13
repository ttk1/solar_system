#!/usr/bin/env bash
# このリポジトリが使う Docker イメージを取得する。クローンした後に、人が 1 回だけ実行する。
#
#   bash scripts/pull-images.sh          手元で見る（serve）・テストに使う Node のイメージだけ（約 170 MB）
#   bash scripts/pull-images.sh --all    画面の確認（e2e）に使う Playwright のイメージも（約 2.5 GB）
#
# 取るのは scripts/_images.sh に版とダイジェストで固定したものだけ。ダイジェストを指定して取るので、
# レジストリの側でタグが差し替えられていても、固定した中身と違うものは入らない。既に手元にあれば何もしない。
# 版を上げる時には使わない（update-dependencies スキルの手順で、公開日を確かめてから固定し直す）。
set -eu
cd "$(dirname "$0")/.."
. scripts/_images.sh

case "${1:-}" in
  '') images=("$NODE_IMAGE") ;;
  --all) images=("$NODE_IMAGE" "$PW_IMAGE") ;;
  *) echo "不明な引数: $1（--all か、引数なし）" >&2; exit 2 ;;
esac

if ! command -v docker >/dev/null 2>&1; then
  echo "docker が見つかりません。Docker（Docker Desktop など）を入れて、起動してから実行してください。" >&2
  exit 1
fi
if ! docker version --format '{{.Server.Version}}' >/dev/null 2>&1; then
  echo "Docker が起動していません。起動してから、もう一度実行してください。" >&2
  exit 1
fi

for img in "${images[@]}"; do
  if have_image "$img"; then
    echo "手元にあります: $img"
  else
    echo "取得します: $img"
    docker pull "$img"
  fi
done
