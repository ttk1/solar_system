// 天文現象の探索（惑星直列・日食・月食）。THREE・DOM に依存しない。
//
// どれも、固定の日付の表を引くのではなく、N 体の状態を先へ（または過去へ）進めて、その場の幾何から判定する。
// 日食・月食は、光が届くまでの時間のぶんを戻した位置で判定する（惑星直列は 0.2 日刻みなので入れていない）。
// 探索はジェネレーターで書いてあり、少し進むたびに進み具合（0〜1）を yield する。呼ぶ側は、1 フレームに
// 使える時間だけ next() を回せば、画面を止めずに探せる。最後に結果（見つからなければ null）を return する。
// 探索は渡された系の複製の上で行い、元の系は変えない。

import { DAY, YEAR, DEG, C_LIGHT } from './constants.js';
import { BODIES, SUN, EARTH, MOON, PLANETS } from './bodies.js';
import { earthMatrix, surfaceDirection, mulMV } from './orientation.js';

const R_SUN = BODIES[SUN].radiusKm * 1000;
const R_EARTH = BODIES[EARTH].radiusKm * 1000;
const R_MOON = BODIES[MOON].radiusKm * 1000;

// 日食の判定の観測地点は、WGS84 の回転楕円体の上に置く（赤道半径と扁平率の逆数。EPSG の
// 測地系の登録の楕円体 7030「WGS 84」の値。https://epsg.io/7030-ellipsoid、2026-12-14 に確認）
const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);   // 離心率の 2 乗

/**
 * 地表モードの描画の目の高さ（地球半径に対する比。地上 約 32 km）。描画のカメラ（js/app.js）が使う。
 * 日食の判定（solarEclipseInfo）は、これではなく回転楕円体の地表（高さ 0）で行う: 地上 32 km では、月の視差が
 * 変わって、国立天文台の東京の予報と最大食の時刻が最大 30 秒・食分が 0.01 ずれた（太陽が低い時ほど大きい）。
 * 描画と判定の観測地点が離れるぶん、空の月と太陽の見える位置が判定と 約 17″ ずれる（見えない大きさ）
 */
export const OBS_EYE = 1.005;

/** ジェネレーターを最後まで回して結果を返す（テスト用） */
export function runSync(gen) {
  for (;;) { const r = gen.next(); if (r.done) return r.value; }
}

// ---------------------------------------------------------------------------
// 惑星直列: 全惑星の日心黄経が収まる最小の弧
// ---------------------------------------------------------------------------
const _ang = new Float64Array(PLANETS.length);
/** 全惑星（太陽・月・摂動天体を除く）の日心黄経が収まる最小の弧 [rad]。小さいほど直列 */
export function alignmentSpread(sys) {
  const p = sys.p;
  for (let k = 0; k < PLANETS.length; k++) {
    const i = PLANETS[k] * 3;
    _ang[k] = Math.atan2(p[i + 1] - p[1], p[i] - p[0]);
  }
  _ang.sort();
  let maxGap = _ang[0] + 2 * Math.PI - _ang[_ang.length - 1];
  for (let k = 1; k < _ang.length; k++) maxGap = Math.max(maxGap, _ang[k] - _ang[k - 1]);
  return 2 * Math.PI - maxGap;
}

/**
 * 次（dir=-1 なら前）の惑星直列を探す。全惑星が threshold の弧に収まる期間のうち、最も集まった瞬間を返す。
 * @returns {Generator<number, {t:number, spread:number}|null>}
 */
