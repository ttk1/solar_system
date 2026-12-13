// 月明かりの強さ（太陽の光に対する比）。THREE・DOM に依存しない。
//
// 満月の明るさは太陽の 約 40 万分の 1: 見かけの等級が、太陽 −26.74、満月（衝・平均距離）−12.74 で、差 14.00 等 = 10^5.6 倍
// （NASA NSSDCA の Sun Fact Sheet https://nssdc.gsfc.nasa.gov/planetary/factsheet/sunfact.html と
//   Moon Fact Sheet https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html）。
// 満ち欠けは、位相角 α [度] の等級の式 0.026|α| + 4×10⁻⁹ α⁴
// （Krisciunas & Schaefer 1991, "A Model of the Brightness of Moonlight", PASP 103, 1033. https://doi.org/10.1086/132921）。
// 半月（α = 90°）で満月の 約 9%、新月の近くでは実質 0。距離は 2 乗の逆数で効く。
//
// js/render/planets.js（宇宙から見た夜の地球）と、js/render/ground.js・sky.js（地表から見た夜の地面と空）が、
// どちらもこの関数を使う（見た目の持ち上げは、描画の側の js/render/sky.js の MOON_LIFT を掛ける）。
// 大気による減光（月が低い時に暗く・赤くなる）は、ここでは入れない（地表の側で、空と同じ減光の式で掛ける）。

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
 * @returns {{ratio:number, alpha:number}} alpha は位相角 [度]（満月で 0、新月で 180）
 */
export function moonlightRatio(p, iEarth, iMoon, iSun) {
  const e3 = iEarth * 3, m3 = iMoon * 3, s3 = iSun * 3;
  const mx = p[m3] - p[e3], my = p[m3 + 1] - p[e3 + 1], mz = p[m3 + 2] - p[e3 + 2];   // 地球 → 月
  const sx = p[s3] - p[m3], sy = p[s3 + 1] - p[m3 + 1], sz = p[s3 + 2] - p[m3 + 2];   // 月 → 太陽
  const dm = Math.hypot(mx, my, mz), ds = Math.hypot(sx, sy, sz);
  if (!(dm > 0 && ds > 0)) return { ratio: 0, alpha: 180 };
  const alpha = Math.acos(Math.max(-1, Math.min(1, -(sx * mx + sy * my + sz * mz) / (ds * dm)))) * 180 / Math.PI;
  return { ratio: MOON_FULL_TO_SUN * moonPhaseLaw(alpha) * (MOON_MEAN_DIST_M / dm) ** 2, alpha };
}
