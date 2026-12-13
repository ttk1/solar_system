// 実在の彗星の見た目: コマ（核のまわりの光）・塵の尾・イオンの尾。
//
// 形は固定の絵ではなく、その時の彗星の位置・速度（N 体の積分の結果）から、物理に沿って作る。
//
//  活動度: 日心距離 r が小さいほど強い（おおよそ r^-1.5。5.5 AU より遠くでは 0）。COMETS[].activity が全体の係数。
//
//  塵の尾: 放出された塵の粒は、太陽の輻射圧のぶんだけ太陽の引力が弱まる（引力の β 倍の力で外へ押される。
//    β は粒の大きさで決まり、小さい粒ほど大きい）。時刻 t−τ に核を離れた粒の、いまの彗星から見たずれは、
//    「押す力を、彗星がたどってきた道筋に沿って 2 回積分したもの」で近似できる:
//
//        Δ(τ, β) = β · D(τ),   D(τ) = ∫₀^τ u · A(t−u) du,   A(s) = GM·r̂(s)/r(s)²（時刻 s の、太陽から外向きの加速度）
//
//    彗星が太陽を回り込むと r̂ の向きが変わるので、古い粒ほど「昔の太陽の反対」へ押されていて、尾は軌道に沿って
//    後ろへ曲がり、β と τ の違う粒が扇形に広がる（τ が小さい時は、動径方向 ½βgτ²・後方 ⅓βgωτ³ の教科書の式に一致する）。
//    彗星の過去の道筋は、太陽の重力だけで今の状態から逆向きに積分して求める（毎フレーム、彗星ごとに 100 歩ほど）。
//    粒と彗星で太陽の引力が違うこと（潮汐の項）は無視しているので、彗星が太陽を大きく回り込んだ分より古い粒は追わない。
//
//  イオンの尾: 電離したガスは太陽風（約 400 km/s）に流されて、太陽の正反対へまっすぐ伸びる。彗星自身の
//    公転速度のぶんだけ数度傾く（向き = 太陽風の速度 − 彗星の速度）。細い筋（ストリーマー）の束として描く。
//
//  コマ: 核から出たガスと塵の雲（半径 10 万〜30 万 km）。中心ほど明るい（柱密度 ∝ 1/ρ）。
//
// 粒は THREE.Points（加算合成）で、頂点シェーダーが位置を計算する。位置は「カメラから見た相対位置」で渡すので、
// 太陽から遠い所や、カメラが彗星のすぐそばにいる時でも float32 の精度が保たれる。

import * as THREE from '../../vendor/three/three.module.min.js';
import { AU, DAY } from '../sim/constants.js';
import { M2U, SCALE } from './coords.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG } from './engine.js';

const MAXC = 8;               // 同時に扱える彗星の数（シェーダーの配列の長さ）
const N_DUST = 12000;         // 彗星 1 個あたりの塵の粒
const N_ION = 3000;           // 同 イオンの粒
const N_STREAMERS = 10;       // イオンの尾の筋の数
const TAU_MAX = 45 * DAY;     // 塵の粒を追う最長の時間
const SWEEP_MAX = 2.4;        // 彗星が太陽のまわりをこれ以上回り込んだ分 [rad] より古い粒は追わない
const TABLE_N = 32;           // D(τ) の表の点数
const BACK_STEPS = 3;         // 表の 1 区間あたりの、逆向きの積分の歩数
const BETA_MIN = 0.03, BETA_MAX = 2.2;
const V_SOLAR_WIND = 4.0e5;   // 太陽風の速さ [m/s]
const V_EMIT = 280;           // 塵が核を離れる時の速さの目安 [m/s]（尾の厚みになる）

// 再現できる乱数（毎回同じ形にする）
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const smoothstep = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

const HEAD = /* glsl */`
  uniform vec3 uC[${MAXC}];        // 核の位置（カメラからの相対、描画の座標）
  uniform vec4 uComa[${MAXC}];     // (コマの半径, コマの明るさ, 核の光の明るさ, 揺らぎの位相)
  uniform float uPxScale;          // 描画ユニット → 画面のピクセル（距離 1 での値）
  uniform float uMaxPx;
  varying float vI;
`;
const CULL = 'gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vI = 0.0;';
// 画面上の大きさ px を [PX_MIN, uMaxPx] に収め、小さすぎる粒は明るさを落として光の総量を保つ
const SIZE = /* glsl */`
  float pxc = clamp(px, PX_MIN, uMaxPx);
  gl_PointSize = pxc;
  float flux = min(1.0, (px * px) / (PX_MIN * PX_MIN));
`;

