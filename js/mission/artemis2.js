// アルテミス II（2026 年 4 月、有人月周回）の軌道の再現。THREE・DOM に依存しない（Node のテストからも読む）。
//
// 考え方（惑星と同じ「実データを起点に、あとは計算で出す」）:
//   - 起点にする実データは、NASA/JPL HORIZONS に登録された Orion の実軌道（ID -1024。NASA/JSC の追跡データ）から取った
//     状態ベクトル 3 点（大きな噴射の直後・直前）と、月最接近・大気圏再突入の位置（軌道修正の狙い）だけ。
//   - その間は、このシミュレーターの地球・月・太陽の重力（＋地球の扁平 J2）で、宇宙船を自分で積分する。
//   - このシミュレーターの月は実際の位置から数十 km ずれているので、実物と同じ時刻に軌道修正の噴射を行い、
//     ΔV はその場で解いて決める（実際のミッションの軌道修正と同じ役目。大きさも同程度になる）。
//   - 打ち上げ〜高軌道（HORIZONS にデータの無い最初の 3 時間半）は、実データの軌道から逆算する:
//     高軌道の状態から、ICPS の遠地点上昇噴射・近地点上昇噴射を時間を遡って積分し、コア段の燃焼終了（MECO）で
//     あるべき状態を求める。上昇は、SLS の推力・質量・空気抵抗を入れた動力飛行で、その状態に届く操舵を解く。
//
// 座標は「地球中心・黄道 J2000」（シミュレーターの地球からの相対位置）。時刻はシミュレーション秒（TDB）。

import { DAY, DEG, unixMsToSim } from '../sim/constants.js';
import { EARTH, MOON, SUN, BODIES } from '../sim/bodies.js';
import { PHYS_DT } from '../sim/nbody.js';
import { earthMatrix, earthPole, surfaceDirection, mulMTV } from '../sim/orientation.js';

const MU_E = BODIES[EARTH].gm, MU_M = BODIES[MOON].gm, MU_S = BODIES[SUN].gm;
export const R_EARTH = 6371000;           // 高度の基準にする半径 [m]（平均半径）
const R_EQ = 6378136.6, J2 = 1.0826254e-3;
const R_MOON = BODIES[MOON].radiusKm * 1000;
const G0 = 9.80665;

/** TDB の暦の日時 → シミュレーション秒（HORIZONS の表の時刻は TDB） */
const tdb = (y, mo, d, h, mi, s = 0) => (Date.UTC(y, mo - 1, d, h, mi, s) - Date.UTC(2000, 0, 1)) / 1000;
/** UTC の日時 → シミュレーション秒 */
const utc = (y, mo, d, h, mi, s = 0) => unixMsToSim(Date.UTC(y, mo - 1, d, h, mi, s));
const km = v => v.map(x => x * 1000);

// ---------------------------------------------------------------------------
// 実データ（出典つき）
// ---------------------------------------------------------------------------
/** 打ち上げ: 2026-04-01 22:35:12 UTC、ケネディ宇宙センター 39B 発射台（HORIZONS -1024 のイベント表） */
export const T0 = utc(2026, 4, 1, 22, 35, 12);
export const PAD = { lat: 28.62722, lon: -80.62083 };
/** 着水: 2026-04-11 00:07:27 UTC、サンディエゴの南西沖 */
export const SPLASH = { t: utc(2026, 4, 11, 0, 7, 27), lat: 32.3, lon: -117.8 };

// HORIZONS（COMMAND='-1024', CENTER='500@399', 黄道 J2000, TDB）の状態ベクトル [m, m/s]
const ANCHOR = {
  // ICPS 分離（01:59:30 UTC）の直後。ここから前（打ち上げ側）は逆算、後ろは順に積分する
  heo: { t: tdb(2026, 4, 2, 2, 4), r: km([-2.502469682512387e4, -1.557900008669063e4, -1.393236348727775e3]), v: km([-1.715108401513215, -3.793982803619144, -3.299349146720876e-1]) },
  // 高軌道の途中（ICPS からの離脱噴射 03:25 UTC の後、Orion の近地点上昇噴射 11:30 UTC の前）
  heoMid: { t: tdb(2026, 4, 2, 7, 0), r: km([-2.983383028004553e4, -5.889142876699773e4, -5.132244771161866e3]), v: km([4.076343835129642e-1, -1.501705501712076, -1.286308578258863e-1]) },
  // Orion の近地点上昇噴射（11:30 UTC）の後、遠地点の近く。ここから月遷移噴射（TLI）まで積分する。
  // TLI の直前（近地点の近く）の状態を起点にすると、遡る時に誤差が大きく育つ（近地点では速度の 10 m/s の差が、
  // 半周前の位置の 1,000 km 以上の差になる）ので、遠地点の近くを起点にする
  preTli: { t: tdb(2026, 4, 2, 13, 0), r: km([-1.442438819839915e4, -7.459725731991994e4, -6.441840478269645e3]), v: km([9.276688528748357e-1, 6.845513875908748e-4, 5.206501594919518e-3]) },
  // TLI の直後
  postTli: { t: tdb(2026, 4, 3, 0, 0), r: km([-4.167610090861469e3, 6.427774643992089e3, 4.774057898683686e2]), v: km([-9.926859512834213, -1.868923074835082, -3.356176930872550e-1]) },
};
// 軌道修正の狙い（どちらも実軌道の位置）
const TARGET = {
  // 月最接近のころ（2026-04-06 23:00 TDB）の、月から見た位置。実際の最接近は 23:01 UTC・月面から 6,545 km
  flyby: { t: tdb(2026, 4, 6, 23, 0), relMoon: km([-1.318541833721678e5 + 1.293979940594494e5, -3.898310871275502e5 + 3.819219041342842e5, -3.648450544616333e4 + 3.634316759687522e4]) },
  // 大気圏再突入の直前（2026-04-10 23:54 TDB。高度 約 180 km）の、地球から見た位置
  entry: { t: tdb(2026, 4, 10, 23, 54), r: km([4.175394858353399e3, 5.044713196859548e3, -1.687166422538019e2]) },
};

// ミッションの主な出来事（時刻は実績。HORIZONS のイベント表と NASA の打ち上げ日ブログ）
const EV = {
  maxQ: T0 + 72, srbSep: T0 + 129, lasJettison: T0 + 193, meco: T0 + 482, coreSep: T0 + 494,
  prm: T0 + 2990,                       // ICPS 近地点上昇噴射（MET 0:49:50）
  arb: T0 + 6477,                       // ICPS 遠地点上昇噴射の開始（MET 1:47:57）
  icpsSep: T0 + 12258,                  // Orion と ICPS の分離（MET 3:24:18）
  uss: utc(2026, 4, 2, 3, 25),          // ICPS からの離脱噴射（近傍運用のあと）
  prb: utc(2026, 4, 2, 11, 30),         // Orion の近地点上昇噴射（主エンジン 43 秒）
  tliStart: utc(2026, 4, 2, 23, 49), tliEnd: utc(2026, 4, 2, 23, 54, 55),
  otc: utc(2026, 4, 6, 3, 3, 17),       // 行きの軌道修正（OTC-3）
  // 月の観測の時間帯（4/6 14:45〜21:20 EDT。この間、主な窓を月へ向けていた。出典は docs/mission.md の「機体の姿勢」）
  obsStart: utc(2026, 4, 6, 18, 45), obsEnd: utc(2026, 4, 7, 1, 20),
  rtc: utc(2026, 4, 8, 0, 3),           // 帰りの軌道修正（RTC-1）
  smSep: utc(2026, 4, 10, 23, 33),      // サービスモジュール分離
  entry: utc(2026, 4, 10, 23, 53),      // 大気圏再突入（高度 122 km）
};
export const EVENTS = EV;

// SLS Block 1 の諸元（NASA の公表値。上昇の動力飛行に使う）
const SLS = {
  liftoffMass: 2.61e6,
  srb: { propellant: 2 * 628000, burn: 126, ispVac: 269, vacOverSl: 16.0 / 14.6, inert: 2 * 100000 },
  core: { thrustVac: 4 * 2.279e6, thrustSl: 4 * 1.86e6, ispVac: 452.3 },
  lasMass: 7400,                        // 打ち上げ脱出システム＋フェアリング（T+3:13 に投棄）
  area: 77, cd: 0.55,                   // 正面の面積 [m²]（コア段＋ SRB 2 本）と抗力係数
};
// ICPS（RL10C-2 1 基）と Orion
const ICPS = { thrust: 110100, isp: 465.5 };
const ORION_MASS = 26520, ICPS_DRY = 3490;

// ---------------------------------------------------------------------------
// 小さな道具
// ---------------------------------------------------------------------------
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b, o) => { const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0]; o[0] = x; o[1] = y; o[2] = z; return o; };
const unit = (a, o = [0, 0, 0]) => { const n = norm(a) || 1; o[0] = a[0] / n; o[1] = a[1] / n; o[2] = a[2] / n; return o; };

/** 地心の位置・速度 → 近地点・遠地点の高度 [m] など */
export function orbitOf(r, v) {
  const rm = norm(r), v2 = dot(v, v), e_ = v2 / 2 - MU_E / rm, a = -MU_E / (2 * e_);
  const h = cross(r, v, [0, 0, 0]), h2 = dot(h, h);
  const e = Math.sqrt(Math.max(0, 1 + 2 * e_ * h2 / (MU_E * MU_E)));
  return { a, e, perigee: a * (1 - e) - R_EARTH, apogee: a * (1 + e) - R_EARTH, period: a > 0 ? 2 * Math.PI * Math.sqrt(a * a * a / MU_E) : Infinity, h };
}

/** 高度 [m] → 大気の密度 [kg/m³]（指数関数の当てはめ。上昇の抗力と再突入の減速に使う） */
// 標準大気（US Standard Atmosphere 1976）の 10 km ごとの密度 [kg/m³]。間は対数で補間する
const RHO_TABLE = [1.225, 0.4135, 0.08891, 0.01841, 0.003996, 0.001027, 3.097e-4, 8.283e-5, 1.846e-5, 3.416e-6, 5.604e-7, 9.708e-8, 2.222e-8, 8.152e-9, 3.831e-9, 2.076e-9];
export function airDensity(h) {
  if (h >= 150000) return 0;
  const x = Math.max(0, h) / 10000, i = Math.min(14, Math.floor(x)), f = x - i;
  return RHO_TABLE[i] * Math.pow(RHO_TABLE[i + 1] / RHO_TABLE[i], f);
}
export function airPressureRatio(h) {
  return h > 120000 ? 0 : Math.exp(-h / 7100);
}

