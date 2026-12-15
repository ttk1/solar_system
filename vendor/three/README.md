# vendor/three

[Three.js](https://threejs.org/)（MIT License、`LICENSE`）を同梱したもの。実行時に CDN へつながないために置いている。

| 項目 | 値 |
| --- | --- |
| パッケージ | npm の `three` |
| 版 | 0.187.0（公開日 2026-10-30） |
| 取得元 | `https://registry.npmjs.org/three/-/three-0.187.0.tgz` |
| tarball の integrity（レジストリのメタデータと照合済み） | `sha512-Qiu7R+Cmh8CstZsY1uJOSWnVlfo7ZtNLV7mF8Jltk3LB3AtDu9cRZlcnRKkAk8Y4z6KKw35z7Y7Urd7jWY8etA==` |
| 取得日 | 2026-12-16 |

## 中身

| ファイル | tarball の中の場所 | 手を入れた所 |
| --- | --- | --- |
| `three.module.js` | `package/build/three.module.js` | なし（同じ場所の `three.core.js` を読む） |
| `three.core.js` | `package/build/three.core.js` | なし |
| `OrbitControls.js` | `package/examples/jsm/controls/OrbitControls.js` | import 元の `'three'` を `'./three.module.js'` に書き換えた 1 行だけ（import map を使わずに済ませ、CSP でインラインのスクリプトを全面的に禁止するため）。元のファイルの SHA-256 は `e7fca2fe9e7670a828af9b28084669a5909445b7f36f1f26cee9bf8f2961c32c` |
| `LICENSE` | `package/LICENSE` | なし |

`SHA256SUMS` は、ここに置いたファイル（書き換え後）のハッシュ。`bash scripts/test.sh` が毎回照合する。

## 更新のしかた

手で差し替えない。`bash scripts/vendor-three.sh <版>` が、公開日（7 日より前か）とレジストリの integrity を確かめたうえで、取り出し・書き換え・`SHA256SUMS` とこのファイルの更新までを行う。手順と、上げた後の確かめ方は `.claude/skills/update-dependencies/SKILL.md`。
