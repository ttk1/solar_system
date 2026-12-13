// 国際宇宙ステーション（ISS）の軌道。THREE・DOM に依存しない（Node のテストからも読む）。
//
// 考え方（アルテミス II と同じ「実データを起点に、あとは計算でつなぐ」）:
//   - ISS は高度 約 400 km を飛び、薄い大気の抵抗で少しずつ下がり、年に何度かの噴射で持ち上げる。抵抗は太陽活動で
//     変わり、噴射は運用の判断なので、惑星のように「初期値 1 つから何年も先まで」は計算できない。
//   - そこで、NASA/JPL HORIZONS に登録された ISS の軌道（ID -125544。公表されている軌道要素 TLE に基づく）から、
//     一定の間隔の状態ベクトル（アンカー）を持つ（js/mission/issData.js。作り方は tools/make_iss.mjs）。
//   - アンカーの間は、地球の重力（中心力＋扁平の J2・J3・J4）で自分で積分する。その時、区間の終わりのアンカーに
//     届くように、2 つの量を解く: 出発の速さの補正（進む向き）と、区間の中で一定の、進む向きの加速度（大気の抵抗と
//     噴射をならしたもの）。条件は、終わりのアンカーでの「軌道の上の位置（位相）」と「軌道の大きさ（エネルギー）」。
//   - 残った小さなずれ（軌道面の向きなど。数百 m〜数 km）は、区間の中で少しずつ寄せる（アンカーで位置が飛ばないように）。
//   - データの無い日時（HORIZONS の期間の外）は、いちばん近いアンカーの軌道を、J2 による軌道面の回転だけを入れた
//     円軌道として延ばす。高度・傾き・周期はそれらしいが、軌道の上のどこにいるかは目安でしかない（approx = true）。
//
// 座標は「地球中心・黄道 J2000」[m, m/s]。時刻はシミュレーション秒（元期 2000-01-01 00:00 TDB からの秒）。
// 出典・精度（測った数字）・限界は docs/iss.md。

import { DAY, DEG, EPOCH_JD } from '../sim/constants.js';
import { EARTH, BODIES } from '../sim/bodies.js';
import { earthMatrix, earthPole, mulMTV } from '../sim/orientation.js';
import { ISS_ANCHORS } from './issData.js';

const MU = BODIES[EARTH].gm;
const R_EQ = 6378136.6;                   // 地球の赤道半径 [m]（重力場の基準）
// 帯状調和係数（地球の扁平と、南北の非対称）。EGM96 の値（正規化していない形）
const J2 = 1.0826254e-3, J3 = -2.5327e-6, J4 = -1.6196e-6;
/** 高度の基準にする半径 [m]（平均半径。アルテミス II と同じ） */
export const R_EARTH = 6371000;
// 測地（楕円体）の緯度・高度のための定数（WGS84）
const WGS_A = 6378137, WGS_F = 1 / 298.257223563, WGS_E2 = WGS_F * (2 - WGS_F);

const H_STEP = 30;                        // 積分の刻み [s]（周期 約 5,560 秒に対して十分細かい）
const REC_EVERY = 2;                      // 記録は 2 歩ごと（60 秒。間は 3 次のエルミート補間）

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b, o) => { const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0]; o[0] = x; o[1] = y; o[2] = z; return o; };

/**
 * 加速度（地球の中心力＋ J2・J3・J4 ＋進む向きの一定の加速度 f）。
 * y = 位置 3・速度 3、pole = 地球の北極の向き（単位ベクトル）、out = 加速度 3
 */
