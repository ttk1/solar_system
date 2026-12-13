// ISS の軌道の計算（js/mission/iss.js）が、HORIZONS とどれだけ合うかを、全区間で測る道具。Node の標準ライブラリだけ。
// ふだんは bash scripts/update-iss.sh が、取り直したデータで呼ぶ（置き換える前に測り、悪くなっていたら止まる）。
//
// 測り方: HORIZONS の 6 時間おきの状態ベクトル（取得の形は tools/make_iss.mjs の冒頭）から、1 日おき（00:00）の点を
// アンカーにして軌道を作り、間の 3 点（06:00・12:00・18:00）で、このアプリの計算と位置を比べる。
// js/mission/issData.js は使わない（渡されたテキストからアンカーを作るので、置き換える前のデータを測れる）。
//
// 使い方（使い捨てのコンテナの中で）:
//   node tools/measure_iss.mjs <6 時間おきの応答> [--gate] [--every 行数]
//     --gate   下の GATE を超えたら終了コード 1（データの置き換えを止めるため）
//     --every  アンカーに取る行の間隔（既定 4 = 1 日おき。8 にすると 2 日おきの時の誤差を測れる）
import { readFileSync } from 'node:fs';
import { IssOrbit, jdToSim, geodetic } from '../js/mission/iss.js';

/**
 * 置き換えを止めるしきい値。2026-12-13 のデータで測った値（docs/iss.md の「精度」: 中央値 1.08 km、90% 6.22 km、
 * 30 km 超の区間 3.0%、収束しない区間 0）の 2〜3 倍。これを超えるのは、データか計算のどちらかが壊れた時
 */
const GATE = { medianKm: 3, p90Km: 15, over30Share: 0.07, unconverged: 0 };

const argv = process.argv.slice(2);
const file = argv.find(a => !a.startsWith('--') && !/^\d+$/.test(a));
const gate = argv.includes('--gate');
const every = argv.includes('--every') ? Number(argv[argv.indexOf('--every') + 1]) : 4;
if (!file || !(every >= 2)) { console.error('使い方: node tools/measure_iss.mjs <6 時間おきの応答> [--gate] [--every 行数]'); process.exit(2); }

const text = readFileSync(file, 'utf8');
const a = text.indexOf('$$SOE'), b = text.indexOf('$$EOE');
if (a < 0 || b < a) { console.error('$$SOE 〜 $$EOE が見つからない（HORIZONS の応答ではない?）'); process.exit(1); }
const rows = text.slice(a + 5, b).trim().split(/\r?\n/).map(line => {
  const c = line.split(',').map(s => s.trim());
  return [Number(c[0]), ...c.slice(2, 8).map(Number)];
});
if (rows.some(r => r.length !== 7 || r.some(x => !Number.isFinite(x)))) { console.error('数として読めない行がある'); process.exit(1); }

const picked = rows.filter((_, i) => i % every === 0);
const data = new Float64Array(picked.length * 6);
picked.forEach((r, k) => {
  for (let j = 0; j < 3; j++) { data[k * 6 + j] = Math.round(r[1 + j] * 1e3); data[k * 6 + 3 + j] = Math.round(r[4 + j] * 1e6); }
});
const orbit = new IssOrbit({ t0: jdToSim(picked[0][0]), step: (picked[1][0] - picked[0][0]) * 86400, data });

const y = new Float64Array(6);
const errs = [], solves = [];
let worst = { e: -1, jd: 0 };
const t0 = Date.now();
for (let seg = 0; seg < picked.length - 1; seg++) {
  let segMax = 0;
  for (let j = 1; j < every; j++) {
    const r = rows[seg * every + j];
    orbit.stateAt(jdToSim(r[0]), y);
    const e = Math.hypot(y[0] - r[1] * 1e3, y[1] - r[2] * 1e3, y[2] - r[3] * 1e3) / 1e3;
    errs.push(e);
    segMax = Math.max(segMax, e);
    if (e > worst.e) worst = { e, jd: r[0] };
  }
  const s = orbit.lastSolve;
  solves.push({ f: s.f, miss: Math.hypot(...s.miss) / 1e3, residual: Math.abs(s.residual[0]), segMax });
}
const ms = Date.now() - t0;
errs.sort((p, q) => p - q);
const q = p => errs[Math.min(errs.length - 1, Math.floor(p * errs.length))];
const miss = solves.map(s => s.miss).sort((p, r) => p - r), f = solves.map(s => s.f).sort((p, r) => p - r);
const over30 = solves.filter(s => s.segMax > 30).length, unconverged = solves.filter(s => s.residual > 100).length;
// 高度の範囲（楕円体から。HORIZONS の値そのもの）
let hMin = Infinity, hMax = 0;
for (let i = 0; i < rows.length; i += 37) {
  const r = rows[i], g = geodetic(jdToSim(r[0]), [r[1] * 1e3, r[2] * 1e3, r[3] * 1e3]);
  hMin = Math.min(hMin, g.alt); hMax = Math.max(hMax, g.alt);
}
const date = jd => new Date(Math.round((jd - 2440587.5) * 86400) * 1000).toISOString().slice(0, 10);

console.log(`誤差の測定（アンカーの間隔 ${(every * (rows[1][0] - rows[0][0])).toFixed(2)} 日、${solves.length} 区間・${errs.length} 点、1 区間 ${(ms / solves.length).toFixed(1)} ms）`);
console.log(`  位置の差 [km]: 中央値 ${q(0.5).toFixed(2)}、90% ${q(0.9).toFixed(2)}、99% ${q(0.99).toFixed(1)}、最大 ${worst.e.toFixed(1)}（JD ${worst.jd} = ${date(worst.jd)}）`);
console.log(`  30 km を超える点のある区間: ${over30}（${(over30 / solves.length * 100).toFixed(1)}%）`);
console.log(`  区間の終わりで、寄せる前に残っていたずれ [km]: 中央値 ${miss[miss.length >> 1].toFixed(2)}、最大 ${miss[miss.length - 1].toFixed(2)}`);
console.log(`  求解が収束しなかった区間（位置の残差 > 100 m）: ${unconverged}`);
console.log(`  求めた加速度 [m/s²]: 最小 ${f[0].toExponential(2)}、中央値 ${f[f.length >> 1].toExponential(2)}、最大 ${f[f.length - 1].toExponential(2)}`);
console.log(`  高度（楕円体から）: ${(hMin / 1e3).toFixed(0)}〜${(hMax / 1e3).toFixed(0)} km`);

if (gate) {
  const bad = [];
  if (!(q(0.5) <= GATE.medianKm)) bad.push(`中央値 ${q(0.5).toFixed(2)} km（上限 ${GATE.medianKm}）`);
  if (!(q(0.9) <= GATE.p90Km)) bad.push(`90% ${q(0.9).toFixed(2)} km（上限 ${GATE.p90Km}）`);
  if (!(over30 / solves.length <= GATE.over30Share)) bad.push(`30 km 超の区間 ${(over30 / solves.length * 100).toFixed(1)}%（上限 ${GATE.over30Share * 100}%）`);
  if (unconverged > GATE.unconverged) bad.push(`収束しなかった区間 ${unconverged}`);
  if (bad.length) {
    console.error(`誤差が、これまでの値（docs/iss.md の「精度」）から大きく悪くなっている: ${bad.join('、')}。データを置き換えない。`);
    process.exit(1);
  }
}