const DUST_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  ${HEAD}
  #define PX_MIN 1.6
  attribute vec4 aA;               // (τ/τmax, β, 明るさの重み, 彗星の番号)
  attribute vec3 aDir;             // 核を離れる向き（単位ベクトル × 速さのばらつき）
  uniform sampler2D uPush;         // D(τ)/τ² の表（横 = τ、縦 = 彗星。描画ユニット/日²）
  uniform vec4 uDust[${MAXC}];     // (τmax [日], 明るさ, 描く粒の割合, 0)
  uniform float uVe;               // 塵が核を離れる速さ [描画ユニット/日]
  void main() {
    int i = int(aA.w + 0.5);
    vec4 d = uDust[i];
    // d.z = 描く粒の割合（尾が画面を広く覆う時は間引き、そのぶん 1 粒を明るくする。塗る面積を抑えるため）
    if (d.y < 0.0005 || fract(aA.z * 43.7) > d.z) { ${CULL} }
    else {
      float tau = aA.x * d.x;
      float fi = aA.x * ${(TABLE_N - 1).toFixed(1)};
      int i0 = min(int(floor(fi)), ${TABLE_N - 2});
      vec3 E = mix(texelFetch(uPush, ivec2(i0, i), 0).xyz, texelFetch(uPush, ivec2(i0 + 1, i), 0).xyz, fi - float(i0));
      vec3 off = E * (aA.y * tau * tau) + aDir * (uVe * tau * (0.35 + sqrt(aA.y)));
      vec4 mv = vec4(mat3(viewMatrix) * (uC[i] + off), 1.0);
      gl_Position = projectionMatrix * mv;
      float dist = max(length(mv.xyz), 1e-9);
      // 粒の雲の大きさ: 核の近くは小さく密に、時間がたつほど（尾の先ほど）広がる
      float s0 = uComa[i].x * 0.18;
      float sw = s0 + uVe * tau * 2.6 + 0.10 * length(off);
      float px = 2.0 * sw * uPxScale / dist;
      ${SIZE}
      // 広がった雲は薄まる（明るさ ∝ 1/大きさ）。核の近くは濃く、尾の先へなだらかに淡くなる。
      // 放出の強さのゆらぎ（同じ時刻に出た粒が並ぶ筋。大彗星の尾に見える縞）を、ごく弱く入れる
      float striae = 1.0 + 0.16 * sin(aA.x * 31.0 + uComa[i].w * 3.0);
      vI = d.y / d.z * aA.z * pow(max(1.0 - aA.x, 0.0), 0.8) * min(1.0, 3.0 * s0 / sw) * striae * flux;
    }
    ${LOGDEPTH_VERT}
  }
`;

const ION_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  ${HEAD}
  #define PX_MIN 1.4
  attribute vec4 aA;               // (尾に沿った位置 0〜1, 筋の方位, 筋の軸からの距離の係数, 彗星の番号)
  attribute vec2 aB;               // (揺らぎの位相, 明るさ)
  uniform vec4 uIonDir[${MAXC}];   // (尾の向き, 長さ [描画ユニット])
  uniform vec4 uIonE1[${MAXC}];    // (尾に垂直な向き, 明るさ)
  uniform float uTime;
  void main() {
    int i = int(aA.w + 0.5);
    vec4 e14 = uIonE1[i];
    if (e14.w < 0.0005) { ${CULL} }
    else {
      vec3 dir = uIonDir[i].xyz;
      float len = uIonDir[i].w;
      vec3 e1 = e14.xyz, e2 = cross(dir, e1);
      float t = aA.x;
      // 筋は根元で束ね、先へ行くほど少し広がる。太陽風の乱れで、ゆっくり波打つ
      float spread = (uComa[i].x * 0.30 + len * 0.045 * t) * aA.z * (1.0 + 0.22 * sin(t * 17.0 + aB.x + uTime * 0.35));
      float wob = sin(t * 9.0 - uTime * 0.5 + uComa[i].w) * 0.010 * len * t * t;
      vec3 off = dir * (len * t) + (e1 * cos(aA.y) + e2 * sin(aA.y)) * spread + e1 * wob;
      vec4 mv = vec4(mat3(viewMatrix) * (uC[i] + off), 1.0);
      gl_Position = projectionMatrix * mv;
      float dist = max(length(mv.xyz), 1e-9);
      float sw = uComa[i].x * 0.12 + len * 0.008 * (0.5 + 1.8 * t);
      float px = 2.0 * sw * uPxScale / dist;
      ${SIZE}
      vI = e14.w * aB.y * pow(max(1.0 - t, 0.0), 1.5) * flux;
    }
    ${LOGDEPTH_VERT}
  }
`;