function accel(y, pole, f, out) {
  const x = y[0], yy = y[1], zc = y[2];
  const r2 = x * x + yy * yy + zc * zc, r = Math.sqrt(r2);
  const z = x * pole[0] + yy * pole[1] + zc * pole[2];      // 赤道面からの高さ
  const s2 = z * z / r2;
  const m3 = MU / (r2 * r);
  const q2 = R_EQ * R_EQ / r2, q3 = q2 * R_EQ / r, q4 = q2 * q2;
  // 位置ベクトルに掛かる係数と、北極の向きに掛かる係数
  let kr = -m3, kp = 0;
  // J2
  kr += -1.5 * J2 * m3 * q2 * (1 - 5 * s2);
  kp += -3 * J2 * m3 * q2 * z;
  // J3
  kr += -2.5 * J3 * m3 * q3 * (3 * z / r - 7 * z * s2 / r);
  kp += -2.5 * J3 * m3 * q3 * (3 * s2 - 0.6) * r;
  // J4
  kr += 1.875 * J4 * m3 * q4 * (1 - 14 * s2 + 21 * s2 * s2);
  kp += 1.875 * J4 * m3 * q4 * z * (4 - 28 / 3 * s2);
  out[0] = kr * x + kp * pole[0]; out[1] = kr * yy + kp * pole[1]; out[2] = kr * zc + kp * pole[2];
  if (f !== 0) {
    const v = Math.hypot(y[3], y[4], y[5]);
    out[0] += f * y[3] / v; out[1] += f * y[4] / v; out[2] += f * y[5] / v;
  }
  return out;
}

const _k1 = new Float64Array(6), _k2 = new Float64Array(6), _k3 = new Float64Array(6), _k4 = new Float64Array(6), _yt = new Float64Array(6), _a = [0, 0, 0];
function deriv(y, pole, f, out) {
  accel(y, pole, f, _a);
  out[0] = y[3]; out[1] = y[4]; out[2] = y[5]; out[3] = _a[0]; out[4] = _a[1]; out[5] = _a[2];
}
/** 4 次のルンゲ・クッタ法で 1 歩（y を書き換える） */
function rk4(y, h, pole, f) {
  deriv(y, pole, f, _k1);
  for (let i = 0; i < 6; i++) _yt[i] = y[i] + 0.5 * h * _k1[i];
  deriv(_yt, pole, f, _k2);
  for (let i = 0; i < 6; i++) _yt[i] = y[i] + 0.5 * h * _k2[i];
  deriv(_yt, pole, f, _k3);
  for (let i = 0; i < 6; i++) _yt[i] = y[i] + h * _k3[i];
  deriv(_yt, pole, f, _k4);
  for (let i = 0; i < 6; i++) y[i] += h / 6 * (_k1[i] + 2 * _k2[i] + 2 * _k3[i] + _k4[i]);
}
/**
 * y0 から span 秒ぶん積分する（span は負でもよい）。rec（Float64Array）を渡すと、REC_EVERY 歩ごとの状態を先頭から入れる。
 * 戻り値は最後の状態（新しい配列）
 */
function integrate(y0, span, pole, f, rec = null) {
  const n = Math.max(1, Math.round(Math.abs(span) / H_STEP)), h = span / n;
  const y = Float64Array.from(y0);
  if (rec) rec.set(y, 0);
  for (let k = 1; k <= n; k++) {
    rk4(y, h, pole, f);
    if (rec && k % REC_EVERY === 0) rec.set(y, (k / REC_EVERY) * 6);
  }
  return y;
}

/** 軌道のエネルギーから決まる長半径 [m]（その瞬間の値。J2 のせいで 1 周の中で ±10 km ほど揺れる） */
function semiMajor(y) {
  const r = Math.hypot(y[0], y[1], y[2]), v2 = y[3] * y[3] + y[4] * y[4] + y[5] * y[5];
  return 1 / (2 / r - v2 / MU);
}
/** 進行方向（T）・軌道面の法線（N）・外向き（R）の単位ベクトル */
function rtn(y, R, T, N) {
  const r = Math.hypot(y[0], y[1], y[2]);
  R[0] = y[0] / r; R[1] = y[1] / r; R[2] = y[2] / r;
  cross(y, [y[3], y[4], y[5]], N);
  const h = norm(N); N[0] /= h; N[1] /= h; N[2] /= h;
  cross(N, R, T);
}

/**
 * ISS の軌道（アンカーの列から、時刻 → 状態を引く）。
 * アンカーは、t0 [シミュレーション秒] から step 秒おきの状態ベクトル。data は 1 点あたり 6 個の数の並びで、
 * 位置は m、速度は mm/s（整数に丸めて持つ）。
 */
