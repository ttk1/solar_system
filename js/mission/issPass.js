// 地表から見上げた国際宇宙ステーション（ISS）: 見える条件、明るさ、次に見える通過の探索。
// THREE・DOM に依存しない（Node のテストからも読む）。軌道は js/mission/iss.js（このモジュールを読むと、軌道のデータ
// （数百 KB）も一緒に読まれる。アプリは、地表モードで ISS の機能を使った時に初めて、動的 import で読む）。
//
// 見える条件（3 つが揃った時だけ）:
//   (1) ISS が観測地点の地平線より上
//   (2) ISS に日が当たっている（地球の影の外。iss.js の sunlight。ISS の表示の「日なた」と同じ判定）
//   (3) 観測地点の空が暗い（太陽の高度が DARK_SUN_ALT より下）。大気を描かない時（「大気」のスイッチ off）は問わない
// さらに、その日時が軌道のデータの範囲（実績・予報）の中であること。範囲の外（目安の軌道）は、軌道の上のどこにいる
// かが当てにならないので、見えないものとして扱う。
//
// 観測地点は、日食の判定と同じく、WGS84 の回転楕円体の地表（高さ 0）に置く（js/sim/orientation.js の groundPosition。
// 緯度は測地緯度、天頂は楕円体の法線）。高度 400 km の ISS は近いので、球の上に置くと、頭の上を通る時に仰角が数度ずれる。
// 出典と、資料に基づく所・目安の所の線引きは docs/iss.md の「地表から見上げる ISS」。

import { DAY, DEG } from '../sim/constants.js';
import { EARTH, SUN } from '../sim/bodies.js';
import { PHYS_DT } from '../sim/nbody.js';
import { earthMatrix, groundPosition, localFrame, surfaceDirection } from '../sim/orientation.js';
import { issStateAt, sunlight, ISS_RANGE, R_EARTH } from './iss.js';

/**
 * 空が「暗い」とみなす太陽の高度。−6° は市民薄明の終わり（太陽の中心が地平線の 6° 下）で、明るい星が見え始める
 * 頃とされる。ISS がよく見えるのは日の入りの後・日の出の前の 1〜2 時間（NASA「Spot the Station」の FAQ:
 * 「The best viewing experience for station is typically during twilight or nighttime」）。実際には −4 等ほどの ISS は
 * もう少し明るい空でも見えるが、どこで線を引くかは一つに決まらないので、定義のはっきりした市民薄明の終わりにした
 */
export const DARK_SUN_ALT = -6 * DEG;
/** 「見える通過」と数える、見えている間の最大の仰角（これより低い通過は、建物や地平線の霞に隠れやすい） */
export const MIN_PASS_ALT = 10 * DEG;
/** 「次に見える時」を探す長さ [日] */
export const PASS_SEARCH_DAYS = 14;
/** 探索の刻み [s]（ISS は低い通過でも 2〜3 分は地平線の上にいる。20 秒なら 10° 以上の通過を取りこぼさない） */
const STEP = 20;
/** ISS の軌道の傾き [度]（docs/iss.md。テストで 51.64 ± 0.06° を確かめている） */
const INCLINATION_DEG = 51.64;
/** 高度の上限 [m]（docs/iss.md の、期間を通しての範囲 374〜445 km より少し上。届く緯度の見積もりを甘めにするため） */
const MAX_ALTITUDE = 460e3;

/**
 * 明るさの目安の基準: 距離 1,000 km・位相角 0°（太陽を背にした満ちた状態）の時の等級。
 * 式（issMagnitude）は、ランバート反射の球の位相の係数と、距離の 2 乗の逆数による。この値は、出典のある値ではなく、
 * いちばん明るく見える通過（距離 約 500 km・位相角 約 30°）で −4 等ほどになるように決めた（NASA は ISS を
 * 「the third brightest object in the sky」（太陽・月の次）と書いている）。目安であることは docs/iss.md に書いた
 */
export const MAG_1000KM_FULL = -2.6;

/**
 * ISS の明るさ（等級）の目安。
 * @param {number} range 観測者からの距離 [m]
 * @param {number} phase 位相角 = 太陽‐ISS‐観測者の角 [rad]（0 = 太陽を背にして、照らされた面だけが見える）
 */
