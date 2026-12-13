// テストの共通の道具
import { NBody, PHYS_DT } from '../js/sim/nbody.js';
import { ALL_BODIES, COMETS, N_VISIBLE } from '../js/sim/bodies.js';
import { unixMsToSim, simToUnixMs } from '../js/sim/constants.js';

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

/** 2 つの時刻の差 [分] */
export function minutesBetween(t, isoUtc) {
  return (t - utc(isoUtc)) / 60;
}
