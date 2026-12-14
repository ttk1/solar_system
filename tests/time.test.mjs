// 時刻の換算（一様に進む時刻 ↔ 世界時）と、元期から 100 年ほど離れた所の月・日食のテスト。
//
// 参照値:
//  - ΔT と日食: NASA "Five Millennium Catalog of Solar Eclipses"（Espenak & Meeus）の一覧
//    https://eclipse.gsfc.nasa.gov/SEcat5/SE1901-2000.html ほか（2026-12-14 に取得）。「TD of Greatest Eclipse」は
//    一様に進む時刻、緯度・経度は、影の軸が地球の中心にいちばん近づく瞬間に、軸が地表を通る地点（度の単位に丸めてある）。
//  - 月の位置: NASA/JPL HORIZONS（DE441）。問い合わせの形は README の「取得方法」と同じ（CENTER='@0'、黄道 J2000、km）。
// 1000 年離れた所のテストは、時間がかかるので tests/long/（bash scripts/test.sh --long）。

import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, EPOCH_JD, deltaT, ttMinusUt, simToUnixMs, simToUt, unixMsToSim } from '../js/sim/constants.js';
import { PHYS_DT } from '../js/sim/nbody.js';
import { EARTH, MOON } from '../js/sim/bodies.js';
import { runSync, searchSolarEclipse } from '../js/sim/events.js';
import { newSystem, iso, tt, shadowPoint } from './helpers.mjs';

test('ΔT の近似式: NASA の日食の一覧に載っている値と合う', () => {
  // [年, 月, 一覧の ΔT 秒]。式の年は「年 + (月 − 0.5) / 12」
  for (const [y, mo, want] of [[1001, 9, 1553], [1054, 5, 1283], [1715, 5, 10], [1919, 5, 21], [1936, 6, 24], [1991, 7, 58], [1999, 8, 64]]) {
    const got = deltaT(y + (mo - 0.5) / 12);
    assert.ok(Math.abs(got - want) < 1, `${y} 年 ${mo} 月: ${got.toFixed(1)} 秒（一覧は ${want}）`);
  }
});

test('時刻の換算: 1972 年からは UTC（うるう秒の表）、その前は世界時（ΔT の式）', () => {
  const off = (y, mo, d) => ttMinusUt(Date.UTC(y, mo - 1, d));
  assert.equal(off(1972, 1, 1), 42.184);
  assert.equal(off(1990, 6, 1), 57.184);
  assert.equal(off(2000, 1, 1), 64.184);
  assert.equal(off(2016, 12, 31), 68.184);
  assert.equal(off(2017, 1, 1), 69.184);
  assert.equal(off(2026, 12, 14), 69.184);
  // 元期（2000-01-01 00:00 TDB）は、UTC では 64.184 秒前
  assert.equal(new Date(simToUnixMs(0)).toISOString(), '1999-12-31T23:58:55.816Z');
  // つなぎ目で飛ばない（式と表の差は 1 秒未満）
  assert.ok(Math.abs(off(1971, 12, 31) - 42.184) < 0.5, `1971 年末 ${off(1971, 12, 31)}`);
  assert.ok(Math.abs(off(2027, 6, 29) - 69.184) < 0.01, `表の期限の直後 ${off(2027, 6, 29)}`);
  // 遠い過去と未来（式の値そのもの）
  assert.ok(Math.abs(off(1000, 1, 1) - 1562) < 3, `1000 年 ${off(1000, 1, 1)}`);
  assert.ok(off(2100, 1, 1) > 100 && off(2100, 1, 1) < 300, `2100 年 ${off(2100, 1, 1)}`);
});

test('時刻の換算: 行って戻ると元の時刻。時刻の前後は入れ替わらない', () => {
  let prev = -Infinity;
  for (const y of [-1500, -400, 0, 600, 1054, 1600, 1700, 1850, 1930, 1971, 1972, 1985, 1999, 2012, 2026, 2027, 2028, 2100, 2500, 3900]) {
    for (const [mo, d, h] of [[1, 1, 0], [6, 30, 23], [7, 1, 0], [12, 31, 12]]) {
      const ms = new Date(Date.UTC(2000, mo - 1, d, h, 0, 1)).setUTCFullYear(y);
      const t = unixMsToSim(ms);
      assert.ok(Math.abs(simToUnixMs(t) - ms) < 1, `${new Date(ms).toISOString()}: 戻りが ${simToUnixMs(t) - ms} ms ずれる`);
      assert.ok(t > prev, `${new Date(ms).toISOString()} で時刻が逆戻り`);
      prev = t;
    }
  }
});

