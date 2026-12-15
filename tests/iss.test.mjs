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
import { DAY, DEG } from '../js/sim/constants.js';
import {
  issSkyAt, issMagnitude, sunDirSampler, searchVisiblePass, passLatitudeLimit, DARK_SUN_ALT, MIN_PASS_ALT, PASS_SEARCH_DAYS,
} from '../js/mission/issPass.js';
import { runSync } from '../js/sim/events.js';
import { PHYS_DT } from '../js/sim/nbody.js';
import { EARTH, SUN } from '../js/sim/bodies.js';
import { systemAt, utc, iso } from './helpers.mjs';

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

// ---------------------------------------------------------------------------
// 地表から見上げた ISS（js/mission/issPass.js）
// 日時は、軌道のデータのうち実績の部分（2026-06-21。データの始まりは 2011-08-01 で固定なので、取り直しても範囲の中に残る）。
// 夏至の前後の中緯度は、夜の間も ISS に日が当たり続ける時期で、見える通過が多い
// ---------------------------------------------------------------------------
const TOKYO = [35.68, 139.77];
let skyCtx = null;
/** 探索の出発の時刻と、地球から太陽への向き（系を 1 回だけ進めて、テストの間で使い回す） */
function skyContext() {
  if (skyCtx) return skyCtx;
  const t0 = utc('2026-06-21T00:00:00Z');
  const sys = systemAt('2026-06-21T00:00:00Z');
  skyCtx = { t0, sys, sunAt: sunDirSampler(sys, t0, t0 + (PASS_SEARCH_DAYS + 1) * DAY) };
  return skyCtx;
}

test('地表から見上げる ISS: 東京から見える次の通過が見つかり、その時刻に 3 つの条件が揃っている', () => {
  const { t0, sunAt } = skyContext();
  const r = runSync(searchVisiblePass(t0, ...TOKYO, sunAt));
  assert.ok(r.pass, `見つからない（${r.reason}）`);
  const p = r.pass, sun = [0, 0, 0];
  console.log(`  次に見える通過: ${iso(p.tStart)} 〜 ${iso(p.tEnd)}、いちばん高い時 ${iso(p.tMax)} 方位 ${p.az.toFixed(0)}°・高度 ${p.alt.toFixed(1)}°・${p.mag.toFixed(1)} 等`);
  assert.ok(p.tStart > t0 && p.tMax <= t0 + PASS_SEARCH_DAYS * DAY);
  assert.ok(p.tStart <= p.tMax && p.tMax <= p.tEnd, '見え始め・いちばん高い時・見え終わりの順になっていない');
  assert.ok(p.tEnd - p.tStart > 30 && p.tEnd - p.tStart < 12 * 60, `見えている長さ ${p.tEnd - p.tStart} 秒`);
  const s = issSkyAt(p.tMax, ...TOKYO, sunAt(p.tMax, sun));
  assert.ok(s.inRange && !s.predicted, 'データの実績の範囲の中のはず');
  assert.ok(s.alt > 0, '(1) 地平線より上');
  assert.ok(s.sunlit >= 0.5, '(2) 日が当たっている');
  assert.ok(s.sunAlt < DARK_SUN_ALT, `(3) 空が暗い（太陽の高度 ${(s.sunAlt / DEG).toFixed(1)}°）`);
  assert.ok(s.visible && s.alt >= MIN_PASS_ALT, `高度 ${(s.alt / DEG).toFixed(1)}°`);
  // 見え始めの少し前・見え終わりの少し後は、見えない（境目を正しく求めている）
  assert.ok(!issSkyAt(p.tStart - 2, ...TOKYO, sunAt(p.tStart - 2, sun)).visible, '見え始めの前なのに見える');
  assert.ok(!issSkyAt(p.tEnd + 2, ...TOKYO, sunAt(p.tEnd + 2, sun)).visible, '見え終わりの後なのに見える');
  // 高度 400 km の ISS は、高く昇る通過ほど近く、明るい: 距離は 2,500 km より近く、明るさは −5〜+3 等の間
  assert.ok(s.range > 380e3 && s.range < 2500e3, `距離 ${s.range / 1e3} km`);
  assert.ok(p.mag > -5 && p.mag < 3, `明るさ ${p.mag}`);
  // 見つけた通過の途中から探し直すと、その通過は数えず、後の通過を見つける
  const again = runSync(searchVisiblePass(p.tMax, ...TOKYO, sunAt));
  assert.ok(!again.pass || again.pass.tStart > p.tEnd, '同じ通過をもう一度見つけた');
});

