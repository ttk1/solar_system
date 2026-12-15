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
//
// 夜の空に足すもの:
//   - 月明かりの空: 太陽と同じ単散乱の式を、月を光源にしてもう一度計算する（薄明・日食の項は除く）。強さは
//     js/sim/moonlight.js の比（満月で太陽の 約 40 万分の 1）に、宇宙から見た夜の地球と同じ見た目の持ち上げ
//     （MOON_LIFT。このファイルに置き、js/render/planets.js も使う）を掛けたもの。月のまわりの明るい暈は、ミー散乱の前方の山。
//   - 街の灯りの光のかすみ（光害の光のドーム）: 観測地点のまわりの夜の地球の画像から、方位ごとの強さを ground.js が
//     求めて渡す（setCity）。距離による弱まりは Walker の法則（空の明るさは、街までの距離の −2.5 乗に比例。
//     Walker 1977, "The effects of urban lighting on the brightness of the night sky", PASP 89, 405.
//     https://doi.org/10.1086/130142）。高さ方向の形（地平線で強く、上へ薄れる）と、全体の強さは見た目の値。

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
  GLOW: [0.0011, 0.0017, 0.0015], // 暗夜の天頂の大気光
};
const luminance = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const GLOW_LUM = luminance(K.GLOW);
/**
 * 見た目のための月明かりの持ち上げ（宇宙から見た夜の地球（js/render/planets.js）と、地表の空・地面が共通に使う）。
 * 満月の光（太陽の 2.5×10⁻⁶）のままでは画面に何も出ないので、暗さに慣れた目の見立てで大きく持ち上げる（約 1.2 万倍）。
 * 満月が真上にある時、夜の側の雲が画面の明るさで 約 0.026（線形。昼の雲は 約 0.9、街の灯りは 1 前後、実スケールの
 * 夜の地表の最低限の明るさは 0.004）になる値: 満月で雲の形がうっすら分かり、半月（満月の 約 9%）ではほとんど見えず、
 * 新月では真っ暗
 */
export const MOON_LIFT = 12000;
/** 街の灯りの光のかすみの色（線形。ナトリウム灯の橙と、LED の白の間）と、方位の分け方の数 */
const CITY_COL = [1.0, 0.70, 0.44];
export const CITY_BINS = 64;
/** 街の灯りのかすみの、高さ方向の広がり [度]（遠くの街: 地平線のすぐ上の帯、近くの街: 空の高い所まで）。見た目の値 */
const CITY_EL_FAR = 5.0, CITY_EL_NEAR = 18.0;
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
  uniform vec3 uMoon;              // 月への単位ベクトル
  uniform vec3 uMoonLight;         // 月明かりの強さ（太陽 = 1。見た目の持ち上げ込み。0 なら計算しない）
  uniform vec3 uNorth, uEast;      // 地平面の北・東（街の灯りの方位を引くため）
  uniform sampler2D uCity;         // 方位ごとの遠くの街の灯りの強さ（r。0〜1 に正規化）
  uniform float uCityFar, uCityNear;   // 遠くの街の強さの倍率、近く（観測地点のまわり）の街の強さ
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
    c += ${v3(K.GLOW)} * (1.0 + 1.4 * pow(max(1.0 - x, 0.0), 3.0)) * uDensity;

    // 月明かりの空: 太陽と同じ単散乱の式を、月を光源にして（薄明・日食の項は無し）
    if (uMoonLight.r > 0.0) {
      float hm = dot(uMoon, uUp), mum = dot(v, uMoon);
      float msm = airmass(clamp(hm, 0.0, 1.0));
      vec3 extM = exp(-tau * msm * mix(0.50, 0.045, pow(max(x, 0.0), 0.35)) - TAU_O * uDensity * msm * mix(0.25, 0.42, sx));
      float prm = 0.75 * (1.0 + mum * mum);
      float pmm = (1.0 - MIE_G * MIE_G) / pow(1.0 + MIE_G * MIE_G - 2.0 * MIE_G * mum, 1.5);
      pmm = pmm / (1.0 + pmm / ${f(K.PM_MAX, 1)});
      vec3 scatM = (TAU_R * prm + MIE_S * pmm) * uDensity / max(tau, vec3(1e-5)) * (1.0 - exp(-tau * mv));
      float lowM = smoothstep(0.0, 0.42, hm);
      c += uMoonLight * SUN_E * extM * scatM * mix(mix(0.90, 0.45, sx), 1.0, lowM) * smoothstep(-0.03, 0.02, hm);
    }

    // 街の灯りの光のかすみ: 遠くの街は、その方位の地平線のすぐ上に。観測地点のまわりの街は、空全体に（地平線ほど強く）。
    // 日が暮れてから（灯りが点き、空がその明るさに負けなくなってから）
    if (uCityFar + uCityNear > 0.0) {
      vec2 hv = vec2(dot(v, uNorth), dot(v, uEast));
      float azu = dot(hv, hv) > 1e-10 ? atan(hv.y, hv.x) * 0.15915494 : 0.0;   // 長さ 0 では atan を呼ばない
      float farG = texture2D(uCity, vec2(azu, 0.5)).r * uCityFar * exp(-el / ${f(CITY_EL_FAR, 1)});
      float nearG = uCityNear * (0.25 + 0.75 * exp(-el / ${f(CITY_EL_NEAR, 1)}));
      c += ${v3(CITY_COL)} * (farG + nearG) * uDensity * smoothstep(0.05, -0.10, hs);
    }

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
 * @param {{moonMu:number, moonHs:number, moonLight:THREE.Vector3|null, city?:number}} [night]
 *   月明かりの空（moonMu: 視線と月の向きの内積、moonHs: sin(月の高度)、moonLight: 強さ）と、
 *   その向きの街の灯りのかすみの強さ（city。方位と高さの形を掛けた後の値）
 * @param {number[]} [moonOut] 月明かりの散乱光だけを取り出す時の出力先（線形 RGB）
 */
