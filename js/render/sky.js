// 地表から見上げた空（大気の散乱の色）。
//
// カメラを中心にした球（裏面）に、加算合成で「大気の光」を描く。宇宙（星・月・太陽）の上から重ねるので、
// 昼の月の影の部分は空の色に沈み、太陽は白く飛ぶ。深度テストは有効なので、球より手前にある地面には重ならない。
//
// 色は、レイリー散乱（空気の分子。青いほど強い）とミー散乱（ちり・水滴。色によらず、太陽の方向に強い）の
// 単散乱を、数値積分なしの近似式で求める:
//
//   空の色 = 太陽の光 × exp(−τ·太陽までの大気量) × (散乱の向きの分布) × (1 − exp(−τ·視線の大気量))
//
//   - 天頂は視線の大気量が小さいので、散乱の強い青だけが見える。地平線は大気量が大きく、どの色も
//     飽和して白っぽくなる。
//   - 太陽が低いと、太陽の光が長い大気を通って青を失い、太陽の側の地平線が橙〜赤になる。
//   - 高い空の散乱点へ届く光は、薄い上空の空気しか通らないので青を失いにくい。代わりにオゾン層を長く通り、
//     橙〜緑を吸われる（薄明の天頂が深い青紫になる理由）。
//   - 太陽が沈んだ後（薄明）は、太陽の伏角に応じて暗くし、太陽の反対側と天頂から先に暗くする。
// 多重散乱・地球の影の正確な形などは、係数と補助の項で「それらしく」合わせている（物理の厳密な再現ではない）。
// 同じ式を JavaScript 側にも持ち（skyColorAt）、地平線の色を出す。**式を変えたら、シェーダーと両方を直すこと。**

import * as THREE from '../../vendor/three/three.module.min.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG } from './engine.js';

// ---- モデルの係数（シェーダーと JavaScript で共通） ----
const K = {
  TAU_R: [0.045, 0.100, 0.235],   // レイリー散乱の天頂方向の光学的厚さ（赤・緑・青）
  TAU_M: 0.030,                   // ミー散乱による減光
  MIE_S: 0.013,                   // ミー散乱が空の光に足す強さ（澄んだ空気。大きくすると白くかすむ）
  TAU_O: [0.010, 0.021, 0.0015],  // オゾンの吸収（シャピュイ帯。橙〜緑を吸う）
  SUN_E: 1.75,                    // 太陽の光の強さ（空の明るさの全体の係数）
  MIE_G: 0.76,                    // ミー散乱の前方への偏り
  PM_MAX: 8.0,                    // 太陽のすぐそばの光芒の上限（太陽の円盤とブルームは別に描かれる）
  COMPRESS: [0.15, 0.20, 0.08],   // 明るい所をなだらかに抑える重み
};
const f = (v, n = 4) => v.toFixed(n);
const v3 = a => `vec3(${a.map(x => f(x)).join(', ')})`;

const VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  varying vec3 vDir;
  void main() {
    vDir = mat3(modelMatrix) * position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    ${LOGDEPTH_VERT}
  }
