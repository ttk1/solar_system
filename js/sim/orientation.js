// 天体の姿勢（自転軸の向きと自転の位相）。THREE・DOM に依存しない。
//
// どの関数も「天体に固定した座標系 → 黄道 J2000 座標系」の回転行列（3×3、行優先の長さ 9 の配列）を返す。
// 天体に固定した座標系は、x = 経度 0° の赤道、y = 東経 90° の赤道、z = 北極。
//
// 地球: 自転は地球回転角（ERA, IERS の定義式）、自転軸は歳差で動かす。
//   M = Rz(−ψA) · Rx(−ωA) · Rz(χA) · Rz(GMST)
//     GMST = ERA + 赤経の歳差の累積
//     ψA   = J2000 の黄道の上で測った、赤道との交点の西への動き（日月歳差）
//     ωA   = J2000 の黄道に対する、その時点の赤道の傾き
//     χA   = その交点から、その時点の春分点までの、赤道に沿った角（惑星歳差。黄道面そのものの動き）
//   座標系が J2000 に固定した黄道なので、「その時点の黄道」に対する量（黄道傾斜角 εA・一般歳差 pA）は使わない。
//   式は IAU 2006（P03。Capitaine, Wallace & Chapront 2003, A&A 412, 567、Hilton et al. 2006, Celest. Mech. Dyn. Astr. 94, 351
//   の表 1）。係数は、IAU の SOFA を元にした ERFA の p06e.c・gmst06.c で確かめた（https://github.com/liberfa/erfa 、
//   2026-12-15）。章動（最大 約 17″）・極運動は入れていない。
//   UT1 は、世界時（js/sim/constants.js の simToUt。1972 年〜うるう秒の表の期限は UTC で、UT1 との差は 0.9 秒以内。
//   うるう秒の前後 12 時間だけは、自転が途切れないように 1 秒をならすので、UTC と最大で約 0.5 秒ずれる。
//   それより前と、うるう秒の表の期限より先は、ΔT の近似式）で代える。
// ほかの天体: IAU（WGCCRE 2015）の極の向き（赤経 α0・赤緯 δ0）と本初子午線の角 W = w0 + wRate·d。
//   M = Rx(−ε0) · Rz(α0 + 90°) · Rx(90° − δ0) · Rz(W)
//   極の歳差や章動の項は省いている（月の秤動は W が平均運動で進むことから自然に出る）。

import { DAY, DEG, ARCSEC, simToUt, OBLIQUITY_J2000 } from './constants.js';

const TWO_PI = 2 * Math.PI;
const COS_E0 = Math.cos(OBLIQUITY_J2000), SIN_E0 = Math.sin(OBLIQUITY_J2000);

/** Rz(a)·Rx(b)·Rz(c) を out に入れる */
function zxz(a, b, c, out) {
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c);
  out[0] = ca * cc - sa * cb * sc; out[1] = -ca * sc - sa * cb * cc; out[2] = sa * sb;
  out[3] = sa * cc + ca * cb * sc; out[4] = -sa * sc + ca * cb * cc; out[5] = -ca * sb;
  out[6] = sb * sc;                out[7] = sb * cc;                 out[8] = cb;
  return out;
}

// 歳差の多項式の係数 [″]（T, T², T³, T⁴, T⁵ の順。T は J2000.0 からのユリウス世紀）
const PSI_A = [5038.481507, -1.0790069, -0.00114045, 0.000132851, -0.0000000951];
// J2000 の黄道傾斜角からの変化。足す元の値は、このアプリの座標系の定義（HORIZONS と同じ 84381.448″）を使う。P03 の値
// （84381.406″）との差 0.042″ の影響は、−10〜+5 世紀で 0.01″ 未満
const OMEGA_A = [-0.025754, 0.0512623, -0.00772503, -0.000000467, 0.0000003337];
const CHI_A = [10.556403, -2.3814292, -0.00121197, 0.000170663, -0.0000000560];
const GMST_P = [4612.156534, 1.3915817, -0.00000044, -0.000029956, -0.0000000368];  // 赤経の歳差の累積
// 多項式は、離れるほど高い次数の項が暴れる。この世紀数より外は、端での傾きのまままっすぐ延ばす（Claude の決めた目安）
const T_MAX = 50;

/** 歳差の多項式の値 [rad]（T = 0 で 0） */
function precession(c, T) {
  const x = Math.max(-T_MAX, Math.min(T_MAX, T));
  let p = 0, d = 0;                                      // Σ c[i] x^(i+1) と、その傾き
  for (let i = 4; i >= 0; i--) { p = (p + c[i]) * x; d = d * x + (i + 1) * c[i]; }
  return (p + d * (T - x)) * ARCSEC;
}

/** J2000.0 からのユリウス世紀（TT） */
const centuries = t => (t / DAY - 0.5) / 36525;

/** 地球回転角 ERA [rad]（0〜2π）。t はシミュレーション秒 */
export function earthRotationAngle(t) {
  const tu = simToUt(t) / DAY - 0.5;                    // J2000.0 からの UT1 日数
  const turns = 0.7790572732640 + 0.00273781191135448 * tu + (tu - Math.floor(tu));
  return (turns - Math.floor(turns)) * TWO_PI;
}

/** グリニッジ平均恒星時 GMST [rad]（その時点の春分点から測ったグリニッジ子午線の赤経） */
export function greenwichSiderealTime(t) {
  return earthRotationAngle(t) + 0.014506 * ARCSEC + precession(GMST_P, centuries(t));
}

/** 地球に固定した座標系 → 黄道 J2000 の回転行列 */
export function earthMatrix(t, out) {
  const T = centuries(t);
  return zxz(-precession(PSI_A, T), -(OBLIQUITY_J2000 + precession(OMEGA_A, T)),
    greenwichSiderealTime(t) + precession(CHI_A, T), out);
}