export function skyColorAt(x, mu, azf, hs, sunVisible, density, out, night, moonOut) {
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
  const BELT = [0.95, 0.52, 0.58], DARK = [0.0090, 0.0150, 0.0360], RIM = [1.0, 0.56, 0.26];
  const HI = [0.012, 0.030, 0.085];
  // 月明かりの空（シェーダーと同じ式）
  const ml = night?.moonLight?.x > 0 ? smoothstep(-0.03, 0.02, night.moonHs) : 0;
  let msm = 0, prm = 0, pmm = 0, lowDimM = 1;
  if (ml > 0) {
    msm = airmass(Math.min(1, Math.max(0, night.moonHs)));
    prm = 0.75 * (1 + night.moonMu * night.moonMu);
    pmm = (1 - g * g) / Math.pow(1 + g * g - 2 * g * night.moonMu, 1.5);
    pmm = pmm / (1 + pmm / K.PM_MAX);
    lowDimM = mix(mix(0.90, 0.45, sx), 1, smoothstep(0, 0.42, night.moonHs));
  }
  const city = night?.city ? night.city * density * smoothstep(0.05, -0.10, hs) : 0;
  for (let k = 0; k < 3; k++) {
    const tau = (K.TAU_R[k] + K.TAU_M) * density;
    const ext = Math.exp(-tau * pathAir - K.TAU_O[k] * density * pathOzone);
    const scat = (K.TAU_R[k] * pr + K.MIE_S * pm) * density / Math.max(tau, 1e-5) * (1 - Math.exp(-tau * mv));
    let c = K.SUN_E * ext * scat * lowDim * twilight * s * shadow;
    c += K.SUN_E * HI[k] * hiTw * density * s;
    c += BELT[k] * 0.085 * belt * density * s;
    c += DARK[k] * tot * (0.55 + 0.45 * (1 - x));
    c += RIM[k] * 0.140 * Math.exp(-x * 8) * tot * tot * tot;
    c += K.GLOW[k] * (1 + 1.4 * Math.pow(1 - x, 3)) * density;
    let scattered = 0;
    if (ml > 0) {
      const extM = Math.exp(-tau * msm * mix(0.50, 0.045, Math.pow(x, 0.35)) - K.TAU_O[k] * density * msm * mix(0.25, 0.42, sx));
      const scatM = (K.TAU_R[k] * prm + K.MIE_S * pmm) * density / Math.max(tau, 1e-5) * (1 - Math.exp(-tau * mv));
      scattered = night.moonLight.getComponent(k) * ml * K.SUN_E * extM * scatM * lowDimM;
      c += scattered;
    }
    if (moonOut) moonOut[k] = scattered;
    c += CITY_COL[k] * city;
    out[k] = c;
  }
  const d = 1 + out[0] * K.COMPRESS[0] + out[1] * K.COMPRESS[1] + out[2] * K.COMPRESS[2];
  out[0] /= d; out[1] /= d; out[2] /= d;
  return out;
}

