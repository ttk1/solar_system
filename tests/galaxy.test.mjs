// 銀河の中の太陽の軌道のテスト（node:test。scripts/test.sh がコンテナの中で回す）。
//
// 参照値は、モデルの論文の表（Irrgang et al. 2013）と、観測の論文の値。許す幅は、文献の値の幅に合わせてある。
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as G from '../js/sim/galaxy.js';

const props = G.orbitProperties();

test('銀河: 太陽の位置での円運動の速さが、モデルの論文の値（242.0 km/s）と合う', () => {
  const v = G.circularSpeed(G.MODEL.R0);
  assert.ok(Math.abs(v - G.MODEL.v0) < 0.2, `円運動の速さ ${v}`);
});

test('銀河: 太陽の角速度が、いて座 A* の固有運動からの測定（30.39 km/s/kpc）と 1% 以内で合う', () => {
  const omega = (G.circularSpeed(G.MODEL.R0) + G.SUN_NOW.V) / G.MODEL.R0;
  console.log(`  モデル ${omega.toFixed(2)} km/s/kpc / 測定 ${G.SUN_ANGULAR_SPEED_MEASURED.toFixed(2)} km/s/kpc`);
  assert.ok(Math.abs(omega / G.SUN_ANGULAR_SPEED_MEASURED - 1) < 0.01, `角速度 ${omega}`);
});

test('銀河: 加速度がポテンシャルの勾配と一致する', () => {
  const a = [0, 0, 0], h = 1e-5;
  for (const p of [[-8.4, 0, 0.0208], [3, -5, 0.6], [0.4, 0.2, -0.1], [-15, 9, 2]]) {
    G.acceleration(...p, a);
    for (let k = 0; k < 3; k++) {
      const q1 = p.slice(), q2 = p.slice();
      q1[k] += h; q2[k] -= h;
      const grad = (G.potential(...q1) - G.potential(...q2)) / (2 * h);
      assert.ok(Math.abs(a[k] + grad) < 1e-6 * (Math.abs(grad) + 1e-6), `点 ${p} の成分 ${k}: 加速度 ${a[k]} / −勾配 ${-grad}`);
    }
  }
});

test('銀河: 1 周の時間・上下の波・内外の揺れが、文献の範囲に入る', () => {
  console.log(`  1 周 ${props.azimuthalPeriod.toFixed(1)} Myr / 上下 ${props.verticalPeriod.toFixed(1)} Myr・最大 ${(props.zMax * 1000).toFixed(1)} pc`
    + ` / 内外 ${props.radialPeriod.toFixed(1)} Myr・${props.rMin.toFixed(3)}〜${props.rMax.toFixed(3)} kpc / 案内中心 ${props.guidingRadius.toFixed(3)} kpc`
    + ` / 速さ ${props.speedMin.toFixed(1)}〜${props.speedMax.toFixed(1)} km/s（いま ${props.speedNow.toFixed(1)}）`);
  // 銀河年: 文献では 2.0〜2.5 億年
  assert.ok(props.azimuthalPeriod > 200 && props.azimuthalPeriod < 250, `1 周 ${props.azimuthalPeriod}`);
  // 上下の波: 銀河面を横切る間隔（半周期）は、太陽近傍の密度 0.10 太陽質量/pc³ で 40 百万年前後。古典的な見積もりは 26〜37 百万年
  assert.ok(props.verticalPeriod / 2 > 26 && props.verticalPeriod / 2 < 46, `横切る間隔 ${props.verticalPeriod / 2}`);
  // 最大の高さ: 49〜93 pc（Bahcall & Bahcall 1985）から、近年の 100 pc 前後まで
  assert.ok(props.zMax > 0.049 && props.zMax < 0.12, `最大の高さ ${props.zMax}`);
  // 内外の揺れ: 太陽は円運動より少し速いので、いまは近点の近く。振れ幅は 1 kpc ほど
  assert.ok(props.rMin > 8.2 && props.rMin <= 8.4 + 1e-6, `最小 ${props.rMin}`);
  assert.ok(props.rMax > 8.8 && props.rMax < 10.5, `最大 ${props.rMax}`);
  assert.ok(props.radialPeriod > 130 && props.radialPeriod < 190, `内外の周期 ${props.radialPeriod}`);
});

test('銀河: エネルギーと角運動量が保存する（30 億年）', () => {
  const y = G.sunInitialState(), e0 = G.energy(y), l0 = y[0] * y[4] - y[1] * y[3];
  G.advance(y, 3000);
  assert.ok(Math.abs((G.energy(y) - e0) / e0) < 1e-9, `エネルギーの相対変化 ${(G.energy(y) - e0) / e0}`);
  assert.ok(Math.abs((y[0] * y[4] - y[1] * y[3] - l0) / l0) < 1e-10, '角運動量');
});

