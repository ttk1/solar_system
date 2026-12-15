// アルテミス II の軌道計算のテスト（node:test）。
//
// 参照値は実績（NASA/JPL HORIZONS の Orion の軌道 -1024 のイベント表、NASA の打ち上げ日・飛行日のブログ）。
// 起点にした実データは状態ベクトル 3 点だけで、月最接近や最遠点の値は「計算した結果」が実績と合うことを確かめている。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildMission, phaseAt, missionEvents, groundDistance, flyDebris, R_EARTH, T0, EVENTS, SPLASH } from '../js/mission/artemis2.js';
import { earthPole, earthMatrix, mulMTV } from '../js/sim/orientation.js';
import { DEG } from '../js/sim/constants.js';
import { runSync } from '../js/sim/events.js';
import { newSystem, utc, iso } from './helpers.mjs';
import { entryAttitude, recoveryAzimuth, bankAt, HANG } from '../js/mission/entryAttitude.js';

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
    + `北緯 ${L.splash.lat.toFixed(2)}° 西経 ${(-L.splash.lon).toFixed(2)}°（実際の地点から ${miss.toFixed(1)} km。`
    + `進路に沿って ${(L.splash.alongMiss / 1000).toFixed(1)} km・横 ${(L.splash.crossMiss / 1000).toFixed(1)} km）、最大 ${L.splash.peakG.toFixed(2)} G`);
  near((L.entry.t - utc('2026-04-10T23:53:00Z')) / 60, 0, 1.5, '再突入の時刻の差 [分]（実績 23:53 UTC）');
  near(L.entry.speed / 1000, 11.0, 0.15, '再突入の速さ [km/s]（報道 約 11.0 km/s）');
  assert.ok(L.splash.ok, '再突入の誘導の求解が収束しない');
  near(L.splash.t - SPLASH.t, 0, 5, '着水の時刻の差 [秒]（実績 00:07:27 UTC）');
  // 実績の地点は 0.1° 刻み（約 10 km の升目）でしか分かっていないので、それより細かく合わせる意味は無い
  assert.ok(miss < 3, `着水地点の差 ${miss} km`);
  // NASA は、計画した再突入で乗員が受ける加速度を「最大 3.9 G」としている
  assert.ok(L.splash.peakG < 3.9, `再突入の最大加速度 ${L.splash.peakG} G`);
});

test('帰還: パラシュートを開く時刻と着水の速さが、NASA の計画と合う', () => {
  // 計画（NASA「NASA Answers Your Most Pressing Artemis II Questions」）: 減速用 8:03 p.m. EDT・主 8:04 p.m. EDT
  // （分の単位。00:03・00:04 UTC）、着水は 20 mph（8.9 m/s）
  const s = L.splash;
  console.log(`  減速用 ${iso(s.drogueT)}、主パラシュート ${iso(s.mainT)}（着水まで ${((s.t - s.mainT) / 60).toFixed(1)} 分）、`
    + `着水の速さ ${s.splashSpeed.toFixed(2)} m/s`);
  near((s.drogueT - utc('2026-04-11T00:03:30Z')) / 60, 0, 1, '減速用パラシュートの時刻 [分]（計画 00:03 UTC 台）');
  near((s.mainT - utc('2026-04-11T00:04:30Z')) / 60, 0, 1, '主パラシュートの時刻 [分]（計画 00:04 UTC 台）');
  near(s.splashSpeed, 8.94, 0.3, '着水の速さ [m/s]（計画 20 mph）');
  assert.equal(phaseAt(mission, s.drogueT - 5).name, '大気圏再突入');
  assert.equal(phaseAt(mission, s.drogueT + 5).name, 'パラシュート降下');
});

