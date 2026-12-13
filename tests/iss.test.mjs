// ISS の軌道（js/mission/iss.js）のテスト（node:test）。
//
// 軌道のデータ（js/mission/issData.js）は定期的に取り直す（bash scripts/update-iss.sh）。このテストは、取り直しても
// 手で直さずに済むように書いてある: 決め打ちの日付・点の数・参照値を持たず、参照値は、データと一緒に作られる
// tests/iss_ref.mjs から読む（NASA/JPL HORIZONS の ISS（ID -125544、地心・黄道 J2000、TDB）の状態ベクトルで、
// 同梱したアンカー（1 日おき）のちょうど真ん中の時刻（12:00）のもの。アンカーそのものは突き合わせに使っていない）。
// 判定は 1 点ずつではなく分布で行う（参照値の中に、軌道を上げる噴射のあった日が混じっても落ちないように）。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { iss, issStateAt, issInfo, geodetic, sunlight, jdToSim, ISS_RANGE, IssOrbit } from '../js/mission/iss.js';
import { ISS_ANCHORS } from '../js/mission/issData.js';
import { ISS_REF } from './iss_ref.mjs';
import { DAY } from '../js/sim/constants.js';

const y = new Float64Array(6);
// 参照値との差のしきい値（根拠は、下の「分布で判定」のテストの中）
const REF_GATE = { medianKm: 3, p90Km: 15, over30Share: 0.1, medianMps: 3.5, p90Mps: 17 };
const near = (value, expected, tol, what) => assert.ok(Math.abs(value - expected) <= tol, `${what}: ${value}（期待 ${expected} ± ${tol}）`);

test('データ: 2011-08-01 から 1 日おきで、終わりは、データを作った日の 約 4 週間先（予報）', () => {
  assert.equal(ISS_ANCHORS.data.length, ISS_ANCHORS.count * 6);
  assert.equal(ISS_ANCHORS.jd0, 2455774.5);           // 始まりは固定（docs/iss.md の「データ」）
  assert.equal(ISS_ANCHORS.stepDays, 1);
  assert.ok(ISS_ANCHORS.count >= 5641, `アンカーの数 ${ISS_ANCHORS.count} が、最初に作った時（5,641）より少ない`);
  assert.equal(ISS_RANGE.start, jdToSim(2455774.5));
  near((ISS_RANGE.end - ISS_RANGE.start) / DAY, ISS_ANCHORS.count - 1, 1e-6, '期間 [日]');
  // HORIZONS は、データを作った日（Revised）の 約 4 週間先までの予報を持つ
  const ahead = (ISS_RANGE.end - ISS_RANGE.predictedFrom) / DAY;
  assert.ok(ahead > 20 && ahead < 35, `データの終わりが、作った日の ${ahead} 日先（約 4 週間のはず）`);
  assert.equal(new Date((ISS_ANCHORS.revisedJd - 2440587.5) * 86400e3).toISOString().slice(0, 10), ISS_ANCHORS.revised, 'revised と revisedJd が合わない');
  for (let k = 0; k < ISS_ANCHORS.data.length; k++) assert.ok(Number.isInteger(ISS_ANCHORS.data[k]), `データの ${k} 番目が整数ではない`);
});

test('参照値: データと同じ回に作られていて、アンカーの間（12:00）の点が、期間を通して並んでいる', () => {
  assert.equal(ISS_REF.revisedJd, ISS_ANCHORS.revisedJd, 'tests/iss_ref.mjs と js/mission/issData.js の、データを作った日が違う（片方だけ置き換えた?）');
  const p = ISS_REF.points;
  assert.ok(p.length >= 50, `参照値が ${p.length} 点しか無い`);
  for (const r of p) {
    assert.equal(r.length, 7);
    assert.equal((r[0] - ISS_ANCHORS.jd0) % 1, 0.5, `JD ${r[0]} がアンカーの真ん中の時刻ではない`);
  }
  for (let i = 1; i < p.length; i++) assert.ok(p[i][0] - p[i - 1][0] > 30 && p[i][0] - p[i - 1][0] < 200, '参照値の間隔が想定と違う');
  assert.ok(p[0][0] - ISS_ANCHORS.jd0 < 200, '参照値が期間の始まりの近くから始まっていない');
  assert.ok(ISS_ANCHORS.jd0 + ISS_ANCHORS.count - 1 - p[p.length - 1][0] < 200, '参照値が期間の終わりの近くまで届いていない');
});