export function issMagnitude(range, phase) {
  const b = Math.min(Math.PI, Math.max(0, phase));
  // ランバート反射の球の位相の係数（0° で 1、90° で 1/π、180° で 0）
  const f = Math.max(1e-6, ((Math.PI - b) * Math.cos(b) + Math.sin(b)) / Math.PI);
  return MAG_1000KM_FULL + 5 * Math.log10(range / 1e6) - 2.5 * Math.log10(f);
}

/**
 * ISS が仰角 minAlt 以上に昇る通過が起こりうる、緯度の上限 [度]（軌道の傾き ＋ 地平線の上 minAlt に見える範囲の、
 * 地心から見た角度）。これより緯度が高い地点からは、そもそも minAlt まで昇らない。地図の緯度（楕円体の法線の角）は、
 * 地心から測った緯度より最大 0.19° 大きいので、そのぶんの余裕を足す
 */
export function passLatitudeLimit(minAlt = MIN_PASS_ALT) {
  const lambda = Math.acos(R_EARTH / (R_EARTH + MAX_ALTITUDE) * Math.cos(minAlt)) - minAlt;
  return INCLINATION_DEG + lambda / DEG + 0.2;
}

const _M = new Float64Array(9), _up = [0, 0, 0], _east = [0, 0, 0], _north = [0, 0, 0];
const _y = new Float64Array(6), _obs = [0, 0, 0];

/**
 * 時刻 t に、観測地点（緯度・経度 [度]）から見た ISS。
 * @param {number} t シミュレーション秒
 * @param {number[]} sunDir 地球から太陽への単位ベクトル（黄道 J2000）
 * @param {{dark?:boolean, out?:object}} [o] dark: 空が暗いことを条件に入れる（既定 true。大気を描かない時は false）
 * @returns {{inRange:boolean, predicted:boolean, alt:number, az:number, range:number, sunlit:number, sunAlt:number,
 *            phase:number, mag:number, visible:boolean, dir:number[]}}
 *   alt・az: 仰角・方位（北から東回り）[rad]。range: 距離 [m]。sunlit: 日照の度合い（0〜1）。sunAlt: 太陽の高度 [rad]。
 *   phase: 位相角 [rad]。mag: 明るさの目安 [等級]。visible: 見える条件が揃っているか。
 *   dir: 観測地点から ISS への単位ベクトル（黄道 J2000）
 */
export function issSkyAt(t, lat, lon, sunDir, o = {}) {
  const r = o.out ?? { dir: [0, 0, 0] };
  const inRange = issStateAt(t, _y);
  earthMatrix(t, _M);
  localFrame(_M, lat, lon, _up, _east, _north);
  groundPosition(_M, lat, lon, 0, _obs);
  const dx = _y[0] - _obs[0], dy = _y[1] - _obs[1], dz = _y[2] - _obs[2];
  const range = Math.hypot(dx, dy, dz);
  const ux = dx / range, uy = dy / range, uz = dz / range;
  r.dir[0] = ux; r.dir[1] = uy; r.dir[2] = uz;
  const sinAlt = ux * _up[0] + uy * _up[1] + uz * _up[2];
  r.inRange = inRange;
  r.predicted = inRange && t > ISS_RANGE.predictedFrom;
  r.alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  r.az = Math.atan2(ux * _east[0] + uy * _east[1] + uz * _east[2], ux * _north[0] + uy * _north[1] + uz * _north[2]);
  if (r.az < 0) r.az += 2 * Math.PI;
  r.range = range;
  r.sunlit = sunlight(_y, sunDir);
  r.sunAlt = Math.asin(Math.max(-1, Math.min(1, sunDir[0] * _up[0] + sunDir[1] * _up[1] + sunDir[2] * _up[2])));
  // 位相角: ISS から太陽への向き（太陽は遠いので、地球から太陽への向きと同じ）と、ISS から観測者への向き（−dir）の間
  r.phase = Math.acos(Math.max(-1, Math.min(1, -(ux * sunDir[0] + uy * sunDir[1] + uz * sunDir[2]))));
  r.mag = issMagnitude(range, r.phase);
  r.visible = inRange && r.alt > 0 && r.sunlit >= 0.5 && (o.dark === false || r.sunAlt < DARK_SUN_ALT);
  return r;
}

