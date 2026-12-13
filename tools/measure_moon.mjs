// 遠い過去・未来で、月の位置が HORIZONS（DE441）とどれだけ合うかを測る。物理（js/sim/nbody.js）を変えた時に、
// 同じ測定を取り直して、docs/implementation.md の「物理」の表と見比べるための道具（テストではない。門は無い）。
//
// 出すもの: 元期から −10〜+5 世紀の 8 つの時刻で、
//  - 地球から見た月の差を「月が軌道の上を進む向き・外向き・軌道面の法線」に分けた値（km）。進む向きの差は、
//    その時の月の速さで割って時刻（秒）にも直す（日食・月食の時刻のずれの目安）
//  - 地球の差（太陽系重心基準と、太陽から見た位置。座標の原点の差なら、後者で消える）
//  - 進む向きの差を a T + b T²（T は元期からの世紀）に当てはめた a と b。a は月の公転の速さの違い、b は公転の加速の
//    違い（潮汐の強さ TIDE_K2_DT は、b が 0 になるように決めた。docs/implementation.md の「物理」）
//
// 動かし方（リポジトリの直下で。scripts/test.sh と同じ形の、使い捨てのコンテナ。1 回 約 20 秒）:
//   . scripts/_images.sh
//   MSYS_NO_PATHCONV=1 docker run --rm --pull never --network none --label "$DOCKER_LABEL" \
//     --cap-drop ALL --security-opt no-new-privileges --user 1000:1000 \
//     -v "$(pwd -W 2>/dev/null || pwd):/work:ro" -w /work "$NODE_IMAGE" node tools/measure_moon.mjs [名前=値 ...] [fast=1]
//
// 引数:
//   名前=値  NBody の実験用の値を上書きする（moonFigure=0 で月の形の引力を切る、tideK2Dt=0 で潮汐を切る、
//            earthMoonPN=0 で地球と月の 3 体の相対論の項を切る）
//   dt=日    積分の刻み（既定は PHYS_DT）。刻みを半分にして、打ち切りの誤差がどれだけ効いているかを見る
//   fast=1   ±2 世紀までにする（約 7 秒）
//
// 参照値: NASA/JPL HORIZONS（DE441）の状態ベクトルの位置。問い合わせの形は README の「取得方法」と同じで、
// COMMAND='399'（地球）・'301'（月）・'10'（太陽）、CENTER='@0'（太陽系重心）、REF_PLANE='ECLIPTIC'（黄道 J2000）、
// OUT_UNITS='KM-S'、TLIST に下の JD（TDB）を並べたもの。2026-12-14 に取得（2461136.5 の地球と月は tests/sim.test.mjs と同じ値）。

import { DAY, EPOCH_JD } from '../js/sim/constants.js';
import { PHYS_DT } from '../js/sim/nbody.js';
import { SUN, EARTH, MOON } from '../js/sim/bodies.js';
import { newSystem } from '../tests/helpers.mjs';

// JD（TDB）→ [地球, 月, 太陽]（km）
const REF = new Map([
  [2086294.5, [   // 999-12-19
    [-4.215527183809268e7, 1.416432506324912e8, 3.296690740696490e5],
    [-4.179853344978826e7, 1.417699097581456e8, 3.173411309195384e5],
    [-4.515226634130441e5, 6.324007530132105e5, 1.099755765682060e4]]],
  [2305444.5, [   // 1599-12-29
    [-3.081224111990039e7, 1.430904890721886e8, 9.795032470356673e4],
    [-3.068092710440333e7, 1.434389766414093e8, 1.267891436653659e5],
    [1.047464446400168e6, -4.905367140716445e5, -3.052396309607665e4]]],
  [2378494.5, [   // 1799-12-30
    [-2.802546475049103e7, 1.434230817833951e8, 5.460278768113256e4],
    [-2.771277908405418e7, 1.432069127020367e8, 2.248623802600801e4],
    [5.202857656704994e5, -8.697819752172767e5, -9.993709192155569e3]]],
  [2415019.5, [   // 1899-12-31
    [-2.640734721311051e7, 1.455695877469833e8, 1.680660849351436e4],
    [-2.647427059162555e7, 1.452027871297517e8, 1.552061542822421e4],
    [4.772958568011914e5, 9.518210429289369e5, -1.546681055959227e4]]],
  [2461136.5, [   // 2026-04-06
    [-1.443521395284100e8, -4.167260144837964e7, 2.141387484037876e4],
    [-1.445541874451268e8, -4.202057437876873e7, -1.455972608015686e4],
    [-3.584926400988310e5, -8.187495365256704e5, 1.772396454577468e4]]],
  [2488069.5, [   // 2100-01-01
    [-2.229007339552573e7, 1.453656482848806e8, -7.058197212546319e4],
    [-2.262959299875155e7, 1.455167964450452e8, -6.352045345984399e4],
    [1.257698532529938e6, 1.543245776536539e5, -3.793697491997996e4]]],
  [2524594.5, [   // 2200-01-02
    [-2.313389120188610e7, 1.457171817119425e8, -3.323869930765778e4],
    [-2.324292604217247e7, 1.461064153589164e8, -6.698082626295090e4],
    [-1.257739384219335e6, 2.380753778555557e5, 3.108586707533730e4]]],
  [2634169.5, [   // 2500-01-04
    [-1.735663211527186e7, 1.455026114532844e8, -1.423203890128285e5],
    [-1.712427904591572e7, 1.452225084606745e8, -1.228485363969207e5],
    [-4.990142336713310e5, -6.881383152245235e5, 2.068337930580520e4]]],
]);

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const n = Math.hypot(...a); return a.map(x => x / n); };
const sub = (a, b) => a.map((x, k) => x - b[k]);

