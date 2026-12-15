// 物理・暦・探索のテスト（node:test。scripts/test.sh がコンテナの中で回す）。
//
// 参照値は、実際の暦（NASA/JPL HORIZONS、国立天文台・NASA の日食・月食の予報）から取ったもの。
// 許す幅は「このモデルで出る誤差」を測ったうえで、少し余裕を持たせて決めてある（変えて通す前に、原因を調べる）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AU, DAY, YEAR, DEG, EPOCH_JD } from '../js/sim/constants.js';
import { PHYS_DT, osculatingElements } from '../js/sim/nbody.js';
import { BODIES, COMETS, SUN, EARTH, MOON, bodyIndex } from '../js/sim/bodies.js';
import {
  earthMatrix, earthPole, earthRotationAngle, greenwichSiderealTime, directionToLatLon, bodyMatrix, mulMV,
} from '../js/sim/orientation.js';
import {
  runSync, alignmentSpread, searchAlignment, searchSolarEclipse, searchLunarEclipse, solarEclipseInfo,
} from '../js/sim/events.js';
import { newSystem, utc, iso, systemAt, minutesBetween } from './helpers.mjs';

const TOKYO = [35.68, 139.77];
// 国立天文台の「日食各地予報」が東京に使う地点（緯度・経度は測地の値、標高 0 m）。
// https://eco.mtk.nao.ac.jp/cgi-bin/koyomi/cande/c_eclipsex_s.cgi（地点「東京(東京都)」、2026-12-14 に取得）
const TOKYO_NAOJ = [35.6581, 139.7414];

test('エネルギー保存: 100 年の積分で、ニュートンのエネルギーの相対変化が 1e-8 未満', () => {
  // energy() はニュートンの範囲（運動エネルギー＋点質量のポテンシャル）だけを数える。相対論の補正と J2 の
  // ポテンシャルは入っていないので、そのぶん（v²/c² ≈ 1e-8 の程度）は揺れる。積分が壊れると桁違いに大きくなる
  const sys = newSystem();
  const e0 = sys.energy();
  sys.advanceTo(100 * YEAR, PHYS_DT);
  const rel = Math.abs((sys.energy() - e0) / e0);
  console.log(`  エネルギーの相対変化 ${rel.toExponential(2)}`);
  assert.ok(rel < 1e-8, `相対変化 ${rel}`);
});

test('時間対称: 50 年進めて戻すと元の位置に戻る（200 m 未満）', () => {
  const sys = newSystem();
  const p0 = Float64Array.from(sys.p);
  sys.advanceTo(50 * YEAR, PHYS_DT);
  sys.advanceTo(0, PHYS_DT);
  let worst = 0;
  for (let i = 0; i < BODIES.length * 3; i++) worst = Math.max(worst, Math.abs(sys.p[i] - p0[i]));
  console.log(`  最大のずれ ${worst.toFixed(1)} m`);
  assert.ok(worst < 200, `最大のずれ ${worst} m`);
});

test('刻みの収束: 26 年進めた月が、刻み PHYS_DT と その半分とで 1 km 未満しか違わない', () => {
  // 積分の打ち切りの誤差の見張り（刻みの 4 乗に比例する。PHYS_DT = 0.2 日で 約 0.35 km、0.4 日にすると 約 5.5 km）。
  // 係数や刻みを変えて、月の位置が刻みに左右されるようになったら落ちる
  const T = (2461136.5 - EPOCH_JD) * DAY;
  const moonAt = dt => {
    const sys = newSystem();
    sys.advanceTo(T, dt);
    return [0, 1, 2].map(k => sys.p[MOON * 3 + k] - sys.p[EARTH * 3 + k]);
  };
  const a = moonAt(PHYS_DT), b = moonAt(PHYS_DT / 2);
  const d = Math.hypot(...a.map((x, k) => x - b[k])) / 1000;
  console.log(`  地球から見た月の差 ${d.toFixed(3)} km`);
  assert.ok(d < 1, `刻みによる月の差 ${d} km`);
});

