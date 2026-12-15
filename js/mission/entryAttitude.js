// アルテミス II の、サービスモジュールを切り離した後（再突入・パラシュート・着水）の機体の向き。
// THREE・DOM に依存しない（tests/mission.test.mjs が、時刻ごとの向きの変わる速さを測る）。ベクトルは長さ 3 の配列で、
// 座標系はどれでもよい（入力と出力が同じ系）。使う側は js/mission/view.js の compute。出典と推定の線引きは docs/mission.md の「機体の表示」。
import { earthPole } from '../sim/orientation.js';

const DEG = Math.PI / 180;
/**
 * 再突入の迎角（機体の軸と、大気に対する速度の逆向きのなす角）[rad]。迎角は頂部から測り、180° で耐熱シールドの中心に風が当たる。
 * NASA の技術報告 AIAA 2008-0356（https://ntrs.nasa.gov/citations/20080008345 ）の図で、このアプリの揚抗比 0.27 にあたる
 * 迎角 約 162°、AIAA 2011-3506（https://ntrs.nasa.gov/citations/20110013644 ）の釣り合いの迎角 161〜164° から、180° − 162° = 18°
 */
export const ENTRY_TRIM = 18 * DEG;
/**
 * 主パラシュートの下で機体が吊られる傾き [rad]。吊りひもの取り付け点が軸からずれているので、まっすぐには下がらない。
 * 28° は 2009 年の CPAS の報告（https://ntrs.nasa.gov/citations/20090015952 ）の設計の値で、今の機体の値は確かめていない
 */
export const HANG = 28 * DEG;
/**
 * 主パラシュートの下の振り子の揺れ: 振幅 [rad] と周期 [s]。周期は AAS 16-115（https://ntrs.nasa.gov/citations/20160001044 ）の
 * 約 0.4 rad/s から。3 つの傘が揺れを抑えるので、振幅は小さく置いた（推定）
 */
export const SWING = 2 * DEG, SWING_T = 16;
const OMEGA_EARTH = 7.2921159e-5;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const comb = (a, ka, b, kb) => [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
const len = a => Math.hypot(a[0], a[1], a[2]);
const unit = a => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const reject = (a, n) => comb(a, 1, n, -dot(a, n));     // a から n の成分を除く（n は単位）
const smoothstep = (a, b, x) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };

/**
 * パラシュートの下の、水平な進む向きの方位（その場の東・北の成分の組 {e, n}、長さ 1）。減速用パラシュートを開いた時の、
 * 大気に対する速度の水平な向き。真下へ降りるにつれ水平の速さが 0 に近づいて向きが揺れるので、この方位に固定して使う
 */
export function recoveryAzimuth(mission) {
  const tH = mission.log.splash?.drogueT;
  if (!Number.isFinite(tH)) return { e: 0, n: 1 };
  const s = new Float64Array(6);
  mission.stateAt(tH, s);
  const p = earthPole(tH, [0, 0, 0]);
  const r = [s[0], s[1], s[2]];
  const va = comb([s[3], s[4], s[5]], 1, cross(p, r), -OMEGA_EARTH);
  const up = unit(r), east = unit(cross(p, up)), north = cross(up, east);
  const e = dot(va, east), n = dot(va, north), h = Math.hypot(e, n);
  return h > 1e-6 ? { e: e / h, n: n / h } : { e: 0, n: 1 };
}

/** 時刻 t のバンク角 [rad]。誘導の前は最初の値、誘導の後（秒速 600 m より遅い）は最後の値のまま */
const bankEnds = new WeakMap();
export function bankAt(mission, t) {
  const b = mission.entryBankAt(t);
  if (b !== null) return b;
  const sp = mission.log.splash;
  if (!sp) return 0;
  let ends = bankEnds.get(sp);
  if (!ends) {
    const list = (sp.bank ?? []).filter(e => Number.isFinite(e[1]));
    ends = list.length ? { t0: list[0][0], b0: list[0][1], b1: list[list.length - 1][1] } : { t0: Infinity, b0: 0, b1: 0 };
    bankEnds.set(sp, ends);
  }
  return t < ends.t0 ? ends.b0 : ends.b1;
}

/**
 * 機体の向きの目標。
 *   パラシュートの前: 耐熱シールド（底）を大気に対する進行方向へ向け、揚力の向きに ENTRY_TRIM だけ傾ける（迎角）。揚力の向きは、
 *     速度のまわりにバンク角だけ回す（0 = 真上、正 = 進行方向の右）
 *   減速用パラシュートの間: 頂部から引かれて、機体の軸が大気に対する速度に沿う（頂部が吊りひもの側）
 *   主パラシュートの間: 束は速度の逆（ほぼ真上）にあり、機体は HANG だけ傾いて吊られ（開くにつれて傾く）、SWING_T の周期で小さく揺れる。
 *     頂部を進む向きの後ろへ倒す（耐熱シールドの縁が進む側へ出る。どちらへ倒すかは推定）
 *   着水の後: まっすぐ立って浮く（揺れは外装の側）
 * 機首のまわりの向き（z。窓の側）は、どの間も「揚力の向き」から決め、つなぎ目で回らないようにする。
 * 速度に直交する上は、真下へ降りるほど決まらなくなる（向きが揺れて、機体が軸のまわりに回って見えた）。真下の極限では
 * 水平な進む向きになるので、そこへ寄せる（heading: 水平な進む向き、単位ベクトル）。
 * @param {{t:number, vAir:number[], up:number[], heading:number[], bank:number, drogueT:number, mainT:number, mainOpen:number, wet:boolean}} o
 * @returns {{nose:number[], z:number[], chute:number[]|null}} nose: 機首（頂部）、z: 窓の側（nose に直交とは限らない）、chute: 束の向き
 */
export function entryAttitude(o) {
  const { t, up, bank, wet } = o;
  const drogue = wet || t >= o.drogueT, mains = !wet && t >= o.mainT;
  let v = wet || len(o.vAir) < 1e-6 ? comb(up, -1, up, 0) : unit(o.vAir);
  let hv = reject(o.heading, v);
  let lu = reject(up, v);
  const L = len(lu), wUp = smoothstep(0.05, 0.3, L);
  if (len(hv) < 1e-9) hv = L > 0 ? lu : [1, 0, 0];
  hv = unit(hv);
  const mix = comb(L > 1e-9 ? comb(lu, 1 / L, lu, 0) : [0, 0, 0], wUp, hv, 1 - wUp);
  // 水平に進む向きが固定の方位と逆の時（別の再突入の解で起こりうる）、2 つが打ち消し合って向きが決まらなくなる。その時は固定の方位を使う
  lu = len(mix) > 0.2 ? unit(mix) : hv;
  const right = cross(v, lu);
  const lift = comb(lu, Math.cos(bank), right, Math.sin(bank));
  if (!drogue) {
    const ca = Math.cos(ENTRY_TRIM), sa = Math.sin(ENTRY_TRIM);
    return { nose: unit(comb(v, -ca, lift, sa)), z: comb(lift, ca, v, sa), chute: null };
  }
  const chute = comb(v, -1, v, 0);
  let nose = chute;
  if (mains) {
    const s = t - o.mainT, open = Math.min(1, s / o.mainOpen);
    const hang = open * (HANG + SWING * Math.sin(2 * Math.PI * s / SWING_T));
    const back = unit(reject(hv, chute)).map(x => -x);
    nose = comb(chute, Math.cos(hang), back, Math.sin(hang));
  }
  return { nose, z: lift, chute: wet ? null : chute };
}