test('帰還: 再突入で受けた熱の割合（外装の焼けの進み）が、突入から減速用パラシュートまでに 0 → 1 へ増える', async () => {
  const { entryHeat } = await import('../js/mission/plasma.js');
  const heat = entryHeat(mission), t0 = L.entry.t, t1 = L.splash.drogueT;
  let prev = 0, half = NaN, jump = 0;
  for (let t = t0 - 10; t <= t1 + 10; t += 5) {
    const h = heat(t);
    assert.ok(Number.isFinite(h) && h >= prev - 1e-12 && h >= 0 && h <= 1, `時刻 ${t - t0} 秒で ${h}`);
    if (Number.isNaN(half) && h >= 0.5) half = t - t0;
    jump = Math.max(jump, h - prev);
    prev = h;
  }
  // 途中で一気に焼けない（5 秒で 6% を超えて進まない。いちばん熱い所で 約 2.8%。2026-12-15 に測った値）
  assert.ok(jump < 0.06, `5 秒あたりの増え方の最大 ${jump}`);
  assert.equal(heat(t0), 0);
  assert.equal(heat(t1), 1);
  assert.ok(Math.abs(heat(t1 - 1e-6) - 1) < 1e-6, `減速用パラシュートの直前 ${heat(t1 - 1e-6)}`);
  console.log(`  受けた熱の半分に届くのは、突入から ${half} 秒（減速用パラシュートまで ${Math.round(t1 - t0)} 秒）、5 秒あたりの増え方の最大 ${(jump * 100).toFixed(2)}%`);
  // 熱を受けるのは、空気の濃い所を速く飛ぶ前半に偏る（後半は遅く、熱はほとんど来ない）
  assert.ok(half > 30 && half < 0.5 * (t1 - t0), `半分に届く時刻 ${half} 秒`);
});

