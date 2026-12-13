// 元期から 1000 年離れた所の、日食・月食・月の位置のテスト（時間がかかるので、bash scripts/test.sh --long の時だけ回す）。
//
// 1 つの系を、元期から過去へ順に遡りながら確かめる（1054 年の日食 → 1052 年の月食 → 999 年末の月。全部で 約 1 分）。
// ここで合うことは、(1) 月の公転の長い間の変化（月の形の引力と、潮汐による公転の遅れ。js/sim/nbody.js の accel）と、
// (2) 地球の自転の遅れ（ΔT。js/sim/constants.js の deltaT）の 2 つが、両方とも正しく入っていることを意味する。
//
// 参照値:
//  - 日食・月食: NASA "Five Millennium Catalog of Solar Eclipses" / "of Lunar Eclipses"（Espenak & Meeus）
//    https://eclipse.gsfc.nasa.gov/SEcat5/SE1001-1100.html・https://eclipse.gsfc.nasa.gov/LEcat5/LE1001-1100.html
//    （2026-12-14 に取得）。一覧の日付は 1582 年より前はユリウス暦なので、6 日足して先発グレゴリオ暦（このアプリと
//    JavaScript の Date の暦）に直してある。時刻の「TD」は一様に進む時刻（tests/helpers.mjs の tt() で読む）。
//  - 月の位置: NASA/JPL HORIZONS（DE441）。問い合わせの形は README の「取得方法」と同じ（CENTER='@0'、黄道 J2000、km）。
// 許す幅は、測った値に余裕を持たせて決めてある（測った値は docs/implementation.md の「テストが確かめていること」）。

import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, EPOCH_JD, simToUnixMs, ttMinusUt } from '../../js/sim/constants.js';
import { PHYS_DT } from '../../js/sim/nbody.js';
import { SUN, EARTH, MOON } from '../../js/sim/bodies.js';
import { runSync, searchSolarEclipse, searchLunarEclipse } from '../../js/sim/events.js';
import { newSystem, iso, tt, shadowPoint } from '../helpers.mjs';

// 過去へ順に遡るので、1 つの系をテストの間で使い回す（テストは書いた順に 1 つずつ動く）
const sys = newSystem();

test('日食: 1054-05-10（ユリウス暦）の皆既日食。影の中心の地点と最大食の時刻が NASA の一覧と合い、表示は世界時', () => {
  // 一覧: 最大 07:40:25 TD、ΔT 1283 秒、北緯 19°・東経 69°（アラビア海）、皆既、中心帯の幅 108 km、太陽の高度 90°。
  // ΔT を入れる前（時計が「TT − 69.184 秒」で一様に進み、地球もそれに対して一定の速さで回っていた時）は、地球が
  // (1283 − 69) 秒ぶん回りすぎて、影の中心の経度が 約 5°（1214 秒 × 15″）西にずれていた
  const TD = '1054-05-16T07:40:25Z';
  sys.advanceTo(tt(TD), PHYS_DT);
  const p = shadowPoint(sys);
  console.log(`  影の中心 緯度 ${p.lat.toFixed(2)}° 経度 ${p.lon.toFixed(2)}°（一覧は 19°・69°）、${p.info.kind}`);
  assert.equal(p.info.kind, 'total');
  assert.ok(Math.abs(p.lat - 19) < 1.5 && Math.abs(p.lon - 69) < 1.5, `影の中心 ${p.lat}, ${p.lon}`);

  // その地点で、少し前から探すと、同じ日食が見つかる。地点を「一覧の時刻に、このモデルの影の中心がある所」に
  // 選んでいるので、ここの時刻の差は小さく出る（モデルの月の誤差は、上の地点のずれの方に出る）。確かめているのは、
  // 探索がその日食を見つけることと、表示の世界時が TD − ΔT になること
  const before = sys.clone();
  before.advanceTo(tt('1054-05-10T00:00:00Z'), PHYS_DT);
  const r = runSync(searchSolarEclipse(before, p.lat, p.lon));
  assert.ok(r, '見つからない');
  const dSec = r.t - tt(TD);
  console.log(`  ${iso(r.t)}（世界時）${r.kind}、最大食の時刻の差 ${dSec.toFixed(0)} 秒（TD で比べて）、ΔT ${ttMinusUt(simToUnixMs(r.t)).toFixed(0)} 秒`);
  assert.equal(r.kind, 'total');
  assert.ok(Math.abs(dSec) < 60, `最大食の時刻の差 ${dSec} 秒`);
  // 表示（世界時）は TD − ΔT。一覧の ΔT（1283 秒）と 2 秒以内で合う
  const shownMinusRef = (simToUnixMs(r.t) - (Date.parse(TD) - 1283 * 1000)) / 1000;
  assert.ok(Math.abs(shownMinusRef - dSec) < 2, `表示の世界時が、TD − ΔT から ${shownMinusRef - dSec} 秒ずれる`);
});