/** 地平線より上にいるか（探索のふるい分け用。issSkyAt より軽い） */
function aboveHorizon(t, lat, lon) {
  issStateAt(t, _y);
  earthMatrix(t, _M);
  surfaceDirection(_M, lat, lon, _up);
  groundPosition(_M, lat, lon, 0, _obs);
  return (_y[0] - _obs[0]) * _up[0] + (_y[1] - _obs[1]) * _up[1] + (_y[2] - _obs[2]) * _up[2] > 0;
}

/**
 * 地球から太陽への向き（黄道 J2000 の単位ベクトル）を、時刻の関数として返す。系（js/sim/nbody.js）の複製を
 * t0 から t1 まで 1 日ずつ進めて向きを覚え、間は線形に補間する（太陽の向きは 1 日に 約 1° しか動かないので、
 * 補間の誤差は 0.001° ほど）。本体の系は動かさない。
 * @param {import('../sim/nbody.js').NBody} sys0
 * @returns {(t:number, out:number[]) => number[]}
 */
export function sunDirSampler(sys0, t0, t1) {
  const sys = sys0.clone();
  const n = Math.max(2, Math.ceil((t1 - t0) / DAY) + 1);
  const a = new Float64Array(n * 3), e = EARTH * 3, s = SUN * 3;
  for (let k = 0; k < n; k++) {
    sys.advanceTo(t0 + k * DAY, PHYS_DT);
    const p = sys.p, x = p[s] - p[e], y = p[s + 1] - p[e + 1], z = p[s + 2] - p[e + 2], d = Math.hypot(x, y, z);
    a[k * 3] = x / d; a[k * 3 + 1] = y / d; a[k * 3 + 2] = z / d;
  }
  return (t, out) => {
    const x = Math.max(0, Math.min(n - 1, (t - t0) / DAY)), i = Math.min(n - 2, Math.floor(x)), f = x - i;
    const o = i * 3;
    const vx = a[o] + (a[o + 3] - a[o]) * f, vy = a[o + 1] + (a[o + 4] - a[o + 1]) * f, vz = a[o + 2] + (a[o + 5] - a[o + 2]) * f;
    const d = Math.hypot(vx, vy, vz);
    out[0] = vx / d; out[1] = vy / d; out[2] = vz / d;
    return out;
  };
}

/**
 * t0 より後で、観測地点から見える、次の ISS の通過を探す（決め打ちの時刻の表は持たず、軌道から計算する）。
 * 見える通過 = 地平線の上にいる間に、見える条件（issSkyAt の visible）が揃う時があり、その間の最大の仰角が
 * minAlt 以上のもの。t0 の時点ですでに地平線の上にいる通過は数えない（いま見ている通過を、もう一度見つけないため）。
 * 探すのは、軌道のデータの範囲の中だけ（範囲の外の目安の軌道では、通る時刻が当てにならない）。
 * @param {(t:number, out:number[]) => number[]} sunDirAt 地球から太陽への向き（sunDirSampler）
 * @param {{dark?:boolean, days?:number, minAlt?:number}} [o]
 * @returns {Generator<number, {pass:object|null, reason:('range'|'latitude'|'none'|null), until:number}>}
 *   途中で進み具合（0〜1）を返し、最後に結果を返す。pass は見つかった通過:
 *   { tStart, tEnd: 見えている間 [シミュレーション秒], tMax: 見えている間で、いちばん高い時,
 *     alt・az: その時の仰角・方位 [度], mag: その時の明るさ（目安）, azStart・azEnd: 見え始め・見え終わりの方位 [度] }。
 *   reason: 見つからなかった理由（'range' = t0 がデータの範囲の外、'latitude' = 緯度が高くて、minAlt まで昇らない、
 *   'none' = 探した範囲に無い）。until: 探した終わりの時刻（データの終わりで切れることがある）
 */
