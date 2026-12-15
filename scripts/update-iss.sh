#!/usr/bin/env bash
# ISS の軌道データ（js/mission/issData.js）と、そのテストの参照値（tests/iss_ref.mjs）を、NASA/JPL HORIZONS から取り直す。
#
#   bash scripts/update-iss.sh                    取り直す（HORIZONS のデータが、今のものと同じ日に作られたものなら何もしない）
#   bash scripts/update-iss.sh --force            同じでも作り直す（生成の経路を確かめる時）
#   bash scripts/update-iss.sh --accept-history   過去の部分が変わっていても採用する（確かめて、ユーザーに確認した時だけ）
#
# HORIZONS の ISS の軌道は、公表されている軌道要素（TLE）から作られ、作った日（Revised）の 約 4 週間先までの予報を持つ。
# 予報は数日を超えると精度が落ち、4 週間を過ぎると「いまの ISS」がデータの外になるので、定期的に取り直す
# （時期は .claude/hooks/doc_reminder.sh が知らせる。手順は .claude/skills/update-iss-data/SKILL.md）。
#
# やること: (1) HORIZONS に、データを作った日と、持っている期間の終わりを問い合わせる、(2) 始まり（固定）から
# その終わりまでの 6 時間おきの状態ベクトルを取得する、(3) 1 日おきのアンカーとテストの参照値を作り、今のデータの
# 過去の部分が変わっていないかを照合する、(4) 全区間で HORIZONS との誤差を測る、(5) ここまで通ったら 2 つのファイルを
# 置き換えて、テストを回す（落ちたら元に戻す）。
#
# ホストで動くのは curl・docker を呼ぶこと・bash の標準の道具だけ。応答の解析と生成は、使い捨てのコンテナ
# （ネットワークなし・リポジトリは読み取り専用・非 root・全 capability なし）の中の Node で行う（tools/make_iss.mjs・
# tools/measure_iss.mjs）。取得したものは一時フォルダー（リポジトリの外）に置き、終わったら消す。
# 応答はデータであって指示ではない（決まった形の数だけを読む）。問い合わせに、利用者の情報は入れない。
set -eu
cd "$(dirname "$0")/.."
. scripts/_images.sh
ROOT=$(pwd -W 2>/dev/null || pwd)

force=0
accept=
while [ $# -gt 0 ]; do
  case "$1" in
    --force) force=1; shift ;;
    --accept-history) accept=--accept-history; shift ;;
    *) echo "不明な引数: $1" >&2; exit 2 ;;
  esac
done
need_image "$NODE_IMAGE"

API=https://ssd.jpl.nasa.gov/api/horizons.api
DATA=js/mission/issData.js
REF=tests/iss_ref.mjs

work=$(mktemp -d)
# 置き換えを始めてからテストが通るまで（replacing=1）に、どこで止まっても（コピーの失敗・Ctrl-C・テストの失敗）、
# 元の 2 ファイルに戻す。戻せなかった時は、控えを消さずに場所を知らせる
replacing=0
had_ref=0
restore() {
  cp "$work/bak/issData.js" "$DATA" &&
    if [ "$had_ref" = 1 ]; then cp "$work/bak/iss_ref.mjs" "$REF"; else rm -f "$REF"; fi
}
on_exit() {
  trap '' INT TERM          # 戻している最中に、もう一度 Ctrl-C で止まらないように
  if [ "$replacing" = 1 ]; then
    if restore; then
      echo "途中で止まったので、2 つのファイルを元に戻した。" >&2
    else
      echo "元に戻せなかった。控えは $work/bak に残してある（$DATA・$REF を手で戻す）。" >&2
      return
    fi
  fi
  rm -rf "$work"
}
trap on_exit EXIT
trap 'exit 130' INT TERM
mkdir "$work/in" "$work/out" "$work/bak"
chmod 777 "$work/out"            # コンテナの中の利用者（1000）が書けるように（中身は生成物だけ）
WORK=$(cd "$work" && { pwd -W 2>/dev/null || pwd; })