export class IssOrbit {
  /** @param {{t0:number, step:number, data:ArrayLike<number>}} anchors */
  constructor(anchors) {
    this.t0 = anchors.t0;
    this.step = anchors.step;
    this.data = anchors.data;
    this.n = Math.floor(anchors.data.length / 6);
    /** アンカーのある期間 [シミュレーション秒] */
    this.start = this.t0;
    this.end = this.t0 + (this.n - 1) * this.step;
    this._segs = new Map();          // 区間の番号 → 積分した記録（新しい順に数個だけ覚えておく）
    this._ends = [null, null];       // 期間の外へ延ばすための、両端の軌道の要素
    /** 区間を解いた時の記録（確認用）: 最後に作った区間の { dv, f, miss, iterations } */
    this.lastSolve = null;
  }

  /** k 番目のアンカーの状態（位置 m・速度 m/s）を out に入れる */
  anchor(k, out = new Float64Array(6)) {
    const d = this.data, o = k * 6;
    out[0] = d[o]; out[1] = d[o + 1]; out[2] = d[o + 2];
    out[3] = d[o + 3] * 1e-3; out[4] = d[o + 4] * 1e-3; out[5] = d[o + 5] * 1e-3;
    return out;
  }

  /** k 番目の区間（アンカー k → k+1）を積分して覚える */
  _segment(k) {
    let seg = this._segs.get(k);
    if (seg) { this._segs.delete(k); this._segs.set(k, seg); return seg; }
    const A = this.anchor(k), B = this.anchor(k + 1), T = this.step;
    const tA = this.t0 + k * T;
    const pole = earthPole(tA + T / 2, [0, 0, 0]);
    // 終わりのアンカーでの、進行方向・法線・外向き
    const Rb = [0, 0, 0], Tb = [0, 0, 0], Nb = [0, 0, 0];
    rtn(B, Rb, Tb, Nb);
    const rB = Math.hypot(B[0], B[1], B[2]), aB = semiMajor(B);
    const v0 = Math.hypot(A[3], A[4], A[5]);
    const start = dv => { const y = Float64Array.from(A), s = 1 + dv / v0; y[3] *= s; y[4] *= s; y[5] *= s; return y; };
    // 残差: 軌道の上の位置のずれ [m]（終わりのアンカーから見た、軌道面の中の角度 × 半径）と、長半径のずれ [m]
    const resid = y => {
      const along = Math.atan2(dot(y, Tb), dot(y, Rb)) * rB;
      return [along, semiMajor(y) - aB];
    };
    let dv = 0, f = 0, r = resid(integrate(start(dv), T, pole, f)), it = 0;
    for (; it < 8 && (Math.abs(r[0]) > 2 || Math.abs(r[1]) > 0.2); it++) {
      const ev = 1e-3, ef = 1e-8;
      const r1 = resid(integrate(start(dv + ev), T, pole, f)), r2 = resid(integrate(start(dv), T, pole, f + ef));
      const j00 = (r1[0] - r[0]) / ev, j10 = (r1[1] - r[1]) / ev, j01 = (r2[0] - r[0]) / ef, j11 = (r2[1] - r[1]) / ef;
      const det = j00 * j11 - j01 * j10;
      if (!(Math.abs(det) > 0)) break;
      let ddv = -(j11 * r[0] - j01 * r[1]) / det, df = -(-j10 * r[0] + j00 * r[1]) / det;
      // 1 回に動かす量に上限を付ける（遠くから始めた時に、線形の近似の外へ飛び出さないように）
      const lim = Math.max(Math.abs(ddv) / 3, Math.abs(df) / 3e-5, 1);
      ddv /= lim; df /= lim;
      // 残差が減る所まで、歩幅を半分ずつに詰める
      let best = null;
      for (let s = 1, tries = 0; tries < 5; s *= 0.5, tries++) {
        const rn = resid(integrate(start(dv + ddv * s), T, pole, f + df * s));
        if (Math.abs(rn[0]) + 5e3 * Math.abs(rn[1]) < Math.abs(r[0]) + 5e3 * Math.abs(r[1])) { best = [dv + ddv * s, f + df * s, rn]; break; }
      }
      if (!best) break;
      [dv, f, r] = best;
    }
    // 解いた条件で、区間を記録する
    const steps = Math.max(1, Math.round(T / H_STEP)), nRec = Math.floor(steps / REC_EVERY) + 1;
    const rec = new Float64Array(nRec * 6);
    const yEnd = integrate(start(dv), T, pole, f, rec);
    // 記録の最後の点が、区間の終わりと合うとは限らない（歩数が REC_EVERY で割り切れない時）ので、終わりを別に持つ
    const hRec = (T / steps) * REC_EVERY;
    // 終わりで残ったずれ（終わりのアンカーの R・T・N の成分 [m]）。区間の中で、時間に比例して寄せる
    const d = [B[0] - yEnd[0], B[1] - yEnd[1], B[2] - yEnd[2]];
    const miss = [dot(d, Rb), dot(d, Tb), dot(d, Nb)];
    seg = { tA, T, rec, nRec, hRec, yEnd, miss, dv, f };
    this.lastSolve = { k, dv, f, miss, iterations: it, residual: r };
    this._segs.set(k, seg);
    if (this._segs.size > 6) this._segs.delete(this._segs.keys().next().value);
    return seg;
  }

