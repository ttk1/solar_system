// 天体の姿勢（自転軸の向きと自転の位相）。THREE・DOM に依存しない。
//
// どの関数も「天体に固定した座標系 → 黄道 J2000 座標系」の回転行列（3×3、行優先の長さ 9 の配列）を返す。
// 天体に固定した座標系は、x = 経度 0° の赤道、y = 東経 90° の赤道、z = 北極。
//
// 地球: 自転は地球回転角（ERA, IERS の定義式）、自転軸は歳差で動かす。
//   M = Rz(−ψ) · Rx(−ε) · Rz(GMST)
//     GMST = ERA + 赤経の歳差の累積（IAU 2006 の式の低次の項）
//     ε    = 平均黄道傾斜角（その時点）
//     ψ    = 黄経の一般歳差の累積（春分点が黄道上を西へ動いた角度）
//   章動・極運動・黄道面そのものの動き（惑星歳差）は入れていない（合わせて 1′ 未満）。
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

/** 地球回転角 ERA [rad]（0〜2π）。t はシミュレーション秒 */
export function earthRotationAngle(t) {
  const tu = simToUt(t) / DAY - 0.5;                    // J2000.0 からの UT1 日数
  const turns = 0.7790572732640 + 0.00273781191135448 * tu + (tu - Math.floor(tu));
  return (turns - Math.floor(turns)) * TWO_PI;
}

/** グリニッジ平均恒星時 GMST [rad]（その時点の春分点から測ったグリニッジ子午線の赤経） */
export function greenwichSiderealTime(t) {
  const T = (t / DAY - 0.5) / 36525;                     // J2000.0 からのユリウス世紀（TT）
  return earthRotationAngle(t) + (0.014506 + 4612.156534 * T + 1.3915817 * T * T) * ARCSEC;
}

/** 地球に固定した座標系 → 黄道 J2000 の回転行列 */
export function earthMatrix(t, out) {
  const T = (t / DAY - 0.5) / 36525;
  const psi = (5028.796195 * T + 1.1054348 * T * T) * ARCSEC;
  const eps = OBLIQUITY_J2000 - 46.8150 * T * ARCSEC;
  return zxz(-psi, -eps, greenwichSiderealTime(t), out);
}

/** 地球の北極の向き（黄道 J2000 の単位ベクトル。歳差で動く）。earthMatrix の第 3 列と同じ */
export function earthPole(t, out) {
  const T = (t / DAY - 0.5) / 36525;
  const psi = (5028.796195 * T + 1.1054348 * T * T) * ARCSEC;
  const eps = OBLIQUITY_J2000 - 46.8150 * T * ARCSEC;
  const se = Math.sin(eps);
  out[0] = Math.sin(psi) * se; out[1] = Math.cos(psi) * se; out[2] = Math.cos(eps);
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