test('HORIZONS との突き合わせ: 2026-04-06 の地球と月（太陽系重心基準）', () => {
  // 2026-Apr-06 00:00 TDB（JD 2461136.5）。km, km/s。黄道 J2000
  const ref = {
    earth: [-1.443521395284100e8, -4.167260144837964e7, 2.141387484037876e4],
    moon: [-1.445541874451268e8, -4.202057437876873e7, -1.455972608015686e4],
  };
  const run = earthMoonPN => {
    const sys = newSystem();
    sys.earthMoonPN = earthMoonPN;
    sys.advanceTo((2461136.5 - EPOCH_JD) * DAY, PHYS_DT);
    const err = id => {
      const i = bodyIndex(id) * 3;
      return Math.hypot(sys.p[i] / 1000 - ref[id][0], sys.p[i + 1] / 1000 - ref[id][1], sys.p[i + 2] / 1000 - ref[id][2]);
    };
    // 地球から見た月の位置（相対）の誤差
    const rel = [0, 1, 2].map(k => (sys.p[MOON * 3 + k] - sys.p[EARTH * 3 + k]) / 1000 - (ref.moon[k] - ref.earth[k]));
    return { earth: err('earth'), moon: err('moon'), rel: Math.hypot(...rel) };
  };
  const e = run(true);
  console.log(`  地球 ${e.earth.toFixed(0)} km / 月 ${e.moon.toFixed(0)} km / 地球から見た月 ${e.rel.toFixed(0)} km`);
  assert.ok(e.earth < 500, `地球 ${e.earth} km`);
  assert.ok(e.rel < 10, `地球から見た月 ${e.rel} km`);
  // 地球と月の相対論の項（太陽・地球・月の 3 体の 1PN）を切ると、月が軌道の上で 約 100 km 先へ進む
  const off = run(false);
  console.log(`  地球と月の相対論の項なし: 地球から見た月 ${off.rel.toFixed(0)} km`);
  assert.ok(off.rel > 70 && off.rel < 140, `相対論の項なしの時の月 ${off.rel} km`);
});

test('HORIZONS との突き合わせ: 2100-01-01 の惑星（太陽から見た位置）', () => {
  // 2100-Jan-01 00:00 TDB（JD 2488069.5）。太陽系重心基準の km、黄道 J2000。惑星は惑星系の重心（COMMAND '1'〜'8'。
  // 地球だけ '399'）、太陽は '10'。取得の形は tools/measure_moon.mjs の冒頭と同じ（2026-12-14 に取得）。
  // 惑星の GM が本体だけ（衛星を含まない）の値だと、木星が 約 1.7 万 km、地球が 約 440 km ずれる（直す前の値）。
  // 許す幅は、測った差（水星 4・金星 5・地球 4・火星 5・木星 50・土星 4・天王星 108・海王星 907 km）に余裕を持たせた。
  // 海王星・天王星の差は、DE441 にあってこのモデルに無いカイパーベルトの天体（36 点の輪とエリスなど）のぶんと見ている（未確認）
  const sun = [1.257698532529938e6, 1.543245776536539e5, -3.793697491997996e4];
  const ref = {
    mercury: [[3.697293422527403e7, -5.318589528190564e7, -7.671224971164655e6], 20],
    venus: [[1.041106917489137e8, 3.423719926041485e7, -5.490992343168572e6], 20],
    earth: [[-2.229007339552573e7, 1.453656482848806e8, -7.058197212546319e4], 20],
    mars: [[9.246090416374534e7, 2.067119226494183e8, 2.074920510009408e6], 30],
    jupiter: [[-8.026454486439540e8, -1.357525261135384e8, 1.849540239208458e7], 150],
    saturn: [[-1.368024378222203e9, -4.604564952105531e8, 6.252987264347483e7], 150],
    uranus: [[2.823432169280482e9, 9.798574752398126e8, -3.289828663234186e7], 400],
    neptune: [[-4.345941241694816e9, 1.232118674365153e9, 7.479003875781119e7], 2500],
  };
  const T = (2488069.5 - EPOCH_JD) * DAY;
  const at = opts => { const s = newSystem(); Object.assign(s, opts); s.advanceTo(T, PHYS_DT); return s; };
  const helio = (s, id) => [0, 1, 2].map(k => (s.p[bodyIndex(id) * 3 + k] - s.p[SUN * 3 + k]) / 1000);
  const sys = at({});
  const out = [];
  for (const [id, [r, limit]] of Object.entries(ref)) {
    const d = Math.hypot(...helio(sys, id).map((x, k) => x - (r[k] - sun[k])));
    out.push(`${id} ${d.toFixed(0)}`);
    assert.ok(d < limit, `${id} ${d} km`);
  }
  console.log(`  太陽から見た差 km: ${out.join('、')}`);
  // 効き目の確かめ（2 つの系の差なので、暦の参照値は要らない）。進む向きの差 = 切った系 − 入れた系
  const along = (a, b, id) => {
    const i = bodyIndex(id) * 3, r = helio(b, id), v = [0, 1, 2].map(k => b.v[i + k] - b.v[SUN * 3 + k]);
    const d = helio(a, id).map((x, k) => x - r[k]);
    return (d[0] * v[0] + d[1] * v[1] + d[2] * v[2]) / Math.hypot(...v);
  };
  // 太陽の質量の減少: 太陽が軽くなるほど公転が遅くなる（質量がゆっくり減る時は a ∝ 1/M、n ∝ M²）。切ると、地球は
  // n·k·t²（k = −9e-14/年）だけ先へ進む: 2π × 9e-14 × 100² × 1 AU = 0.85 km
  const noLoss = along(at({ sunGMRate: 0 }), sys, 'earth');
  // 太陽の J2: 引力が強くなるぶん公転が速くなる。切ると、水星が遅れる（測った値 約 −12 km）
  const noJ2 = along(at({ sunJ2: 0 }), sys, 'mercury');
  console.log(`  太陽の質量の減少を切った時の地球 ${noLoss.toFixed(2)} km、太陽の J2 を切った時の水星 ${noJ2.toFixed(1)} km（進む向き）`);
  assert.ok(Math.abs(noLoss - 0.85) < 0.1, `質量の減少の効き目 ${noLoss} km`);
  assert.ok(noJ2 < -6 && noJ2 > -20, `太陽の J2 の効き目 ${noJ2} km`);
});

