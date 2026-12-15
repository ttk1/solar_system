// 重力多体問題の積分器。THREE・DOM に依存しない（Node のテストからも読む）。
//
//  - 状態は SI 単位（m, m/s）。座標系は黄道面・J2000.0、原点は太陽系重心。
//  - 重力はニュートンの万有引力（瞬時作用）＋ 太陽による一般相対論 1PN（Schwarzschild）補正。
//  - 積分は 4 次のシンプレクティックな分割（step は Blanes & Moan の 6 段で力を 7 回、stepLight は Yoshida で 3 回評価。
//    係数と出典は下）。どちらも時間対称なので、負の dt（逆回し）でも順方向と同じ精度で進む。
//  - 重力は質量 × G ではなく、各天体の GM を直接使う。太陽の GM は、質量の減少のぶん時間とともに減らす（SUN_GM_RATE）。
//  - 試験粒子（彗星など）: 全天体から重力を受けるが、天体側へは影響しない。

import { AU, DAY, YEAR, DEG, C_LIGHT, OBLIQUITY_J2000 } from './constants.js';
import { earthPole } from './orientation.js';

// 地球の J2 と、その値の基準の半径（DE440 の値）
const EARTH_J2 = 1.0826254e-3;
const EARTH_J2_RADIUS = 6378136.6;
// 月の形（重力場の 2 次の項）と、その値の基準の半径。JPL の暦 DE441 のヘッダーの定数 J2M・C22M・AM
// （https://ssd.jpl.nasa.gov/ftp/eph/planets/ascii/de441/header.441、2026-12-14 に取得）
const MOON_J2 = 2.03214360135e-4;
const MOON_C22 = 2.2380850528e-5;
const MOON_FIGURE_RADIUS = 1738000;
// 地球の自転の角速度 [rad/s]（地球回転角の定義式の、1 日あたりの回転数から。orientation.js と同じ値）
const EARTH_SPIN = 2 * Math.PI * 1.00273781191135448 / DAY;
// 地球の潮汐の強さ: ラブ数 k2 × 遅れの時間 [s]（下の accel の「潮汐」）。測って決めた値で、決め方は docs/implementation.md の「物理」
const TIDE_K2_DT = 181.4;
// 太陽の GM の変化の割合 [1/年]（核融合と太陽風で質量が減る）。DE441 のヘッダーの定数 GMSDOT（出典は上の J2M と同じ）。
// 基準の時刻は J2000.0 とした（元期との差の半日は、効かない大きさ）。太陽が軽くなると惑星の公転は遅くなるので、
// 入れないと、惑星が元期から離れるほど（過去にも未来にも）軌道の上を先へ進みすぎる。時間の 2 乗で育ち、地球で
// 1000 年に 約 85 km（測った数字は docs/implementation.md の「物理」）
const SUN_GM_RATE = -9e-14;
// 太陽の J2 と、その値の基準の半径（DE441 のヘッダーの J2SUN・ASUN。出典は上と同じ）。北極の向きは、太陽の天体データの
// pole（IAU の値）を使う。効くのは水星（無いと 100 年に 約 12 km 遅れる）で、金星・地球は 100 年に 1〜3 km
const SUN_J2 = 2.1961391516529825e-7;
const SUN_J2_RADIUS = 696000e3;

