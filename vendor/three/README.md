# vendor/three

[Three.js](https://threejs.org/)（MIT License、`LICENSE`）を同梱したもの。実行時に CDN へつながないために置いている。

| 項目 | 値 |
| --- | --- |
| パッケージ | npm の `three` |
| 版 | 0.161.0（公開日 2024-01-31） |
| 取得元 | `https://registry.npmjs.org/three/-/three-0.161.0.tgz` |
| tarball の integrity（レジストリのメタデータと照合済み） | `sha512-LC28VFtjbOyEu5b93K0bNRLw1rQlMJ85lilKsYj6dgTu+7i17W+JCCEbvrpmNHF1F3NAUqDSWq50UD7w9H2xQw==` |
| 取得日 | 2026-12-13 |

## 中身

| ファイル | tarball の中の場所 | 手を入れた所 |
| --- | --- | --- |
| `three.module.min.js` | `package/build/three.module.min.js` | なし |
| `OrbitControls.js` | `package/examples/jsm/controls/OrbitControls.js` | import 元の `'three'` を `'./three.module.min.js'` に書き換えた 1 行だけ（import map を使わずに済ませ、CSP でインラインのスクリプトを全面的に禁止するため）。元のファイルの SHA-256 は `471672386f759e4348da366831215c1b96b4f2c5aa31269d29a0258b98f9995e` |
| `LICENSE` | `package/LICENSE` | なし |

`SHA256SUMS` は、ここに置いたファイル（書き換え後）のハッシュ。`bash scripts/test.sh` が毎回照合する。

## 更新のしかた

手で差し替えない。`bash scripts/vendor-three.sh <版>` が、公開日（7 日より前か）とレジストリの integrity を確かめたうえで、取り出し・書き換え・`SHA256SUMS` とこのファイルの更新までを行う。手順と、上げた後の確かめ方は `.claude/skills/update-dependencies/SKILL.md`。