test('アンカーの真ん中の時刻で、HORIZONS の位置と合う（分布で判定）', () => {
  const es = [], evs = [];
  let worst = { e: 0, jd: 0 };
  for (const r of ISS_REF.points) {
    assert.equal(issStateAt(jdToSim(r[0]), y), true, `JD ${r[0]} が期間の外と判定された`);
    const e = Math.hypot(y[0] - r[1] * 1e3, y[1] - r[2] * 1e3, y[2] - r[3] * 1e3) / 1e3;
    const ev = Math.hypot(y[3] - r[4] * 1e3, y[4] - r[5] * 1e3, y[5] - r[6] * 1e3);
    es.push(e); evs.push(ev);
    if (e > worst.e) worst = { e, jd: r[0] };
  }
  es.sort((a, b) => a - b); evs.sort((a, b) => a - b);
  const q = (a, p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
  const over30 = es.filter(e => e > 30).length;
  console.log(`  ${es.length} 点: 位置の差 中央値 ${q(es, 0.5).toFixed(2)} km、90% ${q(es, 0.9).toFixed(2)} km、最大 ${worst.e.toFixed(1)} km（JD ${worst.jd}）、`
    + `30 km 超 ${over30} 点。速度の差 中央値 ${q(evs, 0.5).toFixed(2)} m/s、90% ${q(evs, 0.9).toFixed(2)} m/s`);
  // しきい値は、全区間で測った分布（docs/iss.md の「精度」: 中央値 約 1 km、90% が 約 6 km、30 km 超の区間が 約 3%）の
  // 2〜3 倍。噴射のあった日（差が数十〜数百 km）が数点混じっても通り、軌道の計算かデータが壊れれば落ちる
  assert.ok(q(es, 0.5) < REF_GATE.medianKm, `位置の差の中央値 ${q(es, 0.5).toFixed(2)} km`);
  assert.ok(q(es, 0.9) < REF_GATE.p90Km, `位置の差の 90% 点 ${q(es, 0.9).toFixed(2)} km`);
  assert.ok(over30 <= Math.ceil(es.length * REF_GATE.over30Share), `位置の差が 30 km を超える点が ${over30} / ${es.length}`);
  assert.ok(q(evs, 0.5) < REF_GATE.medianMps, `速度の差の中央値 ${q(evs, 0.5).toFixed(2)} m/s`);
  assert.ok(q(evs, 0.9) < REF_GATE.p90Mps, `速度の差の 90% 点 ${q(evs, 0.9).toFixed(2)} m/s`);
});

test('アンカーをまたいでも、位置が飛ばない', () => {
  const a = new Float64Array(6), b = new Float64Array(6);
  let worst = 0;
  for (const k of [1, 400, 2000, 3500, 5000, ISS_ANCHORS.count - 2]) {
    const t = ISS_RANGE.start + k * DAY;
    issStateAt(t - 1, a); issStateAt(t + 1, b);
    // 2 秒の間の移動は、速さ × 2 秒のはず
    const jump = Math.hypot(b[0] - a[0] - (a[3] + b[3]), b[1] - a[1] - (a[4] + b[4]), b[2] - a[2] - (a[5] + b[5]));
    worst = Math.max(worst, jump);
    // アンカーの時刻そのものは、アンカーの値と合う
    issStateAt(t, y);
    const anchor = iss.anchor(k);
    const d = Math.hypot(y[0] - anchor[0], y[1] - anchor[1], y[2] - anchor[2]);
    assert.ok(d < 5, `アンカー ${k} での位置の差 ${d} m`);
  }
  console.log(`  アンカーの前後 2 秒での位置の飛び: 最大 ${worst.toFixed(1)} m`);
  assert.ok(worst < 60, `位置の飛び ${worst} m`);
});

test('軌道の形: 高度・傾き・周期が ISS の値（高度 約 400 km、傾き 51.6°、1 周 約 93 分）', () => {
  let hMin = Infinity, hMax = 0;
  for (let t = ISS_RANGE.start + 0.31 * DAY; t < ISS_RANGE.end; t += 97.3 * DAY) {
    for (let s = 0; s < 6000; s += 600) {
      const i = issInfo(t + s);
      hMin = Math.min(hMin, i.altitude); hMax = Math.max(hMax, i.altitude);
      near(i.inclination, 51.64, 0.06, '赤道に対する傾き [度]');
      near(i.period / 60, 92.7, 0.8, '周期 [分]');
      assert.ok(Math.abs(i.lat) < 51.9, `直下点の緯度 ${i.lat}`);
      near(i.speed, 7670, 40, '速さ [m/s]');            // 高度 380〜445 km の円軌道の速さは 7,650〜7,700 m/s
    }
  }
  console.log(`  高度（楕円体から）: ${(hMin / 1e3).toFixed(0)}〜${(hMax / 1e3).toFixed(0)} km`);
  assert.ok(hMin > 370e3 && hMax < 450e3, `高度の範囲 ${hMin}〜${hMax}`);
});

test('期間の外: 位置は目安（false を返す）だが、高度と傾きはそれらしい', () => {
  for (const t of [ISS_RANGE.start - 400 * DAY, ISS_RANGE.end + 30 * DAY, ISS_RANGE.end + 900 * DAY]) {
    assert.equal(issStateAt(t, y), false);
    const i = issInfo(t);
    assert.equal(i.inRange, false);
    assert.ok(i.altitude > 360e3 && i.altitude < 460e3, `高度 ${i.altitude}`);
    near(i.inclination, 51.64, 0.15, '傾き [度]');
  }
  // 期間の端では、延ばした軌道が、データの軌道とほぼつながる（1 秒先で、数 km 以内）
  const a = new Float64Array(6);
  issStateAt(ISS_RANGE.end, a); issStateAt(ISS_RANGE.end + 1, y);
  const gap = Math.hypot(y[0] - a[0] - a[3], y[1] - a[1] - a[4], y[2] - a[2] - a[5]) / 1e3;
  console.log(`  期間の終わりでの、延ばした軌道とのずれ: ${gap.toFixed(1)} km`);
  assert.ok(gap < 25, `期間の終わりでのずれ ${gap} km`);
});

test('日照: 太陽の側では 1、地球の真後ろでは 0', () => {
  const r = 6.78e6;
  assert.equal(sunlight([r, 0, 0], [1, 0, 0]), 1);
  assert.equal(sunlight([-r, 0, 0], [1, 0, 0]), 0);
  assert.equal(sunlight([0, r, 0], [1, 0, 0]), 1);
  // 影の縁（太陽の反対側で、軸から地球の半径ぶん離れた所）は、その間
  const edge = sunlight([-3e6, 6.371e6, 0], [1, 0, 0]);
  assert.ok(edge > 0 && edge < 1, `影の縁 ${edge}`);
});

test('直下点の値の範囲と、粗いアンカー（2 日おき）でも同じ作りで動くこと', () => {
  const t = jdToSim(2460000.5);
  issStateAt(t, y);
  const g = geodetic(t, y);
  assert.ok(g.lon >= -180 && g.lon <= 180 && Math.abs(g.lat) <= 90);
  // 同じ軌道を、粗いアンカー（2 日おき）で作っても、アンカーの時刻では同じ値になる
  const data = [];
  for (let k = 0; k < 6; k += 2) data.push(...Array.from(ISS_ANCHORS.data.slice(k * 6, k * 6 + 6)));
  const coarse = new IssOrbit({ t0: ISS_RANGE.start, step: 2 * DAY, data });
  const a = new Float64Array(6);
  coarse.stateAt(ISS_RANGE.start + 2 * DAY, a); issStateAt(ISS_RANGE.start + 2 * DAY, y);
  assert.ok(Math.hypot(a[0] - y[0], a[1] - y[1], a[2] - y[2]) < 5, 'アンカーの時刻で値が合わない');
});
