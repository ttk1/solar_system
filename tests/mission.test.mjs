// アルテミス II の軌道計算のテスト（node:test）。
//
// 参照値は実績（NASA/JPL HORIZONS の Orion の軌道 -1024 のイベント表、NASA の打ち上げ日・飛行日のブログ）。
// 起点にした実データは状態ベクトル 3 点だけで、月最接近や最遠点の値は「計算した結果」が実績と合うことを確かめている。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildMission, phaseAt, missionEvents, groundDistance, R_EARTH, T0, EVENTS, SPLASH } from '../js/mission/artemis2.js';
import { earthPole } from '../js/sim/orientation.js';
import { runSync } from '../js/sim/events.js';
import { newSystem, utc, iso } from './helpers.mjs';

const mission = runSync(buildMission(newSystem()));
const L = mission.log;
const y = new Float64Array(6);
const alt = t => { mission.stateAt(t, y); return Math.hypot(y[0], y[1], y[2]) - R_EARTH; };
// 地表（その場所の、地球と一緒に回る地面）に対する速さ: v − ω × r
const groundSpeed = t => {
  mission.stateAt(t, y);
  const s = earthPole(t, [0, 0, 0]), w = 7.2921159e-5;
  return Math.hypot(y[3] - w * (s[1] * y[2] - s[2] * y[1]), y[4] - w * (s[2] * y[0] - s[0] * y[2]), y[5] - w * (s[0] * y[1] - s[1] * y[0]));
};
const near = (value, expected, tol, what) => assert.ok(Math.abs(value - expected) <= tol, `${what}: ${value}（期待 ${expected} ± ${tol}）`);

test('打ち上げ〜高軌道: 上昇と、実データの高軌道から遡った状態が MECO でつながる', () => {
  assert.ok(L.launch.ok, `求解が収束しない: 残差 ${L.launch.residual}`);
  console.log(`  軌道面からのずれ: 発射台 ${(L.padOffPlane / 1000).toFixed(1)} km → MECO ${L.mecoOffPlane.toFixed(0)} m`);
  assert.ok(L.mecoOffPlane < 300, `MECO での軌道面からのずれ ${L.mecoOffPlane} m`);
  console.log(`  MECO 高度 ${(L.mecoTarget.alt / 1000).toFixed(1)} km、ARB ${L.arbDuration.toFixed(0)} 秒、PRM ${L.prmDv.toFixed(1)} m/s、`
    + `噴射前の軌道 ${(L.preArb.perigee / 1000).toFixed(0)} × ${(L.preArb.apogee / 1000).toFixed(0)} km`);
  near(L.mecoTarget.alt / 1000, 160, 12, 'MECO の高度 [km]（アルテミス I の実績は 約 162 km）');
  near(L.preArb.perigee / 1000, 185, 2, 'ARB の前の近地点高度 [km]');
  near(L.preArb.apogee / 1000, 2223, 250, 'ARB の前の遠地点高度 [km]（計画値は 2,223 km）');
  near(L.arbDuration / 60, 18, 3.5, 'ARB の長さ [分]');
  near(L.heo.period / 3600, 23.5, 0.1, '高軌道の周期 [時間]（実績 23.5 時間）');
});

test('上昇の経過: ブースター分離の高度と速さ、最大動圧が実機らしい値', () => {
  console.log(`  T+129 秒: 高度 ${(alt(T0 + 129) / 1000).toFixed(1)} km・対地速度 ${groundSpeed(T0 + 129).toFixed(0)} m/s、`
    + `最大動圧 ${(L.maxQ.q / 1000).toFixed(1)} kPa（T+${L.maxQ.t.toFixed(0)} 秒）`);
  near(alt(T0) / 1000, 0, 0.01, '打ち上げ時の高度 [km]');
  near(alt(T0 + 129) / 1000, 49, 8, 'ブースター分離の高度 [km]（実績 約 48 km）');
  near(groundSpeed(T0 + 129), 1390, 250, 'ブースター分離の対地速度 [m/s]（実績 約 1,390 m/s）');
  near(L.maxQ.t, 72, 15, '最大動圧の時刻 [秒]（実績 T+72 秒）');
  near(L.maxQ.q / 1000, 30, 10, '最大動圧 [kPa]');
  for (let s = 10; s < 482; s += 10) assert.ok(alt(T0 + s) > alt(T0 + s - 10) - 3000, `T+${s} 秒で高度が大きく下がった`);
});

test('月遷移噴射と軌道修正: ΔV が実績と同じ程度', () => {
  console.log(`  TLI ${L.tli.dv.toFixed(1)} m/s（実績 388）、行きの修正 ${L.otcDv.toFixed(2)} m/s（実績 3）、帰りの修正 ${L.rtcDv.toFixed(2)} m/s（実績 計 3.4）`);
  near(L.tli.dv, 388, 20, 'TLI の ΔV [m/s]');
  assert.ok(L.otcOk && L.rtcOk, '軌道修正の求解が収束しない');
  assert.ok(L.otcDv < 5, `行きの軌道修正が大きすぎる: ${L.otcDv} m/s`);
  assert.ok(L.rtcDv < 6, `帰りの軌道修正が大きすぎる: ${L.rtcDv} m/s`);
});