// 積分の 1 ステップ = 位置の更新（ドリフト）と速度の更新（キック）を交互に並べた、対称な合成（時間を逆にすると戻る）。
//
// ふだんの step: Blanes & Moan (2002) の、RKN 型の 4 次・6 段の対称な分割（速度 7 回・位置 6 回。力の計算 7 回）:
//   K(b1) D(a1) K(b2) D(a2) K(b3) D(a3) K(b4) D(a3) K(b3) D(a2) K(b2) D(a1) K(b1)
// 係数の出典: S. Blanes, P.C. Moan, "Practical symplectic partitioned Runge–Kutta and Runge–Kutta–Nyström methods",
// J. Comput. Appl. Math. 142 (2002) 313–330。数値は、著者による Acta Numerica 2024 の総説（S. Blanes, F. Casas,
// A. Murua, "Splitting methods for differential equations", Table 8.3）の補足の係数の一覧 coefsRKN.m の s=6, sa=1
// （https://www.gicas.uji.es/SplittingMethods.html から、2026-12-14 に取得）。
// 同じ 4 次でも、打ち切りの誤差の係数が Yoshida よりずっと小さく、月の誤差が同じになる刻みが 約 10 倍に延びる
// （力の計算の回数は、同じ時間を進めるのに 約 3 分の 1。測った数字は docs/implementation.md の「物理」）。
// RKN 型の係数は「速度の更新が位置だけで決まる」ことを前提に選ばれているが、4 次の条件は一般の分割と同じなので、
// 速度に依存する相対論の項（_kick の中で陰的中点法）があっても 4 次のまま（刻みを半分にして 16 分の 1 になることを確かめた）
const RKN_B1 = 8.298440641740515e-2, RKN_B2 = 0.396309801498368, RKN_B3 = -3.905630492234859e-2;
const RKN_A1 = 0.245298957184271, RKN_A2 = 0.604872665711080;
const RKN_B4 = 1 - 2 * (RKN_B1 + RKN_B2 + RKN_B3), RKN_A3 = 1 / 2 - (RKN_A1 + RKN_A2);
const RKN_K = [RKN_B1, RKN_B2, RKN_B3, RKN_B4, RKN_B3, RKN_B2, RKN_B1];
const RKN_D = [RKN_A1, RKN_A2, RKN_A3, RKN_A3, RKN_A2, RKN_A1];
// 軽い step（stepLight）: Yoshida (1990) の 4 次（力の計算 3 回）。打ち切りの誤差は大きいが、1 回が軽いので、
// 刻みが短い時（探索の 1 時間・2 分刻み）はこちらが速い。位置の更新 c、速度の更新 d
const W1 = 1 / (2 - Math.cbrt(2));
const W0 = -Math.cbrt(2) * W1;
const Y_C = [W1 / 2, (W0 + W1) / 2, (W0 + W1) / 2, W1 / 2];
const Y_D = [W1, W0, W1];
const INV_C2 = 1 / (C_LIGHT * C_LIGHT);
// 地球と月の 1PN（_kickEarthMoon）の作業用: 太陽・地球・月の番号、GM、速度、ポテンシャル、求めた加速度
const _emIdx = [0, 0, 0], _emMu = [0, 0, 0], _emV = new Float64Array(9), _emU = [0, 0, 0], _emOut = new Float64Array(9);

export class NBody {
  /**
   * @param {{gm:number,pos:number[],vel:number[]}[]} bodies 先頭が太陽。pos [AU], vel [AU/day]
   * @param {{pos:number[],vel:number[]}[]} [particles] 試験粒子（彗星）。同じ単位・同じ座標系
   */
  constructor(bodies, particles = []) {
    this.bodies = bodies;
    this.particles = particles;
    this.n = bodies.length;
    this.gm = new Float64Array(this.n);
    this.p = new Float64Array(this.n * 3);
    this.v = new Float64Array(this.n * 3);
    this.a = new Float64Array(this.n * 3);
    // 試験粒子。重力源にするのは先頭の particleSources 個の天体（既定は全部。彗星には冥王星・小惑星の
    // 影響はごく小さいので、アプリでは太陽・惑星・月だけにして計算を軽くする）
    this.particleSources = this.n;
    const maxParticles = particles.length;
    this.np = 0;
    this.pp = new Float64Array(maxParticles * 3);
    this.pv = new Float64Array(maxParticles * 3);
    this.pa = new Float64Array(maxParticles * 3);
    /** 経過シミュレーション秒（元期からの TDB 秒） */
    this.t = 0;
    /** 実験用の倍率: 全天体の GM に掛ける（重力定数を変えるのと同じ） */
    this.gMul = 1;
    /** 実験用の倍率: 太陽の GM だけに掛ける */
    this.sunMul = 1;
    // 地球の扁平（J2）を月にだけ効かせる。地球の北極の向き（歳差で動く）はステップごとに更新する
    this.iEarth = bodies.findIndex(b => b.id === 'earth');
    this.iMoon = bodies.findIndex(b => b.id === 'moon');
    this.earthPole = new Float64Array(3);
    /** 地球と月を、太陽・地球・月の 3 体の 1PN の式で進めるか（偽にすると、太陽だけを相手にした補正。効き目を確かめるテスト用） */
    this.earthMoonPN = true;
    /** 月の形（J2・C22）の引力の倍率（0 で切る。効き目を確かめるテスト用） */
    this.moonFigure = 1;
    /** 地球の潮汐の強さ（k2 × 遅れの時間 [s]。0 で切る） */
    this.tideK2Dt = TIDE_K2_DT;
    /** 太陽の GM の変化の割合 [1/年]（0 で切る。効き目を確かめるテスト用） */
    this.sunGMRate = SUN_GM_RATE;
    /** 太陽の J2 の倍率（0 で切る。効き目を確かめるテスト用） */
    this.sunJ2 = 1;
    // 太陽の北極の向き（黄道 J2000 の単位ベクトル）。IAU の赤経・赤緯（ICRF）を、x 軸まわりに −ε0 回して黄道へ
    const sp = bodies[0].pole;
    this.sunPole = new Float64Array(3);
    if (sp) {
      const cd = Math.cos(sp.dec * DEG), x = cd * Math.cos(sp.ra * DEG), y = cd * Math.sin(sp.ra * DEG), z = Math.sin(sp.dec * DEG);
      const ce = Math.cos(OBLIQUITY_J2000), se = Math.sin(OBLIQUITY_J2000);
      this.sunPole.set([x, ce * y + se * z, -se * y + ce * z]);
    }
    this.reset();
  }