// ---------------------------------------------------------------------------
// 地球・月・太陽の位置の表（ミッションの期間ぶんを、N 体の系を先へ進めて作る）
// ---------------------------------------------------------------------------
const EPH_STEP = 300;
export class Ephemeris {
  /** @param sys NBody（複製して使う。元の系は変えない） */
  constructor(sys, tStart, tEnd) {
    const s = sys.clone();
    s.advanceTo(tStart, PHYS_DT);
    const n = Math.ceil((tEnd - tStart) / EPH_STEP) + 2;
    this.t0 = tStart; this.n = n;
    this.moon = new Float64Array(n * 6);   // 地球から見た月の位置・速度
    this.sun = new Float64Array(n * 6);    // 地球から見た太陽の位置・速度
    const e = EARTH * 3, m = MOON * 3;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        this.moon[i * 6 + k] = s.p[m + k] - s.p[e + k]; this.moon[i * 6 + 3 + k] = s.v[m + k] - s.v[e + k];
        this.sun[i * 6 + k] = s.p[k] - s.p[e + k]; this.sun[i * 6 + 3 + k] = s.v[k] - s.v[e + k];
      }
      s.stepLight(EPH_STEP);   // 刻みが短いので、軽い方の積分で足りる
    }
  }
  /** 時刻 t の位置を 3 次エルミート補間で求める。arr は this.moon か this.sun */
  at(arr, t, out, withVel = false) {
    let x = (t - this.t0) / EPH_STEP;
    let i = Math.floor(x);
    if (i < 0) i = 0; else if (i > this.n - 2) i = this.n - 2;
    x -= i;
    const a = i * 6, b = a + 6, x2 = x * x, x3 = x2 * x;
    const h00 = 2 * x3 - 3 * x2 + 1, h10 = (x3 - 2 * x2 + x) * EPH_STEP, h01 = -2 * x3 + 3 * x2, h11 = (x3 - x2) * EPH_STEP;
    for (let k = 0; k < 3; k++) out[k] = h00 * arr[a + k] + h10 * arr[a + 3 + k] + h01 * arr[b + k] + h11 * arr[b + 3 + k];
    if (withVel) {
      const d00 = (6 * x2 - 6 * x) / EPH_STEP, d10 = 3 * x2 - 4 * x + 1, d01 = -d00, d11 = 3 * x2 - 2 * x;
      for (let k = 0; k < 3; k++) out[3 + k] = d00 * arr[a + k] + d10 * arr[a + 3 + k] + d01 * arr[b + k] + d11 * arr[b + 3 + k];
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// 宇宙船の運動（地心の座標で、RK4 で積分する）
// ---------------------------------------------------------------------------
const _pm = [0, 0, 0], _ps = [0, 0, 0], _pole = [0, 0, 0];

/** 重力の加速度（地球の中心力＋ J2 ＋月と太陽の潮汐）。r は地心の位置 [m] */
function gravity(eph, t, r, a) {
  const r2 = dot(r, r), rm = Math.sqrt(r2);
  let k = -MU_E / (r2 * rm);
  a[0] = k * r[0]; a[1] = k * r[1]; a[2] = k * r[2];
  // 地球の扁平（J2）。低い軌道の軌道面の回転（1 日に数度）に効く
  earthPole(t, _pole);
  const z = dot(r, _pole), kj = 1.5 * J2 * MU_E * R_EQ * R_EQ / (r2 * r2 * rm), f = 5 * z * z / r2 - 1;
  a[0] += kj * (f * r[0] - 2 * z * _pole[0]); a[1] += kj * (f * r[1] - 2 * z * _pole[1]); a[2] += kj * (f * r[2] - 2 * z * _pole[2]);
  // 月と太陽: 宇宙船が受ける引力から、地球の中心が受ける引力を引く（地心の座標は加速しているので）
  for (let b = 0; b < 2; b++) {
    const s = eph.at(b ? eph.sun : eph.moon, t, b ? _ps : _pm), mu = b ? MU_S : MU_M;
    const dx = s[0] - r[0], dy = s[1] - r[1], dz = s[2] - r[2];
    const d3 = Math.pow(dx * dx + dy * dy + dz * dz, 1.5), s3 = Math.pow(dot(s, s), 1.5);
    a[0] += mu * (dx / d3 - s[0] / s3); a[1] += mu * (dy / d3 - s[1] / s3); a[2] += mu * (dz / d3 - s[2] / s3);
  }
}

const _k = [0, 1, 2, 3].map(() => new Float64Array(6)), _y = new Float64Array(6), _a = [0, 0, 0], _ta = [0, 0, 0];
/**
 * 状態 y（位置 3・速度 3）を dt だけ進める（RK4）。extra(t, y, acc) があれば、重力に加える加速度（推力・抗力）を足す
 */
function rk4(eph, t, y, dt, extra) {
  const f = (tt, yy, out) => {
    gravity(eph, tt, yy, _a);
    if (extra) { _ta[0] = _ta[1] = _ta[2] = 0; extra(tt, yy, _ta); _a[0] += _ta[0]; _a[1] += _ta[1]; _a[2] += _ta[2]; }
    out[0] = yy[3]; out[1] = yy[4]; out[2] = yy[5]; out[3] = _a[0]; out[4] = _a[1]; out[5] = _a[2];
  };
  f(t, y, _k[0]);
  for (let i = 0; i < 6; i++) _y[i] = y[i] + 0.5 * dt * _k[0][i];
  f(t + 0.5 * dt, _y, _k[1]);
  for (let i = 0; i < 6; i++) _y[i] = y[i] + 0.5 * dt * _k[1][i];
  f(t + 0.5 * dt, _y, _k[2]);
  for (let i = 0; i < 6; i++) _y[i] = y[i] + dt * _k[2][i];
  f(t + dt, _y, _k[3]);
  for (let i = 0; i < 6; i++) y[i] += dt / 6 * (_k[0][i] + 2 * _k[1][i] + 2 * _k[2][i] + _k[3][i]);
}

/** その場所での刻み幅 [s]: 地球・月のまわりの運動の時間尺度の一定の割合 */
function stepSize(eph, t, y) {
  const r = norm(y);
  eph.at(eph.moon, t, _pm);
  const dm = Math.hypot(y[0] - _pm[0], y[1] - _pm[1], y[2] - _pm[2]);
  const tau = Math.min(Math.sqrt(r * r * r / MU_E), Math.sqrt(dm * dm * dm / MU_M));
  return Math.max(2, Math.min(240, 0.012 * tau));
}

/**
 * 時刻 t0 の状態 y0 から t1 まで積分する（t1 < t0 なら時間を遡る）。
 * @param {object} [o] extra: 追加の加速度、record: 経過を入れる配列（[t, x, y, z, vx, vy, vz] を push）、maxStep: 刻みの上限
 * @returns {Float64Array} t1 の状態
 */
export function propagate(eph, t0, y0, t1, o = {}) {
  const y = Float64Array.from(y0);
  const dir = Math.sign(t1 - t0);
  let t = t0;
  if (o.record && !o.noFirst) o.record.push([t, y[0], y[1], y[2], y[3], y[4], y[5]]);
  while (dir * (t1 - t) > 1e-9) {
    let dt = Math.min(o.maxStep ?? Infinity, stepSize(eph, t, y));
    if (dt > dir * (t1 - t)) dt = dir * (t1 - t);
    rk4(eph, t, y, dir * dt, o.extra);
    t += dir * dt;
    if (o.record) o.record.push([t, y[0], y[1], y[2], y[3], y[4], y[5]]);
  }
  return y;
}

// ---------------------------------------------------------------------------
// 上昇（動力飛行）: SLS の推力・質量・空気抵抗と、目標の状態に届く操舵
// ---------------------------------------------------------------------------
const _M = new Float64Array(9);
/** 発射台の地心の位置と、地球の自転による速度（時刻 t） */
export function padState(t, out = new Float64Array(6)) {
  return groundState(t, PAD.lat, PAD.lon, out);
}
/** 地表の地点（緯度・経度 [度]）の地心の位置と、地球の自転による速度（時刻 t） */
export function groundState(t, lat, lon, out = new Float64Array(6)) {
  earthMatrix(t, _M);
  const d = surfaceDirection(_M, lat, lon, [0, 0, 0]);
  const pole = earthPole(t, [0, 0, 0]);
  const w = 7.2921159e-5;
  for (let k = 0; k < 3; k++) out[k] = d[k] * R_EARTH;
  // v = ω × r
  out[3] = w * (pole[1] * out[2] - pole[2] * out[1]);
  out[4] = w * (pole[2] * out[0] - pole[0] * out[2]);
  out[5] = w * (pole[0] * out[1] - pole[1] * out[0]);
  return out;
}

/** 上昇中の機体の質量 [kg] と、真空での推力 [N]（T0 からの秒 s） */
function slsAt(s) {
  const { srb, core } = SLS;
  const coreDot = core.thrustVac / (core.ispVac * G0);
  let m = SLS.liftoffMass - coreDot * Math.min(s, 482);
  // SRB の推力は、はじめ強く、終わりにかけて弱まる: 流量の比 1.22 − 0.44u（u = 燃焼の進み 0〜1。平均が 1）
  const u = Math.min(s / srb.burn, 1);
  const srbBurned = srb.propellant * (1.22 * u - 0.22 * u * u);
  if (s < 129) m -= srbBurned; else m -= srb.propellant + srb.inert;
  if (s >= 193) m -= SLS.lasMass;
  const srbDot = s < srb.burn ? srb.propellant / srb.burn * (1.22 - 0.44 * u) : 0;
  return { m, coreVac: s < 482 ? core.thrustVac : 0, srbVac: srbDot * srb.ispVac * G0 };
}

/**
 * 上昇を積分する。操舵は 3 段:
 *   1. 離床〜 tKick: 真上へ
 *   2. 〜 tGuide: 機首を方位 az へ kick [rad] だけ倒し、あとは対気速度の向きに推す（重力ターン）
 *   3. 〜 MECO: 目標の軌道面の中で、線形正接則 tan(θ) = A + B·(経過)。θ は局所水平からの上向きの角。
 *      軌道面からのずれは、横向きの推力成分で戻す（比例・微分）
 * @param p { kick, A, B, thrustScale } 解く量。plane は目標の軌道面の法線（単位ベクトル）
 * @returns MECO の状態と、経過の記録
 */
export function flyAscent(eph, p, plane, record) {
  const tKick = 8, tGuide = 135, tMeco = 482, dt = 0.5;
  const y = padState(T0);
  const up = [0, 0, 0], vAir = [0, 0, 0], dirT = [0, 0, 0], tang = [0, 0, 0], side = [0, 0, 0];
  const pole = earthPole(T0, [0, 0, 0]), w = 7.2921159e-5;
  let maxQ = 0, tMaxQ = 0;
  const extra = (tt, yy, acc) => {
    const s = tt - T0;
    const rm = norm(yy), h = rm - R_EARTH;
    unit(yy, up);
    // 大気に対する速度（大気は地球と一緒に回る）
    vAir[0] = yy[3] - w * (pole[1] * yy[2] - pole[2] * yy[1]);
    vAir[1] = yy[4] - w * (pole[2] * yy[0] - pole[0] * yy[2]);
    vAir[2] = yy[5] - w * (pole[0] * yy[1] - pole[1] * yy[0]);
    const va = norm(vAir);
    // 軌道面の中の、進行方向の水平な向き（法線 × 上）
    cross(plane, up, tang); unit(tang, tang);
    if (s < tKick) { dirT[0] = up[0]; dirT[1] = up[1]; dirT[2] = up[2]; }
    else if (s < tGuide) {
      // 重力ターン: 倒し始めは上と進行方向を kick の角で混ぜ、速度が付いたら対気速度の向きへ
      const blend = Math.min(1, (s - tKick) / 6);
      const c = Math.cos(p.kick * blend), sn = Math.sin(p.kick * blend);
      const kx = up[0] * c + tang[0] * sn, ky = up[1] * c + tang[1] * sn, kz = up[2] * c + tang[2] * sn;
      const follow = Math.min(1, Math.max(0, (s - tKick - 6) / 6));
      dirT[0] = kx * (1 - follow) + vAir[0] / (va || 1) * follow;
      dirT[1] = ky * (1 - follow) + vAir[1] / (va || 1) * follow;
      dirT[2] = kz * (1 - follow) + vAir[2] / (va || 1) * follow;
      unit(dirT, dirT);
    } else {
      const th = Math.atan(p.A + p.B * (s - tGuide));
      const ct = Math.cos(th), st = Math.sin(th);
      for (let k = 0; k < 3; k++) dirT[k] = tang[k] * ct + up[k] * st;
    }
    // 軌道面からのずれ（発射台は、打ち上げの瞬間に目標の軌道面の真上にあるとは限らない）を、横向きの推力成分で
    // 少しずつ戻す。ずれと、その変化の速さに比例させる（臨界減衰。MECO までに数十 m まで収まる強さ）
    if (s >= tGuide) {
      const off = dot(yy, plane), offV = yy[3] * plane[0] + yy[4] * plane[1] + yy[5] * plane[2];
      const yaw = Math.max(-0.25, Math.min(0.25, -(1.2e-3 * off + 0.07 * offV) / Math.max(side[0], 5)));
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      for (let k = 0; k < 3; k++) dirT[k] = dirT[k] * cy + plane[k] * sy;
    }
    const v = slsAt(s);
    const pr = airPressureRatio(h);
    const thrust = p.thrustScale * (v.coreVac - (SLS.core.thrustVac - SLS.core.thrustSl) * pr * (v.coreVac > 0 ? 1 : 0)
      + v.srbVac * (1 - (1 - 1 / SLS.srb.vacOverSl) * pr));
    const q = 0.5 * airDensity(h) * va * va;
    if (q > maxQ) { maxQ = q; tMaxQ = s; }
    const drag = q * SLS.area * SLS.cd / v.m;
    for (let k = 0; k < 3; k++) acc[k] = thrust / v.m * dirT[k] - drag * vAir[k] / (va || 1);
    side[0] = thrust / v.m;   // 記録用（機体が感じる加速度）
  };
  let t = T0;
  if (record) record.push([t, y[0], y[1], y[2], y[3], y[4], y[5]]);
  while (t < T0 + tMeco - 1e-9) {
    rk4(eph, t, y, dt, extra);
    t += dt;
    if (record) record.push([t, y[0], y[1], y[2], y[3], y[4], y[5]]);
    if (norm(y) < R_EARTH - 100) break;   // 地面に落ちた（解く途中の悪い試行）
  }
  return { y, maxQ, tMaxQ };
}

/** 上昇中・軌道上の推力と質量（計器の表示と噴射炎に使う）。s は T0 からの秒 */
export function ascentVehicle(s) { return slsAt(s); }

// ---------------------------------------------------------------------------
// 再突入〜着水
// ---------------------------------------------------------------------------
/**
 * 高度 122 km から着水まで。カプセル（弾道係数 約 370 kg/m²、揚抗比 0.27）が、空気抵抗と揚力で減速し、
 * 高度 CHUTE_DROGUE で減速用、CHUTE_MAIN で主パラシュートを開く。
 *
 * 誘導: 実機（Apollo・Orion）と同じく、揚力の大きさは変えられない（揚抗比は形と姿勢で決まる）ので、機体を
 * 速度のまわりに傾けて（バンク角）、揚力のうち上向きの分を操る。残りは横向きの分になる。
 * - 上下（進路に沿った距離）: 突入してから guide.until 秒までは、高度の変化を ENTRY_CLIMB に保つ
 *   （最初の減速のあと、大気の中を浅く上りながら距離を稼ぐ。大気の外へは出ない）。そのあとは、減速を
 *   guide.g [G] に保って降りる。揚力を上向きのままにすると大気の上へ跳ね返ったまま戻らず、下向きのままだと
 *   減速がきつすぎる。上向きの分の大きさ ld から、バンク角の大きさ acos(ld / ENTRY_LD) が決まる。
 * - 左右（横のずれ）: バンク角の左右は、上下の制御とは別に選べる。guide.side（+1 = 右、−1 = 左）の側へ傾けて
 *   突入し、guide.rev の時刻（突入からの秒）ごとに左右を入れ替える（バンクの切り替え）。切り替えは、
 *   ENTRY_ROLL_RATE で、近い側を回って傾け直す（アルテミス I の実績と同じ）。
 * until・g・切り替えの時刻を、着水の時刻と地点（進路に沿った距離と、横のずれ）が実績に合うよう解く。
 * @returns {{t:number, lat:number, lon:number, peakG:number, drogueT:number, mainT:number, splashSpeed:number, bank?:number[][]}}
 *   drogueT・mainT は減速用・主パラシュートを開いた時刻、splashSpeed は着水の時の、海面に対する速さ [m/s]
 *   bank は record を渡した時だけ: [時刻, バンク角 rad] の列（0 = 揚力が真上、正 = 大気に対する進行方向の右へ傾ける。
 *   誘導していない間は NaN）
 */
// 前半に保つ高度の変化 [m/s]（浅く上る）。バンク角は 15°/s までしか回れないので、揚力を真上から下へ回すのに
// 6〜12 秒かかる。そのぶん早く（まだ降りている間に）回し始めるよう、目標を低めにしてある（40 m/s では、回り
// 終わるまでに上へ持ち上がりすぎ、解が大気から跳ね返る寸前の所へ移って、求解が収束しなかった）
const ENTRY_CLIMB = 20;
const ENTRY_LD = 0.27;      // 揚抗比
const ENTRY_ROLL_RATE = 15 * DEG;   // バンクの切り替えの速さ [rad/s]（アルテミス I の実績。docs/mission.md の「再突入の誘導」）
const ENTRY_BLEND = 10;     // 前半から後半へ移る時間 [s]
const ENTRY_TRACK = 1.0;    // バンク角が指令を追う時定数 [s]（差が小さい所。推定）
// パラシュート。NASA「NASA Answers Your Most Pressing Artemis II Questions」
// （https://www.nasa.gov/missions/nasa-answers-your-most-pressing-artemis-ii-questions/）の計画:
// 「Around 22,000 feet in altitude, the drogue parachutes will deploy」「At around 6,000 feet, the drogues will
// release, and the three main parachutes will deploy, reducing Orion's speed to less than 136 mph」
// 「Slowing to 20 mph, Orion will splash down」
const CHUTE_DROGUE = 22000 * 0.3048;   // 減速用を開く高度 [m]
const CHUTE_MAIN = 6000 * 0.3048;      // 減速用を外し、主パラシュートを開く高度 [m]
// 弾道係数 [kg/m²]（質量 ÷ (抗力係数 × 面積)。空気抵抗の加速度 = 動圧 ÷ 弾道係数）
const BETA_CAPSULE = 370;   // カプセルだけ（推定）
const BETA_DROGUE = 75;     // 減速用パラシュートの下（推定。主パラシュートを開く時の降下率が 約 40 m/s = 時速 90 マイルになる値）
const BETA_MAIN = 5.0;      // 主パラシュートの下。海面での終端速度が 20 mph（8.9 m/s）になる値
const DROGUE_SPAN = 1600;   // 減速用が開ききるまでに降りる高さ [m]（推定）
const MAIN_SPAN = 400;      // 主パラシュートが開ききるまでに降りる高さ [m]（推定。段階的に開く間の 約 15 秒）
export function flyEntry(eph, t0, y0, record, guide = { until: 135, g: 4, side: 1, rev: [] }) {
  // 状態: 位置 3・速度 3 と、実際に傾けているバンク角 y[6]（NaN = まだ誘導していない）。
  // 縦の誘導の指令は、揚力を真上から真下へ移す所で 1 秒に 30° を超えて変わるが、機体はそれより速くは回れない。
  // そこでバンク角を状態として一緒に積分し、指令を ENTRY_ROLL_RATE を超えない速さで追わせる（差が小さい所では
  // 時定数 ENTRY_TRACK の 1 次遅れ。tanh でなめらかにつなぐ。刻みごとに角度を区切ると、誘導の変数に対する
  // 着水地点が刻みの幅で折れ曲がり、求解が収束しない）
  const y = new Float64Array(7); y.set(Array.from(y0).slice(0, 6)); y[6] = NaN;
  const pole = earthPole(t0, [0, 0, 0]), w = 7.2921159e-5;
  const vRel = [0, 0, 0], up = [0, 0, 0], lift = [0, 0, 0], side = [0, 0, 0];
  const rev = guide.rev ?? [], side0 = guide.side ?? 1;
  let peakG = 0, bankNow = 0, bankCmd = NaN;
  const wrapPi = a => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
  // 時刻 tt に傾けたい側（+1 = 右、−1 = 左）。guide.rev の時刻（突入からの秒）ごとに入れ替わる
  const sideAt = tt => {
    let sgn = side0;
    for (const r of rev) if (tt - t0 >= r) sgn = -sgn;
    return sgn;
  };
  // 傾けている角度 phi から指令 cmd へ回る量。同じ側なら差のまま。反対の側へ移る時（バンクの切り替え）は、
  // いま揚力が上を向いていれば真上を、下を向いていれば真下を通る（近い側を回る。アルテミス I の実績と同じ）。
  // 回る向きを指令の大きさで決めると、大きさが 90° をまたぐたびに向きが入れ替わり、遅れている時に逆へ回る
  const turnTo = (phi, cmd) => {
    const e = cmd - phi;
    if (cmd * phi >= 0 || Math.abs(phi) < Math.PI / 2) return e;
    return e - 2 * Math.PI * Math.sign(e);
  };
  const lerp = (a, b, x) => a + (b - a) * Math.max(0, Math.min(1, x));
  const extra = (tt, yy, acc) => {
    const h = norm(yy) - R_EARTH;
    vRel[0] = yy[3] - w * (pole[1] * yy[2] - pole[2] * yy[1]);
    vRel[1] = yy[4] - w * (pole[2] * yy[0] - pole[0] * yy[2]);
    vRel[2] = yy[5] - w * (pole[0] * yy[1] - pole[1] * yy[0]);
    const v = norm(vRel) || 1;
    // 弾道係数: カプセル → 減速用パラシュート → 主パラシュート。開く間はなめらかに変える
    const beta = h > CHUTE_DROGUE ? BETA_CAPSULE
      : h > CHUTE_MAIN ? lerp(BETA_DROGUE, BETA_CAPSULE, (h - (CHUTE_DROGUE - DROGUE_SPAN)) / DROGUE_SPAN)
        : lerp(BETA_MAIN, BETA_DROGUE, (h - (CHUTE_MAIN - MAIN_SPAN)) / MAIN_SPAN);
    const q = 0.5 * airDensity(Math.max(h, 0)) * v * v;
    const drag = q / beta;
    // 揚力の基準の向き: 速度に直交する上向き（lift）と、進行方向の右（side = 速度 × 上）
    unit(yy, up);
    const d = dot(up, vRel) / v;
    for (let k = 0; k < 3; k++) lift[k] = up[k] - d * vRel[k] / v;
    unit(lift, lift);
    cross(vRel, lift, side); unit(side, side);
    // 保ちたい減速 [m/s²]。減速が足りなければ揚力を下へ（濃い大気へ潜る）、強すぎれば上へ。
    // 第 2 項は揺れ止め: 減速を一定に保つのに要る降下率（速度が落ちるぶん、少しずつ潜る）からのずれを戻す
    const want = guide.g * G0;
    const sinkEq = -2 * 7000 * want / v;
    const hold = (sinkEq - d * v) / 150;
    // 誘導は、極超音速の間だけ（減速用パラシュートを開く前）。それより後は揚力を数えない
    let lv = 0, ll = 0;
    bankNow = NaN; bankCmd = NaN;   // 誘導していない間
    if (h > CHUTE_DROGUE && v > 600) {
      // 前半（guide.until 秒まで）: 高度の変化を ENTRY_CLIMB に保つ（引き起こして、浅く上る）
      // 後半: 減速を guide.g に保つ。切り替えは ENTRY_BLEND 秒かけてなめらかに（積分の刻みの途中で
      // 段がつくと、until を少し動かした時の着水地点が刻みの幅でがたつき、解けなくなる）
      const wHold = Math.max(0, Math.min(1, (tt - t0 - guide.until) / ENTRY_BLEND + 0.5));
      let ld = (1 - wHold) * ((guide.climb ?? ENTRY_CLIMB) - d * v) / 150 + wHold * (1.5 * (drag / want - 1) + hold);
      ld = Math.max(-ENTRY_LD, Math.min(ENTRY_LD, ld));
      bankCmd = sideAt(tt) * Math.acos(ld / ENTRY_LD);
      bankNow = Number.isNaN(yy[6]) ? bankCmd : wrapPi(yy[6]);
      // 誘導の終わり（秒速 600 m）へ向けて、揚力を 100 m/s かけて抜く（同じく、段をつけない）
      const fade = Math.min(1, (v - 600) / 100);
      lv = fade * ENTRY_LD * Math.cos(bankNow); ll = fade * ENTRY_LD * Math.sin(bankNow);
    }
    for (let k = 0; k < 3; k++) acc[k] = -drag * vRel[k] / v + drag * (lv * lift[k] + ll * side[k]);
    const g = drag * Math.hypot(1, lv, ll) / G0;
    if (g > peakG) peakG = g;
  };
  // 7 つの量（位置・速度・バンク角）を進める RK4
  const K = [0, 1, 2, 3].map(() => new Float64Array(7)), Yt = new Float64Array(7), ga = [0, 0, 0], ea = [0, 0, 0];
  const deriv = (tt, yy, out) => {
    gravity(eph, tt, yy, ga);
    ea[0] = ea[1] = ea[2] = 0; extra(tt, yy, ea);
    out[0] = yy[3]; out[1] = yy[4]; out[2] = yy[5];
    out[3] = ga[0] + ea[0]; out[4] = ga[1] + ea[1]; out[5] = ga[2] + ea[2];
    out[6] = Number.isNaN(bankCmd) || Number.isNaN(yy[6]) ? 0
      : ENTRY_ROLL_RATE * Math.tanh(turnTo(wrapPi(yy[6]), bankCmd) / (ENTRY_ROLL_RATE * ENTRY_TRACK));
  };
  let t = t0;
  const step = dt => {
    deriv(t, y, K[0]);
    for (let i = 0; i < 7; i++) Yt[i] = y[i] + 0.5 * dt * K[0][i];
    deriv(t + 0.5 * dt, Yt, K[1]);
    for (let i = 0; i < 7; i++) Yt[i] = y[i] + 0.5 * dt * K[1][i];
    deriv(t + 0.5 * dt, Yt, K[2]);
    for (let i = 0; i < 7; i++) Yt[i] = y[i] + dt * K[2][i];
    deriv(t + dt, Yt, K[3]);
    for (let i = 0; i < 7; i++) y[i] += dt / 6 * (K[0][i] + 2 * K[1][i] + 2 * K[2][i] + K[3][i]);
  };
  const bank = record ? [] : null, tmp = [0, 0, 0];
  const noteBank = () => { if (bank) { extra(t, y, tmp); bank.push([t, bankNow]); } };
  // 誘導の始まりの角度は、その時の指令にそろえる（途中から誘導が始まる時も、刻みの始めに見る）
  const startBank = () => { if (Number.isNaN(y[6])) { extra(t, y, tmp); if (!Number.isNaN(bankCmd)) y[6] = bankCmd; } };
  startBank();
  if (record) record.push([t, y[0], y[1], y[2], y[3], y[4], y[5]]);
  noteBank();
  let drogueT = NaN, mainT = NaN;
  // 高度 level を下へ横切った時刻（刻みの間を線形に補う）
  const crossed = (level, h0, h1, ta) => (h0 >= level && h1 < level ? ta + (t - ta) * (h0 - level) / (h0 - h1) : NaN);
  while (norm(y) > R_EARTH && t < t0 + 3600) {
    const h = norm(y) - R_EARTH, ta = t;
    // 刻みは全区間 0.25 秒。バンク角の指令は、揚力の上限と acos で折れ曲がる（回り始めの所）ので、粗い刻みでは
    // RK4 の精度が落ちる（1 秒刻みだと、着水地点が細かい刻みの解から 約 3 km ずれた）
    const dt = 0.25 * (guide.stepScale ?? 1);
    startBank();
    step(dt);
    t += dt;
    const h1 = norm(y) - R_EARTH;
    if (Number.isNaN(drogueT)) drogueT = crossed(CHUTE_DROGUE, h, h1, ta);
    if (Number.isNaN(mainT)) mainT = crossed(CHUTE_MAIN, h, h1, ta);
    if (record) record.push([t, y[0], y[1], y[2], y[3], y[4], y[5]]);
    noteBank();
  }
  // 着水した地点（以後は地球と一緒に回る。Mission.stateAt が扱う）
  const M = earthMatrix(t, new Float64Array(9));
  const b = mulMTV(M, y, [0, 0, 0]), rr = Math.hypot(b[0], b[1], b[2]);
  extra(t, y, tmp);         // vRel を、着水の時の値にする
  const out = { t, lat: Math.asin(b[2] / rr) / DEG, lon: Math.atan2(b[1], b[0]) / DEG, peakG, drogueT, mainT, splashSpeed: norm(vRel) };
  if (bank) out.bank = bank;
  return out;
}

// ---------------------------------------------------------------------------
// 切り離した物（ブースター・コア段・ICPS・サービスモジュール）の軌道
// ---------------------------------------------------------------------------
/**
 * 切り離した物を、切り離した瞬間の状態から、Orion と同じ重力（地球・J2・月・太陽）と、空気抵抗で進める。
 * Orion の軌道の計算には使わない（ミッションの数字は変えない）。表示（js/mission/view.js）が、Orion から見た位置を引く。
 * @param eph Ephemeris（mission.eph）
 * @param {number} t0 始める時刻
 * @param {ArrayLike<number>} y0 地心の位置・速度 [m, m/s]（黄道 J2000）
 * @param {object} [o]
 *   beta: 弾道係数 [kg/m²]（質量 ÷ (抗力係数 × 面積)。省くと抗力なし）、
 *   push: { acc: [3] [m/s²]（黄道 J2000）, dur: [s] } 切り離しの直後に加える加速度（分離用のモーター）、
 *   span: 計算する長さ [s]（既定 3600。地面・海面に落ちたら、そこで止める）
 * @returns {Debris}
 */
export function flyDebris(eph, t0, y0, o = {}) {
  const span = o.span ?? 3600, beta = o.beta ?? Infinity, push = o.push ?? null;
  const w = 7.2921159e-5, pole = [0, 0, 0];
  const extra = (tt, yy, acc) => {
    acc[0] = acc[1] = acc[2] = 0;
    if (push && tt - t0 < push.dur) { acc[0] = push.acc[0]; acc[1] = push.acc[1]; acc[2] = push.acc[2]; }
    const h = norm(yy) - R_EARTH;
    if (beta < Infinity && h < 150000) {
      earthPole(tt, pole);
      const vx = yy[3] - w * (pole[1] * yy[2] - pole[2] * yy[1]);
      const vy = yy[4] - w * (pole[2] * yy[0] - pole[0] * yy[2]);
      const vz = yy[5] - w * (pole[0] * yy[1] - pole[1] * yy[0]);
      const v = Math.hypot(vx, vy, vz) || 1;
      const k = 0.5 * airDensity(Math.max(h, 0)) * v / beta;     // 抗力の加速度 ÷ 速さ
      acc[0] -= k * vx; acc[1] -= k * vy; acc[2] -= k * vz;
    }
  };
  const y = Float64Array.from(y0);
  const T = [t0], Y = [...y];
  let t = t0, landed = false;
  while (t < t0 + span - 1e-9) {
    const h = norm(y) - R_EARTH;
    // 刻み: 押している間は細かく、大気の中はその場の濃さに合わせて、それ以外は Orion と同じ刻み
    let dt = stepSize(eph, t, y);
    if (h < 150000) dt = Math.min(dt, h < 80000 ? 0.5 : 2);
    if (push && t - t0 < push.dur) dt = Math.min(dt, 0.1, t0 + push.dur - t);
    dt = Math.min(dt, t0 + span - t);
    rk4(eph, t, y, dt, extra);
    t += dt;
    T.push(t); Y.push(...y);
    if (norm(y) - R_EARTH < 0) { landed = true; break; }
  }
  return new Debris(Float64Array.from(T), Float64Array.from(Y), landed);
}

/** 切り離した物の、計算済みの軌道（時刻 → 状態） */
export class Debris {
  constructor(t, y, landed) {
    this.t = t; this.y = y; this.n = t.length;
    this.tStart = t[0]; this.tEnd = t[t.length - 1];
    /** 地面・海面に落ちて止まったか（tEnd がその時刻） */
    this.landed = landed;
    this._i = 0;
  }
  /** 時刻 t の地心の状態を out に入れる（3 次エルミート補間。範囲の外は端の状態） */
  stateAt(t, out) {
    const T = this.t, Y = this.y, n = this.n;
    if (t <= T[0] || n < 2) { for (let j = 0; j < 6; j++) out[j] = Y[j]; return out; }
    if (t >= T[n - 1]) { for (let j = 0; j < 6; j++) out[j] = Y[(n - 1) * 6 + j]; return out; }
    let i = this._i;
    if (!(T[i] <= t && t < T[i + 1])) {
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (T[mid] <= t) lo = mid; else hi = mid; }
      i = lo;
    }
    this._i = i;
    const h = T[i + 1] - T[i], x = (t - T[i]) / h, x2 = x * x, x3 = x2 * x;
    const a = i * 6, b = a + 6;
    const h00 = 2 * x3 - 3 * x2 + 1, h10 = (x3 - 2 * x2 + x) * h, h01 = -2 * x3 + 3 * x2, h11 = (x3 - x2) * h;
    const d00 = (6 * x2 - 6 * x) / h, d10 = 3 * x2 - 4 * x + 1, d11 = 3 * x2 - 2 * x;
    for (let j = 0; j < 3; j++) {
      out[j] = h00 * Y[a + j] + h10 * Y[a + 3 + j] + h01 * Y[b + j] + h11 * Y[b + 3 + j];
      out[3 + j] = d00 * (Y[a + j] - Y[b + j]) + d10 * Y[a + 3 + j] + d11 * Y[b + 3 + j];
    }
    return out;
  }
}

/**
 * 地表の点 p の、a から b へ向かう大円に対する位置: [a から大円に沿って進んだ距離, 横のずれ（進む向きの右が正）] [m]
 */
export function alongCross(a, b, p) {
  const v = q => { const la = q.lat * DEG, lo = q.lon * DEG; return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]; };
  const A = v(a), B = v(b), P = v(p);
  const n = unit(cross(A, B, [0, 0, 0]));        // 大円の極（進む向きの左）
  const fwd = cross(n, A, [0, 0, 0]);            // a での進む向き
  return [Math.atan2(dot(P, fwd), dot(P, A)) * R_EARTH, -Math.asin(Math.max(-1, Math.min(1, dot(P, n)))) * R_EARTH];
}

