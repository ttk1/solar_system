// 月明かりの強さ（太陽の光に対する比）。THREE・DOM に依存しない。
//
// 満月の明るさは太陽の 約 40 万分の 1: 見かけの等級が、太陽 −26.74、満月（衝・平均距離）−12.74 で、差 14.00 等 = 10^5.6 倍
// （NASA NSSDCA の Sun Fact Sheet https://nssdc.gsfc.nasa.gov/planetary/factsheet/sunfact.html と
//   Moon Fact Sheet https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html）。
// 満ち欠けは、位相角 α [度] の等級の式 0.026|α| + 4×10⁻⁹ α⁴
// （Krisciunas & Schaefer 1991, "A Model of the Brightness of Moonlight", PASP 103, 1033. https://doi.org/10.1086/132921）。
// 半月（α = 90°）で満月の 約 9%、新月の近くでは実質 0。距離は 2 乗の逆数で効く。
//
// js/render/planets.js で一度だけ求め、地表の地面・空と ISS にも使う（見た目の持ち上げは sky.js の MOON_LIFT）。
// 大気による減光（月が低い時に暗く・赤くなる）は、ここでは入れない（地表の側で、空と同じ減光の式で掛ける）。

import { BODIES, MOON } from './bodies.js';
import { diskVisibleFraction, lunarShadow } from './events.js';

const R_MOON = BODIES[MOON].radiusKm * 1000;
// 本影に回り込む赤い光の強さは目安。大気の状態による変動は扱わない。
const TOTAL_LIGHT = 1e-4;

// 半影の幅を太陽の直径とみなし、太陽を帯に分けて、その帯から照らされる月面の割合を平均する。
// 円盤の弦の長さを重みにしたガウス・チェビシェフ積分（第 2 種）。節点と重みは起動時に一度だけ作る。
const strips = Array.from({ length: 7 }, (_, i) => {
  const a = (i + 1) * Math.PI / 8;
  return { offset: (1 - Math.cos(a)) / 2, weight: Math.sin(a) ** 2 / 4 };
});

function directFraction({ kind, perp, umbra, penumbra }) {
  if (kind === 'none') return 1;
  if (kind === 'total') return 0;
  let light = 0;
  for (const { offset, weight } of strips) {
    // 月が遠く離れると（重力の実験）本影が届かず、影の半径が負になる
    const radius = Math.max(0, umbra + (penumbra - umbra) * offset);
    light += weight * diskVisibleFraction(R_MOON, radius, perp);
  }
  return Math.min(1, light);
}

/** 満月（衝・平均距離）の明るさの、太陽に対する比 */
export const MOON_FULL_TO_SUN = 10 ** (-0.4 * 14.0);
/** 月の平均距離 [m]（Moon Fact Sheet の軌道長半径 0.3844 × 10^6 km） */
export const MOON_MEAN_DIST_M = 384.4e6;
/** 満ち欠けによる明るさ（満月を 1 とする）。alpha は位相角 [度] */
export const moonPhaseLaw = alpha => 10 ** (-0.4 * (0.026 * alpha + 4e-9 * alpha ** 4));

/**
 * 地球に届く月明かりの強さ（太陽の光を 1 とした比）と、位相角。
 * @param {Float64Array|number[]} p 物理の位置 [m]（3 つずつ並んだ配列）
 * @param {number} iEarth @param {number} iMoon @param {number} iSun 天体の番号
 * @param {Float64Array|number[]} [v] 速度 [m/s]（月食の影の光行時間補正用）
 * @returns {{ratio:number, alpha:number, red:number}} alpha は位相角 [度]（満月で 0、新月で 180）、red は光のうち本影の赤い光の割合
 */
export function moonlightRatio(p, iEarth, iMoon, iSun, v) {
  const e3 = iEarth * 3, m3 = iMoon * 3, s3 = iSun * 3;
  const mx = p[m3] - p[e3], my = p[m3 + 1] - p[e3 + 1], mz = p[m3 + 2] - p[e3 + 2];   // 地球 → 月
  const sx = p[s3] - p[m3], sy = p[s3 + 1] - p[m3 + 1], sz = p[s3 + 2] - p[m3 + 2];   // 月 → 太陽
  const dm = Math.hypot(mx, my, mz), ds = Math.hypot(sx, sy, sz);
  if (!(dm > 0 && ds > 0)) return { ratio: 0, alpha: 180, red: 0 };
  const alpha = Math.acos(Math.max(-1, Math.min(1, -(sx * mx + sy * my + sz * mz) / (ds * dm)))) * 180 / Math.PI;
  const ratio = MOON_FULL_TO_SUN * moonPhaseLaw(alpha) * (MOON_MEAN_DIST_M / dm) ** 2;
  // ふだんは影の計算を省く。探索と同じく満月の近くだけ調べる。
  if (alpha > 2.5) return { ratio, alpha, red: 0 };
  const direct = directFraction(lunarShadow(p, v, iEarth, iMoon, iSun));
  const red = (1 - direct) * TOTAL_LIGHT;
  return { ratio: ratio * (direct + red), alpha, red: red / (direct + red) };
}