test('月食: 1052-06-15（ユリウス暦）の皆既月食。最大の時刻と本影食分が NASA の一覧と合う', () => {
  // 一覧: 最大 03:41:44 TD、皆既、本影食分 1.4587。測った差は +103 秒・+0.015（2026-12-14、惑星の GM を惑星系の値に直し、
  // 太陽の質量の減少と J2 を入れた後。その前は +78 秒で、惑星の GM を直したことで 約 +14 秒動いた: 地球が太陽から見て
  // 約 4000 km ずれていたのが 約 40 km になり、影の向きが変わった）。このうち 約 +57 秒は、999 年末の月が軌道の上で
  // 約 58 km 遅れていること（tools/measure_moon.mjs）で説明がつく（刻み 0.2 日の打ち切りの誤差が 約 12 km 含まれる）。
  // 残りの 約 45 秒の原因は確かめていない（一覧は DE441 ではなく、太陽は VSOP87、月は ELP-2000/82 で計算されている。
  // 一覧のページの説明による。地球の位置を DE441 に近づけたら差が広がったので、一覧の側の差の見込みが強い）。月の形と潮汐を切ると、999 年末の月は軌道の上で
  // 約 3000 km（時刻にして 約 50 分）先へずれる（tools/measure_moon.mjs で測った値）
  const TD = '1052-06-21T03:41:44Z';
  sys.advanceTo(tt('1052-06-14T00:00:00Z'), PHYS_DT);
  const r = runSync(searchLunarEclipse(sys));
  assert.ok(r, '見つからない');
  const dSec = r.t - tt(TD);
  console.log(`  ${iso(r.t)}（世界時）${r.kind} 食分 ${r.magnitude.toFixed(4)}、最大の時刻の差 ${dSec.toFixed(0)} 秒（TD で比べて）`);
  assert.equal(r.kind, 'total');
  assert.ok(Math.abs(dSec) < 180, `最大の時刻の差 ${dSec} 秒`);
  assert.ok(Math.abs(r.magnitude - 1.4587) < 0.03, `本影食分 ${r.magnitude}`);
});

test('999-12-19（JD 2086294.5 TDB）の月の位置: HORIZONS と、地球から見て数十 km で合う', () => {
  // 太陽系重心基準、黄道 J2000、km
  const ref = {
    earth: [-4.215527183809268e7, 1.416432506324912e8, 3.296690740696490e5],
    moon: [-4.179853344978826e7, 1.417699097581456e8, 3.173411309195384e5],
    sun: [-4.515226634130441e5, 6.324007530132105e5, 1.099755765682060e4],
  };
  sys.advanceTo((2086294.5 - EPOCH_JD) * DAY, PHYS_DT);
  const d = [0, 1, 2].map(k => (sys.p[MOON * 3 + k] - sys.p[EARTH * 3 + k]) / 1000 - (ref.moon[k] - ref.earth[k]));
  const rel = Math.hypot(...d);
  // 地球は太陽から見た位置で比べる（太陽系重心の位置は、DE441 にあってこのモデルに無いエリスなどのぶん、全天体が一緒に
  // 約 120 km ずれている。js/sim/bodies.js の PERTURBERS の説明）
  const earth = Math.hypot(...[0, 1, 2].map(k => (sys.p[EARTH * 3 + k] - sys.p[SUN * 3 + k]) / 1000 - (ref.earth[k] - ref.sun[k])));
  console.log(`  地球から見た月の差 ${rel.toFixed(1)} km、太陽から見た地球の差 ${earth.toFixed(0)} km`);
  assert.ok(rel < 150, `地球から見た月の差 ${rel} km`);
  // 太陽から見た地球の差は 約 43 km（測った値）。惑星の GM が本体だけ（衛星を含まない）の値だった時は 約 4400 km、
  // 太陽の質量の減少を入れる前は 約 60 km だった（docs/implementation.md の「物理」）
  assert.ok(earth < 150, `太陽から見た地球の差 ${earth} km`);
});