const PUFF_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  uniform vec3 uColor;
  varying float vI;
  void main() {
    ${LOGDEPTH_FRAG}
    vec2 q = gl_PointCoord - 0.5;
    float a = exp(-dot(q, q) * 16.0) - 0.0183;      // 中心が明るく、縁でちょうど 0 になるガウス
    if (a <= 0.0) discard;
    gl_FragColor = vec4(uColor * (vI * a), 1.0);
  }
`;

// 塵の粒は、縁までなだらかに広がる形にする（ガウスより裾が広く、重なった時にむらが出にくい）
const DUST_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  uniform vec3 uColor;
  varying float vI;
  void main() {
    ${LOGDEPTH_FRAG}
    vec2 q = gl_PointCoord - 0.5;
    float a = 1.0 - 4.0 * dot(q, q);
    if (a <= 0.0) discard;
    gl_FragColor = vec4(uColor * (vI * a * a), 1.0);
  }
`;

const COMA_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  ${HEAD}
  attribute vec2 aA;               // (彗星の番号, 種類: 0 = コマ、1 = 核のまわりの強い光)
  uniform float uMinHalo;
  uniform float uMinCore;
  uniform float uMinKeep;          // 最小の大きさへ広げた時に、明るさをどこまで落としてよいか
  varying float vKind;
  void main() {
    int i = int(aA.x + 0.5);
    vec4 cm = uComa[i];
    vKind = aA.y;
    float bright = aA.y < 0.5 ? cm.y : cm.z;
    if (bright < 0.0005) { ${CULL} }
    else {
      vec4 mv = vec4(mat3(viewMatrix) * uC[i], 1.0);
      gl_Position = projectionMatrix * mv;
      float dist = max(length(mv.xyz), 1e-9);
      float radius = aA.y < 0.5 ? cm.x * 3.0 : cm.x * 0.45;   // 点の縁は、コマの半径の 3 倍まで淡く広がる
      float px = 2.0 * radius * uPxScale / dist;
      // 遠くから見ても見失わないよう、画面上の最小の大きさを確保する。そのぶん広がった光は暗くして、
      // 遠くの彗星が実際より大きく明るい玉に見えないようにする（暗くしすぎると見失うので、下限つき）
      float pxc = clamp(px, aA.y < 0.5 ? uMinHalo : uMinCore, uMaxPx);
      gl_PointSize = pxc;
      vI = bright * clamp((px * px) / (pxc * pxc), uMinKeep, 1.0);
    }
    ${LOGDEPTH_VERT}
  }
`;
const COMA_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  varying float vI;
  varying float vKind;
  void main() {
    ${LOGDEPTH_FRAG}
    float rho = 2.0 * length(gl_PointCoord - 0.5);
    if (rho >= 1.0) discard;
    vec3 c;
    if (vKind < 0.5) {
      // コマ: 中心ほど明るい（柱密度 ∝ 1/ρ をなだらかにしたもの）。わずかに緑（C2 の発光）
      float a = 1.0 / (1.0 + pow(rho / 0.11, 2.0)) - 1.0 / (1.0 + pow(1.0 / 0.11, 2.0));
      a *= 1.0 - rho * rho;
      c = mix(vec3(0.62, 1.00, 0.80), vec3(1.0, 1.0, 0.96), smoothstep(0.35, 0.0, rho)) * a;
    } else {
      float a = exp(-rho * rho * 7.0) - 0.0009;
      c = vec3(1.0, 0.99, 0.95) * a;
    }
    gl_FragColor = vec4(c * vI, 1.0);
  }
`;