/** 地表の 2 点（緯度・経度 [度]）の間の、大円に沿った距離 [m] */
export function groundDistance(lat1, lon1, lat2, lon2) {
  const a = lat1 * DEG, b = lat2 * DEG, dl = (lon2 - lon1) * DEG;
  const c = Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(dl);
  return Math.acos(Math.max(-1, Math.min(1, c))) * R_EARTH;
}

// ---------------------------------------------------------------------------
// 段階（計器と機体の見た目に使う）
// ---------------------------------------------------------------------------
/**
 * 時刻 t の段階。
 * @returns {{id:string, name:string, config:string, thrust:{srb:number, core:number, icps:number, esm:number}}}
 *   config は機体の形態（js/mission/models.js の setConfig の名前）
 */
export function phaseAt(mission, t) {
  const L = mission.log, s = t - T0;
  const thrust = { srb: 0, core: 0, icps: 0, esm: 0 };
  const within = (a, b) => t >= a && t < b;
  let id, name;
  const config = t < EV.srbSep ? 'stack' : t < EV.lasJettison ? 'core' : t < EV.coreSep ? 'coreNoLas'
    : t < EV.icpsSep ? 'upper' : t < EV.smSep ? 'orion' : 'cm';
  if (s < -6.4) { id = 'pad'; name = '発射台'; }
  else if (s < 0) { id = 'ignition'; name = 'エンジン点火'; thrust.core = Math.min(1, (s + 6.4) / 4); }
  else if (t < EV.meco) {
    id = 'ascent'; name = s < 129 ? '上昇（固体ロケットブースター）' : '上昇（コア段）';
    thrust.core = 1;
    thrust.srb = s < 110 ? 1 : Math.max(0, (126 - s) / 16);
  }
  else if (within(EV.prm, EV.prm + 22)) { id = 'prm'; name = '近地点上昇噴射（ICPS）'; thrust.icps = 1; }
  else if (within(EV.arb, EV.arb + L.arbDuration)) { id = 'arb'; name = '遠地点上昇噴射（ICPS）'; thrust.icps = 1; }
  else if (t < EV.arb) { id = 'leo'; name = '地球周回軌道'; }
  else if (within(EV.prb, EV.prb + 43)) { id = 'prb'; name = '近地点上昇噴射（Orion）'; thrust.esm = 1; }
  else if (within(EV.tliStart, EV.tliEnd)) { id = 'tli'; name = '月遷移噴射（TLI）'; thrust.esm = 1; }
  else if (t < EV.tliStart) { id = 'heo'; name = '高軌道（地球を 1 周）'; }
  else if (within(EV.otc, EV.otc + 18)) { id = 'otc'; name = '軌道修正'; thrust.esm = 1; }
  else if (within(EV.rtc, EV.rtc + 15)) { id = 'rtc'; name = '軌道修正'; thrust.esm = 1; }
  else if (t < L.flyby.t - 12 * 3600) { id = 'outbound'; name = '月へ'; }
  else if (t < L.flyby.t + 12 * 3600) { id = 'flyby'; name = '月フライバイ'; }
  else if (t < L.entry.t) { id = 'return'; name = '地球へ'; }
  else if (t < L.splash.t) { id = 'entry'; name = t < L.splash.drogueT ? '大気圏再突入' : 'パラシュート降下'; }
  else { id = 'splash'; name = '着水'; }
  return { id, name, config, thrust };
}