`;

const FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  uniform vec3 uUp;
  uniform vec3 uSun;
  uniform float uSunVisible;
  uniform float uDensity;
  uniform float uSinDip;
  varying vec3 vDir;

  const vec3 TAU_R = ${v3(K.TAU_R)};
  const float TAU_M = ${f(K.TAU_M)};
  const float MIE_S = ${f(K.MIE_S)};
  const vec3 TAU_O = ${v3(K.TAU_O)};
  const float SUN_E = ${f(K.SUN_E)};
  const float MIE_G = ${f(K.MIE_G)};

  // 相対大気量（天頂で 1、地平線で 40）。x = sin(高度)
  float airmass(float x) { return 1.0 / (x + 0.025 * exp(-11.0 * x)); }

  void main() {
    ${LOGDEPTH_FRAG}
    vec3 v = normalize(vDir);
    float h = dot(v, uUp);
    // 目の高さぶん、地平線は水平より下にある。地平線を x = 0 として大気量を数える
    float xr = h + uSinDip;
    if (xr < -0.03) discard;
    float x = clamp(xr, 0.0, 1.0);
    float sx = sqrt(x);
    float hs = dot(uSun, uUp);
    float mu = dot(v, uSun);
    float sunDeg = degrees(asin(clamp(hs, -1.0, 1.0)));
    float dep = max(-sunDeg, 0.0);                       // 太陽の伏角 [度]

    // 太陽と視線の方位の近さ（1 = 太陽の方位、0 = 反対側）
    vec3 vh = v - h * uUp, sh = uSun - hs * uUp;
    float azf = 0.5 + 0.5 * dot(vh, sh) / max(length(vh) * length(sh), 1e-4);

    vec3 tau = (TAU_R + TAU_M) * uDensity;
    float mv = airmass(x);
    float ms = airmass(clamp(hs, 0.0, 1.0));
    // 視線の上の散乱点から太陽までの大気量。高い所を見るほど散乱点は上空にあり、空気は薄く、オゾンは長く通る
    float pathAir = ms * mix(0.50, 0.045, pow(max(x, 0.0), 0.35));
    float pathOzone = ms * mix(0.25, 0.42, sx);
    vec3 ext = exp(-tau * pathAir - TAU_O * uDensity * pathOzone);

    // 散乱の向きの分布（どちらも全方向の平均が 1）
    float pr = 0.75 * (1.0 + mu * mu);
    float pm = (1.0 - MIE_G * MIE_G) / pow(1.0 + MIE_G * MIE_G - 2.0 * MIE_G * mu, 1.5);
    pm = pm / (1.0 + pm / ${f(K.PM_MAX, 1)});               // 太陽のすぐそばはなだらかに頭打ち（急に切ると輪が見える）
    vec3 scat = (TAU_R * pr + MIE_S * pm) * uDensity / max(tau, vec3(1e-5)) * (1.0 - exp(-tau * mv));
    vec3 day = SUN_E * ext * scat;

    // 太陽が低い時は、地平線から離れた空ほど暗くなる（上空を照らす光も長い大気を通ってくるため）
    float low = smoothstep(0.0, 0.42, hs);
    day *= mix(mix(0.90, 0.45, sx), 1.0, low);

    // 薄明: 伏角に応じて暗く（深くなるほど急に）。太陽の反対側と、高い空から先に暗くなる
    day *= exp(-(dep * 0.08 + dep * dep * 0.012) * (1.0 + 0.8 * (1.0 - azf) + 0.5 * sx));

    // 日食: 見えている太陽の面積に応じて暗くする（目が慣れるぶん、少しなだらかに）
    float s = pow(clamp(uSunVisible, 0.0, 1.0), 0.7);
    day *= s;

    // 太陽の反対側の地平線近くは、地球の影の中（薄明の間、影が地平線から昇ってくる）
    float el = degrees(asin(x));
    float anti = (1.0 - azf) * (1.0 - azf);
    day *= mix(1.0, smoothstep(dep * 0.5 - 1.0, dep * 1.5 + 2.0, el), anti * smoothstep(0.0, 1.0, dep));

    vec3 c = day;

    // 高い大気にはまだ日が当たっていて、青い光を下の空へ散らす（太陽が低い時から薄明にかけての、空の高い所の青さ）
    float hiTw = (1.0 - low) * exp(-(dep * 0.10 + dep * dep * 0.016));
    c += SUN_E * vec3(0.012, 0.030, 0.085) * hiTw * smoothstep(0.0, 0.25, x) * uDensity * s;

    // 太陽の反対側の地平線近くに出る淡い桃色の帯（ビーナスの帯）。日の入りの少し前から、薄明の間だけ
    float twi = smoothstep(-2.5, 0.5, -sunDeg) * exp(-dep * 0.33);
    float belt = exp(-pow((el - (dep * 1.4 + 5.5)) / 5.0, 2.0)) * anti * twi;
    c += vec3(0.95, 0.52, 0.58) * 0.085 * belt * uDensity * s;

    // 皆既日食: 空は深い藍色まで暗くなり、影の外から届く光で、地平線の全周がほんのり夕焼け色になる
    float dayness = smoothstep(-0.10, 0.05, hs);
    float tot = (1.0 - s) * dayness * uDensity;
    c += vec3(0.0090, 0.0150, 0.0360) * tot * (0.55 + 0.45 * (1.0 - x));
    c += vec3(1.00, 0.56, 0.26) * 0.140 * exp(-x * 8.0) * tot * tot * tot;

    // 夜の大気光（ごく淡い。地平線に向かって少し明るい）
    c += vec3(0.0011, 0.0017, 0.0015) * (1.0 + 1.4 * pow(max(1.0 - x, 0.0), 3.0)) * uDensity;

    // 明るい所をなだらかに抑える（地平線が白く飛びすぎて、ブルームが地面にまでにじむのを防ぐ）
    c /= 1.0 + dot(c, ${v3(K.COMPRESS)});

    // 地平線のすぐ下でなだらかに消す（ふつうは手前の地面が隠す）
    c *= smoothstep(-0.03, 0.0, xr);
    gl_FragColor = vec4(c, 1.0);
  }
`;

