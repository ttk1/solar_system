// ケプラー運動（js/sim/nbody.js の keplerState）のテスト（node:test）。
// 軌跡を過去へ遡って描くのに使う（js/render/trails.js の fill）。多体の計算との差は「軌跡の絵として十分か」を見る。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AU, DAY, YEAR } from '../js/sim/constants.js';
import { PHYS_DT, keplerState } from '../js/sim/nbody.js';
import { SUN, EARTH, MOON, bodyIndex } from '../js/sim/bodies.js';
import { systemAt } from './helpers.mjs';

const GM_SUN = 1.32712440041e20;
const near = (value, expected, tol, what) => assert.ok(Math.abs(value - expected) <= tol, `${what}: ${value}（期待 ${expected} ± ${tol}）`);

test('ケプラー運動: 円軌道は、4 分の 1 周で 90° 進む。往復すると元に戻る', () => {
  const r0 = [AU, 0, 0], vc = Math.sqrt(GM_SUN / AU), v0 = [0, vc, 0], out = new Float64Array(6);
  const period = 2 * Math.PI * AU / vc;
  keplerState(r0, v0, GM_SUN, period / 4, out);
  near(out[0], 0, 1, 'x [m]'); near(out[1], AU, 1, 'y [m]'); near(out[3], -vc, 1e-6, 'vx [m/s]');
  // 離心率 0.6 の楕円を、3.7 周ぶん進めて戻す
  const v1 = [0, vc * Math.sqrt(1.6), 0], back = new Float64Array(6);
  keplerState(r0, v1, GM_SUN, 3.7 * period, out);
  keplerState([out[0], out[1], out[2]], [out[3], out[4], out[5]], GM_SUN, -3.7 * period, back);
  near(back[0], AU, 10, '戻った x [m]'); near(back[1], 0, 10, '戻った y [m]');
});

test('ケプラー運動: 双曲線（脱出の速さの 1.3 倍）でも、エネルギーと角運動量が保たれる', () => {
  const r0 = [AU, 0.2 * AU, 0], ve = Math.sqrt(2 * GM_SUN / Math.hypot(...r0)), v0 = [0.3 * ve, 1.26 * ve, 0.1 * ve], out = new Float64Array(6);
  const energy = (r, v) => (v[0] ** 2 + v[1] ** 2 + v[2] ** 2) / 2 - GM_SUN / Math.hypot(r[0], r[1], r[2]);
  const e0 = energy(r0, v0), h0 = r0[0] * v0[1] - r0[1] * v0[0];
  for (const years of [-40, -3, 0.5, 12, 80]) {
    keplerState(r0, v0, GM_SUN, years * YEAR, out);
    const r = [out[0], out[1], out[2]], v = [out[3], out[4], out[5]];
    assert.ok(Math.abs(energy(r, v) / e0 - 1) < 1e-9, `${years} 年: エネルギーの相対差 ${energy(r, v) / e0 - 1}`);
    assert.ok(Math.abs((r[0] * v[1] - r[1] * v[0]) / h0 - 1) < 1e-9, `${years} 年: 角運動量`);
  }
});

test('ケプラー運動: 引力が無ければ、等速直線運動', () => {
  const out = new Float64Array(6);
  keplerState([1, 2, 3], [4, 5, 6], 0, 10, out);
  assert.deepEqual([...out], [41, 52, 63, 4, 5, 6]);
});

test('ケプラー運動で遡った地球‐月の重心・木星の位置は、多体の計算と、軌跡の絵として十分に合う', () => {
  // 2026-06-01 の状態から、ケプラー運動で過去へ遡った位置と、多体の計算のその時刻の位置を比べる。
  // 地球は、月との重心で比べる（地球だけを太陽のまわりの軌道と見ると、月との回り込みの速さが混じって、
  // 90 日で 14 万 km ずれる。軌跡も、重心を遡ってから回り込みを足している）
  const now = systemAt('2026-06-01T00:00:00Z');
  const JUP = bodyIndex('jupiter');
  const cases = [['emb', 90], ['emb', 365], [JUP, 365 * 4]];   // [天体, 遡る日数]
  const rel = (sys, i) => {
    const r = [0, 0, 0], v = [0, 0, 0];
    // 'emb' = 地球と月の重心
    const parts = i === 'emb' ? [[EARTH, sys.gm[EARTH]], [MOON, sys.gm[MOON]]] : [[i, 1]];
    const total = parts.reduce((s, p) => s + p[1], 0);
    for (const [j, w] of parts) for (let k = 0; k < 3; k++) {
      r[k] += (sys.p[j * 3 + k] - sys.p[SUN * 3 + k]) * w / total; v[k] += (sys.v[j * 3 + k] - sys.v[SUN * 3 + k]) * w / total;
    }
    return [r, v];
  };
  const out = new Float64Array(6);
  let worst = 0;
  for (const [i, days] of cases) {
    const ref = systemAt(new Date(Date.parse('2026-06-01T00:00:00Z') - days * 86400e3).toISOString());
    const [r0, v0] = rel(now, i), [r1] = rel(ref, i);
    const mu = now.gm[SUN] + (i === 'emb' ? now.gm[EARTH] + now.gm[MOON] : now.gm[i]);
    keplerState(r0, v0, mu, -days * DAY, out);
    const d = Math.hypot(out[0] - r1[0], out[1] - r1[1], out[2] - r1[2]) / AU;
    console.log(`  ${i === 'emb' ? '地球‐月の重心' : '木星'}、${days} 日前: 差 ${(d * AU / 1e3).toFixed(0)} km（${d.toExponential(2)} AU）`);
    worst = Math.max(worst, d);
  }
  // 軌跡の絵で 1 画素に満たない差（土星の軌道が画面に収まる見え方で、1 画素は 約 0.02 AU）
  assert.ok(worst < 2e-3, `遡った位置の差 ${worst} AU`);
});

test('ケプラー運動: 軌跡 1 回ぶん（約 2.4 万点）を埋める時間', () => {
  const r0 = [AU, 0, 0], v0 = [0, 29000, 3000], out = new Float64Array(6);
  const t0 = performance.now();
  let chi = NaN, n = 0;
  for (let rep = 0; rep < 16; rep++) {
    chi = NaN;
    for (let k = 1; k <= 1500; k++, n++) chi = keplerState(r0, v0, GM_SUN, -k * 0.4 * DAY, out, chi);
  }
  const ms = performance.now() - t0;
  console.log(`  ${n} 点で ${ms.toFixed(1)} ms`);
  assert.ok(ms < 400, `遅すぎる: ${ms} ms`);
  assert.ok(PHYS_DT > 0);
});