test('月フライバイ: 最接近の時刻と高度、地球からの最大距離が実績と合う', () => {
  console.log(`  最接近 ${iso(L.flyby.t)}・月面から ${(L.flyby.altitude / 1000).toFixed(1)} km、最遠 ${iso(L.farthest.t)}・${(L.farthest.distance / 1000).toFixed(1)} km`);
  near((L.flyby.t - utc('2026-04-06T23:01:00Z')) / 60, 0, 3, '最接近の時刻の差 [分]（実績 23:01 UTC）');
  near(L.flyby.altitude / 1000, 6545, 30, '最接近の高度 [km]（実績 6,545 km）');
  near(L.farthest.distance / 1000, 413146, 60, '地球からの最大距離 [km]（実績 413,146 km）');
  near((L.farthest.t - utc('2026-04-06T23:05:00Z')) / 60, 0, 4, '最遠の時刻の差 [分]（実績 23:05 UTC）');
});

test('地球の入りと出: 月の裏で地球が隠れる区間が、最接近をはさんで求まる', () => {
  const o = L.occultation;
  assert.ok(o, '地球が月に隠れる区間が見つからない');
  console.log(`  地球の入り ${iso(o.set)}、地球の出 ${iso(o.rise)}（${((o.rise - o.set) / 60).toFixed(1)} 分）`);
  assert.ok(o.set < L.flyby.t && L.flyby.t < o.rise, '最接近が、隠れている区間の外にある');
  // 月の裏を通る間だけ隠れる（数十分）。長さは軌道の形で決まるので、大きく外れたら軌道か判定がおかしい
  near((o.rise - o.set) / 60, 40, 15, '地球が隠れている長さ [分]');
});

test('帰還: 再突入の時刻と速さ、着水の時刻と場所が実績と合う', () => {
  const miss = groundDistance(L.splash.lat, L.splash.lon, SPLASH.lat, SPLASH.lon) / 1000;
  console.log(`  再突入 ${iso(L.entry.t)}・${(L.entry.speed / 1000).toFixed(2)} km/s、着水 ${iso(L.splash.t)}・`
    + `北緯 ${L.splash.lat.toFixed(2)}° 西経 ${(-L.splash.lon).toFixed(2)}°（実際の地点から ${miss.toFixed(0)} km）、最大 ${L.splash.peakG.toFixed(1)} G`);
  near((L.entry.t - utc('2026-04-10T23:53:00Z')) / 60, 0, 1.5, '再突入の時刻の差 [分]（実績 23:53 UTC）');
  near(L.entry.speed / 1000, 11.0, 0.15, '再突入の速さ [km/s]（報道 約 11.0 km/s）');
  assert.ok(L.splash.ok, '再突入の誘導の求解が収束しない');
  near(L.splash.t - SPLASH.t, 0, 20, '着水の時刻の差 [秒]（実績 00:07:27 UTC）');
  assert.ok(miss < 80, `着水地点の差 ${miss} km`);
  assert.ok(L.splash.peakG < 5, `再突入の最大加速度 ${L.splash.peakG} G`);
});

test('記録の連続性: 位置が飛ばない（噴射の瞬間を除き、10 秒ごとの移動が速さと合う）', () => {
  let worst = 0, worstT = 0;
  const a = new Float64Array(6), b = new Float64Array(6);
  for (let t = T0; t < L.splash.t - 10; t += 10) {
    mission.stateAt(t, a); mission.stateAt(t + 10, b);
    const moved = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const expected = (Math.hypot(a[3], a[4], a[5]) + Math.hypot(b[3], b[4], b[5])) / 2 * 10;
    const jump = Math.abs(moved - expected);
    if (jump > worst) { worst = jump; worstT = t; }
    if (jump > 1500) console.log(`    ${iso(t)}: ずれ ${jump.toFixed(0)} m（移動 ${moved.toFixed(0)} m・速さから ${expected.toFixed(0)} m）`);
  }
  console.log(`  最大のずれ ${worst.toFixed(0)} m（${iso(worstT)}）、高軌道のつなぎ目で寄せた量 ${(L.heoGap / 1000).toFixed(1)} km、TLI で寄せた量 ${(L.tli.positionGap / 1000).toFixed(1)} km`);
  assert.ok(worst < 2500, `位置の飛び ${worst} m（${iso(worstT)}）`);
});

test('段階と出来事: 時刻の順に並び、機体の形態が切り替わる', () => {
  const ev = missionEvents(mission);
  for (let i = 1; i < ev.length; i++) assert.ok(ev[i].t > ev[i - 1].t, `${ev[i].label} が ${ev[i - 1].label} より前`);
  assert.equal(phaseAt(mission, T0 - 60).id, 'pad');
  assert.equal(phaseAt(mission, T0 + 60).config, 'stack');
  assert.equal(phaseAt(mission, T0 + 60).thrust.srb, 1);
  assert.equal(phaseAt(mission, T0 + 300).config, 'coreNoLas');
  assert.equal(phaseAt(mission, EVENTS.arb + 60).id, 'arb');
  assert.equal(phaseAt(mission, EVENTS.tliStart + 60).id, 'tli');
  assert.equal(phaseAt(mission, EVENTS.tliStart + 60).config, 'orion');
  assert.equal(phaseAt(mission, L.flyby.t).id, 'flyby');
  assert.equal(phaseAt(mission, L.splash.t + 10).id, 'splash');
  assert.equal(phaseAt(mission, L.splash.t - 60).config, 'cm');
});

test('着水の後: 海面の同じ場所に留まる（地球と一緒に回る）', () => {
  near(alt(L.splash.t + 600) / 1000, 0, 0.5, '着水の 10 分後の高度 [km]');
  near(groundSpeed(L.splash.t + 600), 0, 1, '着水の 10 分後の対地速度 [m/s]');
});