export function* searchAlignment(sys0, { threshold = 90 * DEG, maxYears = 300, dir = 1 } = {}) {
  const sys = sys0.clone();
  // 刻みは 0.2 日。太陽の重力を強くすると公転が速くなる（周期 ∝ 1/√GM）ので、それに合わせて細かくする。
  // 時刻の分解能（水星は 1 日に 4° 動く）のための刻みで、この刻みでは月の位置は粗いが、惑星の向きには効かないので、
  // 軽い stepLight で進める（step は 1 回が 2 倍以上重い）
  const dt = dir * 0.2 * DAY / Math.sqrt(Math.max(0.05, sys.gMul * sys.sunMul));
  const maxSteps = Math.ceil(maxYears * YEAR / Math.abs(dt));
  let wasAligned = alignmentSpread(sys) <= threshold;   // 始めから直列なら、いったん抜けるまで待つ
  let inEvent = false, best = Infinity, bestT = 0;
  for (let k = 0; k < maxSteps; k++) {
    sys.stepLight(dt);
    const sp = alignmentSpread(sys);
    const aligned = sp <= threshold;
    if (aligned && !wasAligned) inEvent = true;
    if (inEvent) {
      if (sp < best) { best = sp; bestT = sys.t; }
      if (!aligned) return { t: bestT, spread: best };
    }
    wasAligned = aligned;
    if ((k & 1023) === 1023) yield k / maxSteps;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 日食: 観測地点から見て、月が太陽に重なる
// ---------------------------------------------------------------------------
const _m = new Float64Array(9);
const _up = [0, 0, 0];
const _geo = [0, 0, 0];

/**
 * 観測地点の位置 [m]（太陽系重心基準）と天頂の向き（回転楕円体の法線）を out に入れる。
 * 緯度は測地緯度（地図・GPS の緯度）、経度は東経が正 [度]、高さ h は WGS84 の回転楕円体から [m]。
 * 地球の中心は、物理の地球の位置（重心）に置く
 */
export function observerPosition(sys, lat, lon, outPos, outUp, h = 0) {
  earthMatrix(sys.t, _m);
  // 天頂の向き = 回転楕円体の法線。地球に固定した座標で (cosφ cosλ, cosφ sinλ, sinφ)（φ = 測地緯度）
  surfaceDirection(_m, lat, lon, outUp);
  // 地点の位置（地球に固定した座標）: N = a / √(1 − e² sin²φ) として
  //   ((N + h) cosφ cosλ, (N + h) cosφ sinλ, (N (1 − e²) + h) sinφ)
  const phi = lat * DEG, lam = lon * DEG, sp = Math.sin(phi), cp = Math.cos(phi);
  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sp * sp);
  _geo[0] = (N + h) * cp * Math.cos(lam); _geo[1] = (N + h) * cp * Math.sin(lam); _geo[2] = (N * (1 - WGS84_E2) + h) * sp;
  mulMV(_m, _geo, _geo);
  const e = EARTH * 3;
  outPos[0] = sys.p[e] + _geo[0]; outPos[1] = sys.p[e + 1] + _geo[1]; outPos[2] = sys.p[e + 2] + _geo[2];
}

function angleBetween(ax, ay, az, bx, by, bz) {
  // 小さい角度でも精度が落ちないよう、外積と内積の両方から求める
  const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
  return Math.atan2(Math.hypot(cx, cy, cz), ax * bx + ay * by + az * bz);
}

/** 地心から見た太陽と月の離角 [rad]（新月の近くでだけ小さくなる。粗いふるい分け用） */
function geoSunMoonSep(sys) {
  const p = sys.p, e = EARTH * 3, m = MOON * 3;
  return angleBetween(p[0] - p[e], p[1] - p[e + 1], p[2] - p[e + 2], p[m] - p[e], p[m + 1] - p[e + 1], p[m + 2] - p[e + 2]);
}

const _obs = [0, 0, 0];
/**
 * 観測地点（回転楕円体の地表、高さ 0。緯度は測地緯度）から見た太陽と月。食の条件は「太陽が地平線より上」かつ
 * 「離角 < 視半径の和」。sunAlt は回転楕円体の法線から測った、大気の屈折を入れない高度。
 * @returns {{sep:number, rSun:number, rMoon:number, sunAlt:number, eclipse:boolean, magnitude:number, kind:string}}
 *   magnitude = 食分（太陽の直径のうち月に隠された割合）。kind = 'total' | 'annular' | 'partial' | 'none'
 */
export function solarEclipseInfo(sys, lat, lon) {
  observerPosition(sys, lat, lon, _obs, _up);
  const p = sys.p, v = sys.v, m = MOON * 3;
  let sx = p[0] - _obs[0], sy = p[1] - _obs[1], sz = p[2] - _obs[2];
  let mx = p[m] - _obs[0], my = p[m + 1] - _obs[1], mz = p[m + 2] - _obs[2];
  // 見えているのは、光が出た時の位置（太陽は 約 499 秒前、月は 約 1.3 秒前）。その間に動いたぶんを戻す。
  // 月は、地球と一緒に 1.3 秒で 約 38 km 進む。入れないと、月が太陽に重なる時刻が 約 40 秒遅く出る
  const ts = Math.hypot(sx, sy, sz) / C_LIGHT, tm = Math.hypot(mx, my, mz) / C_LIGHT;
  sx -= v[0] * ts; sy -= v[1] * ts; sz -= v[2] * ts;
  mx -= v[m] * tm; my -= v[m + 1] * tm; mz -= v[m + 2] * tm;
  const ds = Math.hypot(sx, sy, sz), dm = Math.hypot(mx, my, mz);
  const sep = angleBetween(sx, sy, sz, mx, my, mz);
  const rSun = Math.asin(Math.min(1, R_SUN / ds)), rMoon = Math.asin(Math.min(1, R_MOON / dm));
  const sunAlt = Math.asin((sx * _up[0] + sy * _up[1] + sz * _up[2]) / ds);
  const overlap = sep < rSun + rMoon;
  // 地平線の判定は、太陽の上の縁が、幾何学的な地平線（高さ 0 なので見下ろし角は無い）より上に出ているかで見る
  // （大気の屈折は入れない）
  const eclipse = overlap && sunAlt > -rSun;
  let kind = 'none';
  if (overlap) kind = sep <= rMoon - rSun ? 'total' : sep <= rSun - rMoon ? 'annular' : 'partial';
  const magnitude = !overlap ? 0 : kind === 'total' || kind === 'annular' ? rMoon / rSun
    : (rSun + rMoon - sep) / (2 * rSun);
  return { sep, rSun, rMoon, sunAlt, eclipse, magnitude, kind };
}

/**
 * 太陽の円盤のうち、月に隠されていない面積の割合（1 = 欠けていない、0 = 皆既）。空の明るさに使う。
 */
export function sunVisibleFraction(info) {
  return diskVisibleFraction(info.rSun, info.rMoon, info.sep);
}

/** 半径 a の円盤のうち、中心間の距離 d、半径 b の円に覆われない面積の割合 */
export function diskVisibleFraction(a, b, d) {
  if (d >= a + b) return 1;
  if (d <= Math.abs(a - b)) return b >= a ? 0 : 1 - (b * b) / (a * a);
  const a2 = a * a, b2 = b * b, d2 = d * d;
  const area = a2 * Math.acos(Math.max(-1, Math.min(1, (d2 + a2 - b2) / (2 * d * a))))
    + b2 * Math.acos(Math.max(-1, Math.min(1, (d2 + b2 - a2) / (2 * d * b))))
    - 0.5 * Math.sqrt(Math.max(0, (-d + a + b) * (d + a - b) * (d - a + b) * (d + a + b)));
  return Math.max(0, Math.min(1, 1 - area / (Math.PI * a2)));
}

/**
 * 次（dir=-1 なら前）の、観測地点から見える日食の最大食（離角が最小の瞬間）を探す。
 * 2 段階: 地心の離角が 1.8° 未満（月の視差 約 1° ＋ 視半径の和 約 0.53° ＋ 余裕。日食が起こりうる新月の近く）
 * の間だけ 2 分刻みで観測地点の食を調べ、それ以外は 1 時間刻みで飛ばす。
 * @returns {Generator<number, {t:number, kind:string, magnitude:number, sunAlt:number}|null>}
 */
export function* searchSolarEclipse(sys0, lat, lon, { maxYears = 20, dir = 1 } = {}) {
  const sys = sys0.clone();
  const sc = 1 / Math.sqrt(Math.max(0.05, sys.gMul));   // 重力を強くすると月が速く回るので、刻みを縮める
  // 粗い刻みは 1 時間、軽い stepLight（Yoshida）で進める。月の軌道の打ち切りの誤差は、刻みの 4 乗に比例する
  // （stepLight で 2 時間だと、何十年も先まで探す間に、月が数十 km 遅れた）。重い step（PHYS_DT = 0.2 日でも月の誤差は
  // 1 km 未満）で粗い刻みを延ばしても、速くならない: 2 分刻みの区間（新月ごとに 約 7 時間）が 1 回 7 倍の力の計算になる
  // うえ、粗い刻みが 3 時間を超えると、日食が起こりうる区間（地心の離角 約 1.6° 未満）に入るのを飛ばしうる
  const COARSE = dir * 3600 * sc, FINE = dir * 120 * sc;
  const ZONE = 1.8 * DEG;
  const t0 = sys.t, span = maxYears * YEAR;
  const within = () => Math.abs(sys.t - t0) < span;
  // 始めた時にすでに新月の近く（日食の最中や前後）なら、まず抜ける。今見ている日食をもう一度見つけないため
  while (within() && geoSunMoonSep(sys) < ZONE) sys.stepLight(COARSE);
  let n = 0;
  while (within()) {
    if (geoSunMoonSep(sys) < ZONE) {
      let best = null, prev = Infinity, pending = null;
      while (within() && geoSunMoonSep(sys) < ZONE) {
        sys.stepLight(FINE);
        const e = solarEclipseInfo(sys, lat, lon);
        if (pending) { pending.next = e.sep; pending = null; }
        if (e.eclipse && (!best || e.sep < best.sep)) {
          best = { t: sys.t, sep: e.sep, prev, next: undefined };
          pending = best;
        }
        prev = e.sep;
      }
      if (best) {
        // 最大食の近くでは離角の 2 乗が時刻の 2 次式になるので、前後 3 点の放物線の頂点で時刻を細かく決める
        if (best.prev < Infinity && best.next !== undefined) {
          const a0 = best.prev * best.prev, a1 = best.sep * best.sep, a2 = best.next * best.next;
          const den = a0 - 2 * a1 + a2;
          if (den > 0) best.t += Math.max(-1, Math.min(1, 0.5 * (a0 - a2) / den)) * FINE;
        }
        sys.advanceTo(best.t, 600);   // 行き過ぎたぶんを戻る（積分は時間対称）
        const e = solarEclipseInfo(sys, lat, lon);
        return { t: best.t, kind: e.kind === 'none' ? 'partial' : e.kind, magnitude: e.magnitude, sunAlt: e.sunAlt };
      }
    } else {
      sys.stepLight(COARSE);
    }
    if ((++n & 255) === 0) yield Math.abs(sys.t - t0) / span;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 月食: 月が地球の本影に入る（地球上のどこから見ても同じ時刻に起こる）
// ---------------------------------------------------------------------------
/**
 * 地球の影と月の位置関係。
 * @returns {{along:number, perp:number, umbra:number, penumbra:number, magnitude:number, kind:string}}
 *   along = 影の軸に沿った月までの距離 [m]（負なら太陽の側）、perp = 軸からの距離 [m]、
 *   umbra/penumbra = 月の距離での本影・半影の半径 [m]、magnitude = 本影食分、
 *   kind = 'total' | 'partial' | 'penumbral' | 'none'
 */
export function lunarEclipseInfo(sys) {
  return lunarShadow(sys.p, sys.v, EARTH, MOON, SUN);
}

/** 月明かりと探索で同じ影を使う。速度が無い時だけ、光が届く間の移動を省く。 */
export function lunarShadow(p, v, iEarth, iMoon, iSun) {
  const e = iEarth * 3, m = iMoon * 3, s = iSun * 3;
  // いま月に届いている光は、約 1.3 秒前に地球の縁を通り、そのさらに 約 499 秒前に太陽を出た。影の軸は、
  // その時の地球と太陽の位置で作る（地球は 1.3 秒で 約 38 km 進む。入れないと、最大の時刻が 約 40 秒遅く出る）
  let ex = p[e], ey = p[e + 1], ez = p[e + 2];
  let sx = p[s], sy = p[s + 1], sz = p[s + 2];
  if (v) {
    const te = Math.hypot(p[m] - ex, p[m + 1] - ey, p[m + 2] - ez) / C_LIGHT;
    ex -= v[e] * te; ey -= v[e + 1] * te; ez -= v[e + 2] * te;
    const ts = te + Math.hypot(ex - sx, ey - sy, ez - sz) / C_LIGHT;
    sx -= v[s] * ts; sy -= v[s + 1] * ts; sz -= v[s + 2] * ts;
  }
  let ux = ex - sx, uy = ey - sy, uz = ez - sz;
  const ds = Math.hypot(ux, uy, uz);
  ux /= ds; uy /= ds; uz /= ds;
  const mx = p[m] - ex, my = p[m + 1] - ey, mz = p[m + 2] - ez;
  const along = mx * ux + my * uy + mz * uz;
  const perp = Math.hypot(mx - along * ux, my - along * uy, mz - along * uz);
  // 地球の大気のぶん、影は幾何学的な値より 2% ほど大きい（慣例の補正）
  const umbra = 1.02 * (R_EARTH - along * (R_SUN - R_EARTH) / ds);
  const penumbra = 1.02 * (R_EARTH + along * (R_SUN + R_EARTH) / ds);
  const magnitude = (umbra + R_MOON - perp) / (2 * R_MOON);
  let kind = 'none';
  if (along > 0) {
    if (perp < umbra - R_MOON) kind = 'total';
    else if (perp < umbra + R_MOON) kind = 'partial';
    else if (perp < penumbra + R_MOON) kind = 'penumbral';
  }
  return { along, perp, umbra, penumbra, magnitude, kind };
}

/**
 * 次（dir=-1 なら前）の月食（本影食: 部分または皆既）の、食の最大の瞬間を探す。
 * @returns {Generator<number, {t:number, kind:string, magnitude:number}|null>}
 */
export function* searchLunarEclipse(sys0, { maxYears = 10, dir = 1 } = {}) {
  const sys = sys0.clone();
  const sc = 1 / Math.sqrt(Math.max(0.05, sys.gMul));
  // 刻みと、軽い stepLight で進める理由は、日食の探索（上）と同じ
  const COARSE = dir * 3600 * sc, FINE = dir * 120 * sc;
  const t0 = sys.t, span = maxYears * YEAR;
  const within = () => Math.abs(sys.t - t0) < span;
  // 満月の近く（月が影の軸から 2.5° 以内）だけ細かく刻む
  const inZone = () => { const i = lunarEclipseInfo(sys); return i.along > 0 && i.perp < i.along * Math.tan(2.5 * DEG); };
  while (within() && inZone()) sys.stepLight(COARSE);
  let n = 0;
  while (within()) {
    if (inZone()) {
      let best = null, prev = Infinity, pending = null;
      while (within() && inZone()) {
        sys.stepLight(FINE);
        const i = lunarEclipseInfo(sys);
        if (pending) { pending.next = i.perp; pending = null; }
        if ((i.kind === 'total' || i.kind === 'partial') && (!best || i.perp < best.perp)) {
          best = { t: sys.t, perp: i.perp, prev, next: undefined };
          pending = best;
        }
        prev = i.perp;
      }
      if (best) {
        if (best.prev < Infinity && best.next !== undefined) {
          const a0 = best.prev * best.prev, a1 = best.perp * best.perp, a2 = best.next * best.next;
          const den = a0 - 2 * a1 + a2;
          if (den > 0) best.t += Math.max(-1, Math.min(1, 0.5 * (a0 - a2) / den)) * FINE;
        }
        sys.advanceTo(best.t, 600);   // 行き過ぎたぶんを戻る（積分は時間対称）
        const i = lunarEclipseInfo(sys);
        return { t: best.t, kind: i.kind, magnitude: i.magnitude };
      }
    } else {
      sys.stepLight(COARSE);
    }
    if ((++n & 255) === 0) yield Math.abs(sys.t - t0) / span;
  }
  return null;
}