test('銀河: 過去へ 5 億年進めて戻すと、元の位置に戻る', () => {
  const y = G.sunInitialState(), y0 = Float64Array.from(y);
  G.advance(y, -500);
  G.advance(y, 500);
  const d = Math.hypot(y[0] - y0[0], y[1] - y0[1], y[2] - y0[2]);
  assert.ok(d < 1e-8, `ずれ ${d} kpc`);
});

test('銀河: sunOrbit は、現在を含む範囲でも含まない範囲でも、同じ軌道の同じ時刻を返す', () => {
  const a = G.sunOrbit({ fromMyr: -100, toMyr: 100, stepMyr: 1 });
  assert.equal(a.n, 201);
  assert.equal(a.t[100], 0);
  assert.ok(Math.abs(a.pos[300] + G.MODEL.R0) < 1e-12 && Math.abs(a.pos[302] - G.SUN_NOW.z0) < 1e-12, '現在の位置');
  const b = G.sunOrbit({ fromMyr: 40, toMyr: 60, stepMyr: 1 });
  const c = G.sunOrbit({ fromMyr: -60, toMyr: -40, stepMyr: 1 });
  for (let k = 0; k < 3; k++) {
    assert.ok(Math.abs(b.pos[10 * 3 + k] - a.pos[150 * 3 + k]) < 1e-8, '+50 百万年の位置');
    assert.ok(Math.abs(c.pos[10 * 3 + k] - a.pos[50 * 3 + k]) < 1e-8, '−50 百万年の位置');
  }
  // 銀河北極から見て時計回り（+y へ進む）
  assert.ok(a.vel[300 + 1] > 240 && a.pos[101 * 3 + 1] > 0);
});

test('銀河: 進む向きは、はくちょう座のあたり（銀経 約 90°・銀河面のすぐ上）。黄道座標への変換が往復で一致する', () => {
  const m = G.SUN_GALACTIC_MOTION;
  console.log(`  銀河中心に対して ${m.speed.toFixed(1)} km/s、銀経 ${m.l.toFixed(2)}° 銀緯 ${m.b.toFixed(2)}° / 黄経 ${m.eclLon.toFixed(2)}° 黄緯 ${m.eclLat.toFixed(2)}°`);
  assert.ok(Math.abs(m.l - 90) < 5 && Math.abs(m.b) < 3, `向き ${m.l}, ${m.b}`);
  assert.ok(Math.abs(m.speed - 254.5) < 2, `速さ ${m.speed}`);
  const back = G.eclipticToGalactic(m.dirEcliptic);
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(back[k] - m.dirGalactic[k]) < 1e-9);
  assert.ok(Math.abs(Math.hypot(...m.dirEcliptic) - 1) < 1e-9);
  // はくちょう座のデネブ（赤経 310.36°・赤緯 +45.28° → 黄経 約 335.3°・黄緯 約 +59.9°）から 10° 以内
  const d2r = Math.PI / 180, lon = 335.33 * d2r, lat = 59.91 * d2r;
  const deneb = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
  const sep = Math.acos(deneb[0] * m.dirEcliptic[0] + deneb[1] * m.dirEcliptic[1] + deneb[2] * m.dirEcliptic[2]) / d2r;
  assert.ok(sep < 10, `デネブからの離角 ${sep}°`);
});

test('銀河: 座標の定義どおり、銀河中心はいて座（赤経 266.4°・赤緯 −28.9°）、黄道面は銀河面に対して約 60.2° 傾く', () => {
  // 銀河中心の向き（銀河座標の x 軸）を黄道座標へ → 黄経 約 266.8°・黄緯 約 −5.5°
  const gc = G.toLonLat(G.galacticToEcliptic([1, 0, 0]));
  assert.ok(Math.abs(gc.lon - 266.84) < 0.1 && Math.abs(gc.lat + 5.54) < 0.1, `銀河中心 黄経 ${gc.lon} 黄緯 ${gc.lat}`);
  console.log(`  黄道の北極: 銀経 ${G.ECLIPTIC_POLE_GALACTIC.lon.toFixed(2)}° 銀緯 ${G.ECLIPTIC_POLE_GALACTIC.lat.toFixed(2)}° → 傾き ${G.ECLIPTIC_TILT_DEG.toFixed(2)}°`);
  assert.ok(Math.abs(G.ECLIPTIC_TILT_DEG - 60.19) < 0.05, `傾き ${G.ECLIPTIC_TILT_DEG}`);
});