export function* searchVisiblePass(t0, lat, lon, sunDirAt, o = {}) {
  const dark = o.dark !== false, days = o.days ?? PASS_SEARCH_DAYS, minAlt = o.minAlt ?? MIN_PASS_ALT;
  const until = Math.min(t0 + days * DAY, ISS_RANGE.end);
  if (!(t0 >= ISS_RANGE.start && t0 < ISS_RANGE.end)) return { pass: null, reason: 'range', until: t0 };
  if (Math.abs(lat) > passLatitudeLimit(minAlt)) return { pass: null, reason: 'latitude', until: t0 };
  const sun = [0, 0, 0], sky = { dir: [0, 0, 0] };
  const visibleAt = t => issSkyAt(t, lat, lon, sunDirAt(t, sun), { dark, out: sky }).visible;
  // いま地平線の上にいるなら、その通過が終わるまで飛ばす
  let t = t0;
  while (t < until && aboveHorizon(t, lat, lon)) t += STEP;
  let inPass = false, best = null, firstVis = null, lastVis = null, prevT = t, k = 0;
  for (; t <= until; prevT = t, t += STEP) {
    if ((++k & 1023) === 0) yield (t - t0) / (until - t0);
    if (aboveHorizon(t, lat, lon)) {
      inPass = true;
      if (visibleAt(t)) {
        if (firstVis === null) firstVis = { a: prevT, b: t };
        lastVis = { a: t, b: t + STEP };
        if (!best || sky.alt > best.alt) best = { t, alt: sky.alt };
      }
      continue;
    }
    if (!inPass) continue;
    // 見えている間の最大は、刻みの点の間の、見え始め・見え終わりにあることがある（高い所で影から出て、すぐに minAlt を
    // 切る通過。刻みの点では、見えている点がどれも minAlt に届かない）。境目を詰めて確かめる
    if (best && best.alt < minAlt) {
      for (const e of [visEdge(visibleAt, firstVis.a, firstVis.b), visEdge(visibleAt, lastVis.a, lastVis.b)]) {
        if (visibleAt(e) && sky.alt > best.alt) best = { t: e, alt: sky.alt };
      }
    }
    // 通過が終わった: 見えている間の最大の仰角が minAlt 以上なら、それを詳しく求めて返す
    if (best && best.alt >= minAlt) return { pass: refine(best, firstVis, lastVis, visibleAt, lat, lon, sunDirAt, dark), reason: null, until };
    inPass = false; best = null; firstVis = null; lastVis = null;
  }
  return { pass: null, reason: 'none', until };
}

/** a と b で見える・見えないが違う。境目を 2 分法で詰め、見える側の時刻を返す */
function visEdge(visibleAt, a, b) {
  const va = visibleAt(a);
  for (let i = 0; i < 9; i++) { const m = (a + b) / 2; if (visibleAt(m) === va) a = m; else b = m; }
  return va ? a : b;
}

/** 見つかった通過を詳しく求める: 見え始め・見え終わり（境目を 2 分法で 0.1 秒まで）と、いちばん高い時（1 秒刻み） */
function refine(best, firstVis, lastVis, visibleAt, lat, lon, sunDirAt, dark) {
  const tStart = visEdge(visibleAt, firstVis.a, firstVis.b);
  const tEnd = visEdge(visibleAt, lastVis.a, lastVis.b);
  const sun = [0, 0, 0], sky = { dir: [0, 0, 0] };
  const at = t => issSkyAt(t, lat, lon, sunDirAt(t, sun), { dark, out: sky });
  let tMax = best.t, altMax = -1;
  for (let t = Math.max(tStart, best.t - STEP); t <= Math.min(tEnd, best.t + STEP); t += 1) {
    if (at(t).visible && sky.alt > altMax) { altMax = sky.alt; tMax = t; }
  }
  const m = at(tMax), alt = m.alt / DEG, az = m.az / DEG, mag = m.mag;
  const azStart = at(tStart).az / DEG, azEnd = at(tEnd).az / DEG;
  return { tStart, tEnd, tMax, alt, az, mag, azStart, azEnd };
}
