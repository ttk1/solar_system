// 静的な検査（scripts/test.sh から、コンテナの中で呼ぶ。Node の標準ライブラリだけ）。
//
//  1. 構文: js/・tests/・tools/ の ES モジュールを解析だけする（実行はしない）
//  2. import: 相対パスの import 先が実在するか。js/ から外（CDN など）を import していないか
//  3. 同梱物: vendor/three/ のファイルが SHA256SUMS と一致するか
//  4. index.html: インラインのスクリプトが無いか、外部の URL を読んでいないか、
//                 js/ が document.getElementById / $() で引く id が index.html にあるか
//
// 使い方: node --experimental-vm-modules tools/check.mjs
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';

const errors = [];
const fail = msg => errors.push(msg);

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

// ---- 1, 2: 構文と import ----
const modules = [
  ...walk('js').filter(f => f.endsWith('.js')),
  ...walk('tests').filter(f => f.endsWith('.mjs')),
  ...walk('tools').filter(f => f.endsWith('.mjs')),
  ...walk('tools/dev').filter(f => f.endsWith('.js')),     // 確認用のページのスクリプト（ES モジュール）
];
const IMPORT_RE = /(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
for (const file of modules) {
  const src = readFileSync(file, 'utf8');
  try {
    new vm.SourceTextModule(src, { identifier: file });
  } catch (e) {
    fail(`構文エラー: ${file}: ${e.message}${e.stack?.split('\n')[0]?.includes(file) ? '' : ''}`);
    continue;
  }
  for (const m of src.matchAll(IMPORT_RE)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (spec.startsWith('node:')) {
      if (file.startsWith('js')) fail(`js/ から Node のモジュールを import している: ${file}: ${spec}`);
      continue;
    }
    if (!spec.startsWith('.')) { fail(`相対パスでない import: ${file}: ${spec}`); continue; }
    const target = resolve(dirname(file), spec);
    if (!existsSync(target)) fail(`import 先が無い: ${file}: ${spec}`);
  }
}
// CommonJS のスクリプト（データ生成）
for (const file of walk('tools').filter(f => (f.endsWith('.js') || f.endsWith('.cjs')) && !/[\\/]dev[\\/]/.test(f))) {
  try { new vm.Script(readFileSync(file, 'utf8').replace(/^#!.*/, ''), { filename: file }); }
  catch (e) { fail(`構文エラー: ${file}: ${e.message}`); }
}

// ---- 3: 同梱物のハッシュ ----
const sums = 'vendor/three/SHA256SUMS';
if (!existsSync(sums)) fail(`${sums} が無い`);
else {
  // 同梱するファイルの一覧（scripts/vendor-three.sh が取り出すもの）。どれかの行が欠けても照合を通らないよう、名前で数える
  const expected = ['three.module.js', 'three.core.js', 'OrbitControls.js', 'LICENSE'];
  const seen = new Map();
  for (const line of readFileSync(sums, 'utf8').split('\n')) {
    const m = line.match(/^([0-9a-f]{64})\s+\*?(\S+)$/);
    if (!m) continue;
    seen.set(m[2], (seen.get(m[2]) || 0) + 1);
    const p = join('vendor/three', m[2]);
    if (!existsSync(p)) { fail(`同梱物が無い: ${p}`); continue; }
    const got = createHash('sha256').update(readFileSync(p)).digest('hex');
    if (got !== m[1]) fail(`ハッシュが違う: ${p}（SHA256SUMS ${m[1].slice(0, 12)}… / 実際 ${got.slice(0, 12)}…）`);
  }
  for (const name of expected) if (seen.get(name) !== 1) fail(`${sums} に ${name} の行が 1 つではない（${seen.get(name) || 0} 行）`);
  for (const name of seen.keys()) if (!expected.includes(name)) fail(`${sums} に一覧に無いファイルがある: ${name}`);
}

// ---- 4: index.html ----
const html = readFileSync('index.html', 'utf8');
if (/<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(html)) fail('index.html にインラインのスクリプトがある（CSP で止まる）');
for (const m of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/g)) {
  if (/^(?:https?:)?\/\//.test(m[1])) fail(`index.html が外部の URL を読んでいる: ${m[1]}`);
}
if (!/http-equiv=["']Content-Security-Policy["']/.test(html)) fail('index.html に CSP の meta が無い');
const ids = new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].map(m => m[1]));
for (const file of walk('js').filter(f => f.endsWith('.js'))) {
  const src = readFileSync(file, 'utf8');
  for (const m of src.matchAll(/(?:getElementById|\$)\(\s*'([A-Za-z][\w-]*)'\s*\)/g)) {
    if (!ids.has(m[1])) fail(`index.html に無い id を引いている: ${file}: ${m[1]}`);
  }
  for (const m of src.matchAll(/['"`](https?:\/\/[^'"`\s]+)/g)) {
    fail(`js/ に外部の URL がある（実行時に外へつながない決まり）: ${file}: ${m[1]}`);
  }
}

if (errors.length) {
  for (const e of errors) console.error('NG  ' + e);
  console.error(`\n検査: NG ${errors.length} 件`);
  process.exit(1);
}
console.log(`検査: OK（モジュール ${modules.length} 個、id ${ids.size} 個）`);
