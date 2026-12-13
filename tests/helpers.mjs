// テストの共通の道具
import { NBody, PHYS_DT } from '../js/sim/nbody.js';
import { ALL_BODIES, COMETS, N_VISIBLE, EARTH, MOON } from '../js/sim/bodies.js';
import { unixMsToSim, simToUnixMs } from '../js/sim/constants.js';
import { earthMatrix, directionToLatLon } from '../js/sim/orientation.js';
import { solarEclipseInfo } from '../js/sim/events.js';

/** 元期の系を作る（彗星つき / なし） */
export function newSystem({ comets = false } = {}) {
  const sys = new NBody(ALL_BODIES, comets ? COMETS : []);
  sys.particleSources = N_VISIBLE;   // アプリと同じ設定（彗星の重力源は太陽・惑星・月）
  return sys;
}

/** ISO 8601 の UTC の日時 → シミュレーション秒 */
export function utc(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error(`日時を読めない: ${iso}`);
  return unixMsToSim(ms);
}

/** シミュレーション秒 → UTC の ISO 文字列（秒まで） */
export function iso(t) {
  return new Date(simToUnixMs(t)).toISOString().slice(0, 19) + 'Z';
}

/** 指定の日時まで進めた系を返す */
export function systemAt(isoUtc, opts) {
  const sys = newSystem(opts);
  sys.advanceTo(utc(isoUtc), PHYS_DT);
  return sys;
}

/** 一様に進む時刻（TT ≒ TDB）で書いた ISO 8601 の日時 → シミュレーション秒（日食・月食の一覧の「TD」を読む時に使う） */
export function tt(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error(`日時を読めない: ${iso}`);
  return (ms - Date.UTC(2000, 0, 1)) / 1000;
}

/**
 * いまの瞬間に、月の影の軸がいちばん近くを通る地点（緯度・経度 [度]）と、そこでの日食の様子。
 * アプリの判定（solarEclipseInfo）で太陽と月の離角が最小になる地点を、月の真下から始めて、刻みを細かくしながら探す。
 */
export function shadowPoint(sys) {
  const m = earthMatrix(sys.t, new Float64Array(9));
  let { lat, lon } = directionToLatLon(m, sys.rel(MOON, EARTH, [0, 0, 0]));
  let best = solarEclipseInfo(sys, lat, lon);
  for (const step of [2, 0.5, 0.1, 0.02]) {
    for (let moved = true, guard = 0; moved && guard < 200; guard++) {
      moved = false;
      for (const [dLat, dLon] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const la = Math.max(-89.9, Math.min(89.9, lat + dLat)), lo = lon + dLon;
        const e = solarEclipseInfo(sys, la, lo);
        if (e.sep < best.sep) { best = e; lat = la; lon = lo; moved = true; }
      }
    }
  }
  return { lat, lon: ((lon + 540) % 360) - 180, info: best };
}

/** 2 つの時刻の差 [分] */
export function minutesBetween(t, isoUtc) {
  return (t - utc(isoUtc)) / 60;
}