test('帰還: 再突入の横方向の誘導 — バンクを左右に切り替え、大気の外へ跳ね上がらない', () => {
  const g = L.splash.guide, tRev = L.entry.t + g.rev[0];
  console.log(`  浅く上る ${g.until.toFixed(0)} 秒、後半の減速 ${g.g.toFixed(2)} G、初めは${g.side > 0 ? '右' : '左'}へ傾け、`
    + `突入から ${g.rev[0].toFixed(0)} 秒で切り替え`);
  // 切り替えの前後で、傾ける向きの左右が入れ替わる
  const before = mission.entryBankAt(tRev - 10), after = mission.entryBankAt(tRev + 30);
  assert.ok(before !== null && after !== null, '切り替えの前後でバンク角が引けない');
  assert.ok(Math.sign(before) === g.side && Math.sign(after) === -g.side, `切り替えの前 ${before}・後 ${after} rad`);
  assert.equal(mission.entryBankAt(L.entry.t - 10), null, '突入の前にバンク角がある');
  assert.equal(mission.entryBankAt(L.splash.t - 60), null, 'パラシュートの降下中にバンク角がある');
  // アルテミス II はスキップ（大気の外へいったん出る）をしなかった。突入から最初に深く潜った後も、大気の中（高度 80 km 未満）に留まる
  let lowest = Infinity, maxAfter = 0, rising = false;
  for (let t = L.entry.t; t < L.entry.t + 400; t += 2) {
    const h = alt(t);
    if (!rising && h < lowest) lowest = h;
    else if (h > lowest + 500) rising = true;
    if (rising) maxAfter = Math.max(maxAfter, h);
  }
  console.log(`  最初に潜った高度 ${(lowest / 1000).toFixed(1)} km、その後の最高 ${(maxAfter / 1000).toFixed(1)} km`);
  assert.ok(maxAfter < 80e3, `再突入の途中で高度 ${maxAfter} m まで上がった`);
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
  const at = id => ev.find(e => e.id === id)?.t;
  assert.ok(at('prox') > EVENTS.icpsSep && at('prox') < EVENTS.uss, '操縦の試験は、ICPS 分離と離脱噴射の間');
  assert.ok(Math.abs(at('prox') - EVENTS.icpsSep - 2500) < 10, `操縦の試験は、上端の目標へ寄り終える時（切り離しから ${at('prox') - EVENTS.icpsSep} 秒）`);
  assert.equal(at('las'), EVENTS.lasJettison);
  // バンクの切り替え: 一覧の時刻の前後で、機体の傾きの側（符号）が変わる
  const side = t => Math.sign(Math.sin(mission.entryBankAt(t)));
  assert.equal(side(at('bank') - 5), -side(at('bank') + 30), '一覧の時刻に、傾きの側が変わる');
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

test('ESM の再突入と分解の時刻（クルーモジュールとの距離と見かけの大きさは、測って表示するだけ）', async () => {
  const { descentTime, plasmaLevel } = await import('../js/mission/plasma.js');
  const a = new Float64Array(6), b = new Float64Array(6);
  mission.stateAt(EVENTS.smSep, a);
  // view.js の debrisPath と同じく慣性速度の向きに沿って分離。取付位置と視点の中心は models.js。
  const speed = Math.hypot(a[3], a[4], a[5]);
  for (let i = 0; i < 3; i++) {
    const n = a[i + 3] / speed;
    a[i] += (80.8 - 84.5) * n;
    a[i + 3] -= 0.5 * n;
  }
  const path = flyDebris(mission.eph, EVENTS.smSep, a, { beta: 200, span: 3600 });
  const distance = t => {
    mission.stateAt(t, a);
    path.stateAt(t, b);
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  };
  const start = descentTime(path, 130e3), burn = descentTime(path, 75e3);
  assert.ok(start < L.entry.t && L.entry.t < burn && burn < L.splash.drogueT);
  // 外からの画角 50°、画面の高さ 800 px。カメラを CM に置き、ESM の胴（直径 4.1 m）を正面に見た場合。
  const pixels = d => 4.1 * 400 / (d * Math.tan(25 * DEG));
  for (const [h, t] of [[130, start], [75, burn]]) {
    const d = distance(t);
    near(Math.hypot(b[0], b[1], b[2]) - R_EARTH, h * 1000, 1, '通過高度 [m]');
    console.log(`  ESM 高度 ${h} km ${iso(t)}（突入から ${(t - L.entry.t).toFixed(2)} 秒） 距離 ${d.toFixed(1)} m、胴 ${pixels(d).toFixed(2)} px`);
  }
  console.log(`  CM の突入時 ${distance(L.entry.t).toFixed(1)} m、分解から 6 秒後 ${distance(burn + 6).toFixed(1)} m`);
  // 分解後も同じ弾道係数で飛び続けたと仮定。地表に達した後は補間の端を使わない。
  const end = Math.min(path.tEnd, L.splash.drogueT);
  let min = Infinity, max = 0;
  for (let t = L.entry.t; t < end; t++) {
    const d = distance(t);
    min = Math.min(min, d);
    max = Math.max(max, d);
  }
  const last = distance(end);
  console.log(`  ${iso(L.entry.t)}〜${iso(end)}（1 秒刻みと終点）距離 ${Math.min(min, last).toFixed(1)}〜${Math.max(max, last).toFixed(1)} m、減速傘 ${iso(L.splash.drogueT)}`);
  const scene = utc('2026-04-10T23:54:25Z'), d = distance(scene);
  const level = plasmaLevel(Math.hypot(b[0], b[1], b[2]) - R_EARTH, Math.hypot(b[3], b[4], b[5]));
  console.log(`  mission-esm 距離 ${d.toFixed(1)} m、光の強さ ${level.toFixed(3)}`);
  assert.ok(scene < burn && level > 0.003 && d < 300e3);
  const breakup = utc('2026-04-10T23:54:32Z');
  assert.ok(breakup > burn + 0.6 && breakup < burn + 5, '分解後の場面で破片が見える時間帯');
});

test('ESM の光は分解後に枝分かれし、巻き戻しても位置と明るさが変わらない', async () => {
  const { EsmGlow } = await import('../js/mission/plasma.js');
  const { Vector3 } = await import('../vendor/three/three.module.min.js');
  const glow = new EsmGlow(null);  // 光の板の画像だけ省き、DOM なしで調べる
  const origin = new Vector3(1000, 0, 0), velocity = new Vector3(0, 0, 10600), camera = new Vector3();
  const at = (h, age) => {
    glow.set(origin, velocity, h, age, camera);
    if (!glow.group.visible) return [];
    return glow.group.children.filter(s => s.visible).map(s => [
      ...s.getWorldPosition(new Vector3()).toArray(), ...s.material.color.toArray(), s.scale.x,
    ]);
  };
  assert.equal(at(130e3, -60).length, 0);
  const before = at(75e3, -1), flash = at(75e3, 0), pieces = at(74e3, 2);
  assert.ok(before.length > 1 && before[0][2] > before[1][2], '尾が速度と反対に伸びる');
  assert.ok(flash[0][3] > before[0][3] && flash[0][6] > before[0][6], '分解の瞬間に芯が明るく広がる');
  assert.ok(at(75e3, 0.3)[0][3] < flash[0][3], '閃きが弱まる');
  assert.equal(pieces.length, 8 * glow.trails[0].length);
  const heads = [];
  for (let i = 0; i < pieces.length; i += glow.trails[0].length) {
    const head = pieces[i], tail = pieces[i + glow.trails[0].length - 1];
    heads.push(head);
    assert.ok(head[2] - tail[2] >= 4 * head[6], 'それぞれの尾が進行方向と反対に板の幅の 4 倍以上伸びる');
    assert.ok(tail[3] > 0 && tail[3] < head[3], '尾の先まで光が続く');
  }
  // 真横から距離 1 km、縦画角 50°、高さ 800 px で見た進行方向の広がり。
  const px = heads.map(p => p[2] / p[0] * 400 / Math.tan(25 * DEG));
  const span = Math.max(...px) - Math.min(...px);
  assert.ok(span >= 80 && span <= 150, `破片の広がり ${span} px`);
  assert.ok(heads.some(p => p[3] !== heads[0][3]), '破片ごとに明るさが違う');
  assert.ok(at(71e3, 5)[0][3] < pieces[0][3], '破片が暗くなる');
  const late = at(71e3, 5.5);
  assert.ok(late.length > 0 && late.length < pieces.length, '破片ごとに消える時刻が違う');
  assert.equal(at(70e3, 6).length, 0);
  assert.deepEqual(at(75e3, -1), before);
  assert.deepEqual(at(75e3, 0), flash);
  assert.deepEqual(at(74e3, 2), pieces);
});

test('切り離した物の軌道（flyDebris）: 抗力なしなら Orion と同じ道をたどり、ブースターは大西洋、コア段は太平洋へ落ちる', () => {
  const eph = mission.eph, a = new Float64Array(6), b = new Float64Array(6);
  const latLon = (t, s) => { const M = earthMatrix(t, new Float64Array(9)), p = mulMTV(M, s, [0, 0, 0]), r = Math.hypot(...p); return [Math.asin(p[2] / r) / DEG, Math.atan2(p[1], p[0]) / DEG]; };
  // 1) 同じ重力で進めるので、月へ向かう途中（噴射の無い区間）の状態から始めると、1 時間後も Orion の軌道に重なる
  const t0 = EVENTS.tliEnd + 3 * 3600;
  const same = flyDebris(eph, t0, mission.stateAt(t0, a), { span: 3600 });
  same.stateAt(t0 + 3600, a); mission.stateAt(t0 + 3600, b);
  const gap = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  console.log(`  抗力なし・1 時間後の Orion とのずれ ${gap.toFixed(3)} m`);
  assert.ok(gap < 5, `ずれ ${gap} m`);
  // 2) ブースター: 分離の状態から、外へ 6 m/s 押して、空気抵抗で落とす。AAS 25-122 は「打ち上げの約 6 分後に大西洋に落ちる」
  mission.stateAt(EVENTS.srbSep, a);
  const srb = flyDebris(eph, EVENTS.srbSep, a, { beta: 1000, span: 900 });
  srb.stateAt(srb.tEnd, b);
  const [sLat, sLon] = latLon(srb.tEnd, b);
  console.log(`  ブースター: T+${(srb.tEnd - T0).toFixed(0)} 秒に北緯 ${sLat.toFixed(2)}°・西経 ${(-sLon).toFixed(2)}° に落ちる`);
  assert.ok(srb.landed, 'ブースターが落ちない');
  near((srb.tEnd - T0) / 60, 7, 1.5, 'ブースターが落ちる時刻 [分]');
  assert.ok(sLon > -80.5 && sLon < -75 && sLat > 26 && sLat < 30.5, 'ブースターが大西洋（発射台の東）に落ちない');
  // 3) コア段: 近地点が大気の中（約 27 km）の軌道なので、1 周しないうちに落ちる（アルテミス I と同じく太平洋）
  mission.stateAt(EVENTS.coreSep, a);
  const core = flyDebris(eph, EVENTS.coreSep, a, { beta: 200, span: 3 * 3600 });
  core.stateAt(core.tEnd, b);
  const [cLat, cLon] = latLon(core.tEnd, b);
  console.log(`  コア段: ${iso(core.tEnd)}（打ち上げから ${((core.tEnd - T0) / 60).toFixed(0)} 分）に北緯 ${cLat.toFixed(1)}°・経度 ${cLon.toFixed(1)}° に落ちる`);
  assert.ok(core.landed && core.tEnd - T0 < 3 * 3600, 'コア段が落ちない');
  assert.ok(cLon < -110 || cLon > 150, 'コア段が太平洋に落ちない');
});

test('着水の後: 海面の同じ場所に留まる（地球と一緒に回る）', () => {
  near(alt(L.splash.t + 600) / 1000, 0, 0.5, '着水の 10 分後の高度 [km]');
  near(groundSpeed(L.splash.t + 600), 0, 1, '着水の 10 分後の対地速度 [m/s]');
});

test('帰還の機体の向き（entryAttitude）: バンクの切り替えより速く回らず、パラシュートの下で軸のまわりに回らない', () => {
  // 慣性系での機体の向き（機首・窓の側・その外積）を 0.5 秒ごとに求め、隣どうしの回転の角から回る速さを測る
  const sp = L.splash, az = recoveryAzimuth(mission), w = 7.2921159e-5;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => { const l = Math.hypot(...a); return a.map(x => x / l); };
  const frame = t => {
    mission.stateAt(t, y);
    const p = earthPole(t, [0, 0, 0]), r = [y[0], y[1], y[2]];
    const vAir = sub([y[3], y[4], y[5]], cross(p, r).map(x => x * w));
    const up = unit(r), east = unit(cross(p, up)), north = cross(up, east);
    const heading = east.map((e, k) => e * az.e + north[k] * az.n);
    const a = entryAttitude({ t, vAir, up, heading, bank: bankAt(mission, t), wet: phaseAt(mission, t).id === 'splash',
      drogueT: sp.drogueT, mainT: sp.mainT, mainOpen: 15 });
    const n = unit(a.nose), z = unit(sub(a.z, n.map(x => x * dot(a.z, n))));
    return { n, z, x: cross(n, z), up, chute: a.chute, vAir };
  };
  const angle = (A, B) => {
    const tr = dot(A.x, B.x) + dot(A.n, B.n) + dot(A.z, B.z);
    return Math.acos(Math.min(1, Math.max(-1, (tr - 1) / 2)));
  };
  // 機首のまわりの回り（窓の側の向きの変化のうち、機首を最短で重ねる回転では説明できない分）[rad]
  const roll = (A, B) => {
    const k = cross(A.n, B.n), s = Math.hypot(...k), c = dot(A.n, B.n);
    let zr = A.z;
    if (s > 1e-12) {
      const kh = k.map(x => x / s), kz = cross(kh, A.z), kd = dot(kh, A.z);
      zr = A.z.map((v, i) => v * c + kz[i] * s + kh[i] * kd * (1 - c));
    }
    return Math.abs(Math.atan2(dot(cross(zr, B.z), B.n), dot(zr, B.z)));
  };
  const dt = 0.5, DEG = Math.PI / 180;
  // つなぎ目（減速用を開いた瞬間に迎角の傾きが抜ける・着水で立つ）は、表示の側が決まった速さで回して移るので除く
  const skip = t => Math.abs(t - sp.drogueT) < 1 || Math.abs(t - sp.t) < 1;
  // 再突入の間は、バンク角の変わる速さ（誘導が決める）を超えて回らないことを見る（迎角の傾きのぶん、回る角はバンクの角より小さい）
  const wrap = a => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
  let maxEntry = 0, tEntry = 0, maxBank = 0, maxExcess = 0, maxChute = 0, maxWet = 0, prev = frame(EVENTS.smSep), hangMax = 0, maxRoll = 0, maxChuteOff = 0;
  for (let t = EVENTS.smSep + dt; t < sp.t + 120; t += dt) {
    const f = frame(t), rate = angle(prev, f) / dt / DEG;
    // 減速用を開いてからは、つなぎ目（減速用を開く・主を開く・着水）も含めて、機首のまわりに回らない。束は大気に対する速度の逆を向く
    if (t >= sp.drogueT - dt) maxRoll = Math.max(maxRoll, roll(prev, f) / DEG);
    if (f.chute) maxChuteOff = Math.max(maxChuteOff, Math.acos(Math.min(1, -dot(f.chute, unit(f.vAir)))) / DEG);
    prev = f;
    if (skip(t)) continue;
    if (t < sp.drogueT) {
      const bankRate = Math.abs(wrap(bankAt(mission, t) - bankAt(mission, t - dt))) / dt / DEG;
      if (rate > maxEntry) tEntry = t;
      maxEntry = Math.max(maxEntry, rate); maxBank = Math.max(maxBank, bankRate); maxExcess = Math.max(maxExcess, rate - bankRate);
    } else if (t < sp.t) maxChute = Math.max(maxChute, rate);
    else maxWet = Math.max(maxWet, rate);
    if (t > sp.mainT + 20 && t < sp.t) hangMax = Math.max(hangMax, Math.acos(dot(f.n, f.chute)) / DEG);
  }
  console.log(`  回る速さの最大: 再突入 ${maxEntry.toFixed(1)}°/s（突入から ${(tEntry - L.entry.t).toFixed(1)} 秒。バンク角の変わる速さの最大 ${maxBank.toFixed(1)}°/s、`
    + `それを超えた分の最大 ${maxExcess.toFixed(2)}°/s）、パラシュートの下 ${maxChute.toFixed(2)}°/s、着水の後 ${maxWet.toFixed(3)}°/s。`
    + `主パラシュートの下の傾き 最大 ${hangMax.toFixed(1)}°。減速用を開いてからの、機首のまわりの 0.5 秒ごとの回りの最大 ${maxRoll.toFixed(4)}°`);
  assert.ok(maxRoll < 0.5, `減速用を開いてから、機首のまわりに 0.5 秒で ${maxRoll}° 回る`);
  assert.ok(maxChuteOff < 0.01, `パラシュートの束が、大気に対する速度の逆から ${maxChuteOff}° ずれる`);
  // 速度の向きの変わる分（減速 約 3 G で、秒速 700〜2000 m なら 0.9〜2.5°/s）だけが、バンクに乗る
  assert.ok(maxExcess < 3, `再突入の間に、バンク角の変わる速さより ${maxExcess}°/s 速く回る`);
  // バンク角そのものも、機体が回れる 15°/s を超えて変わらない（軌道の計算の側で上限を付けている。flyEntry の ENTRY_ROLL_RATE）
  assert.ok(maxBank < 15.2, `再突入の間に、バンク角が ${maxBank}°/s で変わる`);
  // 計算の記録（0.25 秒ごと）でも、隣どうしで直接確かめる（表示を 0.5 秒ごとに見るだけでは、1 刻みだけの超過を見逃す）
  let maxRec = 0;
  const rec = sp.bank;
  for (let i = 1; i < rec.length; i++) {
    if (Number.isNaN(rec[i][1]) || Number.isNaN(rec[i - 1][1])) continue;
    maxRec = Math.max(maxRec, Math.abs(wrap(rec[i][1] - rec[i - 1][1])) / (rec[i][0] - rec[i - 1][0]) / DEG);
  }
  assert.ok(maxRec <= 15 + 1e-6, `軌道の計算の記録で、バンク角が ${maxRec}°/s で変わる`);
  // 吊られて傾いていく（28° を 15 秒）と振り子（±2°、16 秒）だけ
  assert.ok(maxChute < 3, `パラシュートの下で ${maxChute}°/s で回る`);
  assert.ok(maxWet < 0.01, `着水の後に ${maxWet}°/s で回る`);
  near(hangMax, HANG / DEG + 2, 0.5, '主パラシュートの下の傾きの最大 [°]');
});