test('銀河: 太陽向点はヘルクレス座のあたり、宇宙背景放射に対する速さは 369.82 km/s', () => {
  const a = G.SUN_APEX_MOTION, c = G.SUN_CMB_MOTION;
  console.log(`  太陽向点 銀経 ${a.l.toFixed(1)}° 銀緯 ${a.b.toFixed(1)}° 速さ ${a.speed.toFixed(2)} km/s / CMB 黄経 ${c.eclLon.toFixed(1)}° 黄緯 ${c.eclLat.toFixed(1)}°`);
  assert.ok(Math.abs(a.speed - 18.04) < 0.05 && Math.abs(a.l - 47.8) < 0.5 && Math.abs(a.b - 23.7) < 0.5);
  assert.ok(Math.abs(c.speed - 369.82) < 1e-6 && Math.abs(c.l - 264.021) < 1e-6);
});

test('銀河: 渦状腕の式（Reid et al. 2019）— 折れ目で半径が一致し、太陽は局所腕のすぐ内側にいる', () => {
  for (const arm of G.ARMS) {
    assert.ok(Math.abs(G.armRadius(arm, arm.betaKink) - arm.rKink) < 1e-12, arm.id);
    assert.ok(Math.abs(G.armRadius(arm, arm.betaKink + 1e-9) - arm.rKink) < 1e-6, arm.id);
  }
  const local = G.ARMS.find(a => a.id === 'local');
  const r0 = G.armRadius(local, 0);      // 太陽の方位（β = 0）での、局所腕の半径
  assert.ok(r0 > 8.15 && r0 < 8.8, `局所腕の半径 ${r0}`);
  const [x, y] = G.azimuthToXY(0, 8.15);
  assert.ok(Math.abs(x + 8.15) < 1e-12 && Math.abs(y) < 1e-12);
});

test('銀河: 観測値の誤差による位置のばらつきは、遡るほど大きくなる（どこまで当てになるかの目安）', () => {
  const s = G.orbitSpread([-10, -66, -250, -500]);
  console.log(`  位置のばらつき: 1000 万年前 ${s[0].toFixed(3)} kpc / 6600 万年前 ${s[1].toFixed(2)} kpc / 2.5 億年前 ${s[2].toFixed(2)} kpc / 5 億年前 ${s[3].toFixed(2)} kpc`);
  assert.ok(s[0] < s[1] && s[1] < s[2] && s[0] < 0.1);
});

test('銀河: 事実の一覧は、どれも出典つきで、空の値が無い', () => {
  const facts = G.galaxyFacts(props);
  assert.ok(facts.length >= 10);
  for (const f of facts) {
    assert.ok(f.label && f.value && f.note, f.label);
    // url は https:// を除いた形（js/sim/galaxy.js の SOURCES のコメント）
    assert.ok(f.source && f.source.text && /^[a-z0-9.-]+\.[a-z]+\/\S+$/.test(f.source.url), `${f.label} の出典`);
    assert.ok(!/NaN|undefined|Infinity/.test(f.value + f.note), `${f.label}: ${f.value} / ${f.note}`);
  }
  for (const m of G.MARKERS) assert.ok(G.SOURCES[m.source], m.label);
});

// ---------------------------------------------------------------------------
// スケールの旅（太陽系 → 銀河）に出す値
// ---------------------------------------------------------------------------
const lonLat = v => [(Math.atan2(v[1], v[0]) * 180 / Math.PI + 360) % 360, Math.asin(v[2] / Math.hypot(...v)) * 180 / Math.PI];

test('銀河: 長さの単位の換算（AU・光年・kpc・光の進む時間）がつじつまが合う', () => {
  // 1 光年 = 光が 1 ユリウス年（365.25 日）に進む距離
  assert.ok(Math.abs(G.AU_PER_LY * G.LIGHT_SEC_PER_AU / (365.25 * 86400) - 1) < 1e-7);
  assert.ok(Math.abs(G.AU_PER_KPC / G.AU_PER_LY / G.LY_PER_KPC - 1) < 1e-6);
  assert.equal(G.fmtLightTime(G.LIGHT_SEC_PER_AU), '8 分 19 秒');
  assert.equal(G.fmtLightTime(G.AU_PER_LY * G.LIGHT_SEC_PER_AU), '1.0 年');
  assert.equal(G.fmtLightTime(10 * G.AU_PER_LY * G.LIGHT_SEC_PER_AU), '10 年');
  assert.equal(G.fmtLength(96), '96 AU');
  assert.equal(G.fmtLength(26 * G.AU_PER_LY), '26 光年');
  assert.equal(G.fmtLength(125000 * G.AU_PER_LY), '12.5 万光年');
});