const opts = {};
let fast = false, stepDt = PHYS_DT;
for (const arg of process.argv.slice(2)) {
  const [k, v] = arg.split('=');
  if (k === 'fast') { fast = v === '1'; continue; }
  if (k === 'dt' && Number(v) > 0) { stepDt = Number(v) * DAY; continue; }
  if (!['moonFigure', 'tideK2Dt', 'earthMoonPN'].includes(k) || !Number.isFinite(Number(v))) {
    console.error(`読めない引数: ${arg}（名前=値。名前は moonFigure・tideK2Dt・earthMoonPN、dt、fast）`);
    process.exit(2);
  }
  opts[k] = k === 'earthMoonPN' ? Number(v) !== 0 : Number(v);
}

const pts = [];
// 1 つの系を元期から一方向へ順に進める（過去の側と未来の側で 1 回ずつ）
function run(jds) {
  const sys = newSystem();
  Object.assign(sys, opts);
  for (const jd of jds) {
    sys.advanceTo((jd - EPOCH_JD) * DAY, stepDt);
    const P = i => [0, 1, 2].map(k => sys.p[i * 3 + k] / 1000), V = i => [0, 1, 2].map(k => sys.v[i * 3 + k] / 1000);
    const [e, m, s] = REF.get(jd);
    const r = sub(P(MOON), P(EARTH)), v = sub(V(MOON), V(EARTH));
    const d = sub(r, sub(m, e));
    const R = unit(r), N = unit(cross(r, v)), T = cross(N, R);
    const along = dot(d, T), speed = dot(v, T);
    const dE = Math.hypot(...sub(P(EARTH), e));
    const dH = Math.hypot(...sub(sub(P(EARTH), P(SUN)), sub(e, s)));
    const cy = (jd - EPOCH_JD) / 36525;
    pts.push([cy, along]);
    console.log(`${cy >= 0 ? '+' : ''}${cy.toFixed(2)} 世紀: 月 進む向き ${along.toFixed(1)} km（時刻にして ${(along / speed).toFixed(0)} 秒）、`
      + `外向き ${dot(d, R).toFixed(1)} km、法線 ${dot(d, N).toFixed(1)} km / 地球 重心基準 ${dE.toFixed(0)} km・太陽基準 ${dH.toFixed(0)} km`);
  }
}

const t0 = performance.now();
if (Object.keys(opts).length) console.log(`上書き: ${JSON.stringify(opts)}`);
console.log(`刻み ${(stepDt / DAY).toFixed(4)} 日`);
run(fast ? [2415019.5, 2378494.5] : [2415019.5, 2378494.5, 2305444.5, 2086294.5]);
run(fast ? [2461136.5, 2488069.5, 2524594.5] : [2461136.5, 2488069.5, 2524594.5, 2634169.5]);
// 進む向きの差を a T + b T² に当てはめる（元期では差 0 なので、定数項は置かない。最小二乗）
let s11 = 0, s12 = 0, s22 = 0, y1 = 0, y2 = 0;
for (const [T, y] of pts) { s11 += T * T; s12 += T ** 3; s22 += T ** 4; y1 += T * y; y2 += T * T * y; }
const det = s11 * s22 - s12 * s12, a = (y1 * s22 - y2 * s12) / det, b = (s11 * y2 - s12 * y1) / det;
console.log(`当てはめ: ${a.toFixed(2)} km/世紀 × T ＋ ${b.toFixed(3)} km/世紀² × T²（${((performance.now() - t0) / 1000).toFixed(0)} 秒）`);