/**
 * ICPS のそばでの操縦の試験の、時刻の配分 [切り離しからの秒]。span は離脱噴射までの長さ、near は上端の目標へ 約 30 ft まで
 * 寄り終える時（どちらも推定。経路は js/mission/view.js の PROX_KEYS）。実際の離脱噴射の時刻に合わせて伸び縮みさせて使う
 */
export const PROX = { span: 5130, near: 2500 };

/** 画面に並べる出来事の一覧（時刻の順） */
export function missionEvents(mission) {
  const L = mission.log, occ = L.occultation, rev = L.splash.guide?.rev?.[0];
  const list = [
    { id: 'launch', t: T0, label: '打ち上げ', sub: '2026-04-01 22:35:12 UTC、ケネディ宇宙センター 39B 発射台' },
    { id: 'srbSep', t: EV.srbSep, label: 'ブースター分離', sub: 'T+2:09、高度 約 50 km' },
    { id: 'las', t: EV.lasJettison, label: '脱出装置の投棄', sub: 'T+3:13、役目を終えた打ち上げ脱出装置と覆いを切り離す' },
    { id: 'meco', t: EV.meco, label: 'コア段の燃焼終了・分離', sub: 'T+8:02、高度 約 160 km で軌道に入る' },
    { id: 'arb', t: EV.arb, label: '遠地点上昇噴射', sub: `ICPS を約 ${Math.round(L.arbDuration / 60)} 分噴射、地球を 23.5 時間で回る高軌道へ` },
    { id: 'icpsSep', t: EV.icpsSep, label: 'ICPS 分離', sub: 'Orion が単独飛行に。太陽電池パドルを展開' },
    { id: 'prox', t: EV.icpsSep + PROX.near * (EV.uss - EV.icpsSep) / PROX.span, label: '操縦の試験', sub: '切り離した ICPS を目標に、手動で約 9 m まで寄る（時刻の配分は推定）' },
    { id: 'tli', t: EV.tliStart, label: '月遷移噴射（TLI）', sub: 'Orion の主エンジンを約 6 分噴射して月へ向かう' },
    { id: 'flyby', t: L.flyby.t, label: '月フライバイ', sub: `月の裏側を回る。月面から 約 ${Math.round(L.flyby.altitude / 1000).toLocaleString()} km` },
    { id: 'entry', t: L.entry.t, label: '大気圏再突入', sub: `秒速 約 ${(L.entry.speed / 1000).toFixed(1)} km で突入` },
    { id: 'splash', t: L.splash.t, label: '着水', sub: '太平洋、カリフォルニア沖' },
  ];
  if (rev > 0) list.push({ id: 'bank', t: L.entry.t + rev, label: '機体を反対へ傾ける', sub: '揚力の向きを左右で切り替え、着水点への横のずれを戻す' });
  if (occ) {
    const min = Math.round((occ.rise - occ.set) / 60);
    list.push(
      { id: 'earthset', t: occ.set, label: '地球の入り', sub: `地球が月の縁に沈む。${min} 分のあいだ地球が見えず、電波も届かない` },
      { id: 'earthrise', t: occ.rise, label: '地球の出', sub: '月の縁から地球が昇り、通信が戻る' });
  }
  return list.sort((a, b) => a.t - b.t);
}

