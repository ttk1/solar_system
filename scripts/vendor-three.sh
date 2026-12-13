#!/usr/bin/env bash
# 同梱している Three.js（vendor/three/）を、指定した版に入れ替える。
#
#   bash scripts/vendor-three.sh 0.161.0
#
# やること: (1) npm レジストリのメタデータで、その版の公開日が 7 日より前であることを確かめる、
# (2) tarball を取得して、sha512 をレジストリの integrity と照合する、(3) 必要な 3 ファイルだけを名前を指定して
# 取り出す、(4) OrbitControls.js の import 元を機械的に 1 か所書き換える、(5) SHA256SUMS と README.md を書く。
# ホストで動くのは curl・tar・openssl・sha256sum・grep・sed・date だけ（取得したコードは実行しない）。
# 上げた後は、update-dependencies スキルの手順で test・e2e とスクリーンショットの見比べを行う。
set -eu
cd "$(dirname "$0")/.."

ver=${1:?使い方: bash scripts/vendor-three.sh <版>}
case "$ver" in *[!0-9.]*) echo "版の形が違う: $ver" >&2; exit 2 ;; esac
MIN_DAYS=7
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

echo "== メタデータを取得（three@$ver）"
curl -fsS "https://registry.npmjs.org/three/$ver" -o "$work/meta.json"
curl -fsS "https://registry.npmjs.org/three" -o "$work/all.json"
integrity=$(grep -o '"integrity":"sha512-[^"]*"' "$work/meta.json" | head -n 1 | sed 's/.*"integrity":"\(.*\)"/\1/')
tarball=$(grep -o '"tarball":"[^"]*"' "$work/meta.json" | head -n 1 | sed 's/.*"tarball":"\(.*\)"/\1/')
license=$(grep -o '"license":"[^"]*"' "$work/meta.json" | head -n 1 | sed 's/.*"license":"\(.*\)"/\1/')
published=$(grep -o "\"$ver\":\"[0-9T:.Z-]*\"" "$work/all.json" | head -n 1 | sed 's/.*:"\(.*\)"/\1/')
[ -n "$integrity" ] && [ -n "$published" ] || { echo "メタデータを読めない" >&2; exit 1; }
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
tar -xzf "$work/three.tgz" -C "$work/x" package/build/three.module.min.js package/examples/jsm/controls/OrbitControls.js package/LICENSE
orig_oc=$(sha256sum "$work/x/package/examples/jsm/controls/OrbitControls.js" | cut -d' ' -f1)
# import 元の書き換え（import map を使わずに済ませ、CSP でインラインのスクリプトを全面的に禁止するため）
n=$(grep -c "from 'three';" "$work/x/package/examples/jsm/controls/OrbitControls.js" || true)
[ "$n" = 1 ] || { echo "OrbitControls.js の import の形が変わった（'from three' が $n か所）。手順を見直す" >&2; exit 1; }
sed "s#from 'three';#from './three.module.min.js';#" "$work/x/package/examples/jsm/controls/OrbitControls.js" > "$work/OrbitControls.js"

mkdir -p vendor/three
cp "$work/x/package/build/three.module.min.js" vendor/three/three.module.min.js
cp "$work/OrbitControls.js" vendor/three/OrbitControls.js
cp "$work/x/package/LICENSE" vendor/three/LICENSE
( cd vendor/three && sha256sum -b three.module.min.js OrbitControls.js LICENSE > SHA256SUMS )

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
| \`three.module.min.js\` | \`package/build/three.module.min.js\` | なし |
| \`OrbitControls.js\` | \`package/examples/jsm/controls/OrbitControls.js\` | import 元の \`'three'\` を \`'./three.module.min.js'\` に書き換えた 1 行だけ（import map を使わずに済ませ、CSP でインラインのスクリプトを全面的に禁止するため）。元のファイルの SHA-256 は \`$orig_oc\` |
| \`LICENSE\` | \`package/LICENSE\` | なし |

\`SHA256SUMS\` は、ここに置いたファイル（書き換え後）のハッシュ。\`bash scripts/test.sh\` が毎回照合する。

## 更新のしかた

手で差し替えない。\`bash scripts/vendor-three.sh <版>\` が、公開日（7 日より前か）とレジストリの integrity を確かめたうえで、取り出し・書き換え・\`SHA256SUMS\` とこのファイルの更新までを行う。手順と、上げた後の確かめ方は \`.claude/skills/update-dependencies/SKILL.md\`。
EOF

echo "== 済み: vendor/three/ を three@$ver にした。bash scripts/test.sh と bash scripts/e2e.sh を通し、スクリーンショットを見比べること"