// ---- 同じ式の JavaScript 版（地平線の色を出すのに使う） ----
const airmass = x => 1 / (x + 0.025 * Math.exp(-11 * x));
const smoothstep = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

/**
 * 空の色を求める（シェーダーと同じ式）。
 * @param {number} x      sin(地平線からの高度)。0 = 地平線、1 = 天頂
 * @param {number} mu     視線と太陽の向きの内積
 * @param {number} azf    方位の近さ（1 = 太陽の方位、0 = 反対側）
 * @param {number} hs     sin(太陽の高度)
 * @param {number} sunVisible  見えている太陽の面積の割合（0〜1）
 * @param {number} density     大気の濃さ（1 = 地表）
 * @param {number[]} out  長さ 3 の配列（線形の RGB）
 */
export function skyColorAt(x, mu, azf, hs, sunVisible, density, out) {
  const sunDeg = Math.asin(Math.min(1, Math.max(-1, hs))) * 180 / Math.PI;
  const dep = Math.max(-sunDeg, 0);
  const sx = Math.sqrt(x);
  const mv = airmass(x), ms = airmass(Math.min(1, Math.max(0, hs)));
  const pathAir = ms * mix(0.50, 0.045, Math.pow(x, 0.35)), pathOzone = ms * mix(0.25, 0.42, sx);
  const g = K.MIE_G;
  const pr = 0.75 * (1 + mu * mu);
  let pm = (1 - g * g) / Math.pow(1 + g * g - 2 * g * mu, 1.5);
  pm = pm / (1 + pm / K.PM_MAX);
  const low = smoothstep(0, 0.42, hs);
  const lowDim = mix(mix(0.90, 0.45, sx), 1, low);
  const twilight = Math.exp(-(dep * 0.08 + dep * dep * 0.012) * (1 + 0.8 * (1 - azf) + 0.5 * sx));
  const s = Math.pow(Math.min(1, Math.max(0, sunVisible)), 0.7);
  const el = Math.asin(x) * 180 / Math.PI;
  const anti = (1 - azf) * (1 - azf);
  const twi = smoothstep(-2.5, 0.5, -sunDeg) * Math.exp(-dep * 0.33);
  const belt = Math.exp(-Math.pow((el - (dep * 1.4 + 5.5)) / 5, 2)) * anti * twi;
  const dayness = smoothstep(-0.10, 0.05, hs);
  const tot = (1 - s) * dayness * density;
  const shadow = mix(1, smoothstep(dep * 0.5 - 1, dep * 1.5 + 2, el), anti * smoothstep(0, 1, dep));
  const hiTw = (1 - low) * Math.exp(-(dep * 0.10 + dep * dep * 0.016)) * smoothstep(0, 0.25, x);
  const BELT = [0.95, 0.52, 0.58], DARK = [0.0090, 0.0150, 0.0360], RIM = [1.0, 0.56, 0.26], GLOW = [0.0011, 0.0017, 0.0015];
  const HI = [0.012, 0.030, 0.085];
  for (let k = 0; k < 3; k++) {
    const tau = (K.TAU_R[k] + K.TAU_M) * density;
    const ext = Math.exp(-tau * pathAir - K.TAU_O[k] * density * pathOzone);
    const scat = (K.TAU_R[k] * pr + K.MIE_S * pm) * density / Math.max(tau, 1e-5) * (1 - Math.exp(-tau * mv));
    let c = K.SUN_E * ext * scat * lowDim * twilight * s * shadow;
    c += K.SUN_E * HI[k] * hiTw * density * s;
    c += BELT[k] * 0.085 * belt * density * s;
    c += DARK[k] * tot * (0.55 + 0.45 * (1 - x));
    c += RIM[k] * 0.140 * Math.exp(-x * 8) * tot * tot * tot;
    c += GLOW[k] * (1 + 1.4 * Math.pow(1 - x, 3)) * density;
    out[k] = c;
  }
  const d = 1 + out[0] * K.COMPRESS[0] + out[1] * K.COMPRESS[1] + out[2] * K.COMPRESS[2];
  out[0] /= d; out[1] /= d; out[2] /= d;
  return out;
}