/**
 * 月フライバイの前後で、Orion から見て地球が月の後ろに完全に隠れる区間を、計算した軌道から求める。
 * 地球の円盤の最後の縁が月の縁に消える時刻（set）と、最初の縁が現れる時刻（rise）。隠れなければ null。
 * 月も地球も球として扱う（月の山や谷による数秒のずれは見ない）。
 */
export function earthOccultation(mission) {
  const y = new Float64Array(6), m = [0, 0, 0];
  // 地球の円盤が月の円盤の内側に収まっていれば負
  const f = t => {
    mission.stateAt(t, y);
    mission.eph.at(mission.eph.moon, t, m);
    const dx = m[0] - y[0], dy = m[1] - y[1], dz = m[2] - y[2];
    const dm = Math.hypot(dx, dy, dz), de = Math.hypot(y[0], y[1], y[2]);
    const c = -(dx * y[0] + dy * y[1] + dz * y[2]) / (dm * de);
    return Math.acos(Math.max(-1, Math.min(1, c))) - (Math.asin(R_MOON / dm) - Math.asin(R_EARTH / de));
  };
  const cross = (a, b) => {
    let fa = f(a);
    for (let i = 0; i < 40 && b - a > 0.01; i++) {
      const mid = 0.5 * (a + b), fm = f(mid);
      if ((fm < 0) === (fa < 0)) { a = mid; fa = fm; } else b = mid;
    }
    return 0.5 * (a + b);
  };
  const t0 = mission.log.flyby.t - 4 * 3600, t1 = mission.log.flyby.t + 4 * 3600, h = 20;
  let set = null, prev = f(t0);
  for (let t = t0 + h; t <= t1; t += h) {
    const cur = f(t);
    if (set === null && prev >= 0 && cur < 0) set = cross(t - h, t);
    else if (set !== null && prev < 0 && cur >= 0) return { set, rise: cross(t - h, t) };
    prev = cur;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 連立方程式を解く小さな道具（ニュートン法。ヤコビアンは差分で作る）
// ---------------------------------------------------------------------------
function solveLinear(A, b) {
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    if (Math.abs(M[c][c]) < 1e-300) return null;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / M[i][i]);
}
/**
 * f(x) = 0 を解く。x: 初期値、step: 差分の幅、scale: 残差の許容の目安。
 * @returns {{x:number[], residual:number[], ok:boolean, iterations:number}}
 */
export function newton(f, x0, step, tol, maxIter = 12, maxMove = null) {
  let x = x0.slice(), r = f(x), it = 0;
  // 残差の大きさ: 許容で割った値の 2 乗和の平方根（1 つだけ大きく外れた成分に引きずられないように）
  const size = v => Math.sqrt(v.reduce((s, e, i) => s + (e / tol[i]) ** 2, 0));
  const done = v => v.every((e, i) => Math.abs(e) <= tol[i]);
  for (; it < maxIter && !done(r); it++) {
    const J = r.map(() => new Array(x.length).fill(0));
    for (let j = 0; j < x.length; j++) {
      const xp = x.slice(); xp[j] += step[j];
      const rp = f(xp);
      for (let i = 0; i < r.length; i++) J[i][j] = (rp[i] - r[i]) / step[j];
    }
    const dx = solveLinear(J, r.map(e => -e));
    if (!dx || !dx.every(Number.isFinite)) break;
    // 1 回に動かす量を抑える（遠くまで線形とは限らない）
    let cap = 1;
    if (maxMove) for (let i = 0; i < dx.length; i++) cap = Math.min(cap, maxMove[i] / Math.max(Math.abs(dx[i]), 1e-300));
    // 残差が減る所まで歩幅を半分ずつ縮める。減らなければやめる
    let lam = cap, best = null;
    for (let k = 0; k < 10; k++, lam *= 0.5) {
      const xn = x.map((e, i) => e + lam * dx[i]), rn = f(xn);
      if (rn.every(Number.isFinite) && size(rn) < size(r)) { best = [xn, rn]; break; }
    }
    if (!best) break;
    [x, r] = best;
  }
  return { x, residual: r, ok: done(r), iterations: it };
}

// ---------------------------------------------------------------------------
// ミッション全体を組み立てる
// ---------------------------------------------------------------------------
const stateOf = a => Float64Array.from([...a.r, ...a.v]);

/**
 * 記録 rec（[t, x, y, z, vx, vy, vz] の列）の終わりの位置が target（位置 3 つ）になるよう、区間の間に少しずつ寄せる。
 * 区間のつなぎ目で位置が飛ばないようにするため（速度には、寄せる速さのぶんを足しておく。補間が波打たないように）。
 */
function easeInto(rec, target) {
  const n = rec.length;
  if (n < 2) return;
  const t0 = rec[0][0], span = rec[n - 1][0] - t0;
  const gap = [0, 1, 2].map(k => target[k] - rec[n - 1][1 + k]);
  for (const row of rec) {
    const f = (row[0] - t0) / span;
    for (let k = 0; k < 3; k++) { row[1 + k] += gap[k] * f; row[4 + k] += gap[k] / span; }
  }
}

/**
 * ミッションの軌道を計算する。重い（数百 ms〜1 秒）ので、ジェネレーターで少しずつ進める。
 * 進み具合（0〜1）を yield し、最後に Mission を return する。
 * @param sys NBody（どの時刻でもよい。複製して使う）
 */
export function* buildMission(sys) {
  const eph = new Ephemeris(sys, T0 - 3600, SPLASH.t + 3600);
  yield 0.1;
  const log = {};          // 解いた量・検算の値（計器の表示とテストで使う）
  const segs = [];         // 区間ごとの記録（時刻の順に並べる）

  // ---- 打ち上げ〜高軌道: 実データの高軌道から時間を遡る連鎖と、発射台からの上昇を、1 つの連立方程式として解く ----
  //
  // 遡る連鎖: 高軌道（実データ）→ ICPS の遠地点上昇噴射（ARB）を逆向きに → 185 × 2,223 km を遡る →
  //           近地点上昇噴射（PRM）を逆向きに → 27 × 2,223 km を MECO まで遡る
  // 上昇:     発射台から MECO まで動力飛行
  // 未知数 7 つ: ARB の長さ・推力の傾き・傾きの変化率、PRM の ΔV、上昇の操舵 3 つ（kick, A, B）
  // 条件 7 つ:   ARB の前の軌道が 185 × 2,223 km、PRM の前の近地点が 27 km、
  //              MECO で上昇の終わりと遡った状態が一致（地心距離・上向きの速度・水平の速度・軌道に沿った位置）
  // ARB の推力の向きの実績は公表されていないので、軌道面の中で「進行方向から外向きに p0 + p1·(経過)」だけ傾ける形に
  // 置いて、上の条件から決める（噴射の開始時刻・PRM の時刻・MECO の時刻は実績の値に固定）。
  const heo = stateOf(ANCHOR.heo);
  log.heo = orbitOf(heo, heo.subarray(3));
  const mdot = ICPS.thrust / (ICPS.isp * G0);
  const mEnd = ORION_MASS + ICPS_DRY + 1500;       // ARB の終わりの質量（Orion ＋ ICPS の空虚＋残り）。遡るほど重い
  const _n = [0, 0, 0], _o = [0, 0, 0], _vv = [0, 0, 0];
  /** 遡る連鎖。x = [ARB の長さ, p0, p1, PRM の ΔV]。rec を渡すと経過を記録する */
  const chainBack = (x, rec) => {
    const [dur, p0, p1, prmDv] = x;
    const tEnd = EV.arb + dur, tMid = EV.arb + dur / 2;
    const yEnd = propagate(eph, ANCHOR.heo.t, heo, tEnd, { record: rec?.heo0 });
    const thrustAcc = (tt, yy, acc) => {
      const m = mEnd + mdot * (tEnd - tt), v = Math.hypot(yy[3], yy[4], yy[5]);
      const pitch = p0 + p1 * (tt - tMid), cp = Math.cos(pitch), sp = Math.sin(pitch);
      _vv[0] = yy[3]; _vv[1] = yy[4]; _vv[2] = yy[5];
      cross(yy, _vv, _n); cross(_vv, _n, _o); unit(_o, _o);     // 軌道面の中で、進行方向に直交して外へ向く向き
      for (let k = 0; k < 3; k++) acc[k] = ICPS.thrust / m * (cp * yy[3 + k] / v + sp * _o[k]);
    };
    const yArb = propagate(eph, tEnd, yEnd, EV.arb, { extra: thrustAcc, record: rec?.arb, maxStep: 5 });
    const yPrm = propagate(eph, EV.arb, yArb, EV.prm, { record: rec?.leo2 });
    const yPrmBefore = Float64Array.from(yPrm);
    const v = Math.hypot(yPrm[3], yPrm[4], yPrm[5]);
    for (let k = 0; k < 3; k++) yPrmBefore[3 + k] -= prmDv * yPrm[3 + k] / v;
    const yMeco = propagate(eph, EV.prm, yPrmBefore, EV.meco, { record: rec?.leo1 });
    return { yArb, yPrmBefore, yMeco };
  };
  const launchResidual = x => {
    const c = chainBack(x);
    const oArb = orbitOf(c.yArb, c.yArb.subarray(3)), oPrm = orbitOf(c.yPrmBefore, c.yPrmBefore.subarray(3));
    const yM = c.yMeco, plane = unit(cross(yM, yM.subarray(3), [0, 0, 0]));
    const upM = unit(yM), tangM = unit(cross(plane, upM, [0, 0, 0]));
    const { y } = flyAscent(eph, { kick: x[4], A: x[5], B: x[6], thrustScale: THRUST_CAL }, plane);
    const u = unit(y), tg = unit(cross(plane, u, [0, 0, 0]));
    const along = Math.atan2(dot(cross(upM, u, [0, 0, 0]), plane), dot(upM, u));   // 軌道に沿った位置のずれ [rad]
    return [
      oArb.apogee - 2223e3, oArb.perigee - 185e3, oPrm.perigee - 27e3,
      norm(y) - norm(yM), dot(y.subarray(3), u) - dot(yM.subarray(3), upM), dot(y.subarray(3), tg) - dot(yM.subarray(3), tangM),
      along * norm(yM),
    ];
  };
  // 実際に解くのは 6 つ（p1 = 0 に固定し、「ARB の前の遠地点 = 2,223 km」の条件を外す）。2,223 km は打ち上げ前の
  // 計画値で、これを固定すると MECO の地点が実際の上昇では届かない所（約 500 km 先）になる。実績の時刻（MECO・PRM・
  // ARB の開始）を信じて、遠地点の高さは解の結果として出す
  const expand = x => [x[0], x[1], 0, x[2], x[3], x[4], x[5]];
  const launch = newton(x => launchResidual(expand(x)).slice(1), LAUNCH_GUESS,
    [2, 0.005, 0.05, 1e-3, 5e-3, 2e-5], [500, 300, 100, 0.5, 0.5, 500], 40, [60, 0.1, 10, 0.01, 0.15, 4e-4]);
  yield 0.45;
  const lx = expand(launch.x);
  const rec = { heo0: [], arb: [], leo2: [], leo1: [] };
  const chain = chainBack(lx, rec);
  const yMeco = chain.yMeco;
  const plane = unit(cross(yMeco, yMeco.subarray(3), [0, 0, 0]));
  const recAscent = [];
  const ascent = flyAscent(eph, { kick: lx[4], A: lx[5], B: lx[6], thrustScale: THRUST_CAL }, plane, recAscent);
  // 上昇の終わりと、遡った MECO の状態のわずかな差（許容の範囲）は、つなぎ目で遡った側へそろえる
  log.mecoOffPlane = Math.abs(dot(ascent.y, plane));
  log.padOffPlane = Math.abs(dot(padState(T0), plane));
  {
    const tail = recAscent.slice(-60);      // 最後の 30 秒で寄せる
    easeInto(tail, yMeco);
    const last = recAscent[recAscent.length - 1];
    for (let j = 3; j < 6; j++) last[1 + j] = yMeco[j];
  }
  log.launch = { ok: launch.ok, iterations: launch.iterations, x: lx, residual: launch.residual };
  log.arbDuration = lx[0]; log.arbPitch = lx[1]; log.arbPitchRate = lx[2]; log.prmDv = lx[3];
  log.preArb = orbitOf(chain.yArb, chain.yArb.subarray(3));
  log.mecoTarget = { orbit: orbitOf(yMeco, yMeco.subarray(3)), alt: norm(yMeco) - R_EARTH, speed: norm(yMeco.subarray(3)) };
  log.maxQ = { q: ascent.maxQ, t: ascent.tMaxQ };
  const recArbBurn = rec.arb, recArbCoast = rec.heo0, recLeo2 = rec.leo2, recLeo1 = rec.leo1;
  yield 0.55;

  // ---- 高軌道: 実データの起点から TLI まで ----
  // 途中に、実データに入っている小さな噴射が 2 つある（ICPS からの離脱 03:25 UTC、Orion の近地点上昇 11:30 UTC）。
  // 噴射そのものは計算せず、噴射の後の実データを起点にした区間へ乗り換える
  const recHeoA = [];
  propagate(eph, ANCHOR.heo.t, heo, EV.uss, { record: recHeoA });
  const heoMid = stateOf(ANCHOR.heoMid);
  const recHeoM0 = [], recHeoM1 = [];
  propagate(eph, ANCHOR.heoMid.t, heoMid, EV.uss, { record: recHeoM0 });         // 遡る
  propagate(eph, ANCHOR.heoMid.t, heoMid, EV.prb, { record: recHeoM1 });
  const recHeoM = recHeoM0.slice().reverse().concat(recHeoM1.slice(1));
  const preTli = stateOf(ANCHOR.preTli);
  const recHeoB = [];
  propagate(eph, ANCHOR.preTli.t, preTli, EV.prb, { record: recHeoB });          // 遡る
  const recToTli = [];
  const yTliStart = propagate(eph, ANCHOR.preTli.t, preTli, EV.tliStart, { record: recToTli });
  // ---- TLI: 噴射の終わりの状態（実データを遡ったもの）に速度が合う、一定の向きの推力を解く ----
  const postTli = stateOf(ANCHOR.postTli);
  const yTliEnd = propagate(eph, ANCHOR.postTli.t, postTli, EV.tliEnd);
  const tliDur = EV.tliEnd - EV.tliStart;
  const tliBurn = (a, record) => propagate(eph, EV.tliStart, yTliStart, EV.tliEnd, { extra: (tt, yy, acc) => { acc[0] = a[0]; acc[1] = a[1]; acc[2] = a[2]; }, record, maxStep: 5 });
  const dv0 = [0, 1, 2].map(k => (yTliEnd[3 + k] - yTliStart[3 + k]) / tliDur);
  const tliSol = newton(a => { const y = tliBurn(a); return [y[3] - yTliEnd[3], y[4] - yTliEnd[4], y[5] - yTliEnd[5]]; }, dv0, [1e-3, 1e-3, 1e-3], [0.01, 0.01, 0.01]);
  const recTli = [];
  const yTliSim = tliBurn(tliSol.x, recTli);
  log.tli = { dv: norm(tliSol.x) * tliDur, positionGap: Math.hypot(yTliSim[0] - yTliEnd[0], yTliSim[1] - yTliEnd[1], yTliSim[2] - yTliEnd[2]) };
  // 噴射の終わりで、位置を実データの側へそろえる（噴射の間に少しずつ寄せる。向きを一定と置いた近似のぶんの差）
  easeInto(recTli, yTliEnd);
  // 高軌道の区間のつなぎ目（噴射の時刻）でも、前の区間の終わりを次の区間の始まりへそろえる
  const gapTo = (a, b) => Math.hypot(...[1, 2, 3].map(j => a[a.length - 1][j] - b[j]));
  log.heoGap = Math.max(gapTo(recHeoA, recHeoM[0]), gapTo(recHeoM, recHeoB[recHeoB.length - 1]));
  easeInto(recHeoA, recHeoM[0].slice(1));
  easeInto(recHeoM, recHeoB[recHeoB.length - 1].slice(1));
  yield 0.65;

  // ---- 月へ: 行きの軌道修正（OTC）で、月最接近の位置を実際に合わせる ----
  const recOut1 = [];
  const yOtc = propagate(eph, EV.tliEnd, yTliEnd, EV.otc, { record: recOut1 });
  const moonAt = t => eph.at(eph.moon, t, [0, 0, 0]);
  const flybyMiss = dv => {
    const y0 = Float64Array.from(yOtc); y0[3] += dv[0]; y0[4] += dv[1]; y0[5] += dv[2];
    const y = propagate(eph, EV.otc, y0, TARGET.flyby.t), m = moonAt(TARGET.flyby.t);
    return [0, 1, 2].map(k => y[k] - m[k] - TARGET.flyby.relMoon[k]);
  };
  log.flybyMissBefore = norm(flybyMiss([0, 0, 0]));
  const otc = newton(flybyMiss, [0, 0, 0], [0.01, 0.01, 0.01], [1000, 1000, 1000]);
  log.otcDv = norm(otc.x); log.otcOk = otc.ok;
  yield 0.8;
  const yOtcAfter = Float64Array.from(yOtc); for (let k = 0; k < 3; k++) yOtcAfter[3 + k] += otc.x[k];
  const recOut2 = [];
  const yRtc = propagate(eph, EV.otc, yOtcAfter, EV.rtc, { record: recOut2 });

  // ---- 地球へ: 帰りの軌道修正（RTC）で、再突入の位置を実際に合わせる ----
  const entryMiss = dv => {
    const y0 = Float64Array.from(yRtc); y0[3] += dv[0]; y0[4] += dv[1]; y0[5] += dv[2];
    const y = propagate(eph, EV.rtc, y0, TARGET.entry.t);
    return [0, 1, 2].map(k => y[k] - TARGET.entry.r[k]);
  };
  log.entryMissBefore = norm(entryMiss([0, 0, 0]));
  const rtc = newton(entryMiss, [0, 0, 0], [0.01, 0.01, 0.01], [2000, 2000, 2000]);
  log.rtcDv = norm(rtc.x); log.rtcOk = rtc.ok;
  yield 0.92;
  const yRtcAfter = Float64Array.from(yRtc); for (let k = 0; k < 3; k++) yRtcAfter[3 + k] += rtc.x[k];
  const recBack = [];
  // 高度 122 km（大気圏再突入）まで積分する
  let yEntry = propagate(eph, EV.rtc, yRtcAfter, TARGET.entry.t, { record: recBack });
  let tEntry = TARGET.entry.t;
  while (norm(yEntry) - R_EARTH > 122e3 && tEntry < TARGET.entry.t + 600) {
    rk4(eph, tEntry, yEntry, 1, null); tEntry += 1;
    recBack.push([tEntry, yEntry[0], yEntry[1], yEntry[2], yEntry[3], yEntry[4], yEntry[5]]);
  }
  log.entry = { t: tEntry, speed: norm(yEntry.subarray(3)), alt: norm(yEntry) - R_EARTH, y: Float64Array.from(yEntry) };

  // ---- 再突入〜着水: 空気抵抗と揚力で減速し、パラシュートで降りる ----
  //      未知数 3 つ（浅く上る長さ until、後半の減速 g、バンクを左右に切り替える時刻）を、条件 3 つ（着水の時刻、
  //      着水地点の、突入点から実際の着水地点へ向かう大円に沿った距離と、そこからの横のずれ）が実績に合うよう解く
  const entryPoint = (() => {
    const M = earthMatrix(tEntry, new Float64Array(9)), b = mulMTV(M, yEntry, [0, 0, 0]), rr = norm(b);
    return { lat: Math.asin(b[2] / rr) / DEG, lon: Math.atan2(b[1], b[0]) / DEG };
  })();
  const realRange = alongCross(entryPoint, SPLASH, SPLASH)[0];
  const fly = (x, side) => {
    const s = flyEntry(eph, tEntry, yEntry, null, { until: x[0], g: x[1], side, rev: [x[2]] });
    const [along, crossTrack] = alongCross(entryPoint, SPLASH, s);
    return [along - realRange, crossTrack, s.t - SPLASH.t];
  };
  // 出発点（残差の地形を見て決めた。docs/mission.md の「再突入の誘導」）:
  // 1) 初めに傾ける側: 切り替えずに右・左それぞれへ傾けたまま飛んだ時の横のずれの中ほど（揚力を横へ使わない時の
  //    ずれ）を見て、目標のある側へ傾けて突入する（実機の誘導と同じ考え方）
  const [gu, gg] = ENTRY_GUESS;
  const noRev = s => fly([gu, gg, Infinity], s)[1];
  const side = noRev(1) + noRev(-1) < 0 ? 1 : -1;
  // 2) 切り替えの時刻: 前半（浅く上る間）が終わった後を粗く総当たりし、横のずれの符号が変わる所を線形に補う。
  //    浅く上る間に切り替えると、揚力が真上を向く間に大気の外へ跳ね上がることがあるので、そこは探さない
  let tRev = null;
  for (let tr = gu + 30, prev = null; tr <= 600 && tRev === null; tr += 30) {
    const r = fly([gu, gg, tr], side);
    if (prev && Math.abs(r[2]) < 120 && Math.sign(r[1]) !== Math.sign(prev[1])) tRev = tr - 30 * r[1] / (r[1] - prev[1]);
    prev = Math.abs(r[2]) < 120 ? r : null;
  }
  const guideSol = newton(x => fly(x, side), [gu, gg, tRev ?? 300], [3, 0.05, 3], [500, 500, 2], 30, [10, 0.3, 40]);
  const guide = { until: guideSol.x[0], g: guideSol.x[1], side, rev: [guideSol.x[2]] };
  const recEntry = [];
  log.splash = flyEntry(eph, tEntry, yEntry, recEntry, guide);
  log.splash.guide = guide; log.splash.ok = guideSol.ok;
  log.splash.range = realRange;
  log.splash.miss = groundDistance(log.splash.lat, log.splash.lon, SPLASH.lat, SPLASH.lon);
  [log.splash.alongMiss, log.splash.crossMiss] = alongCross(entryPoint, SPLASH, log.splash);
  log.splash.alongMiss -= realRange;

  // ---- 見どころの値: 月最接近と、地球からの最大距離（記録の中から探す） ----
  {
    let best = Infinity, bestT = 0, far = 0, farT = 0;
    const m = [0, 0, 0];
    for (const row of recOut2.concat(recBack)) {
      eph.at(eph.moon, row[0], m);
      const d = Math.hypot(row[1] - m[0], row[2] - m[1], row[3] - m[2]), r = Math.hypot(row[1], row[2], row[3]);
      if (d < best) { best = d; bestT = row[0]; }
      if (r > far) { far = r; farT = row[0]; }
    }
    log.flyby = { t: bestT, altitude: best - R_MOON, distance: best };
    log.farthest = { t: farT, distance: far };
  }

  // ---- 区間をつなぐ ----
  const rev = a => a.slice().reverse();
  segs.push({ name: 'ascent', rec: recAscent });
  segs.push({ name: 'leo1', rec: rev(recLeo1) });                 // MECO → PRM（27 × 2,223 km）
  segs.push({ name: 'leo2', rec: rev(recLeo2) });                 // PRM → ARB（185 × 2,223 km）
  segs.push({ name: 'arb', rec: rev(recArbBurn) });               // 遠地点上昇噴射
  segs.push({ name: 'heo0', rec: rev(recArbCoast) });             // ARB の終わり → 実データの起点
  segs.push({ name: 'heoA', rec: recHeoA });                      // → ICPS からの離脱噴射
  segs.push({ name: 'heoM', rec: recHeoM });                      // → Orion の近地点上昇噴射
  segs.push({ name: 'heoB', rec: rev(recHeoB).concat(recToTli.slice(1)) });   // → TLI
  segs.push({ name: 'tli', rec: recTli });
  segs.push({ name: 'out1', rec: recOut1 });
  segs.push({ name: 'out2', rec: recOut2 });
  segs.push({ name: 'back', rec: recBack });
  segs.push({ name: 'entry', rec: recEntry });
  log.tliEnd = EV.tliEnd;
  const mission = new Mission(eph, segs, log);
  log.occultation = earthOccultation(mission);
  yield 1;
  return mission;
}

// 打ち上げ〜高軌道の連立方程式の出発点（解は発射の条件で決まり、毎回ほぼ同じ所に収束する）:
// [ARB の長さ s, 推力の傾き rad, PRM の ΔV m/s, kick rad, A, B]
export const LAUNCH_GUESS = [1166, 0.572, 46.8, 0.0215, 0.467, -0.00075];
// 再突入の誘導の出発点 [浅く上る長さ s, 後半の減速 G]（総当たりで見た残差の地形から。解はこの近くに収束する）
export const ENTRY_GUESS = [126, 2.7];
// 推力の較正: ここの簡単なモデル（SRB の推力曲線・操舵の損失）は実機より少し性能が高く出るので、3% 絞る。
// SRB 分離の時の高度（約 50 km）と速度（約 1.3 km/s）が、公表されている実績に近くなる値
const THRUST_CAL = 0.97;

// ---------------------------------------------------------------------------
// 計算済みのミッション（時刻 → 状態を引く）
// ---------------------------------------------------------------------------
export class Mission {
  constructor(eph, segs, log) {
    this.eph = eph;
    this.log = log;
    this.t0 = T0;
    // 区間を 1 本の配列にまとめる（区間の境目は、前の区間の終わりと次の区間の始めが同じ時刻で並ぶ）
    let n = 0;
    for (const s of segs) n += s.rec.length;
    this.n = n;
    this.t = new Float64Array(n);
    this.y = new Float64Array(n * 6);
    this.segStart = [];
    let k = 0;
    for (const s of segs) {
      this.segStart.push({ name: s.name, i: k, t: s.rec[0][0] });
      for (const row of s.rec) { this.t[k] = row[0]; for (let j = 0; j < 6; j++) this.y[k * 6 + j] = row[1 + j]; k++; }
    }
    this.tStart = this.t[0];
    this.tEnd = this.t[n - 1];
    this._i = 0;
  }

  /**
   * 時刻 t の地心の状態（位置 3・速度 3）を out に入れる。打ち上げ前は発射台、記録の終わり以降は最後の状態。
   */
  stateAt(t, out) {
    if (t <= this.tStart) return padState(t, out);
    // 着水の後は、海面の同じ場所に浮かんで、地球と一緒に回る
    if (t >= this.tEnd) return groundState(t, this.log.splash.lat, this.log.splash.lon, out);
    // 前回の位置の近くから探す（再生中はほぼ隣）
    let i = this._i;
    if (!(this.t[i] <= t && t < this.t[i + 1])) {
      let lo = 0, hi = this.n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (this.t[mid] <= t) lo = mid; else hi = mid; }
      i = lo;
      // 同じ時刻が並ぶ境目（区間のつなぎ目・瞬間的な噴射）では、後ろ側の区間を使う
      while (i < this.n - 2 && this.t[i + 1] <= t) i++;
    }
    this._i = i;
    const h = this.t[i + 1] - this.t[i];
    if (h <= 0) { for (let j = 0; j < 6; j++) out[j] = this.y[(i + 1) * 6 + j]; return out; }
    const x = (t - this.t[i]) / h, x2 = x * x, x3 = x2 * x;
    const a = i * 6, b = a + 6;
    const h00 = 2 * x3 - 3 * x2 + 1, h10 = (x3 - 2 * x2 + x) * h, h01 = -2 * x3 + 3 * x2, h11 = (x3 - x2) * h;
    const d00 = (6 * x2 - 6 * x) / h, d10 = 3 * x2 - 4 * x + 1, d11 = 3 * x2 - 2 * x;
    const y = this.y;
    for (let j = 0; j < 3; j++) {
      out[j] = h00 * y[a + j] + h10 * y[a + 3 + j] + h01 * y[b + j] + h11 * y[b + 3 + j];
      out[3 + j] = d00 * (y[a + j] - y[b + j]) + d10 * y[a + 3 + j] + d11 * y[b + 3 + j];
    }
    return out;
  }

  /**
   * 再突入の間の、時刻 t のバンク角 [rad]。0 = 揚力が真上（耐熱シールドの向きから見て、機体の頂部の側が上）、
   * 正 = 大気に対する進行方向の右へ傾ける。誘導していない時（突入の前・秒速 600 m より遅い・着水の後）は null。
   */
  entryBankAt(t) {
    const bank = this.log.splash?.bank;
    if (!bank || t < bank[0][0] || t >= bank[bank.length - 1][0]) return null;
    let lo = 0, hi = bank.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (bank[mid][0] <= t) lo = mid; else hi = mid; }
    const [t0, a] = bank[lo], [t1, b] = bank[hi];
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    // 真下（±π）をまたぐ時は、回った向きのまま補ってから −π〜π に戻す
    const d = b - a - 2 * Math.PI * Math.round((b - a) / (2 * Math.PI));
    const x = a + d * (t - t0) / (t1 - t0);
    return x - 2 * Math.PI * Math.round(x / (2 * Math.PI));
  }
}

export { DEG, mulMTV, R_MOON };
