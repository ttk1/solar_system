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

// TDB（≒TT）と UTC の差 [s]。TT − UTC = 32.184 + うるう秒（2017 年から 37）。
// うるう秒の履歴と将来は追わず、今の値を定数で使う（2000 年当時は 64.184 で 5 秒の差。表示は分単位）。
// 遠い過去・未来では、地球の自転の遅れ（ΔT）で本物の UT とは時間単位でずれるが、このアプリの「時計」は
// 一様に進む時刻系（TT − 69.184 s）で、地球の自転もこれに対して一定の速さで回るものとして扱う。
export const TDB_MINUS_UTC = 69.184;

/** シミュレーション秒 → Unix 時刻 [ms]（UTC） */
export function simToUnixMs(t) {
  return EPOCH_AS_UTC_MS + (t - TDB_MINUS_UTC) * 1000;
}
/** Unix 時刻 [ms]（UTC）→ シミュレーション秒 */
export function unixMsToSim(ms) {
  return (ms - EPOCH_AS_UTC_MS) / 1000 + TDB_MINUS_UTC;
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