// 逆向きの積分の作業用（太陽から見た位置・速度 [m, m/s]）
const _y = new Float64Array(6), _k1 = new Float64Array(6), _k2 = new Float64Array(6), _k3 = new Float64Array(6), _k4 = new Float64Array(6), _t = new Float64Array(6);
/** 時間を逆向きに進める時の微分（u = t − s を増やす向き）: dr/du = −v、dv/du = +GM r/r³ */
function back(y, GM, out) {
  const r2 = y[0] * y[0] + y[1] * y[1] + y[2] * y[2], f = GM / (r2 * Math.sqrt(r2));
  out[0] = -y[3]; out[1] = -y[4]; out[2] = -y[5];
  out[3] = f * y[0]; out[4] = f * y[1]; out[5] = f * y[2];
}
function rk4(y, h, GM) {
  back(y, GM, _k1);
  for (let i = 0; i < 6; i++) _t[i] = y[i] + 0.5 * h * _k1[i];
  back(_t, GM, _k2);
  for (let i = 0; i < 6; i++) _t[i] = y[i] + 0.5 * h * _k2[i];
  back(_t, GM, _k3);
  for (let i = 0; i < 6; i++) _t[i] = y[i] + h * _k3[i];
  back(_t, GM, _k4);
  for (let i = 0; i < 6; i++) y[i] += h / 6 * (_k1[i] + 2 * _k2[i] + 2 * _k3[i] + _k4[i]);
}