  /** 全天体を元期の状態へ戻す。試験粒子は消す。重心の位置と速度を 0 にそろえる */
  reset() {
    const { n, bodies, gm, p, v } = this;
    for (let i = 0; i < n; i++) {
      const b = bodies[i];
      gm[i] = b.gm;
      for (let k = 0; k < 3; k++) {
        p[i * 3 + k] = b.pos[k] * AU;
        v[i * 3 + k] = b.vel[k] * AU / DAY;
      }
    }
    this._setTime(0);
    // 入力はすでに重心基準だが、丸めで残るわずかなずれを取り除く（重みは GM）
    let tot = 0;
    const c = [0, 0, 0], cv = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      tot += gm[i];
      for (let k = 0; k < 3; k++) { c[k] += gm[i] * p[i * 3 + k]; cv[k] += gm[i] * v[i * 3 + k]; }
    }
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) { p[i * 3 + k] -= c[k] / tot; v[i * 3 + k] -= cv[k] / tot; }
    }
    // 試験粒子も元期の状態へ（天体と同じだけ原点をずらす）
    const { particles, pp, pv } = this;
    this.np = particles.length;
    for (let q = 0; q < particles.length; q++) {
      for (let k = 0; k < 3; k++) {
        pp[q * 3 + k] = particles[q].pos[k] * AU - c[k] / tot;
        pv[q * 3 + k] = particles[q].vel[k] * AU / DAY - cv[k] / tot;
      }
    }
    this.t = 0;
    this.accel();
  }

  /**
   * 時刻で変わる量（地球の北極の向き、太陽の GM）を、時刻 t の値にする。step では、ステップの中点の時刻の値を使う
   * （前へ進めても後ろへ戻しても同じ値になり、時間対称が崩れない）
   */
  _setTime(t) {
    earthPole(t, this.earthPole);
    this.gm[0] = this.bodies[0].gm * (1 + this.sunGMRate * (t - 0.5 * DAY) / YEAR);
  }

  /** 天体だけ（試験粒子なし）の複製を作る。探索はこの複製の上で進め、本体の状態を汚さない */
  clone() {
    const s = new NBody(this.bodies);
    s.copyFrom(this);
    return s;
  }

  /** other の天体の状態・時刻・倍率を写す（試験粒子は写さない） */
  copyFrom(other) {
    this.p.set(other.p); this.v.set(other.v); this.a.set(other.a); this.earthPole.set(other.earthPole); this.gm.set(other.gm);
    this.t = other.t; this.gMul = other.gMul; this.sunMul = other.sunMul;
    this.earthMoonPN = other.earthMoonPN; this.moonFigure = other.moonFigure; this.tideK2Dt = other.tideK2Dt;
    this.sunGMRate = other.sunGMRate; this.sunJ2 = other.sunJ2;
    return this;
  }

  /** 太陽の実効 GM（倍率込み） */
  get sunGM() { return this.gm[0] * this.gMul * this.sunMul; }

  /** 現在の位置・速度から加速度を計算する */
  accel() {
    const { n, gm, p, v, a, gMul, sunMul } = this;
    a.fill(0);
    for (let i = 0; i < n; i++) {
      const ix = i * 3;
      const gi = (i === 0 ? gm[0] * sunMul : gm[i]) * gMul;
      const pix = p[ix], piy = p[ix + 1], piz = p[ix + 2];
      for (let j = i + 1; j < n; j++) {
        const jx = j * 3;
        const dx = p[jx] - pix, dy = p[jx + 1] - piy, dz = p[jx + 2] - piz;
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 === 0) continue;
        const inv = 1 / (r2 * Math.sqrt(r2));
        const fj = gm[j] * gMul * inv;   // i が j から受ける
        const fi = gi * inv;             // j が i から受ける
        a[ix] += fj * dx; a[ix + 1] += fj * dy; a[ix + 2] += fj * dz;
        a[jx] -= fi * dx; a[jx + 1] -= fi * dy; a[jx + 2] -= fi * dz;
      }
    }
    // 太陽の扁平（J2）が天体に及ぼす力と、その反作用（式は下の地球の J2 と同じ。試験粒子には効かせない）。
    // 実験で太陽の質量か重力を 0 にした時は、力も 0 なので飛ばす（反作用の割り算で 0 で割らない）
    const gs = gm[0] * sunMul * gMul;
    if (this.sunJ2 !== 0 && gs > 0) {
      const s = this.sunPole;
      const c0 = 1.5 * this.sunJ2 * SUN_J2 * gs * SUN_J2_RADIUS * SUN_J2_RADIUS;
      for (let i = 1; i < n; i++) {
        const ix = i * 3;
        const rx = p[ix] - p[0], ry = p[ix + 1] - p[1], rz = p[ix + 2] - p[2];
        const r2 = rx * rx + ry * ry + rz * rz;
        if (r2 === 0) continue;
        const z = rx * s[0] + ry * s[1] + rz * s[2];
        const k = c0 / (r2 * r2 * Math.sqrt(r2)), f = 5 * z * z / r2 - 1;
        const ax = k * (f * rx - 2 * z * s[0]), ay = k * (f * ry - 2 * z * s[1]), az = k * (f * rz - 2 * z * s[2]);
        const back = gm[i] * gMul / gs;
        a[ix] += ax; a[ix + 1] += ay; a[ix + 2] += az;
        a[0] -= ax * back; a[1] -= ay * back; a[2] -= az * back;
      }
    }
    // 地球の扁平（J2）が月に及ぼす力と、その反作用。月の近地点・昇交点の動きと平均運動にわずかに効き、
    // 入れないと月が年に約 0.03° ずつ遅れて、日食・月食の時刻が年に約 0.5 分ずつずれる。
    //   a = (3 J2 μ R² / 2r⁵) [ (5 z²/r² − 1) r − 2 z ŝ ]   （ŝ = 地球の北極、z = r·ŝ、μ = 地球の GM）
    const ie = this.iEarth, im = this.iMoon;
    if (ie >= 0 && im >= 0) {
      const e = ie * 3, m = im * 3, s = this.earthPole;
      const rx = p[m] - p[e], ry = p[m + 1] - p[e + 1], rz = p[m + 2] - p[e + 2];
      const r2 = rx * rx + ry * ry + rz * rz;
      if (r2 > 0) {
        const z = rx * s[0] + ry * s[1] + rz * s[2];
        const k = 1.5 * EARTH_J2 * gm[ie] * gMul * EARTH_J2_RADIUS * EARTH_J2_RADIUS / (r2 * r2 * Math.sqrt(r2));
        const f = 5 * z * z / r2 - 1;
        const ax = k * (f * rx - 2 * z * s[0]), ay = k * (f * ry - 2 * z * s[1]), az = k * (f * rz - 2 * z * s[2]);
        const back = gm[im] / gm[ie];
        a[m] += ax; a[m + 1] += ay; a[m + 2] += az;
        a[e] -= ax * back; a[e + 1] -= ay * back; a[e + 2] -= az * back;
        // 月の形（J2・C22）が地球を引く力と、その反作用。月はいつも同じ面を地球へ向けているので、長い軸が地球を
        // 向いているものとして扱う（月の向きの揺れ（秤動、±8° ほど）は入れない）。すると、月の赤道の上・経度 0° に
        // 地球がある時の式になり、地球と月を結ぶ向きの力（1/r⁴）だけが残る:
        //   引き合う力 = (μ/r²) [1 + 3 (R/r)² (J2/2 + 3 C22)]
        // 引き合いが 1 億分の 1 ほど強くなり、月の公転が 1 億分の 2 ほど速くなる（100 年で、軌道の上の位置にして 約 60 km）
        const kf = this.moonFigure * 3 * (0.5 * MOON_J2 + 3 * MOON_C22) * MOON_FIGURE_RADIUS * MOON_FIGURE_RADIUS * gMul / (r2 * r2 * Math.sqrt(r2));
        const fm = kf * gm[ie], fe = kf * gm[im];
        a[m] -= fm * rx; a[m + 1] -= fm * ry; a[m + 2] -= fm * rz;
        a[e] += fe * rx; a[e + 1] += fe * ry; a[e + 2] += fe * rz;
        // 潮汐: 月が地球に作る潮のふくらみは、地球の自転（月の公転より速い）に引きずられて、月の先へずれる。
        // そのふくらみが月を前へ引き、月は少しずつ遠ざかって、公転が遅くなる（月の平均運動の変化 約 −26″/世紀²）。
        // 遅れの時間が一定の潮汐の式（Mignard 1979, "The evolution of the lunar orbit revisited. I", Moon and Planets 20, 301–315）のうち、いちばん大きい項（地球の自転に比例する項）だけを入れる:
        //   a_月 = 3 k2 Δt Ω μ_月 R⁵ (ŝ × r) / r⁸   （Ω = 地球の自転の角速度、ŝ = 地球の北極、R = 地球の半径）
        // 位置だけで決まる形なので、積分の時間対称は崩れない（エネルギーは保存しない。実際にも、潮汐の摩擦で失われる）
        const r8 = r2 * r2 * r2 * r2;
        const kt = 3 * this.tideK2Dt * EARTH_SPIN * gm[im] * gMul * EARTH_J2_RADIUS ** 5 / r8;
        const tx = kt * (s[1] * rz - s[2] * ry), ty = kt * (s[2] * rx - s[0] * rz), tz = kt * (s[0] * ry - s[1] * rx);
        a[m] += tx; a[m + 1] += ty; a[m + 2] += tz;
        a[e] -= tx * back; a[e + 1] -= ty * back; a[e + 2] -= tz * back;
      }
    }
    // 試験粒子（一般相対論の補正は速度に依存するので、ここではなく _kick で足す）
    const { np, pp, pa } = this;
    for (let q = 0; q < np; q++) {
      const qx = q * 3;
      let ax = 0, ay = 0, az = 0;
      for (let j = 0, ns = this.particleSources; j < ns; j++) {
        const jx = j * 3;
        const dx = p[jx] - pp[qx], dy = p[jx + 1] - pp[qx + 1], dz = p[jx + 2] - pp[qx + 2];
        const r2 = dx * dx + dy * dy + dz * dz;
        if (r2 === 0) continue;
        const f = (j === 0 ? gm[0] * sunMul : gm[j]) * gMul / (r2 * Math.sqrt(r2));
        ax += f * dx; ay += f * dy; az += f * dz;
      }
      pa[qx] = ax; pa[qx + 1] = ay; pa[qx + 2] = az;
    }
  }

  _drift(dt) {
    const { p, v, pp, pv } = this;
    for (let i = 0, m = this.n * 3; i < m; i++) p[i] += v[i] * dt;
    for (let i = 0, m = this.np * 3; i < m; i++) pp[i] += pv[i] * dt;
  }
  // 速度の更新。ニュートンの力（a, pa）に、太陽による一般相対論 1PN（Schwarzschild）補正を足す:
  //   a_GR = GM/(c² r³) [ (4GM/r − u²) r + 4 (r·u) u ]   （r, u は太陽に対する相対位置・速度）
  // 水星の近日点移動（43″/世紀）を再現する標準の形。太陽の項だけを考える。
  //
  // この力は速度に依存するので、更新前の速度で評価すると、刻み幅に比例した偽の接線加速が残る
  // （25 年で月が 170 km、地球が 500 km ずれた。刻みを半分にするとずれも半分になることで気付いた）。
  // 更新の前後の速度の中点で評価する（陰的中点法）と時間対称になり、この誤差が消える。補正は小さいので、
  // 予測 → 中点で評価し直す、の 1 回で倍精度の限界まで収束する。
  _kick(dt) {
    const { n, np, p, v, a, pp, pv, pa, gm } = this;
    const GM = gm[0] * this.sunMul * this.gMul;
    const sx = p[0], sy = p[1], sz = p[2], svx = v[0], svy = v[1], svz = v[2];
    // 地球と月は、太陽・地球・月の 3 体の 1PN の式（EIH）で進める（下の _kickEarthMoon。太陽の速度が変わる前に呼ぶ）
    const ie = this.iEarth, im = this.iMoon, em = ie >= 0 && im >= 0 && this.earthMoonPN;
    if (em) this._kickEarthMoon(dt);
    v[0] += a[0] * dt; v[1] += a[1] * dt; v[2] += a[2] * dt;
    for (let pass = 0; pass < 2; pass++) {
      const P = pass ? pp : p, V = pass ? pv : v, A = pass ? pa : a;
      for (let i = pass ? 0 : 1, m = pass ? np : n; i < m; i++) {
        if (!pass && em && (i === ie || i === im)) continue;
        const ix = i * 3;
        const ax = A[ix], ay = A[ix + 1], az = A[ix + 2];
        const rx = P[ix] - sx, ry = P[ix + 1] - sy, rz = P[ix + 2] - sz;
        const r2 = rx * rx + ry * ry + rz * rz;
        if (r2 === 0) { V[ix] += ax * dt; V[ix + 1] += ay * dt; V[ix + 2] += az * dt; continue; }
        const r = Math.sqrt(r2);
        const k = GM * INV_C2 / (r2 * r), g4 = 4 * GM / r;
        // 予測: 今の速度で評価
        let ux = V[ix] - svx, uy = V[ix + 1] - svy, uz = V[ix + 2] - svz;
        let c1 = k * (g4 - (ux * ux + uy * uy + uz * uz)), c2 = k * 4 * (rx * ux + ry * uy + rz * uz);
        // 中点の速度で評価し直す
        ux += 0.5 * dt * (ax + c1 * rx + c2 * ux);
        uy += 0.5 * dt * (ay + c1 * ry + c2 * uy);
        uz += 0.5 * dt * (az + c1 * rz + c2 * uz);
        c1 = k * (g4 - (ux * ux + uy * uy + uz * uz)); c2 = k * 4 * (rx * ux + ry * uy + rz * uz);
        V[ix] += dt * (ax + c1 * rx + c2 * ux);
        V[ix + 1] += dt * (ay + c1 * ry + c2 * uy);
        V[ix + 2] += dt * (az + c1 * rz + c2 * uz);
      }
    }
  }

  // 地球と月の速度の更新: ニュートンの力に、太陽・地球・月の 3 体の 1PN の補正（EIH の式。β = γ = 1）を足す。
  //
  //   a_A = Σ_B μ_B (r_B − r_A)/r³ · (1/c²)[ −4 U_A − U_B + v_A² + 2 v_B² − 4 v_A·v_B − (3/2)((r_A − r_B)·v_B / r)² + (1/2)(r_B − r_A)·a_B ]
  //       + Σ_B μ_B/(c² r³) [(r_A − r_B)·(4 v_A − 3 v_B)] (v_A − v_B)  +  (7/2) Σ_B μ_B a_B /(c² r)
  //   （A = 地球か月、B = 太陽・地球・月のうち A 以外、U_X = Σ_{C≠X} μ_C / r_XC、a_B = B のニュートンの加速度）
  //
  // 太陽だけを相手にした補正（上の _kick の式）では、地球と月が引き合う力に掛かる補正が抜ける。太陽の重力ポテンシャルの
  // 中にいることと、秒速 30 km で動いていることで、地球と月の引き合いは 1 億分の 6 ほど弱くなる。初期値が同じなら、
  // 月の公転は 1 千万分の 1 ほど遅くなる（26 年で、軌道の上の位置にして 約 100 km）。入れる前は、そのぶん月が進みすぎていた。
  // 速度に依存するので、上と同じく、更新の前後の速度の中点で評価する（太陽・地球・月の 3 つの速度をまとめて）。
  _kickEarthMoon(dt) {
    const { p, v, a, gm, gMul } = this;
    const idx = _emIdx, mu = _emMu, V = _emV, out = _emOut;
    idx[0] = 0; idx[1] = this.iEarth; idx[2] = this.iMoon;
    mu[0] = gm[0] * this.sunMul * gMul; mu[1] = gm[idx[1]] * gMul; mu[2] = gm[idx[2]] * gMul;
    // 3 体の間の距離と、それぞれの場所でのポテンシャル U_X
    for (let x = 0; x < 3; x++) {
      let u = 0;
      for (let c = 0; c < 3; c++) {
        if (c === x) continue;
        const X = idx[x] * 3, Cc = idx[c] * 3;
        u += mu[c] / Math.hypot(p[X] - p[Cc], p[X + 1] - p[Cc + 1], p[X + 2] - p[Cc + 2]);
      }
      _emU[x] = u;
    }
    const pn = () => {
      for (let x = 1; x < 3; x++) {
        const A = idx[x] * 3;
        const vax = V[x * 3], vay = V[x * 3 + 1], vaz = V[x * 3 + 2], va2 = vax * vax + vay * vay + vaz * vaz;
        let ox = 0, oy = 0, oz = 0;
        for (let b = 0; b < 3; b++) {
          if (b === x) continue;
          const Bi = idx[b] * 3;
          const rx = p[A] - p[Bi], ry = p[A + 1] - p[Bi + 1], rz = p[A + 2] - p[Bi + 2];      // r_A − r_B
          const r2 = rx * rx + ry * ry + rz * rz, r = Math.sqrt(r2), k = mu[b] * INV_C2 / (r2 * r);
          const vbx = V[b * 3], vby = V[b * 3 + 1], vbz = V[b * 3 + 2];
          const abx = a[Bi], aby = a[Bi + 1], abz = a[Bi + 2];
          const rvb = (rx * vbx + ry * vby + rz * vbz) / r;
          const s = -4 * _emU[x] - _emU[b] + va2 + 2 * (vbx * vbx + vby * vby + vbz * vbz) - 4 * (vax * vbx + vay * vby + vaz * vbz)
            - 1.5 * rvb * rvb - 0.5 * (rx * abx + ry * aby + rz * abz);
          const w = rx * (4 * vax - 3 * vbx) + ry * (4 * vay - 3 * vby) + rz * (4 * vaz - 3 * vbz);
          const g = 3.5 * mu[b] * INV_C2 / r;
          ox += k * (-rx * s + w * (vax - vbx)) + g * abx;
          oy += k * (-ry * s + w * (vay - vby)) + g * aby;
          oz += k * (-rz * s + w * (vaz - vbz)) + g * abz;
        }
        out[x * 3] = ox; out[x * 3 + 1] = oy; out[x * 3 + 2] = oz;
      }
    };
    // 予測: 今の速度で評価
    for (let x = 0; x < 3; x++) for (let k = 0; k < 3; k++) V[x * 3 + k] = v[idx[x] * 3 + k];
    pn();
    // 中点の速度（太陽は、ニュートンの力だけで）で評価し直す
    for (let k = 0; k < 3; k++) V[k] = v[k] + 0.5 * dt * a[k];
    for (let x = 1; x < 3; x++) for (let k = 0; k < 3; k++) V[x * 3 + k] = v[idx[x] * 3 + k] + 0.5 * dt * (a[idx[x] * 3 + k] + out[x * 3 + k]);
    pn();
    for (let x = 1; x < 3; x++) for (let k = 0; k < 3; k++) v[idx[x] * 3 + k] += dt * (a[idx[x] * 3 + k] + out[x * 3 + k]);
  }

  /**
   * 1 ステップ進める（dt は負でもよい）。Blanes & Moan の 6 段（上の RKN_K・RKN_D）。地球の北極の向きと太陽の GM は、
   * ステップの中点の時刻の値を使う（_setTime）
   */
  step(dt) {
    this._setTime(this.t + 0.5 * dt);
    for (let i = 0; i < 6; i++) {
      this.accel(); this._kick(RKN_K[i] * dt);
      this._drift(RKN_D[i] * dt);
    }
    this.accel(); this._kick(RKN_K[6] * dt);
    this.t += dt;
  }

  /**
   * 1 ステップ進める（軽い版: Yoshida の 4 次、力の計算 3 回）。刻みが短い時（1 時間以下）か、月の位置の精度が
   * 要らない時（惑星直列の探索）に使う。同じ精度なら step の方が 3 倍ほど速い: 26 年に月が 約 0.9 km ずれるのは、
   * こちらは刻み 0.025 日、step は 0.25 日（js/sim/events.js の探索の刻みの説明も見る）
   */
  stepLight(dt) {
    this._setTime(this.t + 0.5 * dt);
    this._drift(Y_C[0] * dt);
    this.accel(); this._kick(Y_D[0] * dt);
    this._drift(Y_C[1] * dt);
    this.accel(); this._kick(Y_D[1] * dt);
    this._drift(Y_C[2] * dt);
    this.accel(); this._kick(Y_D[2] * dt);
    this._drift(Y_C[3] * dt);
    this.t += dt;
  }

  /** 目標の時刻まで、1 ステップ最大 maxDt で進める */
  advanceTo(target, maxDt) {
    const span = target - this.t;
    if (span === 0) return;
    const steps = Math.max(1, Math.ceil(Math.abs(span) / maxDt));
    const dt = span / steps;
    for (let k = 0; k < steps; k++) this.step(dt);
    this.t = target;
  }

  /** i 番目の天体の、j 番目の天体に対する相対位置を out に入れる */
  rel(i, j, out) {
    const p = this.p, a = i * 3, b = j * 3;
    out[0] = p[a] - p[b]; out[1] = p[a + 1] - p[b + 1]; out[2] = p[a + 2] - p[b + 2];
    return out;
  }
  relVel(i, j, out) {
    const v = this.v, a = i * 3, b = j * 3;
    out[0] = v[a] - v[b]; out[1] = v[a + 1] - v[b + 1]; out[2] = v[a + 2] - v[b + 2];
    return out;
  }
  dist(i, j) {
    const p = this.p, a = i * 3, b = j * 3;
    return Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);
  }

  /** 全エネルギー（ニュートンの範囲。質量の代わりに GM を重みに使うので、単位は GM·m²/s²）。保存の確かめ用 */
  energy() {
    const { n, gm, p, v, gMul, sunMul } = this;
    const g = i => (i === 0 ? gm[0] * sunMul : gm[i]) * gMul;
    let e = 0;
    for (let i = 0; i < n; i++) {
      const ix = i * 3;
      e += 0.5 * g(i) * (v[ix] * v[ix] + v[ix + 1] * v[ix + 1] + v[ix + 2] * v[ix + 2]);
      for (let j = i + 1; j < n; j++) e -= g(i) * g(j) / this.dist(i, j);
    }
    return e;
  }
}