test('グリニッジ恒星時: J2000.0（2000-01-01 12:00 UT1）で 280.4606°', () => {
  // UT1 は UTC で代えている（うるう秒の表）。UT1 − UTC は、うるう秒の決まりで 0.9 秒以内（= 0.004°）
  const gmst = greenwichSiderealTime(utc('2000-01-01T12:00:00Z')) / DEG;
  console.log(`  GMST ${gmst.toFixed(5)}°（差 ${((gmst - 280.4606) * 3600).toFixed(1)}″）`);
  assert.ok(Math.abs(gmst - 280.4606) < 0.005, `GMST ${gmst}`);
});

test('地球の歳差: 北極と春分点の向きが、別の形の式（IAU 2006 の ζ・z・θ）と −1000 年〜+500 年で 0.1″ 以内', () => {
  // ζA・zA・θA（赤道座標だけで書いた同じ歳差。Hilton et al. 2006 の表 1。ERFA の p06e.c で照合）[″]
  const poly = (c, T) => c.reduceRight((s, v) => s * T + v, 0) / 3600 * DEG;
  const ZETA = [2.650545, 2306.083227, 0.2988499, 0.01801828, -0.000005971, -0.0000003173];
  const Z = [-2.650545, 2306.077181, 1.0927348, 0.01826837, -0.000028596, -0.0000002904];
  const THETA = [0, 2004.191903, -0.4294934, -0.04182264, -0.000007089, -0.0000001274];
  const rz = (a, [x, y, z]) => [Math.cos(a) * x - Math.sin(a) * y, Math.sin(a) * x + Math.cos(a) * y, z];
  const ry = (a, [x, y, z]) => [Math.cos(a) * x + Math.sin(a) * z, y, -Math.sin(a) * x + Math.cos(a) * z];
  const e0 = 84381.448 / 3600 * DEG, c0 = Math.cos(e0), s0 = Math.sin(e0);
  for (const T of [-10, -1, 0, 0.2696, 1, 5]) {
    const t = (T * 36525 + 0.5) * DAY;
    // その時点の赤道座標 → J2000 の赤道座標 → J2000 の黄道座標
    const toEcl = v => {
      const [x, y, z] = rz(-poly(ZETA, T), ry(poly(THETA, T), rz(-poly(Z, T), v)));
      return [x, c0 * y + s0 * z, -s0 * y + c0 * z];
    };
    const M = earthMatrix(t, new Float64Array(9)), g = greenwichSiderealTime(t);
    const diff = (v, w) => Math.hypot(v[0] - w[0], v[1] - w[1], v[2] - w[2]) / DEG * 3600;
    // 春分点は、グリニッジ子午線から恒星時のぶんだけ西の赤道の上
    const pole = diff(mulMV(M, [0, 0, 1], [0, 0, 0]), toEcl([0, 0, 1]));
    const equinox = diff(mulMV(M, [Math.cos(g), -Math.sin(g), 0], [0, 0, 0]), toEcl([1, 0, 0]));
    console.log(`  ${T} 世紀: 北極 ${pole.toFixed(4)}″、春分点 ${equinox.toFixed(4)}″`);
    assert.ok(pole < 0.1 && equinox < 0.1, `${T} 世紀: 北極 ${pole}″、春分点 ${equinox}″`);
  }
});