export class CometVisuals {
  /**
   * @param {THREE.Scene} scene
   * @param {object[]} comets js/sim/bodies.js の COMETS（NBody の試験粒子と同じ順）
   */
  constructor(scene, comets) {
    this.comets = comets;
    this.count = Math.min(comets.length, MAXC);
    const n = this.count;
    const vec3s = () => Array.from({ length: MAXC }, () => new THREE.Vector3());
    const vec4s = () => Array.from({ length: MAXC }, () => new THREE.Vector4());
    // D(τ)/τ² の表。横 = τ（0 〜 τmax を TABLE_N 点）、縦 = 彗星
    this._push = new Float32Array(TABLE_N * MAXC * 4);
    this._pushTex = new THREE.DataTexture(this._push, TABLE_N, MAXC, THREE.RGBAFormat, THREE.FloatType);
    this._pushTex.minFilter = this._pushTex.magFilter = THREE.NearestFilter;
    this._pushTex.generateMipmaps = false;
    const u = this.uniforms = {
      uC: { value: vec3s() }, uPush: { value: this._pushTex },
      uDust: { value: vec4s() }, uIonDir: { value: vec4s() }, uIonE1: { value: vec4s() }, uComa: { value: vec4s() },
      uPxScale: { value: 1000 }, uMaxPx: { value: 256 }, uVe: { value: V_EMIT * M2U * DAY }, uTime: { value: 0 },
      uMinHalo: { value: 14 }, uMinCore: { value: 5 }, uMinKeep: { value: 1 },
    };
    const material = (vertexShader, fragmentShader, extra) => new THREE.ShaderMaterial({
      uniforms: { ...u, ...extra }, vertexShader, fragmentShader,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true,
    });
    const points = (geometry, mat) => {
      const p = new THREE.Points(geometry, mat);
      p.frustumCulled = false;       // 頂点の位置はシェーダーが決めるので、境界球での間引きはできない
      p.renderOrder = 20;
      scene.add(p);
      return p;
    };

    // ---- 塵の粒 ----
    {
      const a = new Float32Array(n * N_DUST * 4), dir = new Float32Array(n * N_DUST * 3);
      for (let q = 0; q < n; q++) {
        const rand = rng(1000 + q * 7919);
        for (let k = 0; k < N_DUST; k++) {
          const o = (q * N_DUST + k);
          const tau = Math.pow((k + rand()) / N_DUST, 0.8);                     // 等間隔に近く（むらを減らす）。新しい粒をやや多めに
          const beta = BETA_MIN * Math.pow(BETA_MAX / BETA_MIN, rand());        // 対数で一様
          a[o * 4] = tau; a[o * 4 + 1] = beta; a[o * 4 + 2] = 0.7 + 0.6 * rand(); a[o * 4 + 3] = q;
          // 球面上で一様な向き × 速さのばらつき
          const z = 2 * rand() - 1, ph = 2 * Math.PI * rand(), s = Math.sqrt(1 - z * z), sp = 0.3 + 0.9 * rand();
          dir[o * 3] = s * Math.cos(ph) * sp; dir[o * 3 + 1] = z * sp; dir[o * 3 + 2] = s * Math.sin(ph) * sp;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * N_DUST * 3), 3));   // 使わない（three.js が要るだけ）
      g.setAttribute('aA', new THREE.BufferAttribute(a, 4));
      g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
      this.dust = points(g, material(DUST_VERT, DUST_FRAG, { uColor: { value: new THREE.Color(1.0, 0.95, 0.84) } }));
    }
    // ---- イオンの粒（筋ごとにまとめる） ----
    {
      const a = new Float32Array(n * N_ION * 4), b = new Float32Array(n * N_ION * 2);
      const per = N_ION / N_STREAMERS;
      for (let q = 0; q < n; q++) {
        const rand = rng(5000 + q * 104729);
        const streamers = Array.from({ length: N_STREAMERS }, () => ({
          phi: 2 * Math.PI * rand(), r: Math.pow(rand(), 0.6), phase: 6.28 * rand(), bright: 0.45 + 0.9 * rand(), len: 0.55 + 0.45 * rand(),
        }));
        for (let k = 0; k < N_ION; k++) {
          const o = q * N_ION + k, s = streamers[k % N_STREAMERS];
          // 筋に沿って等間隔に近く並べる（数珠のような粒々にならないように）
          a[o * 4] = Math.pow((Math.floor(k / N_STREAMERS) + rand()) / per, 1.15) * s.len;
          a[o * 4 + 1] = s.phi + (rand() - 0.5) * 0.10;
          a[o * 4 + 2] = s.r * (0.92 + 0.16 * rand());
          a[o * 4 + 3] = q;
          b[o * 2] = s.phase; b[o * 2 + 1] = s.bright;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * N_ION * 3), 3));
      g.setAttribute('aA', new THREE.BufferAttribute(a, 4));
      g.setAttribute('aB', new THREE.BufferAttribute(b, 2));
      this.ion = points(g, material(ION_VERT, PUFF_FRAG, { uColor: { value: new THREE.Color(0.34, 0.60, 1.0) } }));
    }
    // ---- コマと、核のまわりの強い光 ----
    {
      const a = new Float32Array(n * 2 * 2);
      for (let q = 0; q < n; q++) { a[q * 4] = q; a[q * 4 + 1] = 0; a[q * 4 + 2] = q; a[q * 4 + 3] = 1; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 2 * 3), 3));
      g.setAttribute('aA', new THREE.BufferAttribute(a, 2));
      this.coma = points(g, material(COMA_VERT, COMA_FRAG));
      this.coma.renderOrder = 21;
    }

    this._pos = Array.from({ length: n }, () => new THREE.Vector3());
    this._act = new Float32Array(n);
    /** 彗星ごとの、いまの日心距離 [AU]（表示用） */
    this.sunDistanceAU = new Float32Array(n);
    /** 彗星ごとの、塵の粒を追っている最長の時間 [日]（確認用） */
    this.dustAgeDays = new Float32Array(n);
    this._tailLen = new Float32Array(MAXC);
  }

  /**
   * q 番目の彗星の D(τ)/τ² の表を作る。r, v は太陽から見た位置・速度 [m, m/s]（物理の座標）。
   * @returns {number} 粒を追う最長の時間 τmax [s]
   */
  _buildPushTable(q, r, v, GM) {
    // 1 回目: 粗く逆向きにたどって、彗星が太陽のまわりを SWEEP_MAX だけ回り込む時刻を探す
    const r0 = Math.hypot(r[0], r[1], r[2]);
    let tauMax = TAU_MAX;
    _y.set(r); _y.set(v, 3);
    const coarse = 90, hc = TAU_MAX / coarse;
    for (let j = 1; j <= coarse; j++) {
      rk4(_y, hc, GM);
      const c = (_y[0] * r[0] + _y[1] * r[1] + _y[2] * r[2]) / (Math.hypot(_y[0], _y[1], _y[2]) * r0);
      if (Math.acos(Math.min(1, Math.max(-1, c))) > SWEEP_MAX) { tauMax = j * hc; break; }
    }
    // 2 回目: 0 〜 τmax を細かくたどり、D(τ) = ∫ u·A(t−u) du を台形公式で積む
    const steps = (TABLE_N - 1) * BACK_STEPS, h = tauMax / steps;
    const out = this._push, row = q * TABLE_N * 4;
    const toTable = M2U * DAY * DAY;              // m/s² → 描画ユニット/日²
    _y.set(r); _y.set(v, 3);
    let dx = 0, dy = 0, dz = 0, fx = 0, fy = 0, fz = 0;   // D と、1 つ前の被積分関数 u·A
    {
      const f = GM / (r0 * r0 * r0);
      // τ → 0 の極限は D/τ² = A/2。描画の座標へ (x, z, −y)
      out[row] = 0.5 * f * r[0] * toTable; out[row + 1] = 0.5 * f * r[2] * toTable; out[row + 2] = -0.5 * f * r[1] * toTable;
    }
    for (let j = 1; j <= steps; j++) {
      rk4(_y, h, GM);
      const u = j * h;
      const rr = Math.hypot(_y[0], _y[1], _y[2]), f = GM / (rr * rr * rr) * u;
      const gx = f * _y[0], gy = f * _y[1], gz = f * _y[2];
      dx += 0.5 * h * (fx + gx); dy += 0.5 * h * (fy + gy); dz += 0.5 * h * (fz + gz);
      fx = gx; fy = gy; fz = gz;
      if (j % BACK_STEPS === 0) {
        const o = row + (j / BACK_STEPS) * 4, s = toTable / (u * u);
        out[o] = dx * s; out[o + 1] = dz * s; out[o + 2] = -dy * s;
      }
    }
    // 尾の長さの目安（β = 1 の最も古い粒までの距離 [描画ユニット]）
    this._tailLen[q] = Math.hypot(dx, dy, dz) * M2U;
    return tauMax;
  }

  /**
   * 毎フレーム呼ぶ。
   * @param {object} sys NBody（sys.pp / sys.pv が彗星の位置・速度、sys.p / sys.v の先頭が太陽、sys.sunGM）
   * @param {THREE.Camera} camera
   * @param {{visible?:boolean, time?:number, pixelRatio?:number, viewportHeight?:number, fov?:number, real?:boolean}} opts
   *   time = 実時間の秒（揺らぎ用）、viewportHeight = 画面の高さ [CSS ピクセル]、fov = 縦の画角 [度]、
   *   real = 実スケール表示か（頭の、画面上の最小の大きさを絞る）
   */
  update(sys, camera, opts = {}) {
    const visible = opts.visible !== false;
    this.dust.visible = this.ion.visible = this.coma.visible = visible;
    const u = this.uniforms;
    const pr = opts.pixelRatio ?? 1;
    const fov = (opts.fov ?? camera.fov ?? 50) * Math.PI / 180;
    u.uPxScale.value = (opts.viewportHeight ?? 800) * pr / (2 * Math.tan(fov / 2));
    u.uMaxPx.value = 220 * pr;
    // 誇張表示（惑星も実際よりずっと大きく描く）では、彗星の頭も見失わない大きさを保つ。
    // 実スケールでは、最小の大きさを絞り、広げたぶんは暗くする（コマの実際の大きさは半径 10 万〜30 万 km で、
    // 太陽系全体を見る距離では 1 画素に満たない。大きな明るい玉に見えると、点になった太陽や惑星と釣り合わない）
    u.uMinHalo.value = (opts.real ? 6 : 14) * pr;
    u.uMinCore.value = (opts.real ? 3 : 5) * pr;
    u.uMinKeep.value = opts.real ? 0.12 : 1;
    u.uTime.value = opts.time ?? 0;

    const cam = camera.position;
    const n = Math.min(this.count, sys.np);
    const { p, v, pp, pv } = sys;
    const GM = sys.sunGM;
    const rel = [0, 0, 0], vel = [0, 0, 0];
    for (let q = 0; q < this.count; q++) {
      if (q >= n) { u.uDust.value[q].set(1, 0, 1, 0); u.uIonE1.value[q].w = 0; u.uComa.value[q].set(0, 0, 0, 0); this._act[q] = 0; continue; }
      const k = q * 3;
      // 太陽から見た位置・速度（物理の座標）
      const rx = rel[0] = pp[k] - p[0], ry = rel[1] = pp[k + 1] - p[1], rz = rel[2] = pp[k + 2] - p[2];
      const vx = vel[0] = pv[k] - v[0], vy = vel[1] = pv[k + 1] - v[1], vz = vel[2] = pv[k + 2] - v[2];
      const r = Math.hypot(rx, ry, rz), rAU = r / AU;
      const ex = rx / r, ey = ry / r, ez = rz / r;                      // 太陽 → 彗星
      // 角運動量の向き（軌道面の法線）
      let hx = ry * vz - rz * vy, hy = rz * vx - rx * vz, hz = rx * vy - ry * vx;
      const hm = Math.hypot(hx, hy, hz) || 1;
      hx /= hm; hy /= hm; hz /= hm;

      // 活動度
      const base = this.comets[q].activity ?? 1;
      const act = base * smoothstep(5.5, 2.5, rAU) * Math.min(Math.pow(1 / Math.max(rAU, 0.2), 1.5), 5);
      this._act[q] = Math.min(1, act);
      this.sunDistanceAU[q] = rAU;
      const a3 = Math.min(act, 3.5);

      // 描画の座標へ（x, z, −y）
      this._pos[q].set(pp[k] * M2U, pp[k + 2] * M2U, -pp[k + 1] * M2U);
      u.uC.value[q].set(this._pos[q].x - cam.x, this._pos[q].y - cam.y, this._pos[q].z - cam.z);

      // 塵の尾（活動している時だけ、過去の道筋をたどって表を作る）
      if (act > 0.002 && visible && GM > 0) {
        const tauMax = this._buildPushTable(q, rel, vel, GM);
        this.dustAgeDays[q] = tauMax / DAY;
        // 尾が画面の 1/4 より広く見える時は、粒を間引く（重なりの枚数 × 面積 = 塗る量を、ほぼ一定に保つ）
        const lenPx = this._tailLen[q] * u.uPxScale.value / Math.max(u.uC.value[q].length(), this._tailLen[q] * 0.3);
        const screenPx = Math.pow((opts.viewportHeight ?? 800) * pr, 2) * (camera.aspect ?? 1.6);
        const lod = Math.min(1, Math.max(0.12, 0.25 * screenPx / (0.3 * lenPx * lenPx)));
        u.uDust.value[q].set(tauMax / DAY, 0.052 * Math.pow(a3, 0.8), lod, 0);
      } else {
        u.uDust.value[q].set(1, 0, 1, 0);
      }

      // イオンの尾: 太陽風の速度 − 彗星の速度 の向き
      let ix = V_SOLAR_WIND * ex - vx, iy = V_SOLAR_WIND * ey - vy, iz = V_SOLAR_WIND * ez - vz;
      const im = Math.hypot(ix, iy, iz);
      ix /= im; iy /= im; iz /= im;
      // 尾に垂直な向き（軌道面内）= 法線 × 尾の向き
      let px = hy * iz - hz * iy, py = hz * ix - hx * iz, pz = hx * iy - hy * ix;
      const pm = Math.hypot(px, py, pz) || 1;
      px /= pm; py /= pm; pz /= pm;
      const ionAct = a3 * smoothstep(2.4, 1.2, rAU);
      const ionLen = (0.16 + 0.12 * a3) * SCALE;
      u.uIonDir.value[q].set(ix, iz, -iy, ionLen);
      u.uIonE1.value[q].set(px, pz, -py, 0.040 * Math.pow(ionAct, 0.8));

      // コマ: 半径 9 万〜33 万 km。活動していない時は、核の位置に小さな点だけを残す
      const comaR = (9.0e7 + 7.0e7 * a3) * M2U;
      u.uComa.value[q].set(comaR, 1.0 * Math.pow(Math.min(act, 2.5), 0.7), 0.10 + 4.5 * Math.min(act, 2.0), q * 1.7);
    }
    this._pushTex.needsUpdate = true;
  }

  /** q 番目の彗星の核の、描画の位置（ラベルと注目のため）。update の後に読む */
  position(q, out) { return out.copy(this._pos[q]); }

  /** q 番目の彗星が、いま尾を出しているか（0〜1。ラベルを出すかの目安）。update の後に読む */
  activity(q) { return this._act[q]; }
}