  /**
   * 時刻 t の状態（地心・黄道 J2000。位置 3 [m]・速度 3 [m/s]）を out に入れる。
   * 戻り値: アンカーのある期間の中なら true、外（延ばした目安の軌道）なら false
   */
  stateAt(t, out) {
    if (!(t >= this.start && t <= this.end) || this.n < 2) { this._approx(t, out); return false; }
    const k = Math.min(this.n - 2, Math.floor((t - this.t0) / this.step));
    const seg = this._segment(k), s = t - seg.tA;
    // 記録の点の間を、3 次のエルミート補間
    let i = Math.min(seg.nRec - 1, Math.floor(s / seg.hRec));
    const ta = i * seg.hRec;
    const a = seg.rec.subarray(i * 6, i * 6 + 6);
    let b, h;
    if (i + 1 < seg.nRec) { b = seg.rec.subarray(i * 6 + 6, i * 6 + 12); h = seg.hRec; }
    else { b = seg.yEnd; h = seg.T - ta; }
    if (h <= 1e-9) { for (let j = 0; j < 6; j++) out[j] = a[j]; }
    else {
      const x = Math.min(1, (s - ta) / h), x2 = x * x, x3 = x2 * x;
      const h00 = 2 * x3 - 3 * x2 + 1, h10 = (x3 - 2 * x2 + x) * h, h01 = -2 * x3 + 3 * x2, h11 = (x3 - x2) * h;
      const d00 = (6 * x2 - 6 * x) / h, d10 = 3 * x2 - 4 * x + 1, d11 = 3 * x2 - 2 * x;
      for (let j = 0; j < 3; j++) {
        out[j] = h00 * a[j] + h10 * a[3 + j] + h01 * b[j] + h11 * b[3 + j];
        out[3 + j] = d00 * (a[j] - b[j]) + d10 * a[3 + j] + d11 * b[3 + j];
      }
    }
    // 終わりのアンカーとのずれを、時間に比例して寄せる（その時刻の R・T・N の向きで）
    const w = s / seg.T, m = seg.miss;
    if (w > 0 && (m[0] !== 0 || m[1] !== 0 || m[2] !== 0)) {
      rtn(out, _R, _T, _N);
      for (let j = 0; j < 3; j++) out[j] += w * (m[0] * _R[j] + m[1] * _T[j] + m[2] * _N[j]);
    }
    return true;
  }

