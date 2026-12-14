// 物理定数と時刻の換算。THREE・DOM に依存しない（Node のテストからも読む）。

export const C_LIGHT = 2.99792458e8;   // 光速 [m/s]
export const AU = 1.495978707e11;       // 天文単位 [m]
export const DAY = 86400;               // 1 日 [s]
export const YEAR = 365.25 * DAY;       // 1 ユリウス年 [s]
export const DEG = Math.PI / 180;
export const ARCSEC = Math.PI / 648000;

// 元期: 2000-01-01 00:00:00 TDB（JD 2451544.5）。シミュレーション時刻 t は、ここからの TDB 秒。
export const EPOCH_JD = 2451544.5;
const EPOCH_AS_UTC_MS = Date.UTC(2000, 0, 1, 0, 0, 0);

// ---------------------------------------------------------------------------
// 一様に進む時刻（TDB ≒ TT）と、地球の自転で決まる時刻（世界時）の差
// ---------------------------------------------------------------------------
// 画面の時計と地球の自転は、世界時（1972 年〜うるう秒の表の期限は UTC）で動く。地球の自転は、潮汐の摩擦で少しずつ遅くなって
// いるので、一様に進む時刻との差（ΔT = TT − UT）は、時代によって違う（西暦 1000 年で 約 26 分、いまは 約 69 秒）。
// うるう秒の前後 12 時間だけは、自転の側で 1 秒をならすので、時計と自転の時刻が少し違う（simToUt）。
// 差は、時代ごとに次のもので決める（どれも、計算では出せない、測られた事実と予測）:
//
//  - 1972 年〜表の期限: うるう秒の表（TT − UTC = 32.184 + (TAI − UTC)）。画面の時計は UTC そのものになる。
//    出典: IERS の Leap_Second.dat（https://hpiers.obspm.fr/iers/bul/bulc/Leap_Second.dat、2026-12-14 に取得。
//    Bulletin C 72 まで。2027-06-28 まで有効）。
//  - 1972 年より前: Espenak & Meeus の多項式（NASA "Polynomial Expressions for Delta T"、
//    https://eclipse.gsfc.nasa.gov/SEcat5/deltatpoly.html、2026-12-14 に取得）。古い日食・月食の記録
//    （Morrison & Stephenson 2004）と望遠鏡の時代の観測に合わせた式で、画面の時計は世界時（UT）になる。
//  - 表の期限より先: 最後の値（69.184 秒）に、同じ多項式の予測の増え方を足す。未来の自転は予測できないので、目安
//    （同じページによると、2005 年より先の式は、過去の増え方をそのまま延ばしたもの。実際の ΔT は 2017 年ごろから
//    ほとんど増えていない）。

// うるう秒の表: [その値になった日（UTC）, TAI − UTC [s]]
const LEAP_SECONDS = [
  [1972, 1, 10], [1972, 7, 11], [1973, 1, 12], [1974, 1, 13], [1975, 1, 14], [1976, 1, 15], [1977, 1, 16],
  [1978, 1, 17], [1979, 1, 18], [1980, 1, 19], [1981, 7, 20], [1982, 7, 21], [1983, 7, 22], [1985, 7, 23],
  [1988, 1, 24], [1990, 1, 25], [1991, 1, 26], [1992, 7, 27], [1993, 7, 28], [1994, 7, 29], [1996, 1, 30],
  [1997, 7, 31], [1999, 1, 32], [2006, 1, 33], [2009, 1, 34], [2012, 7, 35], [2015, 7, 36], [2017, 1, 37],
].map(([y, m, s]) => [Date.UTC(y, m - 1, 1), 32.184 + s]);
const LEAP_START_MS = LEAP_SECONDS[0][0];
/** 表の最後の TT − UTC [s]（いまの値。32.184 + うるう秒 37 = 69.184。2017 年から） */
const TDB_MINUS_UTC = LEAP_SECONDS[LEAP_SECONDS.length - 1][1];
/** うるう秒の表の期限（これより先は予測） */
const LEAP_END_MS = Date.UTC(2027, 5, 28);

const poly = (t, c) => { let s = 0; for (let k = c.length - 1; k >= 0; k--) s = s * t + c[k]; return s; };
/**
 * ΔT = TT − UT [s] の近似式（Espenak & Meeus。出典は上）。y は小数つきの西暦年（天文学の数え方。紀元前 1 年 = 0）。
 * 式が作られた範囲は −1999〜+3000 年。1955 年より前と 2005 年より後には、月の公転の遅れの値の違いの補正
 * （同じページの c = −0.000012932 (y − 1955)²）を足す。
 */
