#!/usr/bin/env bash
# Claude が Bash・PowerShell で打つ docker のコマンドのうち、停止したコンテナを残すもの・暗黙に pull するものを止める
# （.claude/settings.json の PreToolUse から呼ぶ。テストは scripts/test-hooks.sh）。
#
#   止めるもの: --rm の無い docker run（docker container run・docker compose run を含む）、
#               --pull never の無い docker run（手元に無いイメージを黙って取りに行く。pull は docker pull で、確認を経て行う）、
#               docker create・docker compose up（停止したコンテナが残る）、
#               docker build・docker buildx build・docker compose build / pull（このリポジトリではイメージを作らない。
#               使うのは scripts/_images.sh に固定した、手元にあるイメージだけ）
#
# テスト・画面の確認・手元のサーバーは scripts/test.sh・scripts/e2e.sh・scripts/serve.sh で動かす（--rm と --pull never が付く）。
# 直に docker run を書く時も両方を付ける。
#
# 入力の JSON を厳密には解析しない（jq の無い Git Bash で動かすため）。コマンドを && || ; 改行と、前後に空白のある | で区切り、
# 区切りごとに見る。文字列の中の「docker run」にも反応するので、文書の中を探す時は Bash の grep ではなく Grep ツールを使う
# （CLAUDE.md の「はまりどころ」）。止めたら終了コード 2 で、理由は Claude に渡る。
set -u

input=$(cat)
segments=$(printf '%s' "$input" |
  # 説明の欄（description）は見ない（「--rm」と書いてあるだけで通してしまうため）
  sed -E 's/"description"[[:space:]]*:[[:space:]]*"([^"\\]|\\.)*"//g' |
  # JSON の改行（\n）を本物の改行に
  sed 's/\\n/\n/g' |
  # 行継続（行末の \ と、PowerShell の `）をつなげる
  sed -E -e ':a' -e '/(\\+|`)$/{N;s/(\\+|`)\n/ /;ba}' |
  # 区切り記号で分ける（| は前後に空白がある時だけ。引用符の中の a|b で切らない）
  sed -E 's/(&&|\|\||;|[[:space:]]\|[[:space:]])/\n/g')

# docker 本体（docker.exe も）と、サブコマンドの前に付くグローバルオプション（--context x、-H x、--debug など）
d='(^|[^[:alnum:]_.-])docker(\.exe)?([[:space:]]+--?[A-Za-z][A-Za-z-]*([= ][^-[:space:]][^[:space:]]*)?)*[[:space:]]+'
# compose のサブコマンドは、compose の直後（間にあってよいのは -f x・--profile x のようなオプションだけ）のものだけを見る。
# 後ろの語まで見ると、サービスの名前（build など）をサブコマンドと取り違える
opts='([[:space:]]+-[^[:space:]]+([[:space:]]+[^-[:space:]][^[:space:]]*)?)*[[:space:]]+'
compose="${d}compose${opts}"
legacy="(^|[^[:alnum:]_.-])docker-compose${opts}"
end='([^[:alnum:]_-]|$)'
plain_run_re="${d}(container[[:space:]]+)?run${end}"
run_re="${plain_run_re}|${compose}run${end}|${legacy}run${end}"
never_re="${d}(container[[:space:]]+)?create${end}|${compose}up${end}|${legacy}up${end}"
build_re="${d}(image[[:space:]]+|buildx[[:space:]]+)?build${end}|${compose}(build|pull)${end}|${legacy}(build|pull)${end}"

block() {
  echo "docker_guard: $1 止めた区切り: $(printf '%s' "$2" | cut -c1-160)" >&2
  exit 2
}

while IFS= read -r seg; do
  if printf '%s\n' "$seg" | grep -Eq -- "$never_re"; then
    block "docker create・docker compose up は使わない（停止したコンテナが残る）。scripts/test.sh・scripts/e2e.sh・scripts/serve.sh か、docker run --rm --pull never で動かす。" "$seg"
  fi
  if printf '%s\n' "$seg" | grep -Eq -- "$build_re"; then
    block "docker build・compose build・compose pull は使わない（このリポジトリではイメージを作らない。イメージを替える時は update-dependencies スキルの手順で、ダイジェストを指定して明示的に pull する）。" "$seg"
  fi
  printf '%s\n' "$seg" | grep -Eq -- "$run_re" || continue
  if ! printf '%s\n' "$seg" | grep -Eq -- '(^|[[:space:]])--rm([[:space:]=]|$)'; then
    block "--rm の無い docker run・compose run は使わない（停止したコンテナが残る）。" "$seg"
  fi
  # compose run には --pull が無いので、docker run・docker container run だけを見る
  if printf '%s\n' "$seg" | grep -Eq -- "$plain_run_re" &&
     ! printf '%s\n' "$seg" | grep -Eq -- '(^|[[:space:]])--pull([[:space:]]+|=)never([^[:alnum:]_-]|$)'; then
    block "--pull never の無い docker run は使わない（手元に無いイメージを黙って取りに行く。取るなら docker pull で、確認を経て）。" "$seg"
  fi
done <<EOF
$segments
EOF
exit 0