const atCentury = T => (T * 36525 + 0.5) * DAY;

test('恒星時: 歳差で軸が動いても、自転の速さが地球回転角のまま（−1000 年〜+500 年の積み重ねで 0.05″ 以内）', () => {
  // 恒星時は「春分点から測った角」なので、春分点の動きのぶんを足してある。それが正しければ、地球の姿勢から地球回転角の
  // ぶんを戻したものは、軸のまわりには回らない（恒星時の式の係数を使わない、独立の確かめ方）。
  // 100 年あたり 約 0.0035″ が一定の速さで残る。恒星時の式に入っている、章動と歳差の掛け合わせの項（IAU 2006 の CIO の
  // 位置の式で 0.0038″/世紀）を、章動を入れていないこの姿勢では打ち消せないぶん、と見ている。
  // 恒星時の 3〜5 次の項を落とすと、−10 世紀で 0.3″ 余計に回る
  const frame = T => {
    const t = atCentury(T), a = earthRotationAngle(t), m = earthMatrix(t, new Float64Array(9));
    return [mulMV(m, [Math.cos(a), -Math.sin(a), 0], [0, 0, 0]), mulMV(m, [Math.sin(a), Math.cos(a), 0], [0, 0, 0])];
  };
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const spin = (T0, T1) => {                                // 軸のまわりの回転の積み重ね [″]
    const n = Math.round(Math.abs(T1 - T0) * 100);
    let sum = 0, p = frame(T0);
    for (let i = 1; i <= n; i++) {
      const q = frame(T0 + (T1 - T0) * i / n);
      sum += (dot3(p[1], q[0]) - dot3(p[0], q[1])) / 2;
      p = q;
    }
    return sum / DEG * 3600;
  };
  for (const T of [-10, -5, 5]) {
    const s = spin(0, T);
    console.log(`  0 → ${T} 世紀: ${s.toFixed(4)}″`);
    assert.ok(Math.abs(s) < 0.05, `${T} 世紀: ${s}″`);
  }
});

test('地球の歳差: 式の範囲（±50 世紀）の外は、端での速さのまま続く。北極の向きは姿勢の行列と同じ', () => {
  const psi = T => { const p = earthPole(atCentury(T), [0, 0, 0]); return Math.atan2(p[0], p[1]) / DEG * 3600; };
  const turn = (T0, T1) => { const d = psi(T1) - psi(T0); return d - 1296000 * Math.round(d / 1296000); };
  for (const s of [-1, 1]) {
    const inner = turn(s * 49.999, s * 50) / 0.001, outer = turn(s * 50, s * 50.001) / 0.001;
    const far = turn(s * 50, s * 100) / 50;
    console.log(`  ${s * 50} 世紀: 内側 ${inner.toFixed(2)}、外側 ${outer.toFixed(2)}、100 世紀まで ${far.toFixed(2)} ″/世紀`);
    assert.ok(Math.abs(inner) > 4000 && Math.abs(inner) < 6000, `端での速さ ${inner}`);
    assert.ok(Math.abs(inner - outer) < 0.1 && Math.abs(far - outer) < 0.1, `速さが途切れる ${inner}・${outer}・${far}`);
  }
  for (const T of [-100, -50, -10, 0, 5, 50, 100]) {
    const m = earthMatrix(atCentury(T), new Float64Array(9)), p = earthPole(atCentury(T), [0, 0, 0]);
    assert.ok(Math.hypot(p[0] - m[2], p[1] - m[5], p[2] - m[8]) < 1e-14, `${T} 世紀: 北極と行列の第 3 列が違う`);
  }
});