const _rgb = [0, 0, 0];

export class SkyDome {
  constructor() {
    this.uniforms = {
      uUp: { value: new THREE.Vector3(0, 1, 0) },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunVisible: { value: 1 },
      uDensity: { value: 1 },
      uSinDip: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG,
      side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, depthTest: true,
    });
    /** カメラを中心にした球（裏面・加算合成）。呼ぶ側が scene に足す */
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1000;   // 天体・星・軌跡の後に、上から重ねる
    this.mesh.visible = false;
    /** 星をどれだけ暗くするか（0 = 夜のまま、1 = 昼で見えない）。update の後に読む */
    this.starDim = 0;
    /** 地平線あたりの空の色（線形の RGB）。霞や地面の色合わせ用。update の後に読む */
    this.horizonColor = new THREE.Color(0, 0, 0);
    /** 天頂の空の色（線形の RGB）。update の後に読む */
    this.zenithColor = new THREE.Color(0, 0, 0);
  }

  /**
   * 毎フレーム呼ぶ。ベクトルはすべて描画の座標。
   * @param {object} o
   * @param {THREE.Vector3} o.cameraPos カメラの位置
   * @param {THREE.Vector3} o.up        天頂の単位ベクトル
   * @param {THREE.Vector3} o.sunDir    太陽への単位ベクトル
   * @param {number} [o.sunVisible=1]   見えている太陽の面積の割合（日食で減る。0〜1）
   * @param {number} [o.density=1]      大気の濃さ（1 = 地表、0 = 大気の外）
   * @param {number} o.radius           球の半径 [描画ユニット]（地平線より遠く、月より近い値）
   * @param {number} [o.horizonDip=0]   地平線の見下ろし角 [rad]
   */
  update({ cameraPos, up, sunDir, sunVisible = 1, density = 1, radius, horizonDip = 0 }) {
    const u = this.uniforms;
    this.mesh.visible = density > 0.0005;
    this.mesh.position.copy(cameraPos);
    this.mesh.scale.setScalar(radius);
    u.uUp.value.copy(up);
    u.uSun.value.copy(sunDir);
    u.uSunVisible.value = sunVisible;
    u.uDensity.value = density;
    u.uSinDip.value = Math.sin(horizonDip);

    const hs = up.dot(sunDir);
    // 地平線の色: 太陽の方位から 90° 横（太陽の側の夕焼けにも、反対側の暗さにも寄らない所）
    skyColorAt(0.02, 0, 0.5, hs, sunVisible, density, _rgb);
    this.horizonColor.setRGB(_rgb[0], _rgb[1], _rgb[2]);
    skyColorAt(1, hs, 0.5, hs, sunVisible, density, _rgb);
    this.zenithColor.setRGB(_rgb[0], _rgb[1], _rgb[2]);

    // 星の減光: 太陽の高度 −16°（真っ暗）〜 −3°（一等星がやっと）でなだらかに。
    // 皆既日食の空は市民薄明の終わりごろの明るさで、惑星と明るい星が見える。大気の外（density 0）では減光しない
    const sunDeg = Math.asin(Math.min(1, Math.max(-1, hs))) * 180 / Math.PI;
    let dim = smoothstep(-16, -3, sunDeg);
    dim *= 0.78 + 0.22 * smoothstep(0, 0.02, sunVisible);
    dim *= smoothstep(0, 0.3, density);
    this.starDim = dim;
  }
}