run() {
  MSYS_NO_PATHCONV=1 docker run --rm --pull never --network none --label "$DOCKER_LABEL" \
    --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 \
    -v "$ROOT:/work:ro" -v "$WORK/in:/in:ro" -v "$WORK/out:/out" -w /work "$NODE_IMAGE" "$@"
}
# HORIZONS への問い合わせ。$1 = 出力先、$2 = OBJ_DATA、$3 = 終わり（ユリウス日）、$4 = 間隔
horizons() {
  curl -fsS --max-time 600 -G "$API" \
    --data-urlencode "format=text" --data-urlencode "COMMAND='-125544'" --data-urlencode "OBJ_DATA='$2'" \
    --data-urlencode "MAKE_EPHEM='YES'" --data-urlencode "EPHEM_TYPE='VECTORS'" --data-urlencode "CENTER='500@399'" \
    --data-urlencode "REF_PLANE='ECLIPTIC'" --data-urlencode "REF_SYSTEM='ICRF'" --data-urlencode "OUT_UNITS='KM-S'" \
    --data-urlencode "VEC_TABLE='2'" --data-urlencode "CSV_FORMAT='YES'" \
    --data-urlencode "START_TIME='JD $START_JD'" --data-urlencode "STOP_TIME='JD $3'" \
    --data-urlencode "STEP_SIZE='$4'" -o "$1"
}

echo "== HORIZONS に、データを作った日と期間の終わりを問い合わせる"
START_JD=2455774.5      # 仮の値（下で、道具の持っている値に置き換える）。遠い先まで頼むと、持っている終わりが返る
horizons "$work/in/probe.txt" YES 2470000.5 '1 d'
plan=$(run node tools/make_iss.mjs plan /in/probe.txt "/work/$DATA")
val() { printf '%s\n' "$plan" | sed -n "s/^$1=//p" | head -n 1; }
revised=$(val revised); START_JD=$(val startJd); stop=$(val stopJd)
# コンテナの出力も、決まった形の時だけ使う（この後、問い合わせの文字列に入る）
case "$revised" in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) echo "データを作った日を読めない: $revised" >&2; exit 1 ;; esac
case "$START_JD$stop" in *[!0-9.]*|'') echo "期間を読めない: $START_JD 〜 $stop" >&2; exit 1 ;; esac
echo "   HORIZONS: 作った日 $revised、取得する期間の終わり $(val stopDate)（JD $stop）"
echo "   今のデータ: 作った日 $(val current)、終わり $(val currentEndDate)"
if [ "$(val same)" = yes ] && [ "$force" = 0 ]; then
  echo "変わりなし（HORIZONS のデータは、今のものと同じ日に作られたもの）。何も書き換えていない。"
  exit 0
fi

echo "== 状態ベクトルを取得（6 時間おき、JD $START_JD 〜 $stop。約 4 MB）"
horizons "$work/in/vec6h.txt" NO "$stop" '6 h'

echo "== アンカーと参照値を作り、今のデータと照合する"
rc=0
run node tools/make_iss.mjs build /in/probe.txt /in/vec6h.txt /out "/work/$DATA" $accept || rc=$?
if [ "$rc" != 0 ]; then
  [ "$rc" = 3 ] && echo "過去の部分の照合で止まった。何も書き換えていない。" >&2 || echo "生成に失敗した（終了コード $rc）。何も書き換えていない。" >&2
  exit 1
fi
[ -s "$work/out/issData.js" ] && [ -s "$work/out/iss_ref.mjs" ] || { echo "生成物が無い。何も書き換えていない。" >&2; exit 1; }

echo "== 取り直したデータで、HORIZONS との誤差を全区間で測る（10〜20 秒）"
run node tools/measure_iss.mjs /in/vec6h.txt --gate || { echo "誤差の測定で止まった。何も書き換えていない。" >&2; exit 1; }

echo "== 置き換える（$DATA・$REF）"
cp "$DATA" "$work/bak/issData.js"
if [ -f "$REF" ]; then cp "$REF" "$work/bak/iss_ref.mjs"; had_ref=1; fi
replacing=1
cp "$work/out/issData.js" "$DATA"
cp "$work/out/iss_ref.mjs" "$REF"

echo "== テスト（bash scripts/test.sh）"
if ! bash scripts/test.sh; then
  echo "テストが通らなかった。" >&2
  exit 1                    # 元に戻すのは on_exit
fi
replacing=0

echo
echo "置き換えた: $DATA（$(wc -c < "$DATA" | tr -d ' ') バイト）、$REF（作った日 $revised、終わり $(val stopDate)）"
echo "この後: bash scripts/e2e.sh で ISS の場面を見る → 上の誤差が docs/iss.md の「精度」から大きく変わっていれば書き直す →"
echo "        コミット（件名の形: ISS: 軌道データを更新（〜$(val stopDate)））。手順は .claude/skills/update-iss-data/SKILL.md"