/**
 * 物理積分（step）の 1 ステップの上限 [s]（0.2 日 = 4.8 時間）。
 * いちばん厳しいのは月（1 周 27.3 日）: 打ち切りの誤差（刻みの 4 乗に比例）で、26 年に月が軌道の上で、0.4 日なら
 * 約 6 km、0.2 日なら 約 0.4 km ずれる（測った数字は docs/implementation.md の「物理」）
 */
export const PHYS_DT = 0.2 * DAY;

/**
 * 2 体問題の解（ケプラー運動）: 相対位置 r0 [m]・相対速度 v0 [m/s]・中心の GM から、dt 秒後（負なら前）の
 * 位置と速度を out（長さ 6）に入れる。楕円・放物線・双曲線を 1 つの式で扱う（普遍変数の方法）。
 * ほかの天体の引力は入らないので、長い時間では本物の軌道から離れる。軌跡を過去へ遡って描く用（js/render/trails.js）。
 * @param {number} [guess] 普遍変数の出発点（前回の戻り値を渡すと、時刻を少しずつ動かす時に速く収束する）
 * @returns {number} 解いた普遍変数（次の呼び出しの guess に使える）
 */
export function keplerState(r0, v0, mu, dt, out, guess = NaN) {
  const r0m = Math.hypot(r0[0], r0[1], r0[2]);
  if (!(mu > 0) || !(r0m > 0)) {
    // 引力が無い（実験で太陽の質量を 0 にした時など）: 等速直線運動
    for (let k = 0; k < 3; k++) { out[k] = r0[k] + v0[k] * dt; out[3 + k] = v0[k]; }
    return 0;
  }
  const v02 = v0[0] * v0[0] + v0[1] * v0[1] + v0[2] * v0[2];
  const rv = r0[0] * v0[0] + r0[1] * v0[1] + r0[2] * v0[2];
  const alpha = 2 / r0m - v02 / mu, sq = Math.sqrt(mu);      // alpha = 1 / 長半径（双曲線では負）
  let chi = guess;
  if (!Number.isFinite(chi)) {
    chi = sq * Math.abs(alpha) * dt;
    if (alpha < -1e-14 / r0m) {
      // 双曲線: 遠くまで飛ぶ時に、上の出発点だと発散するので、漸近の形から決める
      const s = Math.sign(dt) || 1, a = 1 / alpha;
      const arg = (-2 * mu * alpha * dt) / (rv + s * Math.sqrt(-mu * a) * (1 - r0m * alpha));
      if (arg > 0) chi = s * Math.sqrt(-a) * Math.log(arg);
    }
  }
  let C = 0.5, S = 1 / 6;
  for (let it = 0; it < 60; it++) {
    const z = alpha * chi * chi;
    if (z > 1e-6) { const q = Math.sqrt(z); C = (1 - Math.cos(q)) / z; S = (q - Math.sin(q)) / (q * z); }
    else if (z < -1e-6) { const q = Math.sqrt(-z); C = (Math.cosh(q) - 1) / -z; S = (Math.sinh(q) - q) / (q * -z); }
    else { C = 0.5 - z / 24; S = 1 / 6 - z / 120; }
    const c2 = chi * chi;
    const F = rv / sq * c2 * C + (1 - alpha * r0m) * c2 * chi * S + r0m * chi - sq * dt;
    const dF = rv / sq * chi * (1 - z * S) + (1 - alpha * r0m) * c2 * C + r0m;
    const step = F / dF;
    chi -= step;
    if (Math.abs(step) < 1e-9 * (Math.abs(chi) + 1)) break;
  }
  // 最後の chi で、係数を取り直す
  const z = alpha * chi * chi;
  if (z > 1e-6) { const q = Math.sqrt(z); C = (1 - Math.cos(q)) / z; S = (q - Math.sin(q)) / (q * z); }
  else if (z < -1e-6) { const q = Math.sqrt(-z); C = (Math.cosh(q) - 1) / -z; S = (Math.sinh(q) - q) / (q * -z); }
  else { C = 0.5 - z / 24; S = 1 / 6 - z / 120; }
  const c2 = chi * chi, f = 1 - c2 / r0m * C, g = dt - c2 * chi * S / sq;
  const x = f * r0[0] + g * v0[0], y = f * r0[1] + g * v0[1], zz = f * r0[2] + g * v0[2];
  const rm = Math.hypot(x, y, zz);
  const fd = sq / (rm * r0m) * (z * S - 1) * chi, gd = 1 - c2 / rm * C;
  out[3] = fd * r0[0] + gd * v0[0]; out[4] = fd * r0[1] + gd * v0[1]; out[5] = fd * r0[2] + gd * v0[2];
  out[0] = x; out[1] = y; out[2] = zz;
  return chi;
}

/**
 * 相対位置 r [m]・相対速度 v [m/s]・中心の GM から、接触軌道要素を求める（表示用）。
 * @returns {{a:number,e:number,inc:number,period:number,periapsis:number,apoapsis:number}}
 */
export function osculatingElements(r, v, mu) {
  const rm = Math.hypot(r[0], r[1], r[2]);
  const v2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  const energy = v2 / 2 - mu / rm;
  const a = -mu / (2 * energy);
  const hx = r[1] * v[2] - r[2] * v[1], hy = r[2] * v[0] - r[0] * v[2], hz = r[0] * v[1] - r[1] * v[0];
  const h2 = hx * hx + hy * hy + hz * hz;
  const e = Math.sqrt(Math.max(0, 1 + 2 * energy * h2 / (mu * mu)));
  const inc = Math.acos(Math.max(-1, Math.min(1, hz / Math.sqrt(h2))));
  const period = a > 0 ? 2 * Math.PI * Math.sqrt(a * a * a / mu) : Infinity;
  return { a, e, inc, period, periapsis: a * (1 - e), apoapsis: a > 0 ? a * (1 + e) : Infinity };
}