test('地表から見上げる ISS: 直下点（地図の緯度・経度）に立つと真上に見え、距離は楕円体からの高度と同じ', () => {
  const { t0 } = skyContext();
  let top = 0;
  for (let k = 0; k < 12; k++) {
    const t = t0 + k * 467;
    issStateAt(t, y);
    const g = geodetic(t, y), s = issSkyAt(t, g.lat, g.lon, [1, 0, 0]);
    top = Math.max(top, Math.abs(g.lat));
    assert.ok(s.alt > 89.99 * DEG, `緯度 ${g.lat.toFixed(1)}° で、仰角 ${s.alt / DEG}°`);
    near(s.range, g.alt, 5, '距離と高度 [m]');
  }
  assert.ok(top > 40, `緯度の高い所を通っていない（${top}°）`);
});

test('地表から見上げる ISS: 昼の通過は「見えない」。大気を描かない時（dark: false）だけ見える', () => {
  const { t0, sunAt } = skyContext();
  const sun = [0, 0, 0];
  // 空の暗さを問わずに通過を順に探し、太陽が地平線の上にある時の通過を 1 つ見つける
  let t = t0, day = null;
  for (let i = 0; i < 40 && !day; i++) {
    const r = runSync(searchVisiblePass(t, ...TOKYO, sunAt, { dark: false }));
    assert.ok(r.pass, `通過が見つからない（${r.reason}）`);
    if (issSkyAt(r.pass.tMax, ...TOKYO, sunAt(r.pass.tMax, sun)).sunAlt > 10 * DEG) day = r.pass;
    t = r.pass.tEnd + 60;
  }
  assert.ok(day, '昼の通過が見つからない');
  const lit = issSkyAt(day.tMax, ...TOKYO, sunAt(day.tMax, sun), { dark: false });
  assert.ok(lit.visible && lit.alt > 0 && lit.sunlit >= 0.5);
  const s = issSkyAt(day.tMax, ...TOKYO, sunAt(day.tMax, sun));
  assert.equal(s.visible, false, '昼なのに見える');
});

test('地表から見上げる ISS: 探索は、2 秒刻みで総当たりした「見える通過」を漏らさず、余分も出さない（3 地点・6 日）', () => {
  // 影から出た直後に高い所にいて、数秒で 10° を切る通過のように、探索の刻み（20 秒）の点がどれも見える窓に入らない
  // 通過を漏らさないこと（2026-12-16 の東京の通過で起きた。Heavens-Above の予報と突き合わせて見つけた。docs/iss.md）
  // 日時は実績の範囲（取り直しても変わらない）。この 6 日には、守りを外すと漏れる通過がある（2025-12-12 のシドニー、
  // 見えている間の最大 10.6°）
  const t0 = utc('2025-12-10T00:00:00Z');
  const span = 6 * DAY, sun = [0, 0, 0], tol = 0.1 * DEG;
  const sunAt = sunDirSampler(systemAt('2025-12-10T00:00:00Z'), t0, t0 + span + DAY);
  let total = 0;
  for (const [lat, lon] of [TOKYO, [51.5, -0.13], [-33.87, 151.21]]) {
    // 総当たり: 地平線の上にいる間を 1 つの通過とし、見えている間の最大の仰角を数える
    const brute = [];
    let cur = null;
    for (let t = t0; t <= t0 + span; t += 2) {
      const s = issSkyAt(t, lat, lon, sunAt(t, sun));
      if (s.alt > 0) {
        cur ??= { t, max: -1, tMax: t };
        if (s.visible && s.alt > cur.max) { cur.max = s.alt; cur.tMax = t; }
      } else if (cur) { brute.push(cur); cur = null; }
    }
    const found = [];
    for (let t = t0; ;) {
      const r = runSync(searchVisiblePass(t, lat, lon, sunAt, { days: (t0 + span - t) / DAY }));
      if (!r.pass || r.pass.tMax > t0 + span - 60) break;
      found.push(r.pass);
      t = r.pass.tEnd + 60;
    }
    const where = `緯度 ${lat}°`;
    for (const b of brute.filter(b => b.max >= MIN_PASS_ALT + tol && b.tMax < t0 + span - 900)) {
      assert.ok(found.some(p => Math.abs(p.tMax - b.tMax) < 600), `${where}: ${iso(b.tMax)}（見えている間の最大 ${(b.max / DEG).toFixed(2)}°）の通過を探索が漏らした`);
    }
    for (const p of found) {
      const b = brute.find(b => Math.abs(p.tMax - b.tMax) < 600);
      assert.ok(b && b.max >= MIN_PASS_ALT - tol, `${where}: 探索が見つけた ${iso(p.tMax)} の通過は、総当たりでは見える最大が 10° に届かない`);
    }
    total += found.length;
  }
  // 南半球の冬（シドニーの 6 月）は、見える通過が無い週がある。3 地点を合わせて数える
  assert.ok(total >= 6, `見える通過が 3 地点で ${total} 回しかない`);
});