test('銀河: 赤道座標 → 銀河座標の変換が、銀河中心・銀河北極・明るい星の銀経銀緯と合う', () => {
  // 銀河中心（いて座 A* のあたり。銀経 0°・銀緯 0° の定義の向き）と、銀河北極（J2000）
  const gc = G.equatorialToGalactic(17 + 45 / 60 + 37.224 / 3600, -(28 + 56 / 60 + 10.23 / 3600));
  assert.ok(Math.hypot(gc[0] - 1, gc[1], gc[2]) < 2e-4, `銀河中心 ${gc}`);
  const ngp = G.equatorialToGalactic(12 + 51 / 60 + 26.282 / 3600, 27 + 7 / 60 + 42.01 / 3600);
  assert.ok(Math.hypot(ngp[0], ngp[1], ngp[2] - 1) < 2e-4, `銀河北極 ${ngp}`);
  // シリウス（銀経 227.23°・銀緯 −8.89°）、ベガ（銀経 67.45°・銀緯 +19.24°）
  const star = n => G.NEARBY_STARS.find(s => s.name === n);
  const [l1, b1] = lonLat(G.equatorialToGalactic(star('シリウス').ra, star('シリウス').dec));
  const [l2, b2] = lonLat(G.equatorialToGalactic(star('ベガ').ra, star('ベガ').dec));
  console.log(`  シリウス 銀経 ${l1.toFixed(2)}°・銀緯 ${b1.toFixed(2)}° / ベガ 銀経 ${l2.toFixed(2)}°・銀緯 ${b2.toFixed(2)}°`);
  assert.ok(Math.abs(l1 - 227.23) < 0.1 && Math.abs(b1 + 8.89) < 0.1);
  assert.ok(Math.abs(l2 - 67.45) < 0.1 && Math.abs(b2 - 19.24) < 0.1);
});

test('銀河: ボイジャーの距離・近くの星の距離が、出典の値と合う', () => {
  const d = G.VOYAGERS.map(v => Math.hypot(...v.pos));
  console.log(`  ボイジャー 1 号 ${d[0].toFixed(1)} AU（黄緯 ${lonLat(G.VOYAGERS[0].pos)[1].toFixed(1)}°）/ 2 号 ${d[1].toFixed(1)} AU（黄緯 ${lonLat(G.VOYAGERS[1].pos)[1].toFixed(1)}°）`);
  // HORIZONS の 2026-12-13 の値。1 号は、地球から 1 光日（173.14 AU）に達したばかり（太陽からは少し手前）
  assert.ok(Math.abs(d[0] - 172.6) < 0.1 && Math.abs(d[1] - 144.7) < 0.1);
  assert.ok(d[0] > G.VOYAGERS[0].heliopauseAU && d[1] > G.VOYAGERS[1].heliopauseAU);
  assert.ok(G.VOYAGERS[0].pos[2] > 0 && G.VOYAGERS[1].pos[2] < 0, '1 号は黄道の北へ、2 号は南へ');
  const ly = s => s.pc * G.LY_PER_PC;
  assert.ok(Math.abs(ly(G.NEARBY_STARS[0]) - 4.23) < 0.02, 'プロキシマ・ケンタウリ 4.23 光年');
  assert.ok(Math.abs(ly(G.NEARBY_STARS.find(s => s.name === 'シリウス')) - 8.60) < 0.02, 'シリウス 8.60 光年');
  for (const list of [G.NEARBY_STARS, G.BRIGHT_STARS]) {
    for (let i = 1; i < list.length; i++) assert.ok(list[i].pc >= list[i - 1].pc, `${list[i].name} は近い順`);
    for (const s of list) assert.ok(s.ra >= 0 && s.ra < 24 && Math.abs(s.dec) <= 90 && s.pc > 1 && Number.isFinite(s.mag + s.ci), s.name);
  }
  assert.ok(Math.abs(G.PLANET_ORBITS[7].au - 30.18) < 0.01 && G.PLANET_ORBITS[2].au === 1);
});

test('銀河: スケールの旅の段階は、小さい順で、どれも出典つきで、空の値が無い', () => {
  const st = G.SCALE_STAGES;
  assert.equal(new Set(st.map(s => s.id)).size, st.length);
  for (let i = 0; i < st.length; i++) {
    const s = st[i];
    if (i) assert.ok(s.field > st[i - 1].field * 2, `${s.id} は前の段階より大きい`);
    assert.ok(s.label && s.sizeText && s.note && s.field > 0, s.id);
    assert.ok(!/NaN|undefined|Infinity/.test(s.sizeText + s.note), `${s.id}: ${s.sizeText} / ${s.note}`);
    const src = G.SOURCES[s.source];
    assert.ok(src && src.text && /^[a-z0-9.-]+\.[a-z]+\/\S+$/.test(src.url), `${s.id} の出典`);
    console.log(`  ${s.label}（${G.fmtLength(s.field)}）: ${s.sizeText}`);
  }
  assert.ok(st[0].field < 10 && st[st.length - 1].field > G.GALAXY_DIAMETER_LY * G.AU_PER_LY);
});