test('太陽直下点: 2026 年の春分の日の 12:00 UTC に、赤道のほぼ真上・東経 1.9° 付近', () => {
  // 春分は 2026-03-20 14:46 UTC。均時差は −7 分 25 秒ほどで、12:00 UTC の太陽直下点はグリニッジの東 1.85°
  const sys = systemAt('2026-03-20T12:00:00Z');
  const m = earthMatrix(sys.t, new Float64Array(9));
  const dir = sys.rel(SUN, EARTH, [0, 0, 0]);
  const { lat, lon } = directionToLatLon(m, dir);
  console.log(`  太陽直下点 緯度 ${lat.toFixed(3)}° 経度 ${lon.toFixed(3)}°`);
  assert.ok(Math.abs(lat - (-0.05)) < 0.1, `緯度 ${lat}`);
  assert.ok(Math.abs(lon - 1.85) < 0.15, `経度 ${lon}`);
});

test('月の向き: 表側（経度 0°）がほぼ地球を向く（秤動の範囲内）', () => {
  for (const d of ['2012-05-20T00:00:00Z', '2026-04-06T00:00:00Z', '2030-06-01T00:00:00Z']) {
    const sys = systemAt(d);
    const m = bodyMatrix(BODIES[MOON], sys.t, new Float64Array(9));
    const { lat, lon } = directionToLatLon(m, sys.rel(EARTH, MOON, [0, 0, 0]));
    // 秤動は経度 ±8°・緯度 ±7° ほど
    assert.ok(Math.abs(lon) < 9 && Math.abs(lat) < 8, `${d}: 地球直下点 緯度 ${lat.toFixed(2)}° 経度 ${lon.toFixed(2)}°`);
  }
});

test('土星の環の傾き: 2025 年 3 月に地球から見てほぼ真横（環の消失）、2032 年ごろに最大', () => {
  const tiltAt = d => {
    const sys = systemAt(d);
    const sat = bodyIndex('saturn');
    const m = bodyMatrix(BODIES[sat], sys.t, new Float64Array(9));
    const pole = mulMV(m, [0, 0, 1], [0, 0, 0]);
    const toEarth = sys.rel(EARTH, sat, [0, 0, 0]);
    const r = Math.hypot(...toEarth);
    return Math.asin((pole[0] * toEarth[0] + pole[1] * toEarth[1] + pole[2] * toEarth[2]) / r) / DEG;
  };
  const edge = tiltAt('2025-03-23T00:00:00Z');   // 環の平面を地球が横切ったのは 2025-03-23
  const open = tiltAt('2032-05-01T00:00:00Z');   // 2032 年に南側が最大（約 −27°）
  console.log(`  環の傾き 2025-03-23: ${edge.toFixed(2)}° / 2032-05: ${open.toFixed(2)}°`);
  assert.ok(Math.abs(edge) < 0.5, `2025-03-23 の傾き ${edge}`);
  assert.ok(Math.abs(open) > 25, `2032 年の傾き ${open}`);
});

test('日食: 2012-05-21 朝、東京で金環日食（最大食 07:34:30 JST）', () => {
  // 参照: 国立天文台の日食各地予報（上の TOKYO_NAOJ の地点）。最大 7:34:30 JST、金環
  const sys = systemAt('2012-05-01T00:00:00Z');
  const r = runSync(searchSolarEclipse(sys, ...TOKYO_NAOJ));
  assert.ok(r, '見つからない');
  const dMin = minutesBetween(r.t, '2012-05-20T22:34:30Z');
  console.log(`  ${iso(r.t)} ${r.kind} 食分 ${r.magnitude.toFixed(3)}（実際との差 ${(dMin * 60).toFixed(1)} 秒）`);
  assert.equal(r.kind, 'annular');
  assert.ok(Math.abs(dMin) < 0.5, `最大食の時刻の差 ${dMin} 分`);
});