/**
 * 地表に届く太陽・月の光の、大気による減光（天頂を 1 とした比。線形の RGB）。空の式と同じ光学的厚さと大気量で、
 * 低い太陽・月の光ほど暗く・赤くなる（地面の照らし方を、空の夕焼けとそろえるため）。
 * @param {number} sinAlt sin(高度) @param {number} density 大気の濃さ（0 = 大気なし） @param {number[]} out
 */
export function extinctionAt(sinAlt, density, out) {
  const m = airmass(Math.min(1, Math.max(0, sinAlt))), m0 = airmass(1);
  for (let k = 0; k < 3; k++) {
    const t = (K.TAU_R[k] + K.TAU_M + K.TAU_O[k]) * density;
    out[k] = Math.exp(-t * (m - m0));
  }
  return out;
}

const _rgb = [0, 0, 0];
const _night = { moonMu: 0, moonHs: 0, moonLight: null, city: 0 };
const _moon = [0, 0, 0];

export class SkyDome {
  constructor() {
    this.uniforms = {
      uUp: { value: new THREE.Vector3(0, 1, 0) },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uSunVisible: { value: 1 },
      uDensity: { value: 1 },
      uSinDip: { value: 0 },
      uMoon: { value: new THREE.Vector3(0, -1, 0) }, uMoonLight: { value: new THREE.Vector3() },
      uNorth: { value: new THREE.Vector3(0, 0, -1) }, uEast: { value: new THREE.Vector3(1, 0, 0) },
      uCity: { value: null }, uCityFar: { value: 0 }, uCityNear: { value: 0 },
    };
    // 方位ごとの遠くの街の灯り（1 行の画像。方位で一巡するので、繰り返しにして線形に補う）
    this._cityData = new Uint8Array(CITY_BINS * 4);
    const ct = this._cityTex = new THREE.DataTexture(this._cityData, CITY_BINS, 1, THREE.RGBAFormat);
    ct.wrapS = THREE.RepeatWrapping; ct.magFilter = ct.minFilter = THREE.LinearFilter;
    ct.needsUpdate = true;
    this.uniforms.uCity.value = ct;
    this._cityFar = 0; this._cityNear = 0; this._cityMean = 0;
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
    this.moonContrast = 1;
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
   * @param {THREE.Vector3} [o.moonDir] 月への単位ベクトル（月明かりの空を描く時）
   * @param {THREE.Vector3} [o.moonLight] 月明かりの強さ（線形 RGB。太陽 = 1。見た目の持ち上げ込み）
   * @param {THREE.Vector3} [o.north] @param {THREE.Vector3} [o.east] 地平面の北・東（街の灯りのかすみを描く時）
   * @param {boolean} [o.city=false]    setCity で渡した街の灯りのかすみを描く（地表モードだけ。ほかの場面では描かない）
   */
  update({ cameraPos, up, sunDir, sunVisible = 1, density = 1, radius, horizonDip = 0, moonDir, moonLight, north, east, city = false }) {
    const u = this.uniforms;
    this.mesh.visible = density > 0.0005;
    this.mesh.position.copy(cameraPos);
    this.mesh.scale.setScalar(radius);
    u.uUp.value.copy(up);
    u.uSun.value.copy(sunDir);
    u.uSunVisible.value = sunVisible;
    u.uDensity.value = density;
    u.uSinDip.value = Math.sin(horizonDip);
    const ml = u.uMoonLight.value;
    if (moonDir && moonLight) ml.copy(moonLight); else ml.setScalar(0);
    if (moonDir) u.uMoon.value.copy(moonDir);
    const cityOn = city && north && east;
    u.uCityFar.value = cityOn ? this._cityFar : 0;
    u.uCityNear.value = cityOn ? this._cityNear : 0;
    if (cityOn) { u.uNorth.value.copy(north); u.uEast.value.copy(east); }

    const hs = up.dot(sunDir);
    const hm = moonDir ? up.dot(moonDir) : -1;
    // 地平線の色: 太陽の方位から 90° 横（太陽の側の夕焼けにも、反対側の暗さにも寄らない所）。
    // 月明かりも、月の方位から横の向きとして（内積 0）。街の灯りは、近くの街と、遠くの街の方位の平均
    const elH = Math.asin(0.02) * 180 / Math.PI;
    _night.moonMu = 0; _night.moonHs = hm; _night.moonLight = ml;
    _night.city = cityOn ? this._cityNear * (0.25 + 0.75 * Math.exp(-elH / CITY_EL_NEAR)) + this._cityFar * this._cityMean * Math.exp(-elH / CITY_EL_FAR) : 0;
    skyColorAt(0.02, 0, 0.5, hs, sunVisible, density, _rgb, _night);
    this.horizonColor.setRGB(_rgb[0], _rgb[1], _rgb[2]);
    _night.moonMu = hm;
    _night.city = cityOn ? this._cityNear : 0;
    skyColorAt(1, hs, 0.5, hs, sunVisible, density, _rgb, _night, _moon);
    this.zenithColor.setRGB(_rgb[0], _rgb[1], _rgb[2]);

    // 星の減光: 太陽の高度 −16°（真っ暗）〜 −3°（一等星がやっと）でなだらかに。
    // 皆既日食の空は市民薄明の終わりごろの明るさで、惑星と明るい星が見える。大気の外（density 0）では減光しない
    const sunDeg = Math.asin(Math.min(1, Math.max(-1, hs))) * 180 / Math.PI;
    let dim = smoothstep(-16, -3, sunDeg);
    dim *= 0.78 + 0.22 * smoothstep(0, 0.02, sunVisible);
    // 天頂で、暗夜の大気光に対する月の散乱光の比を取る。明るい星は緩く沈め、暗い星と天の川にはこの対比を
    // さらに効かせる（見た目の値）。薄明の間も同じ値を使い、薄明の減光に重ねる（満月の夕方に、暗い星が
    // いったん現れてから消えることが無いように）。
    this.moonContrast = 1 / (1 + luminance(_moon) / GLOW_LUM);
    dim = 1 - (1 - dim) * (1 - 0.5 * (1 - this.moonContrast));
    dim *= smoothstep(0, 0.3, density);
    this.starDim = dim;
  }

  /**
   * 街の灯りのかすみ（観測地点が変わった時に、js/render/ground.js が求めた値を渡す）。
   * @param {Float32Array|null} profile 方位ごとの遠くの街の強さ（CITY_BINS 個。北から東回りに、各区間の中央の方位）
   * @param {number} near 観測地点のまわりの街の強さ（空全体）
   */
  setCity(profile, near) {
    let max = 0, sum = 0;
    if (profile) for (let i = 0; i < CITY_BINS; i++) { max = Math.max(max, profile[i]); sum += profile[i]; }
    for (let i = 0; i < CITY_BINS; i++) {
      const v = max > 0 ? Math.round(profile[i] / max * 255) : 0;
      this._cityData.set([v, v, v, 255], i * 4);
    }
    this._cityTex.needsUpdate = true;
    this._cityFar = max;
    this._cityMean = max > 0 ? sum / CITY_BINS / max : 0;
    this._cityNear = near;
  }
}