export function deltaT(y) {
  let d;
  if (y < -500 || y >= 2150) { const u = (y - 1820) / 100; d = -20 + 32 * u * u; }
  else if (y < 500) d = poly(y / 100, [10583.6, -1014.41, 33.78311, -5.952053, -0.1798452, 0.022174192, 0.0090316521]);
  else if (y < 1600) d = poly((y - 1000) / 100, [1574.2, -556.01, 71.23472, 0.319781, -0.8503463, -0.005050998, 0.0083572073]);
  else if (y < 1700) d = poly(y - 1600, [120, -0.9808, -0.01532, 1 / 7129]);
  else if (y < 1800) d = poly(y - 1700, [8.83, 0.1603, -0.0059285, 0.00013336, -1 / 1174000]);
  else if (y < 1860) d = poly(y - 1800, [13.72, -0.332447, 0.0068612, 0.0041116, -0.00037436, 0.0000121272, -0.0000001699, 0.000000000875]);
  else if (y < 1900) d = poly(y - 1860, [7.62, 0.5737, -0.251754, 0.01680668, -0.0004473624, 1 / 233174]);
  else if (y < 1920) d = poly(y - 1900, [-2.79, 1.494119, -0.0598939, 0.0061966, -0.000197]);
  else if (y < 1941) d = poly(y - 1920, [21.20, 0.84493, -0.076100, 0.0020936]);
  else if (y < 1961) d = poly(y - 1950, [29.07, 0.407, -1 / 233, 1 / 2547]);
  else if (y < 1986) d = poly(y - 1975, [45.45, 1.067, -1 / 260, -1 / 718]);
  else if (y < 2005) d = poly(y - 2000, [63.86, 0.3345, -0.060374, 0.0017275, 0.000651814, 0.00002373599]);
  else if (y < 2050) d = poly(y - 2000, [62.92, 0.32217, 0.005589]);
  else { const u = (y - 1820) / 100; d = -20 + 32 * u * u - 0.5628 * (2150 - y); }
  if (y < 1955 || y > 2005) d -= 0.000012932 * (y - 1955) * (y - 1955);
  return d;
}
const yearOf = ms => 2000 + (ms - EPOCH_AS_UTC_MS) / (YEAR * 1000);
const DELTA_T_AT_END = deltaT(yearOf(LEAP_END_MS));

/** 世界時の時刻（Unix 時刻 [ms]）での、TT − UT [s] */
export function ttMinusUt(ms) {
  if (ms >= LEAP_END_MS) return TDB_MINUS_UTC + deltaT(yearOf(ms)) - DELTA_T_AT_END;
  if (ms < LEAP_START_MS) return deltaT(yearOf(ms));
  for (let i = LEAP_SECONDS.length - 1; i > 0; i--) if (ms >= LEAP_SECONDS[i][0]) return LEAP_SECONDS[i][1];
  return LEAP_SECONDS[0][1];
}

/** シミュレーション秒 → Unix 時刻 [ms]（世界時。1972 年〜うるう秒の表の期限は UTC、その先は予測による目安） */
export function simToUnixMs(t) {
  const base = EPOCH_AS_UTC_MS + t * 1000;
  // うるう秒の表の区間: 新しい区間から順に、その区間の差で直した時刻が区間に入るものを採る
  // （うるう秒そのものの 1 秒間は、次の区間の最初の 1 秒に重なる）
  const last = LEAP_SECONDS.length - 1;
  let ms = base - LEAP_SECONDS[last][1] * 1000;
  if (ms >= LEAP_SECONDS[last][0]) {
    if (ms < LEAP_END_MS) return ms;
  } else {
    for (let i = last - 1; i >= 0; i--) {
      ms = base - LEAP_SECONDS[i][1] * 1000;
      if (ms >= LEAP_SECONDS[i][0]) return ms;
    }
  }
  // 式の区間（1972 年より前と、表の期限より先）: 差はゆっくり変わるので、数回の繰り返しで決まる
  for (let k = 0; k < 4; k++) ms = base - ttMinusUt(ms) * 1000;
  return ms;
}
/** Unix 時刻 [ms]（世界時。1972 年〜うるう秒の表の期限は UTC、その先は予測による目安）→ シミュレーション秒 */
export function unixMsToSim(ms) {
  return (ms - EPOCH_AS_UTC_MS) / 1000 + ttMinusUt(ms);
}
// うるう秒をならす幅の半分 [s]（前後 12 時間ずつ、合わせて 1 日）
const LEAP_SMEAR_HALF = DAY / 2;
// [うるう秒の 1 秒間の真ん中（シミュレーション秒）, その前の TT − UTC [s]]
const LEAP_SMEARS = LEAP_SECONDS.slice(1).map(([ms], i) => [unixMsToSim(ms) - 0.5, LEAP_SECONDS[i][1]]);
/**
 * シミュレーション秒 → 2000-01-01 00:00 UT からの世界時の秒（地球の自転の角度に使う）。
 * 画面の時計（simToUnixMs）は、うるう秒の 1 秒間が次の 1 秒に重なって戻る。本物の自転は戻らないので、
 * こちらはその 1 秒を前後 12 時間に分けて、途切れなく進める（その間の UTC との差は最大で約 0.5 秒）。
 */
export function simToUt(t) {
  for (const [mid, before] of LEAP_SMEARS) {
    const d = t - mid;
    if (Math.abs(d) < LEAP_SMEAR_HALF) return t - before - (d / (2 * LEAP_SMEAR_HALF) + 0.5);
  }
  return (simToUnixMs(t) - EPOCH_AS_UTC_MS) / 1000;
}
/** シミュレーション秒 → J2000.0（JD 2451545.0 TDB）からの日数 */
export function simToJ2000Days(t) {
  return t / DAY - 0.5;
}

// 黄道傾斜角。HORIZONS の「黄道 J2000」座標系は IAU76 の 84381.448″ で定義されている。
// 初期値がこの系なので、赤道座標（ICRF）との変換にはこの値を使う。
export const OBLIQUITY_J2000 = 84381.448 * ARCSEC;

// 表示上の日本標準時（UTC+9）
export const JST_OFFSET_MS = 9 * 3600 * 1000;