test('日食: 国立天文台の東京の予報（2009〜2020 年の 5 つの部分日食）と、最大食の時刻と食分が合う', () => {
  // 参照: 国立天文台の日食各地予報（上の TOKYO_NAOJ の地点、標高 0 m）の「食の最大」の時刻（JST）・食分・太陽の高度。
  // 食分は、太陽の直径のうち月に隠された割合（このアプリの magnitude と同じ定義）。
  // 予報の世界時は、天文台がその時に見込んだ ΔT（66〜70 秒の整数）で出してある。このアプリは UTC（うるう秒の表）で、差は 1 秒ほど。
  // 太陽が低い時（2019-12-26 は高度 9°）ほど、観測地点の置き方（回転楕円体の地表か、地上 32 km か）が効く
  const REF = [
    ['2009-07-22T02:12:58Z', 0.749, 72.9],
    ['2016-03-09T02:08:27Z', 0.259, 48.7],
    ['2019-01-06T01:06:01Z', 0.421, 27.1],
    ['2019-12-26T06:35:27Z', 0.389, 9.2],
    ['2020-06-21T08:10:12Z', 0.471, 19.8],
  ];
  const sys = systemAt('2009-07-01T00:00:00Z');
  const fails = [];
  for (const [ref, mag, alt] of REF) {
    sys.advanceTo(utc(ref) - 10 * DAY, PHYS_DT);
    const r = runSync(searchSolarEclipse(sys, ...TOKYO_NAOJ));
    const dSec = r ? minutesBetween(r.t, ref) * 60 : NaN;
    const line = r ? `${iso(r.t)} ${r.kind} 食分 ${r.magnitude.toFixed(3)}（予報 ${mag}）高度 ${(r.sunAlt / DEG).toFixed(1)}°（予報 ${alt}°）、時刻の差 ${dSec.toFixed(1)} 秒` : '見つからない';
    console.log(`  ${ref.slice(0, 10)}: ${line}`);
    if (!r || r.kind !== 'partial' || !(Math.abs(dSec) < 20) || !(Math.abs(r.magnitude - mag) < 0.003)) fails.push(`${ref}: ${line}`);
  }
  assert.deepEqual(fails, []);
});

test('日食: 2030-06-01 夕方、東京で部分日食（最大食 17:07 JST ごろ）', () => {
  // 参照は分までの値。秒までの公式の予報は見つけていない（国立天文台の日食各地予報は 2027 年まで。2026-12-14 に確認）
  const sys = systemAt('2026-12-13T00:00:00Z');
  const r = runSync(searchSolarEclipse(sys, ...TOKYO));
  assert.ok(r, '見つからない');
  const dMin = minutesBetween(r.t, '2030-06-01T08:07:00Z');
  console.log(`  ${iso(r.t)} ${r.kind} 食分 ${r.magnitude.toFixed(3)}（実際との差 ${dMin.toFixed(1)} 分）`);
  assert.equal(r.kind, 'partial');
  assert.ok(Math.abs(dMin) < 3, `最大食の時刻の差 ${dMin} 分`);
});

test('日食: 過去向きの探索で、2012-06-01 から 2012-05-21 の金環日食に戻る', () => {
  const sys = systemAt('2012-06-01T00:00:00Z');
  const r = runSync(searchSolarEclipse(sys, ...TOKYO, { dir: -1 }));
  assert.ok(r, '見つからない');
  assert.ok(Math.abs(minutesBetween(r.t, '2012-05-20T22:34:30Z')) < 0.5, iso(r.t));
});

test('月食: 2025-03-14 の皆既月食（最大 06:58:47 UTC、本影食分 1.18）', () => {
  const sys = systemAt('2025-01-01T00:00:00Z');
  const r = runSync(searchLunarEclipse(sys));
  assert.ok(r, '見つからない');
  const dMin = minutesBetween(r.t, '2025-03-14T06:58:47Z');
  console.log(`  ${iso(r.t)} ${r.kind} 食分 ${r.magnitude.toFixed(3)}（実際との差 ${dMin.toFixed(1)} 分）`);
  assert.equal(r.kind, 'total');
  assert.ok(Math.abs(dMin) < 0.5, `最大の時刻の差 ${dMin} 分`);
  assert.ok(Math.abs(r.magnitude - 1.178) < 0.05, `食分 ${r.magnitude}`);
});