test('地表から見上げる ISS: データの範囲の外と、緯度の高い地点では探さない', () => {
  const { sunAt } = skyContext();
  assert.equal(runSync(searchVisiblePass(ISS_RANGE.end + DAY, ...TOKYO, sunAt)).reason, 'range');
  assert.equal(runSync(searchVisiblePass(ISS_RANGE.start - DAY, ...TOKYO, sunAt)).reason, 'range');
  // 軌道の傾き 51.6° ＋ 高さ 10° に見える範囲（約 12〜13°）。昭和基地（南緯 69°）・北極点は届かない、ロンドンは届く
  const lim = passLatitudeLimit();
  assert.ok(lim > 63 && lim < 65.5, `届く緯度の上限 ${lim}°`);
  assert.equal(runSync(searchVisiblePass(skyContext().t0, -69, 39.58, sunAt)).reason, 'latitude');
  assert.equal(runSync(searchVisiblePass(skyContext().t0, 90, 0, sunAt)).reason, 'latitude');
  // データの範囲の外は、軌道の上のどこにいるかが目安でしかないので、見えないものとして扱う
  const s = issSkyAt(ISS_RANGE.end + DAY, ...TOKYO, [1, 0, 0], { dark: false });
  assert.equal(s.inRange, false);
  assert.equal(s.visible, false);
});

test('地表から見上げる ISS: 明るさの目安（いちばん明るい通過で −4 等ほど。遠いほど・横から照らされるほど暗い）', () => {
  near(issMagnitude(500e3, 30 * DEG), -4, 0.2, '500 km・位相角 30° の等級');
  assert.ok(issMagnitude(2000e3, 30 * DEG) > issMagnitude(500e3, 30 * DEG) + 2.9, '距離 4 倍で 3 等級ほど暗くなる');
  assert.ok(issMagnitude(800e3, 120 * DEG) > issMagnitude(800e3, 60 * DEG), '位相角が大きいほど暗い');
  assert.ok(Number.isFinite(issMagnitude(800e3, Math.PI)), '真後ろから照らされても、壊れた値にならない');
});

test('地表から見上げる ISS: 太陽の向きの補間（1 日おきの線形）は、系を直に進めた向きと 0.01° 以内で合う', () => {
  const { t0, sys, sunAt } = skyContext();
  const s = sys.clone(), out = [0, 0, 0];
  for (const dt of [0.37 * DAY, 5.5 * DAY, 13.81 * DAY]) {
    s.advanceTo(t0 + dt, PHYS_DT);
    const p = s.p, e = EARTH * 3, o = SUN * 3;
    const v = [p[o] - p[e], p[o + 1] - p[e + 1], p[o + 2] - p[e + 2]], d = Math.hypot(...v);
    sunAt(t0 + dt, out);
    const ang = Math.acos(Math.min(1, (v[0] * out[0] + v[1] * out[1] + v[2] * out[2]) / d)) / DEG;
    assert.ok(ang < 0.01, `${dt / DAY} 日後の太陽の向きの差 ${ang}°`);
  }
});
