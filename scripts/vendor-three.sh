#!/usr/bin/env bash
# 同梱している Three.js（vendor/three/）を、指定した版に入れ替える。
#
#   bash scripts/vendor-three.sh 0.187.0
#
# 0.187 の配布物の形（build/three.module.js が build/three.core.js を読む 2 ファイル）を前提にしている。
# 0.161 までの圧縮した 1 ファイル（three.module.min.js）の版には使えない。
#
# やること: (1) npm レジストリのメタデータで、その版の公開日が 7 日より前であることを確かめる、
# (2) tarball を取得して、sha512 をレジストリの integrity と照合する、(3) 必要な 4 ファイルだけを名前を指定して
# 取り出す、(4) OrbitControls.js の import 元を機械的に 1 か所書き換える、(5) SHA256SUMS と README.md を書く。
# 本体は 2 つ（three.module.js が、同じ場所の three.core.js を読む。0.17x 以降の配布の形。圧縮した版は配布に無い）。
# ホストで動くのは curl・tar・openssl・sha256sum・grep・sed・date と、docker を呼ぶことだけ（取得したコードは実行しない）。
# 取得した JSON の解析は、使い捨てのコンテナ（ネットワークなし・リポジトリと入力は読み取り専用でマウント・非 root）の中の tools/npm_meta.mjs で行う。
# 上げた後は、update-dependencies スキルの手順で test・e2e とスクリーンショットの見比べを行う。
set -eu
cd "$(dirname "$0")/.."
. scripts/_images.sh
ROOT=$(pwd -W 2>/dev/null || pwd)
need_image "$NODE_IMAGE"

ver=${1:?使い方: bash scripts/vendor-three.sh <版>}
case "$ver" in *[!0-9.]*) echo "版の形が違う: $ver" >&2; exit 2 ;; esac
MIN_DAYS=7
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

echo "== メタデータを取得（three@$ver）"
mkdir "$work/in"
curl -fsS "https://registry.npmjs.org/three/$ver" -o "$work/in/meta.json"
curl -fsS "https://registry.npmjs.org/three" -o "$work/in/all.json"
# JSON の解析は、ネットワークなし・読み取り専用のコンテナの中で（tools/npm_meta.mjs が型と形を検査して、値だけを返す）
WORK_IN=$(cd "$work/in" && { pwd -W 2>/dev/null || pwd; })
meta=$(MSYS_NO_PATHCONV=1 docker run --rm --pull never --network none --label "$DOCKER_LABEL" \
  --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 \
  -v "$ROOT:/work:ro" -v "$WORK_IN:/in:ro" -w /work "$NODE_IMAGE" \
  node tools/npm_meta.mjs "$ver" /in/meta.json /in/all.json) || { echo "メタデータの検査で止まった。何も書き換えていない" >&2; exit 1; }
val() { printf '%s\n' "$meta" | sed -n "s/^$1=//p" | head -n 1; }
integrity=$(val integrity); tarball=$(val tarball); license=$(val license); published=$(val published)
# コンテナの出力も、決まった形の時だけ使う（この後、curl・date・README に入る）
case "$integrity" in sha512-*) ;; *) echo "integrity を読めない" >&2; exit 1 ;; esac
case "$published" in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z) ;; *) echo "公開日を読めない" >&2; exit 1 ;; esac
case "$tarball" in https://registry.npmjs.org/three/-/three-"$ver".tgz) ;; *) echo "tarball の場所が想定と違う: $tarball" >&2; exit 1 ;; esac
[ "$license" = MIT ] || { echo "ライセンスが MIT ではない: $license（確かめてから進める）" >&2; exit 1; }

age=$(( ( $(date +%s) - $(date -d "$published" +%s) ) / 86400 ))
echo "   公開日 $published（$age 日前）、integrity $integrity"
if [ "$age" -lt "$MIN_DAYS" ]; then
  echo "公開から $MIN_DAYS 日たっていないので使わない（CLAUDE.md の「サプライチェーン」）" >&2
  exit 1
fi

echo "== tarball を取得して照合"
curl -fsS "$tarball" -o "$work/three.tgz"
got="sha512-$(openssl dgst -sha512 -binary "$work/three.tgz" | openssl base64 -A)"
[ "$got" = "$integrity" ] || { echo "integrity が合わない（取得 $got）。採用しない" >&2; exit 1; }