test('月食: 2026-03-03 の皆既月食（最大 11:33:40 UTC）', () => {
  const sys = systemAt('2025-10-01T00:00:00Z');
  const r = runSync(searchLunarEclipse(sys));
  assert.ok(r, '見つからない');
  const dMin = minutesBetween(r.t, '2026-03-03T11:33:40Z');
  console.log(`  ${iso(r.t)} ${r.kind} 食分 ${r.magnitude.toFixed(3)}（実際との差 ${dMin.toFixed(1)} 分）`);
  assert.equal(r.kind, 'total');
  assert.ok(Math.abs(dMin) < 0.5, `最大の時刻の差 ${dMin} 分`);
});

test('惑星直列: 元期から探すと 2161 年 5 月（全惑星が約 69° の弧）', () => {
  const sys = newSystem();
  const r = runSync(searchAlignment(sys));
  assert.ok(r, '見つからない');
  console.log(`  ${iso(r.t)} 弧 ${(r.spread / DEG).toFixed(1)}°`);
  assert.equal(iso(r.t).slice(0, 7), '2161-05');
  assert.ok(Math.abs(r.spread / DEG - 69) < 3, `弧 ${r.spread / DEG}`);
  assert.ok(alignmentSpread(sys) > 90 * DEG, '探索が元の系を動かした');
});

test('彗星: 近日点通過の時刻と距離が、HORIZONS の軌道要素と合う', () => {
  const failures = [];
  for (let q = 0; q < COMETS.length; q++) {
    const c = COMETS[q];
    const sys = newSystem({ comets: true });
    const tp = (c.perihelionJD - EPOCH_JD) * DAY;
    // 近日点の 3 日前まで進め、そこから 0.002 日刻みで太陽との距離の最小を探す
    sys.advanceTo(tp - Math.sign(tp) * 3 * DAY, PHYS_DT);
    const dt = Math.sign(tp) * 0.002 * DAY;
    let best = Infinity, bestT = 0;
    for (let k = 0; k < 3000; k++) {
      sys.step(dt);
      const r = Math.hypot(sys.pp[q * 3] - sys.p[0], sys.pp[q * 3 + 1] - sys.p[1], sys.pp[q * 3 + 2] - sys.p[2]);
      if (r < best) { best = r; bestT = sys.t; }
    }
    const dDays = (bestT - tp) / DAY, qAU = best / AU;
    console.log(`  ${c.name}: 近日点 ${iso(bestT)}（差 ${dDays.toFixed(3)} 日）、距離 ${qAU.toFixed(5)} AU（参照 ${c.perihelionAU}）`);
    // 非重力効果（ガスの噴出）を入れていないので、元期から遠い彗星ほどずれる
    if (Math.abs(dDays) > 0.1) failures.push(`${c.name}: 近日点通過の差 ${dDays} 日`);
    if (Math.abs(qAU - c.perihelionAU) > 0.0005) failures.push(`${c.name}: 近日点距離 ${qAU}`);
  }
  assert.deepEqual(failures, []);
});

test('軌道要素: 地球の公転周期が約 1 年、離心率が約 0.0167', () => {
  const sys = newSystem();
  // 地球‐月の重心で見る
  const ge = sys.gm[EARTH], gm = sys.gm[MOON], w = ge + gm;
  const r = [0, 1, 2].map(k => (ge * sys.p[EARTH * 3 + k] + gm * sys.p[MOON * 3 + k]) / w - sys.p[k]);
  const v = [0, 1, 2].map(k => (ge * sys.v[EARTH * 3 + k] + gm * sys.v[MOON * 3 + k]) / w - sys.v[k]);
  const el = osculatingElements(r, v, sys.gm[SUN] + w);
  assert.ok(Math.abs(el.period / DAY - 365.256) < 0.2, `周期 ${el.period / DAY} 日`);
  assert.ok(Math.abs(el.e - 0.0167) < 0.001, `離心率 ${el.e}`);
});