  /** 期間の外: いちばん近い端のアンカーの軌道を、J2 による回転だけを入れた円軌道として延ばす */
  _approx(t, out) {
    const late = t > this.end ? 1 : 0;
    let e = this._ends[late];
    if (!e) {
      const k = late ? this.n - 1 : 0, y = this.anchor(k), te = this.t0 + k * this.step;
      const pole = earthPole(te, [0, 0, 0]);
      // 1 周ぶん積分して、平均の半径を軌道の大きさにする（その瞬間の値は ±10 km ほど揺れる）
      const period = 2 * Math.PI * Math.sqrt(semiMajor(y) ** 3 / MU);
      const nRec = Math.floor(Math.round(period / H_STEP) / REC_EVERY) + 1, rec = new Float64Array(nRec * 6);
      integrate(y, period, pole, 0, rec);
      let a = 0;
      for (let i = 0; i < nRec; i++) a += Math.hypot(rec[i * 6], rec[i * 6 + 1], rec[i * 6 + 2]);
      a /= nRec;
      // 傾き・昇交点・緯度引数（その時の赤道と、黄道の x 軸を赤道面へ下ろした向きを基準に）
      const hv = cross(y, [y[3], y[4], y[5]], [0, 0, 0]), hn = norm(hv);
      const hh = [hv[0] / hn, hv[1] / hn, hv[2] / hn];
      const [ex, ey] = equatorBasis(pole);
      const node = cross(pole, hh, [0, 0, 0]), nn = norm(node);
      const nd = [node[0] / nn, node[1] / nn, node[2] / nn];
      const inc = Math.acos(Math.max(-1, Math.min(1, dot(hh, pole))));
      const raan = Math.atan2(dot(nd, ey), dot(nd, ex));
      const u0 = Math.atan2(dot(y, cross(hh, nd, [0, 0, 0])), dot(y, nd));
      const n0 = Math.sqrt(MU / (a * a * a)), k2 = J2 * (R_EQ / a) ** 2, ci = Math.cos(inc);
      e = this._ends[late] = {
        te, a, inc, raan, u0,
        raanRate: -1.5 * k2 * n0 * ci,                    // 軌道面の回転（1 日に 約 −5°）
        uRate: n0 * (1 + 1.5 * k2 * (4 * ci * ci - 1)),     // 軌道の上を進む速さ
      };
    }
    const dt = t - e.te;
    const pole = earthPole(t, _pole);
    const [ex, ey] = equatorBasis(pole);
    const O = e.raan + e.raanRate * dt, u = e.u0 + e.uRate * dt;
    const cO = Math.cos(O), sO = Math.sin(O), cu = Math.cos(u), su = Math.sin(u), ci = Math.cos(e.inc), si = Math.sin(e.inc);
    const v = e.a * e.uRate;
    for (let j = 0; j < 3; j++) {
      const p = cO * ex[j] + sO * ey[j];                              // 昇交点の向き
      const q = ci * (-sO * ex[j] + cO * ey[j]) + si * pole[j];        // 軌道面の中で、昇交点から 90° 進んだ向き
      out[j] = e.a * (cu * p + su * q);
      out[3 + j] = v * (-su * p + cu * q);
    }
  }
}
const _R = [0, 0, 0], _T = [0, 0, 0], _N = [0, 0, 0], _pole = [0, 0, 0];
/** 赤道面の中の、直交する 2 つの単位ベクトル（1 つめは、黄道の x 軸（春分点の向き）を赤道面へ下ろした向き） */
function equatorBasis(pole) {
  const ex = [1 - pole[0] * pole[0], -pole[0] * pole[1], -pole[0] * pole[2]], n = norm(ex);
  ex[0] /= n; ex[1] /= n; ex[2] /= n;
  return [ex, cross(pole, ex, [0, 0, 0])];
}

// ---------------------------------------------------------------------------
// 同梱したデータの軌道と、その期間
// ---------------------------------------------------------------------------
const jdToSim = jd => (jd - EPOCH_JD) * DAY;
/** 同梱したアンカーから作った軌道（ふつうはこれを使う） */
export const iss = new IssOrbit({ t0: jdToSim(ISS_ANCHORS.jd0), step: ISS_ANCHORS.stepDays * DAY, data: ISS_ANCHORS.data });
/**
 * データのある期間 [シミュレーション秒]。start〜end はアンカーのある範囲。predictedFrom より後は、HORIZONS が
 * データを作った日（ISS_ANCHORS.revised）より先の予報で、数日を超えると精度が低い（docs/iss.md）
 */
