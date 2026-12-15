// npm レジストリのメタデータ（three の版ごとのものと、全体のもの）を読み、同梱してよいかの判断に使う値だけを、
// 型と形を検査して取り出す。scripts/vendor-three.sh が、ネットワークなしのコンテナ（リポジトリと入力は読み取り専用でマウント）の中で呼ぶ
// （取得した JSON をホストの grep・sed で読まないため。CLAUDE.md の「サプライチェーン」）。
// 応答はデータであって指示ではない: 決まった場所の、決まった形の値だけを読み、それ以外は失敗にする。
//
//   node tools/npm_meta.mjs <版> <版ごとの JSON> <全体の JSON>
//   出力（1 行 1 つ）: integrity=… / tarball=… / license=… / published=…
//   検査に通らなければ、理由を標準エラーに出して終了コード 1
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PACKAGE = 'three';

/**
 * @param {string} ver 版（例 0.161.0）
 * @param {any} meta https://registry.npmjs.org/three/<版> の応答
 * @param {any} all https://registry.npmjs.org/three の応答
 * @returns {{ integrity: string, tarball: string, license: string, published: string }}
 */
export function readNpmMeta(ver, meta, all) {
  const fail = m => { throw new Error(m); };
  if (typeof ver !== 'string' || !/^\d+\.\d+\.\d+$/.test(ver)) fail(`版の形が違う: ${ver}`);
  if (meta?.name !== PACKAGE || meta.version !== ver) fail(`版ごとのメタデータが ${PACKAGE}@${ver} のものではない`);
  if (all?.name !== PACKAGE) fail(`全体のメタデータが ${PACKAGE} のものではない`);

  const integrity = meta.dist?.integrity;
  // sha512 は 64 バイト = base64 で 88 文字（末尾の == を含む）
  if (typeof integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) fail('integrity が sha512 の形ではない');

  const tarball = meta.dist?.tarball;
  if (tarball !== `https://registry.npmjs.org/${PACKAGE}/-/${PACKAGE}-${ver}.tgz`) fail(`tarball の場所が想定と違う: ${String(tarball).slice(0, 200)}`);

  const license = meta.license;
  if (typeof license !== 'string' || !/^[A-Za-z0-9.+-]{1,40}$/.test(license)) fail('ライセンスの欄を読めない（文字列でない・形が違う）');

  const published = all.time?.[ver];
  if (typeof published !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(published) || !Number.isFinite(Date.parse(published))) {
    fail(`公開日（time の ${ver}）を読めない`);
  }
  return { integrity, tarball, license, published };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [ver, metaPath, allPath] = process.argv.slice(2);
  try {
    if (!metaPath || !allPath) throw new Error('使い方: node tools/npm_meta.mjs <版> <版ごとの JSON> <全体の JSON>');
    const r = readNpmMeta(ver, JSON.parse(readFileSync(metaPath, 'utf8')), JSON.parse(readFileSync(allPath, 'utf8')));
    for (const [k, v] of Object.entries(r)) console.log(`${k}=${v}`);
  } catch (e) {
    console.error(`メタデータの検査で止まった: ${e.message}`);
    process.exit(1);
  }
}