/** 地球の北極の向き（黄道 J2000 の単位ベクトル。歳差で動く）。earthMatrix の第 3 列と同じ */
export function earthPole(t, out) {
  const T = centuries(t), psi = precession(PSI_A, T), om = OBLIQUITY_J2000 + precession(OMEGA_A, T);
  const so = Math.sin(om);
  out[0] = Math.sin(psi) * so; out[1] = Math.cos(psi) * so; out[2] = Math.cos(om);
  return out;
}

/** IAU の自転モデルによる、天体に固定した座標系 → 黄道 J2000 の回転行列 */
export function iauMatrix(pole, t, out) {
  const d = t / DAY - 0.5;
  let w = (pole.w0 + pole.wRate * d) / 360;
  w = (w - Math.floor(w)) * TWO_PI;
  zxz((pole.ra + 90) * DEG, (90 - pole.dec) * DEG, w, out);
  // 赤道座標（ICRF）→ 黄道 J2000: x 軸まわりに −ε0
  for (let k = 0; k < 3; k++) {
    const y = out[3 + k], z = out[6 + k];
    out[3 + k] = COS_E0 * y + SIN_E0 * z;
    out[6 + k] = -SIN_E0 * y + COS_E0 * z;
  }
  return out;
}

/** 天体（BODIES の要素）の姿勢の行列。地球だけ専用の式 */
export function bodyMatrix(body, t, out) {
  return body.id === 'earth' ? earthMatrix(t, out) : iauMatrix(body.pole, t, out);
}

/** 行列 × ベクトル */
export function mulMV(m, v, out) {
  const x = v[0], y = v[1], z = v[2];
  out[0] = m[0] * x + m[1] * y + m[2] * z;
  out[1] = m[3] * x + m[4] * y + m[5] * z;
  out[2] = m[6] * x + m[7] * y + m[8] * z;
  return out;
}
/** 行列の転置 × ベクトル（黄道 J2000 → 天体に固定した座標系） */
export function mulMTV(m, v, out) {
  const x = v[0], y = v[1], z = v[2];
  out[0] = m[0] * x + m[3] * y + m[6] * z;
  out[1] = m[1] * x + m[4] * y + m[7] * z;
  out[2] = m[2] * x + m[5] * y + m[8] * z;
  return out;
}

/** 緯度・経度 [度]（北緯・東経が正）の地点の、天体中心から見た向き（単位ベクトル、黄道 J2000） */
export function surfaceDirection(m, latDeg, lonDeg, out) {
  const phi = latDeg * DEG, lam = lonDeg * DEG, c = Math.cos(phi);
  out[0] = c * Math.cos(lam); out[1] = c * Math.sin(lam); out[2] = Math.sin(phi);
  return mulMV(m, out, out);
}

// 地表の地点を置く WGS84 の回転楕円体（赤道半径と扁平率の逆数。EPSG の測地系の登録の楕円体 7030「WGS 84」の値。
// https://epsg.io/7030-ellipsoid、2026-12-14 に確認）
export const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
export const WGS84_E2 = WGS84_F * (2 - WGS84_F);   // 離心率の 2 乗

/**
 * 地球の地点の、地球の中心から見た位置 [m]（黄道 J2000）。m は earthMatrix の行列。
 * 緯度は測地緯度（地図・GPS の緯度）、経度は東経が正 [度]、高さ h は WGS84 の回転楕円体から [m]。
 * その地点の天頂（楕円体の法線）の向きは surfaceDirection・localFrame の up
 */
export function groundPosition(m, lat, lon, h, out) {
  // 地球に固定した座標: N = a / √(1 − e² sin²φ) として ((N + h) cosφ cosλ, (N + h) cosφ sinλ, (N (1 − e²) + h) sinφ)
  const phi = lat * DEG, lam = lon * DEG, sp = Math.sin(phi), cp = Math.cos(phi);
  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
  out[0] = (N + h) * cp * Math.cos(lam); out[1] = (N + h) * cp * Math.sin(lam); out[2] = (N * (1 - WGS84_E2) + h) * sp;
  return mulMV(m, out, out);
}

/**
 * 地点の局所の基底（黄道 J2000 の単位ベクトル）: 天頂 up・東 east・北 north。
 * 極では東西が決まらないので、経度 0 の向きを基準に取る。
 */
export function localFrame(m, latDeg, lonDeg, up, east, north) {
  surfaceDirection(m, latDeg, lonDeg, up);
  const px = m[2], py = m[5], pz = m[8];                 // 北極の向き
  let ex = py * up[2] - pz * up[1], ey = pz * up[0] - px * up[2], ez = px * up[1] - py * up[0];
  let n = Math.hypot(ex, ey, ez);
  if (n < 1e-9) { ex = m[1]; ey = m[4]; ez = m[7]; n = 1; }
  east[0] = ex / n; east[1] = ey / n; east[2] = ez / n;
  north[0] = up[1] * east[2] - up[2] * east[1];
  north[1] = up[2] * east[0] - up[0] * east[2];
  north[2] = up[0] * east[1] - up[1] * east[0];
}

/** 黄道 J2000 の向き dir を、天体に固定した座標系の緯度・経度 [度] に直す（直下点を求めるのに使う） */
export function directionToLatLon(m, dir) {
  const v = mulMTV(m, dir, [0, 0, 0]);
  const r = Math.hypot(v[0], v[1], v[2]);
  return { lat: Math.asin(v[2] / r) / DEG, lon: Math.atan2(v[1], v[0]) / DEG };
}