export const ISS_RANGE = { start: iss.start, end: iss.end, predictedFrom: jdToSim(ISS_ANCHORS.revisedJd) };

/**
 * 時刻 t の ISS の状態（地心・黄道 J2000。位置 [m]・速度 [m/s]）を out（長さ 6）に入れる。
 * 戻り値: データのある期間の中なら true。外なら false（軌道の形はそれらしいが、位置は目安）
 */
export function issStateAt(t, out) {
  return iss.stateAt(t, out);
}

/** 地心の位置（黄道 J2000）→ 直下点の測地緯度・経度 [度] と、楕円体からの高度 [m] */
export function geodetic(t, y) {
  const b = mulMTV(earthMatrix(t, _M), y, [0, 0, 0]);       // 地球に固定した座標へ
  const p = Math.hypot(b[0], b[1]);
  let lat = Math.atan2(b[2], p * (1 - WGS_E2)), N = WGS_A, alt = 0;
  for (let i = 0; i < 5; i++) {
    const s = Math.sin(lat);
    N = WGS_A / Math.sqrt(1 - WGS_E2 * s * s);
    alt = p / Math.cos(lat) - N;
    lat = Math.atan2(b[2], p * (1 - WGS_E2 * N / (N + alt)));
  }
  return { lat: lat / DEG, lon: Math.atan2(b[1], b[0]) / DEG, alt };
}
const _M = new Float64Array(9);

/**
 * 太陽の光がどれだけ当たっているか（1 = 日照、0 = 地球の影の中。境目の 60 km ほどはなめらかにつなぐ）。
 * y は地心の位置、sunDir は地球から太陽への単位ベクトル（どちらも黄道 J2000）
 */
export function sunlight(y, sunDir) {
  const s = dot(y, sunDir);
  if (s >= 0) return 1;
  const d = Math.hypot(y[0] - s * sunDir[0], y[1] - s * sunDir[1], y[2] - s * sunDir[2]);
  const x = Math.max(0, Math.min(1, (d - (R_EARTH - 30e3)) / 60e3));
  return x * x * (3 - 2 * x);
}

/**
 * 時刻 t の、画面に出す値。
 * @param {number} t シミュレーション秒
 * @param {number[]} [sunDir] 地球から太陽への単位ベクトル（黄道 J2000）。渡すと sunlit が入る
 * @returns {{inRange:boolean, predicted:boolean, lat:number, lon:number, altitude:number, speed:number, period:number,
 *            inclination:number, sunlit:(number|null), state:Float64Array}}
 *   inRange: データのある期間の中か。predicted: HORIZONS の予報の部分か。lat・lon: 直下点 [度]。altitude: 楕円体からの高度 [m]。
 *   speed: 慣性系での速さ [m/s]。period: その瞬間の軌道の周期 [s]。inclination: 赤道に対する傾き [度]。
 *   sunlit: 日照の度合い（0〜1）。state: 地心の位置・速度
 */
export function issInfo(t, sunDir = null) {
  const y = new Float64Array(6), inRange = iss.stateAt(t, y);
  const g = geodetic(t, y);
  const a = semiMajor(y), hv = cross(y, [y[3], y[4], y[5]], [0, 0, 0]);
  return {
    inRange, predicted: inRange && t > ISS_RANGE.predictedFrom,
    lat: g.lat, lon: g.lon, altitude: g.alt,
    speed: Math.hypot(y[3], y[4], y[5]),
    period: 2 * Math.PI * Math.sqrt(a * a * a / MU),
    inclination: Math.acos(dot(hv, earthPole(t, [0, 0, 0])) / norm(hv)) / DEG,
    sunlit: sunDir ? sunlight(y, sunDir) : null,
    state: y,
  };
}

/** HORIZONS の表の時刻（ユリウス日・TDB）→ シミュレーション秒 */
export { jdToSim };