test('地球の自転に使う世界時: うるう秒の前後でも、途切れず逆戻りせずに進む', () => {
  let leaps = 0;
  for (let y = 1972; y <= 2027; y++) {
    for (const mo of [0, 6]) {
      const ms = Date.UTC(y, mo, 1);
      if (ttMinusUt(ms) - ttMinusUt(ms - 1) < 0.5) continue;   // うるう秒の無い月初め
      leaps++;
      const t0 = unixMsToSim(ms);
      const utc = t => (simToUnixMs(t) - Date.UTC(2000, 0, 1)) / 1000;
      // うるう秒の近くは 0.1 秒ごと、ならす幅の端から端までは 10 分ごと。進む速さは、いつも 1 秒に 1 秒（差は 10 万分の 2 未満）
      const times = [];
      for (let d = -13 * 3600; d <= 13 * 3600; d += 600) times.push(d);
      for (let d = -3; d <= 3; d += 0.1) times.push(d);
      for (const edge of [-43200.5, 43199.5]) for (let d = -1; d <= 1; d += 0.25) times.push(edge + d);
      times.sort((a, b) => a - b);
      for (let k = 1; k < times.length; k++) {
        const dt = times[k] - times[k - 1];
        if (dt < 1e-3) continue;
        const du = simToUt(t0 + times[k]) - simToUt(t0 + times[k - 1]);
        assert.ok(Math.abs(du - dt) < 2e-5 * dt + 1e-5, `${new Date(ms).toISOString()} の ${times[k]} 秒: ${dt} 秒で ${du} 秒進む`);
      }
      for (const d of times) assert.ok(Math.abs(simToUt(t0 + d) - utc(t0 + d)) < 0.501, `${new Date(ms).toISOString()} の ${d} 秒: UTC との差`);
      // ならす幅と中心: うるう秒の真ん中から前後 6 時間で、UTC との差がちょうど −0.25 秒・+0.25 秒
      for (const s of [-1, 1]) {
        const t = t0 - 0.5 + s * 21600;
        assert.ok(Math.abs(simToUt(t) - utc(t) - s * 0.25) < 2e-6, `${new Date(ms).toISOString()} の前後 6 時間（${s}）`);
      }
      // ならす幅の外は、UTC そのもの
      for (const d of [-13 * 3600, 13 * 3600]) assert.ok(Math.abs(simToUt(t0 + d) - utc(t0 + d)) < 1e-5);
    }
  }
  assert.equal(leaps, 27);
});

test('100 年前の月（1899-12-31、HORIZONS）: 月の形の引力と潮汐を入れると、軌道の上のずれが 10 分の 1 になる', () => {
  // JD 2415019.5 TDB。km。黄道 J2000、太陽系重心基準
  const ref = {
    earth: [-2.640734721311051e7, 1.455695877469833e8, 1.680660849351436e4],
    moon: [-2.647427059162555e7, 1.452027871297517e8, 1.552061542822421e4],
  };
  const run = on => {
    const sys = newSystem();
    if (!on) { sys.moonFigure = 0; sys.tideK2Dt = 0; }
    sys.advanceTo((2415019.5 - EPOCH_JD) * DAY, PHYS_DT);
    return Math.hypot(...[0, 1, 2].map(k => (sys.p[MOON * 3 + k] - sys.p[EARTH * 3 + k]) / 1000 - (ref.moon[k] - ref.earth[k])));
  };
  const on = run(true), off = run(false);
  console.log(`  地球から見た月の差: ${on.toFixed(1)} km（月の形と潮汐を切ると ${off.toFixed(1)} km）`);
  assert.ok(on < 20, `月の差 ${on} km`);
  assert.ok(off > 60 && off < 120, `月の形と潮汐なしの時の差 ${off} km`);
});

test('日食: 1919-05-29 の皆既日食（一般相対論を確かめた観測の日食）。影の中心の地点と時刻が、NASA の一覧と合う', () => {
  // 一覧: 最大 13:08:55 TD（ΔT 21 秒 → 13:08:34 UT）、北緯 4°・西経 17°、皆既
  const sys = newSystem();
  sys.advanceTo(tt('1919-05-29T13:08:55Z'), PHYS_DT);
  const p = shadowPoint(sys);
  console.log(`  影の中心 緯度 ${p.lat.toFixed(2)}° 経度 ${p.lon.toFixed(2)}°（一覧は 4°・−17°）、${p.info.kind}`);
  assert.equal(p.info.kind, 'total');
  assert.ok(Math.abs(p.lat - 4) < 1 && Math.abs(p.lon - (-17)) < 1, `影の中心 ${p.lat}, ${p.lon}`);
  // その地点で探すと、同じ日食が、世界時の同じ時刻に見つかる
  sys.advanceTo(tt('1919-05-20T00:00:00Z'), PHYS_DT);
  const r = runSync(searchSolarEclipse(sys, p.lat, p.lon));
  const dSec = r.t - tt('1919-05-29T13:08:55Z');
  console.log(`  ${iso(r.t)} ${r.kind}（一覧との差 ${dSec.toFixed(0)} 秒）`);
  assert.equal(r.kind, 'total');
  assert.ok(Math.abs(dSec) < 30, `最大食の時刻の差 ${dSec} 秒`);
  assert.equal(iso(r.t).slice(0, 16), '1919-05-29T13:08');
});