echo "== 必要なファイルだけ取り出す"
mkdir "$work/x"
tar -xzf "$work/three.tgz" -C "$work/x" package/build/three.module.js package/build/three.core.js package/examples/jsm/controls/OrbitControls.js package/LICENSE
# 読み込む先（モジュールの指定）を、空白区切りで並べる。行頭の import・export・「} from」の文（複数行の import の
# 終わり）と、副作用だけの import '…' を拾う。文字列の連結やコメントの中の例は拾わない。動的な import( は
# あれば DYNAMIC と出す（同梱しないファイルを後から読む形なので、手順を見直す）
specs() {
  grep -E "^[[:space:]]*((import|export)([[:space:]].*)?|\}[[:space:]]*)from[[:space:]]*['\"][^'\"]+['\"]|^[[:space:]]*import[[:space:]]*['\"]" "$1" \
    | sed -E "s/.*['\"]([^'\"]+)['\"][[:space:]]*;?[[:space:]]*\$/\1/" | sort -u | tr '\n' ' '
  if grep -qE "(^|[^.a-zA-Z_\$])import[[:space:]]*\(" "$1"; then printf 'DYNAMIC'; fi
}
# 本体が読むのは同じ場所の three.core.js だけ、three.core.js と OrbitControls.js は three 以外を読まないこと
# （ほかのファイルを読むようになったら、取り出すファイルが足りない。手順を見直す）
s=$(specs "$work/x/package/build/three.module.js")
[ "$s" = "./three.core.js " ] || { echo "three.module.js の読み込む先が想定と違う: [$s]" >&2; exit 1; }
s=$(specs "$work/x/package/build/three.core.js")
[ -z "$s" ] || { echo "three.core.js がほかのファイルを読む: [$s]。手順を見直す" >&2; exit 1; }
s=$(specs "$work/x/package/examples/jsm/controls/OrbitControls.js")
[ "$s" = "three " ] || { echo "OrbitControls.js の読み込む先が想定と違う: [$s]。手順を見直す" >&2; exit 1; }
orig_oc=$(sha256sum "$work/x/package/examples/jsm/controls/OrbitControls.js" | cut -d' ' -f1)
# import 元の書き換え（import map を使わずに済ませ、CSP でインラインのスクリプトを全面的に禁止するため）
n=$(grep -c "from 'three';" "$work/x/package/examples/jsm/controls/OrbitControls.js" || true)
[ "$n" = 1 ] || { echo "OrbitControls.js の import の形が変わった（'from three' が $n か所）。手順を見直す" >&2; exit 1; }
sed "s#from 'three';#from './three.module.js';#" "$work/x/package/examples/jsm/controls/OrbitControls.js" > "$work/OrbitControls.js"

mkdir -p vendor/three
rm -f vendor/three/three.module.min.js        # 0.161 までの形（圧縮した 1 ファイル）
cp "$work/x/package/build/three.module.js" vendor/three/three.module.js
cp "$work/x/package/build/three.core.js" vendor/three/three.core.js
cp "$work/OrbitControls.js" vendor/three/OrbitControls.js
cp "$work/x/package/LICENSE" vendor/three/LICENSE
( cd vendor/three && sha256sum -b three.module.js three.core.js OrbitControls.js LICENSE > SHA256SUMS )

today=$(date +%Y-%m-%d)
cat > vendor/three/README.md <<EOF
# vendor/three

[Three.js](https://threejs.org/)（MIT License、\`LICENSE\`）を同梱したもの。実行時に CDN へつながないために置いている。

| 項目 | 値 |
| --- | --- |
| パッケージ | npm の \`three\` |
| 版 | $ver（公開日 ${published%%T*}） |
| 取得元 | \`$tarball\` |
| tarball の integrity（レジストリのメタデータと照合済み） | \`$integrity\` |
| 取得日 | $today |

## 中身

| ファイル | tarball の中の場所 | 手を入れた所 |
| --- | --- | --- |
| \`three.module.js\` | \`package/build/three.module.js\` | なし（同じ場所の \`three.core.js\` を読む） |
| \`three.core.js\` | \`package/build/three.core.js\` | なし |
| \`OrbitControls.js\` | \`package/examples/jsm/controls/OrbitControls.js\` | import 元の \`'three'\` を \`'./three.module.js'\` に書き換えた 1 行だけ（import map を使わずに済ませ、CSP でインラインのスクリプトを全面的に禁止するため）。元のファイルの SHA-256 は \`$orig_oc\` |
| \`LICENSE\` | \`package/LICENSE\` | なし |

\`SHA256SUMS\` は、ここに置いたファイル（書き換え後）のハッシュ。\`bash scripts/test.sh\` が毎回照合する。

## 更新のしかた

手で差し替えない。\`bash scripts/vendor-three.sh <版>\` が、公開日（7 日より前か）とレジストリの integrity を確かめたうえで、取り出し・書き換え・\`SHA256SUMS\` とこのファイルの更新までを行う。手順と、上げた後の確かめ方は \`.claude/skills/update-dependencies/SKILL.md\`。
EOF

echo "== 済み: vendor/three/ を three@$ver にした。bash scripts/test.sh と bash scripts/e2e.sh を通し、スクリーンショットを見比べること"
