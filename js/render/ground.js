// 地表モードの足元の地面。
//
// 地球のテクスチャは、いちばん細かい 8K でも 1 画素が約 5 km で、地表から見ると足元が大きな四角のにじみになる。
// そこで、地表モードの間は、近景のシーン（メートル単位。js/render/engine.js）に「その場所の地面」を置く。
//
// 色と、海か陸かは、観測地点のまわり（約 180 km 四方の半分 = 半径の範囲）の地球の昼の画像を、画素のまま読んで決める
// （setPlace。地点が変わった時だけ読む）。海辺の地点では、見る方角によって海と陸が分かれる。海岸線の位置の確かさは
// 画像の画素の大きさ（2K で 約 20 km、8K で 約 5 km）までで、細かい出入りは手続きの模様（見せかけ）。地平線までは
// 約 12 km しかないので、2K では、海岸から 10 km ほどの所に立った時に海が見えるかどうかは、画素の補い方しだい。
// 細かい模様も位置から手続きで作る。実際のその場所の地形や建物を写したものではない。遠くは地平線の色（大気の霞）へ溶ける。
//
// 夜:
//   - 月明かり: 強さは js/sim/moonlight.js（満月で太陽の 約 40 万分の 1、満ち欠けと距離）に、宇宙から見た夜の地球と
//     同じ見た目の持ち上げ（sky.js の MOON_LIFT = planets.js と同じ値）を掛け、空と同じ大気の減光（低い月ほど暗く赤い）を
//     掛ける。光の青みも planets.js と同じ（見た目のため）。月明かりの空（sky.js）からの明かりも、空の色から足す。
//   - 目の慣れ: 太陽が沈んだ後（と、日食で太陽が半分より欠けた時）は、地面の明るさだけを最大 NIGHT_EYE_MAX 倍まで持ち上げる（見た目のため）。そのままでは、
//     満月の夜の地面は画面の黒（トーンマッピングの足もと）に沈む。持ち上げても、新月の夜はほぼ黒、半月は満月の 1 割ほど、
//     という比は保つ。宇宙から見た夜の地球には、この持ち上げは無い（向こうは雲の明るさで見せている）。
//   - 街の灯り: 観測地点のまわりの夜の地球の画像（人工の光の分布）から、陸の上に灯りの点（位置は手続き。数の多さが画像の
//     明るさに比例）と、街路の明かりの照り返しを置く。遠くの灯りは、画素より小さくなると平均の明るさの帯にする（ちらつき
//     を防ぐ）。空の光のかすみは、方位ごとの強さをここで求めて sky.js に渡す（cityProfile・cityNear）。明るさは見た目の値。
//
// 形は、地球の丸みに沿って下がる円盤（中心ほど細かく割る）。目の高さは EYE_HEIGHT で、地平線までは約 12 km。
// 丸みで向こう側が隠れるので、円盤の端は見えない。座標は、x = 東、y = 上、z = 南（メートル）。

import * as THREE from '../../vendor/three/three.module.min.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG, NOISE_GLSL } from './engine.js';
import { skyColorAt, extinctionAt, CITY_BINS } from './sky.js';

/** 目の高さ [m]（小高い所に立った高さ。足元の模様と、遠くの広がりの両方が見える） */
export const EYE_HEIGHT = 12;
const EARTH_RADIUS = 6371e3;
const RADIUS = 150e3;
/** 地平線が水平より下がる角 [rad]（目の高さから） */
export const GROUND_HORIZON_DIP = Math.acos(EARTH_RADIUS / (EARTH_RADIUS + EYE_HEIGHT));
/** 画像を読む範囲（観測地点から東西南北にこの距離 [m]）と、読み直さずに済ませる移動の距離 [m] */
const GRID_HALF = 185e3, GRID_REUSE = 30e3;
/** 太陽が沈んだ後の、地面の明るさの持ち上げの上限（目の慣れの見立て。見た目の値） */
const NIGHT_EYE_MAX = 5;
/** 夜に明るい所を抑える強さ（地面の明るさ y を y / (1 + y·NIGHT_COMP) にする。見た目の値） */
const NIGHT_COMP = 8;
/** 目の慣れの基準: 地面に届く光（昼の白を 1 とした輝度）がこれより暗い時に持ち上げる */
const EYE_REF = 0.2;
/** 月の光の色（planets.js と同じ。暗い所で青く感じられるぶんの、見た目の色） */
const MOON_TINT = [0.72, 0.84, 1.0];
/** 街の灯りのかすみの強さ（sky.js へ渡す。見た目の値）: 遠くの街の上限・飽和の目安、観測地点のまわりの街 */
const CITY_FAR_MAX = 0.06, CITY_FAR_SAT = 0.6, CITY_NEAR = 0.035;
/** 街の灯りのかすみに数える距離 [m]（Walker の法則で数える範囲。近い所は「観測地点のまわり」の項で数える） */
const CITY_FAR_MIN = 10e3;

const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const toLin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

// 空からの明かりの基準: 太陽の高度 60° の昼の空（天頂と地平線の平均）の明るさを、以前と同じ 0.22 にそろえる
const _a = [0, 0, 0], _b = [0, 0, 0];
const SKY_LIGHT_K = (() => {
  const s = Math.sin(60 * Math.PI / 180);
  skyColorAt(1, s, 0.5, s, 1, 1, _a);
  skyColorAt(0.02, 0, 0.5, s, 1, 1, _b);
  return 0.22 / lum((_a[0] + _b[0]) / 2, (_a[1] + _b[1]) / 2, (_a[2] + _b[2]) / 2);
})();

const VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  uniform vec4 uGeoD, uGeoN;       // 位置 [m] → 昼・夜の画像の座標
  uniform float uCoast;
  varying vec4 vMap;
  varying vec3 vPos;
  varying vec3 vView;
  varying vec3 vN, vTx, vTz;       // 視点の座標での、法線・東向き・南向き
  void main() {
    vPos = position;
    // 混色と補間で岸が数 km 沖へずれると、目の高さ 12 m では海が数画素に潰れる。
    // 岸の近くでだけ距離を縮めて見せる。足元と 6 km 以遠は固定し、距離の順も保つ（係数は 4 未満）。
    float k = max(0.0, 1.0 - length(position.xz) / 6000.0);
    vec2 p = position.xz * (1.0 + uCoast * k * k * k);
    vMap = vec4(p * uGeoD.xz + uGeoD.yw, p * uGeoN.xz + uGeoN.yw);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = -mv.xyz;
    vN = normalMatrix * normal;
    vTx = normalMatrix * vec3(1.0, 0.0, 0.0);
    vTz = normalMatrix * vec3(0.0, 0.0, 1.0);
    gl_Position = projectionMatrix * mv;
    ${LOGDEPTH_VERT}
  }
`;
const FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${NOISE_GLSL}
  uniform vec3 uHorizon;           // 地平線の空の色（霞の色）
  uniform vec3 uSunDir, uMoonDir;  // 近景のシーンの座標での、太陽・月の向き
  uniform vec3 uSunCol, uMoonCol;  // 地面に届く太陽・月の光（減光・目の慣れ込み）
  uniform vec3 uSkyLight;          // 空からの明かり（同上）
  uniform sampler2D uMap;          // 観測地点のまわりの昼の画像（rgb = 陸の色（sRGB）、a = 海らしさ）
  uniform sampler2D uLights;       // 同じく夜の画像（人工の光。sRGB）
  varying vec4 vMap;
  uniform float uHasMap, uHasLights;
  uniform vec3 uFallback;          // 画像が無い時の陸の色（sRGB）
  uniform vec3 uWaterCol;          // 水の色（線形）
  uniform vec2 uSeed;              // 模様をその場所に固定するためのずらし [m]
  uniform float uDark;             // 街の灯りが点いている度合い（日が暮れて 1）
  uniform float uScotopic;         // 暗さで色が抜ける度合い（0〜1）
  uniform float uNightComp;        // 夜に明るい所を抑える強さ（昼は 0）
  uniform float uHaze, uOpacity, uTime;
  varying vec3 vPos;
  varying vec3 vView;
  varying vec3 vN, vTx, vTz;
  float waves(vec2 p) {
    // うねりと、細かいさざ波（風下へゆっくり流れる）
    return fbm(vec3(p * 0.035 + vec2(uTime * 0.05, 0.0), uTime * 0.07)) * 0.7
         + fbm(vec3(p * 0.35 + vec2(0.0, uTime * 0.2), uTime * 0.25)) * 0.3;
  }
  // 暗い所の見え方: 月明かりほどの暗さでは、色を感じる細胞（錐体）が働かず、色が抜けて青みがかった灰色に見える。
  // あわせて、夜は明るい所をなだらかに抑える（目の慣れで持ち上げた時に、白い砂漠や雪だけが空より明るく浮かないように。
  // 暗い所は、そのまま画面の黒に沈まないように持ち上げが効く）。照り返し（水面の光の筋）と街の灯りには掛けない
  vec3 scotopic(vec3 c) {
    float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(c, y * vec3(0.86, 0.96, 1.12), uScotopic);
    return c / (1.0 + y * uNightComp);
  }
  // 太陽・月・空の光で照らす。gloss は水面の照り返しの強さ、d は距離（遠いほど波が細かく見え、照り返しの筋が広がる）
  vec3 shade(vec3 col, vec3 N, vec3 V, vec3 L, vec3 Lm, float gloss, float d) {
    vec3 lit = scotopic(col * (uSunCol * (max(dot(N, L), 0.0) * 0.95) + uSkyLight + uMoonCol * (max(dot(N, Lm), 0.0) * 0.95)));
    if (gloss > 0.0) {
      float fres = pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 5.0) * gloss;   // 底は 0〜1 に切る（負の数の累乗は NaN になる）
      // 照り返しの鋭さ: 近くは鋭く、遠く（波が画素より細かい所）はなだらかにして、光の筋が地平線まで伸びるように。
      // 明るさの合計は保つ（鋭さ n の山の広さは 1/(n+2) に比例する）
      float n = mix(180.0, 22.0, smoothstep(400.0, 9000.0, d));
      float k = (n + 2.0) / 182.0 * gloss * 5.0;
      vec3 R = reflect(-V, N);
      vec3 glint = uSunCol * (pow(max(dot(R, L), 0.0), n) * k) + uMoonCol * (pow(max(dot(R, Lm), 0.0), n) * k);
      lit = mix(lit, uHorizon, fres * 0.7) + glint * vec3(1.0, 0.95, 0.85);
    }
    return lit;
  }
  void main() {
    ${LOGDEPTH_FRAG}
    vec2 p = vPos.xz + uSeed;
    float d = length(vView);
    // 細かい模様は、遠くでは平均の明るさに戻す（ちらつき防止）
    float f3 = 1.0 - smoothstep(700.0, 5000.0, d), f4 = 1.0 - smoothstep(25.0, 260.0, d);
    float n1 = fbm(vec3(p * 0.00045, 1.0));                       // 数 km のむら
    float n2 = fbm(vec3(p * 0.0052, 5.0));                        // 数百 m
    float n3 = mix(0.5, fbm(vec3(p * 0.07, 9.0)), f3);            // 十数 m
    float n4 = mix(0.5, fbm(vec3(p * 0.85, 3.0)), f4);            // 足元
    // 画面の 1 画素ぶんの、地面の上の隔たり（分岐の外で求める。分岐の中の微分は、GPU によって値が定まらない）
    vec2 gx = dFdx(vPos.xz), gy = dFdy(vPos.xz);
    vec3 N0 = normalize(vN), V = normalize(vView);
    vec3 L = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
    vec3 Lm = normalize((viewMatrix * vec4(uMoonDir, 0.0)).xyz);

    // 画像から: 陸の色と、海らしさ。海岸線は、画素の補間の線（0.5 の等高線）を、手続きの模様で崩す（細かい形は見せかけ）
    vec4 tex = uHasMap > 0.5 ? texture2D(uMap, vMap.xy) : vec4(uFallback, 0.0);
    float coast = tex.a + (fbm(vec3(p * 0.00032, 7.0)) - 0.48) * 0.24 + (fbm(vec3(p * 0.0035, 11.0)) - 0.48) * 0.06;
    float aw = fwidth(coast) * 0.75 + 0.004;
    float w = smoothstep(0.5 - aw, 0.5 + aw, coast);

    vec3 litW = vec3(0.0), litL = vec3(0.0), colL = vec3(0.0);
    if (w > 0.001) {
      // 水面: 深い所は暗い青。波で法線を傾けて、空の色の映り込みと、太陽・月の照り返しを出す
      float fw = 1.0 - smoothstep(300.0, 6000.0, d);
      float e = 0.6;
      float h0 = waves(p), hx = waves(p + vec2(e, 0.0)), hz = waves(p + vec2(0.0, e));
      vec2 slope = vec2(hx - h0, hz - h0) / e * 1.6 * fw;
      vec3 N = normalize(N0 - vTx * slope.x - vTz * slope.y);
      vec3 col = mix(uWaterCol * 0.55, uWaterCol * 1.25, n1) * (0.9 + 0.2 * n2);
      litW = shade(col, N, V, L, Lm, 1.0, d);
    }
    if (w < 0.999) {
      // 陸: 画像の色を基準に、明るさと色みのむらを重ねる（乾いた所は黄みへ、茂った所は暗く）
      vec3 srgb = clamp(tex.rgb, 0.0, 1.0);
      vec3 base = pow(srgb, vec3(2.2)) * 0.8;   // 宇宙から見た色は大気で白っぽいので、地面の反射率としては少し濃く
      vec3 col = base * (0.60 + 0.62 * n1);
      col = mix(col, col * vec3(1.16, 1.03, 0.80), smoothstep(0.45, 0.75, n2) * 0.55);
      col = mix(col, col * vec3(0.70, 0.86, 0.66), smoothstep(0.55, 0.30, n2) * 0.45);
      col *= (0.70 + 0.60 * n3) * (0.84 + 0.32 * n4);
      // 雪氷: 白く、くぼみに青い影
      float snow = clamp((min(srgb.r, min(srgb.g, srgb.b)) - 0.62) / 0.2, 0.0, 1.0);
      vec3 sn = vec3(0.86, 0.90, 0.95) * (0.80 + 0.25 * n3) - vec3(0.10, 0.06, 0.0) * smoothstep(0.5, 0.2, n2);
      col = mix(col, sn, snow);
      colL = col;
      litL = shade(col, N0, V, L, Lm, 0.12 * snow, d);

      // 街の灯り（夜）: 画像の人工の光の明るさに応じて、街路の明かりの照り返しと、灯りの点を置く
      if (uDark > 0.0 && uHasLights > 0.5) {
        vec3 nl = texture2D(uLights, vMap.zw).rgb;
        float ld = dot(pow(clamp(nl, 0.0, 1.0), vec3(2.2)), vec3(0.2126, 0.7152, 0.0722));
        if (ld > 0.003) {
          const vec3 SODIUM = vec3(1.0, 0.56, 0.22), LED = vec3(1.0, 0.88, 0.74);
          litL += col * mix(SODIUM, LED, 0.5) * (ld * 0.12 * uDark);
          // 灯りの点: 12 m 四方に 1 つまでの区画に、明るい街ほど高い割合で置く（規則的な並びに見えないよう、割合は低め）。
          // 点の見かけの大きさは画面の画素に合わせ、画素より小さい時は広げて暗くする（明るさの合計は同じ）。
          // 遠くで画素が区画より大きくなったら、平均の明るさにする
          const float CELL = 12.0, R0 = 0.6, I0 = 6.0;
          float pr = clamp(ld * 0.6, 0.0, 0.45);
          float avg = pr * I0 * 3.14159 * R0 * R0 / (CELL * CELL);
          float fp = max(length(gx), length(gy));
          float wd = 1.0 - smoothstep(0.10 * CELL, 0.30 * CELL, fp);
          vec3 dots = mix(SODIUM, LED, 0.5) * avg * (1.0 - wd);
          if (wd > 0.0) {
            vec2 ci = floor(p / CELL);
            float hh = hash13(vec3(ci, 1.7));
            float det = gx.x * gy.y - gy.x * gx.y;
            if (hh < pr && abs(det) > 1e-10) {
              vec2 c = (ci + 0.2 + 0.6 * vec2(hash13(vec3(ci, 5.3)), hash13(vec3(ci, 9.1)))) * CELL;
              vec2 off = p - c;
              vec2 px = vec2(gy.y * off.x - gy.x * off.y, -gx.y * off.x + gx.x * off.y) / det;   // 画面の画素での隔たり
              float r0 = R0 / sqrt(abs(det)), rp = max(r0, 0.9);
              float s = exp(-dot(px, px) / (rp * rp)) * (r0 * r0) / (rp * rp) * I0;
              // 足もとの近くには置かない（地面に貼りついた光の円盤に見える）。色はナトリウム灯と LED の混ざり
              s *= smoothstep(80.0, 250.0, d) * (0.4 + 1.2 * hash13(vec3(ci, 2.9)) * hash13(vec3(ci, 3.3)));
              dots += mix(SODIUM, LED, step(0.45, hash13(vec3(ci, 7.7)))) * s * wd;
            }
          }
          litL += dots * uDark;
        }
      }
    }
    vec3 lit = mix(litL, litW, w);
    // 霞: 遠いほど地平線の色へ（大気を切っている時は、霞も無い）
    float haze = (1.0 - exp(-d / 38000.0)) * uHaze;
    lit = mix(lit, uHorizon, haze * 0.9);
    // 円盤の端は、透かして消す（上空から見下ろすと、端が見える。その先は、宇宙から見た地球の絵につながる）
    float edge = 1.0 - smoothstep(${(RADIUS * 0.55).toFixed(1)}, ${RADIUS.toFixed(1)}, length(vPos.xz));
    gl_FragColor = vec4(lit, uOpacity * edge);
  }
`;

/** 画像の一部（px の範囲）を画素のまま読む。読めない時は null */
function readRegion(canvas, img, x0, y0, w, h) {
  try {
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, x0, y0, w, h, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
  } catch {
    return null;        // 画像でない（読み込み前の仮のテクスチャ）など
  }
}
/** 観測地点のまわりの、画像の画素の範囲 */
function regionOf(img, lat, lon) {
  const W = img.width, H = img.height;
  const cosl = Math.max(0.05, Math.cos(lat * Math.PI / 180));
  const px = (lon + 180) / 360 * W, py = (90 - lat) / 180 * H;
  const hx = Math.min(W / 4, GRID_HALF / (EARTH_RADIUS * cosl) / (2 * Math.PI) * W);
  const hy = GRID_HALF / EARTH_RADIUS / Math.PI * H;
  const x0 = Math.max(0, Math.floor(px - hx) - 1), x1 = Math.min(W, Math.ceil(px + hx) + 1);
  const y0 = Math.max(0, Math.floor(py - hy) - 1), y1 = Math.min(H, Math.ceil(py + hy) + 1);
  return { W, H, x0, y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}
function makeTex(data, w, h) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

export class SurfaceGround {
  constructor() {
    // 中心ほど細かく割った円盤。地球の丸みのぶんだけ下げる
    const radial = 96, rings = 44, pos = [], nor = [], idx = [];
    for (let i = 0; i <= rings; i++) {
      const d = RADIUS * Math.pow(i / rings, 3.2);
      const drop = d * d / (2 * EARTH_RADIUS);
      for (let j = 0; j <= radial; j++) {
        const a = j / radial * Math.PI * 2, t = d / EARTH_RADIUS;
        pos.push(Math.cos(a) * d, -EYE_HEIGHT - drop, Math.sin(a) * d);
        nor.push(Math.cos(a) * t, 1, Math.sin(a) * t);
      }
    }
    const w = radial + 1;
    for (let i = 0; i < rings; i++) for (let j = 0; j < radial; j++) {
      const a = i * w + j, b = a + 1, c = a + w, e = c + 1;
      idx.push(a, b, c, b, e, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    const blank = makeTex(new Uint8Array(4), 1, 1);
    this.uniforms = {
      uHorizon: { value: new THREE.Color(0.55, 0.68, 0.85) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uSunCol: { value: new THREE.Vector3(1, 1, 1) }, uMoonCol: { value: new THREE.Vector3() }, uSkyLight: { value: new THREE.Vector3(0.22, 0.22, 0.22) },
      uMap: { value: blank }, uLights: { value: blank },
      uGeoD: { value: new THREE.Vector4() }, uGeoN: { value: new THREE.Vector4() }, uCoast: { value: 0 },
      uHasMap: { value: 0 }, uHasLights: { value: 0 },
      uFallback: { value: new THREE.Vector3(0.30, 0.36, 0.22) },
      uWaterCol: { value: new THREE.Vector3(0.004, 0.012, 0.035) },
      uSeed: { value: new THREE.Vector2() }, uDark: { value: 0 }, uScotopic: { value: 0 }, uNightComp: { value: 0 },
      uHaze: { value: 1 }, uOpacity: { value: 1 }, uTime: { value: 0 },
    };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, side: THREE.DoubleSide,
      extensions: { derivatives: true },     // WebGL 1 で fwidth・dFdx を使うため（WebGL 2 では標準）
    }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this._m = new THREE.Matrix4();
    this._south = new THREE.Vector3();
    this._canvas = null;
    /** 読んだ画像の範囲（読み直しを省くため）: { lat, lon, day, night, rd, rn } */
    this._grid = null;
    /** 模様を地面に固定するずらし [m]（地点を少し動かした時は、動いたぶんだけずらす。遠くへ移ったら場所から作り直す） */
    this._seed = { lat: NaN, lon: NaN, x: 0, z: 0 };
    /** いまの地点の種類（'water' | 'snow' | 'land'。表示用） */
    this.kind = 'land';
    this._coast = 0;
    /** 街の灯りのかすみ（sky.js の setCity に渡す）: 方位ごとの遠くの街の強さと、観測地点のまわりの街の強さ */
    this.cityProfile = new Float32Array(CITY_BINS);
    this.cityNear = 0;
    this._v = [0, 0, 0]; this._w = [0, 0, 0];
    this._night = { moonMu: 0, moonHs: 0, moonLight: null };
  }

  /**
   * 観測地点を決める。画像を読み直すのは、画像が変わった時と、前に読んだ範囲の中心から GRID_REUSE より離れた時だけ。
   * @param {number} lat @param {number} lon 緯度・経度 [度]
   * @param {{day:CanvasImageSource|null, night:CanvasImageSource|null}|null} src 地球の昼・夜の画像（読めていなければ null）
   * @returns {boolean} 昼の画像から色を決められたか（false なら、画像が読めてから呼び直す）
   */
  setPlace(lat, lon, src) {
    const u = this.uniforms;
    const day = src?.day ?? null, night = src?.night ?? null;
    this._placeSeed(lat, lon);
    const g = this._grid;
    const reuse = g && g.day === day && g.night === night && this._dist(g.lat, g.lon, lat, lon) < GRID_REUSE;
    if (!reuse) this._build(lat, lon, day, night);
    const grid = this._grid;
    // 位置 [m] → 画像の座標（観測地点を原点に、東 = x、南 = z）
    const geo = (r, v) => {
      if (!r) return;
      const cosl = Math.max(0.05, Math.cos(lat * Math.PI / 180));
      v.set(r.W / (2 * Math.PI * EARTH_RADIUS * cosl * r.w), ((lon + 180) / 360 * r.W - r.x0) / r.w,
        r.H / (Math.PI * EARTH_RADIUS * r.h), ((90 - lat) / 180 * r.H - r.y0) / r.h);
    };
    geo(grid.rd, u.uGeoD.value);
    geo(grid.rn, u.uGeoN.value);
    u.uHasMap.value = grid.rd ? 1 : 0;
    u.uHasLights.value = grid.rn ? 1 : 0;
    // その地点の種類（表示用）と、空の光のかすみ（近くの街）
    this._coast = 0;
    if (grid.rd) {
      const s = this._sample(grid.rd, grid.dayData, lat, lon);
      const water = s[3] > 0.5, snow = Math.min(s[0], s[1], s[2]) > 0.72;
      this.kind = water ? 'water' : snow ? 'snow' : 'land';
      // 8K の岸だけ。周囲 1 画素の海を探し、足元が海に近いほど補正を弱める。
      const r = grid.rd;
      if (r.W >= 8192 && s[3] < 0.4 && !snow) {
        let sea = 0;
        for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
          if (x || y) sea = Math.max(sea, this._sample(r, grid.dayData, lat + y * 180 / r.H, lon + x * 360 / r.W)[3]);
        }
        this._coast = 3.5 * THREE.MathUtils.smoothstep(sea, 0.5, 0.85) * (1 - THREE.MathUtils.smoothstep(s[3], 0.3, 0.4));
      }
    }
    if (grid.rn) {
      const s = this._sample(grid.rn, grid.nightData, lat, lon);
      this.cityNear = CITY_NEAR * lum(toLin(s[0]), toLin(s[1]), toLin(s[2]));
      if (!reuse || this._dist(grid.cityLat, grid.cityLon, lat, lon) > 8e3) this._cityFar(lat, lon);
    } else {
      this.cityNear = 0; this.cityProfile.fill(0);
    }
    return !!grid.rd;
  }

  /** 2 点の間の距離のおおよそ [m]（近い時だけ使う） */
  _dist(lat1, lon1, lat2, lon2) {
    const k = Math.PI / 180, dl = ((lon2 - lon1 + 540) % 360) - 180;
    return EARTH_RADIUS * Math.hypot((lat2 - lat1) * k, dl * k * Math.cos((lat1 + lat2) / 2 * k));
  }
  _placeSeed(lat, lon) {
    const s = this._seed, u = this.uniforms.uSeed.value;
    if (Number.isFinite(s.lat) && this._dist(s.lat, s.lon, lat, lon) < 200e3) {
      // 少し動いた: 動いたぶんだけ模様をずらす（降下帯でドラッグした時に、地面の模様が一緒に流れる）
      const k = Math.PI / 180, dl = ((lon - s.lon + 540) % 360) - 180;
      s.x += dl * k * EARTH_RADIUS * Math.cos((lat + s.lat) / 2 * k);
      s.z -= (lat - s.lat) * k * EARTH_RADIUS;
      if (Math.abs(s.x) > 4e5 || Math.abs(s.z) > 4e5) { s.x %= 4e5; s.z %= 4e5; }
    } else {
      // 遠くへ移った: 場所から決める（同じ地点なら同じ模様）
      s.x = (lon * 3571.0) % 4e5; s.z = (lat * 2203.0) % 4e5;
    }
    s.lat = lat; s.lon = lon;
    u.set(s.x, s.z);
  }

  /** 範囲の中の、緯度・経度の画素を双線形に読む（0〜1 の sRGB と、a = 海らしさ） */
  _sample(r, data, lat, lon) {
    const fx = (lon + 180) / 360 * r.W - r.x0 - 0.5, fy = (90 - lat) / 180 * r.H - r.y0 - 0.5;
    const ix = Math.max(0, Math.min(r.w - 1, Math.floor(fx))), iy = Math.max(0, Math.min(r.h - 1, Math.floor(fy)));
    const jx = Math.min(r.w - 1, ix + 1), jy = Math.min(r.h - 1, iy + 1);
    const tx = Math.max(0, Math.min(1, fx - ix)), ty = Math.max(0, Math.min(1, fy - iy));
    const out = [0, 0, 0, 0];
    for (let c = 0; c < 4; c++) {
      const at = (x, y) => data[(y * r.w + x) * 4 + c] / 255;
      out[c] = (at(ix, iy) * (1 - tx) + at(jx, iy) * tx) * (1 - ty) + (at(ix, jy) * (1 - tx) + at(jx, jy) * tx) * ty;
    }
    return out;
  }

  /** 緯度・経度の海らしさ（0〜1。読んだ範囲の中だけ。昼の画像が無ければ null。確認用） */
  seaAt(lat, lon) {
    const g = this._grid;
    return g?.rd ? this._sample(g.rd, g.dayData, lat, lon)[3] : null;
  }

  /** 観測地点のまわりの画像を読んで、地面の画像（色・海らしさ、人工の光）を作り直す */
  _build(lat, lon, day, night) {
    const u = this.uniforms;
    this._canvas ??= document.createElement('canvas');
    const grid = { lat, lon, day, night, rd: null, rn: null, dayData: null, nightData: null, cityLat: lat, cityLon: lon };
    if (day?.width) {
      const r = regionOf(day, lat, lon);
      const px = readRegion(this._canvas, day, r.x0, r.y0, r.w, r.h);
      if (px) {
        grid.rd = r;
        grid.dayData = this._processDay(px, r.w, r.h);
        this._replace('uMap', makeTex(grid.dayData, r.w, r.h));
      }
    }
    if (night?.width) {
      const r = regionOf(night, lat, lon);
      const px = readRegion(this._canvas, night, r.x0, r.y0, r.w, r.h);
      if (px) {
        grid.rn = r;
        grid.nightData = new Uint8Array(px);
        this._replace('uLights', makeTex(grid.nightData, r.w, r.h));
      }
    }
    if (!grid.rd) u.uWaterCol.value.set(0.004, 0.012, 0.035);
    this._grid = grid;
  }
  _replace(name, tex) {
    const old = this.uniforms[name].value;
    this.uniforms[name].value = tex;
    if (old && old !== tex && old.image?.width > 1) old.dispose();
  }

  /**
   * 昼の画像の画素から: a = 海らしさ（青が勝ち、暗い。以前の 1 点での見分け方を、なだらかにしたもの）。
   * 海の画素の rgb は、まわりの陸の色で埋める（海岸の近くで、陸に海の青が混ざらないように）。水の色は、範囲の海の平均
   */
  _processDay(px, w, h) {
    const n = w * h, out = new Uint8Array(n * 4), water = new Float32Array(n);
    let wr = 0, wg = 0, wb = 0, wn = 0, lr = 0, lg = 0, lb = 0, ln = 0;
    const sat = v => Math.max(0, Math.min(1, v));
    for (let i = 0; i < n; i++) {
      const r = px[i * 4] / 255, g = px[i * 4 + 1] / 255, b = px[i * 4 + 2] / 255;
      const s = Math.min((b - r * 1.25) / 0.05, (b - g * 0.98) / 0.05, (0.33 - lum(r, g, b)) / 0.05);
      const wv = water[i] = sat(0.5 + s);
      if (wv > 0.5) { wr += r; wg += g; wb += b; wn++; } else { lr += r; lg += g; lb += b; ln++; }
      out[i * 4] = px[i * 4]; out[i * 4 + 1] = px[i * 4 + 1]; out[i * 4 + 2] = px[i * 4 + 2];
      out[i * 4 + 3] = Math.round(wv * 255);
    }
    // 海の画素を、となりの陸の色で埋める（3 回まで広げる。届かない所は、範囲の陸の平均）
    const fallback = ln > 0 ? [lr / ln, lg / ln, lb / ln].map(v => v * 255) : [0.30 * 255, 0.36 * 255, 0.22 * 255];
    let todo = [];
    for (let i = 0; i < n; i++) if (water[i] > 0.5) todo.push(i);
    const filled = new Uint8Array(n);
    for (let i = 0; i < n; i++) filled[i] = water[i] > 0.5 ? 0 : 1;
    for (let pass = 0; pass < 3 && todo.length; pass++) {
      const next = [], done = [];
      for (const i of todo) {
        const x = i % w, y = (i - x) / w;
        let r = 0, g = 0, b = 0, k = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (!filled[j]) continue;
          r += out[j * 4]; g += out[j * 4 + 1]; b += out[j * 4 + 2]; k++;
        }
        if (k) { out[i * 4] = r / k; out[i * 4 + 1] = g / k; out[i * 4 + 2] = b / k; done.push(i); } else next.push(i);
      }
      for (const i of done) filled[i] = 1;
      todo = next;
    }
    for (const i of todo) { out[i * 4] = fallback[0]; out[i * 4 + 1] = fallback[1]; out[i * 4 + 2] = fallback[2]; }
    // 水の色（線形）。宇宙から見た色は、大気の散乱で白っぽいので、少し濃くする
    const wc = wn > 0 ? [wr / wn, wg / wn, wb / wn] : [0.04, 0.09, 0.19];
    this.uniforms.uWaterCol.value.set(toLin(wc[0]) * 0.9, toLin(wc[1]) * 0.9, toLin(wc[2]) * 0.9);
    return out;
  }

  /**
   * 遠くの街の灯りのかすみを、方位ごとに数える（Walker の法則: 空の明るさは、街の光の量 × 距離の −2.5 乗）。
   * 画素ごとに、人工の光の明るさ × 面積 [km²] × 距離 [km] の −2.5 乗を、その方位のまわりに（画素の見かけの幅か 6° の広い方で）
   * ならして足す。最後に、明るい街ほど頭打ちになるよう、なだらかに抑える（見た目の値）
   */
  _cityFar(lat, lon) {
    const g = this._grid, r = g.rn, data = g.nightData, prof = this.cityProfile;
    prof.fill(0);
    const k = Math.PI / 180, cosl = Math.cos(lat * k);
    const tex = (Math.PI * EARTH_RADIUS / r.H) / 1000;        // 画素の南北の長さ [km]
    const binW = 2 * Math.PI / CITY_BINS;
    for (let y = 0; y < r.h; y++) {
      const latT = 90 - (r.y0 + y + 0.5) / r.H * 180;
      const area = tex * tex * (r.H * 2 / r.W) * Math.cos(latT * k);   // 画素の面積 [km²]
      for (let x = 0; x < r.w; x++) {
        const i = (y * r.w + x) * 4;
        const L = lum(toLin(data[i] / 255), toLin(data[i + 1] / 255), toLin(data[i + 2] / 255));
        if (L < 0.005) continue;
        const lonT = (r.x0 + x + 0.5) / r.W * 360 - 180;
        const ex = (((lonT - lon + 540) % 360) - 180) * k * EARTH_RADIUS * cosl, nz = (latT - lat) * k * EARTH_RADIUS;
        const dm = Math.hypot(ex, nz);
        if (dm < CITY_FAR_MIN || dm > GRID_HALF) continue;
        const c = L * area * Math.pow(dm / 1000, -2.5);
        const az = Math.atan2(ex, nz);                          // 北から東回り
        const sig = Math.max(6 * k, Math.atan(tex * 500 / dm));
        // ならす: 方位の区間ごとに、正規分布の重み（1 ラジアンあたりの量にする）
        for (let b = 0; b < CITY_BINS; b++) {
          let da = (b + 0.5) * binW - az;
          da = Math.atan2(Math.sin(da), Math.cos(da));
          if (Math.abs(da) > 3 * sig) continue;
          prof[b] += c * Math.exp(-0.5 * (da / sig) ** 2) / (sig * Math.sqrt(2 * Math.PI));
        }
      }
    }
    let max = 0;
    for (let b = 0; b < CITY_BINS; b++) max = Math.max(max, prof[b]);
    const scale = max > 0 ? CITY_FAR_MAX * (1 - Math.exp(-max / CITY_FAR_SAT)) / max : 0;
    for (let b = 0; b < CITY_BINS; b++) prof[b] *= scale;
    this.cityRaw = max;
    g.cityLat = lat; g.cityLon = lon;
  }

  /** いまの画像と違う画像が渡されたか（高画質に切り替えた時などに、読み直すため） */
  imagesChanged(src) {
    const g = this._grid;
    return !g || g.day !== (src?.day ?? null) || g.night !== (src?.night ?? null);
  }

  /**
   * 毎フレーム（地表モードの間）。向きは宇宙のシーンの軸で渡す（近景のシーンは、同じ軸を使う）。
   * @param {{east:THREE.Vector3, up:THREE.Vector3, north:THREE.Vector3, sunDir:THREE.Vector3, horizonColor:THREE.Color,
   *          sunVisible:number, haze:number, opacity:number, time:number, height?:number,
   *          moonDir?:THREE.Vector3, moonLight?:THREE.Vector3}} o
   *   sunVisible: 太陽の見えている割合（日食で減る）、haze: 大気の濃さ（0 = 大気なし）、
   *   height: 目の高さ [m]（省くと EYE_HEIGHT。地表から宇宙へ上がっていく時に、地面を下へ離していく）、
   *   moonDir・moonLight: 月の向きと、月明かりの強さ（太陽 = 1。見た目の持ち上げ込み、大気の減光は除く）
   */
  update(o) {
    const u = this.uniforms;
    this._south.copy(o.north).negate();
    this.mesh.quaternion.setFromRotationMatrix(this._m.makeBasis(o.east, o.up, this._south));
    // 形は目の高さ EYE_HEIGHT で作ってあるので、それより高いぶんだけ下へずらす
    this.mesh.position.copy(o.up).multiplyScalar(-Math.max(0, (o.height ?? EYE_HEIGHT) - EYE_HEIGHT));
    u.uCoast.value = this._coast * (1 - THREE.MathUtils.smoothstep(o.height ?? EYE_HEIGHT, EYE_HEIGHT, 300));
    u.uSunDir.value.copy(o.sunDir);
    const hs = o.sunDir.dot(o.up), haze = o.haze;
    const moonLight = o.moonDir ? o.moonLight : null;
    const hm = o.moonDir ? o.moonDir.dot(o.up) : -1;
    if (o.moonDir) u.uMoonDir.value.copy(o.moonDir);

    // 太陽の直射: 空と同じ大気の減光（低いほど暗く赤い。天頂を 1 とする）と、地平線に沈む所（円盤の大きさぶん）
    const ext = extinctionAt(hs, haze, this._v);
    const s = Math.max(0, Math.min(1, (hs + 0.01) / 0.06)) * o.sunVisible;
    const sun = [ext[0] * s, ext[1] * s, ext[2] * s];
    // 月の直射: 同じ減光と、月の色（見た目の青み）
    const extM = extinctionAt(hm, haze, this._w);
    const sm = Math.max(0, Math.min(1, (hm + 0.005) / 0.03));
    const moon = moonLight ? [extM[0] * sm * moonLight.x * MOON_TINT[0], extM[1] * sm * moonLight.y * MOON_TINT[1],
      extM[2] * sm * moonLight.z * MOON_TINT[2]] : [0, 0, 0];
    // 空からの明かり: 空の色（天頂と地平線の平均。月明かりの空も含む）から。大気を切った時は 0（直射だけ）。
    // 色みは半分だけ残す（青空の下の日陰は青いが、地面の色が変わりすぎないように）
    const nt = this._night;
    nt.moonMu = hm; nt.moonHs = hm; nt.moonLight = moonLight;
    skyColorAt(1, hs, 0.5, hs, o.sunVisible, haze, _a, nt);
    nt.moonMu = 0;
    skyColorAt(0.02, 0, 0.5, hs, o.sunVisible, haze, _b, nt);
    const sk = [0, 1, 2].map(i => (_a[i] + _b[i]) / 2 * SKY_LIGHT_K);
    const skl = lum(sk[0], sk[1], sk[2]);
    for (let i = 0; i < 3; i++) sk[i] = skl + (sk[i] - skl) * 0.5;
    // 目の慣れ: 太陽が沈んだ後と、日食で太陽が半分より欠けた時。日食の間の空は、欠けた太陽を見る割合より明るさを
    // 保つ（sky.js の sunVisible^0.7 と、影の外から回り込む地平線の光）ので、地面だけ持ち上げないと、空が明るいのに
    // 地面が画面の黒（トーンマッピングの足もと。線形で 0.004 より暗い所）に沈む。持ち上げの上限は夜と同じなので、
    // 皆既の暗さ（光が数百分の 1 になる）は、そのまま見せる
    const e = skl + lum(sun[0], sun[1], sun[2]) * Math.max(0, hs) * 0.95 + lum(moon[0], moon[1], moon[2]) * Math.max(0, hm) * 0.95;
    const nightK = Math.max(0, Math.min(1, (0.02 - hs) / 0.07));
    const eclK = Math.max(0, Math.min(1, (1 - o.sunVisible) / 0.5));
    const adK = Math.max(nightK * nightK * (3 - 2 * nightK), eclK * eclK * (3 - 2 * eclK));
    const gain = 1 + (Math.max(1, Math.min(NIGHT_EYE_MAX, EYE_REF / Math.max(e, 1e-6))) - 1) * adK;
    u.uSunCol.value.set(sun[0] * gain, sun[1] * gain, sun[2] * gain);
    u.uMoonCol.value.set(moon[0] * gain, moon[1] * gain, moon[2] * gain);
    u.uSkyLight.value.set(sk[0] * gain, sk[1] * gain, sk[2] * gain);
    this.eyeGain = gain;
    // 色の抜け: 地面に届く光が、昼の 1/10 ほどより暗くなるにつれて（日食の暗さでも）。最大 0.8（見た目の値）
    const sc = Math.max(0, Math.min(1, (0.12 - e) / 0.1));
    u.uScotopic.value = 0.8 * sc * sc * (3 - 2 * sc);
    // 明るい所の抑え: 持ち上げた分に比例（持ち上げの無い昼は 0）
    u.uNightComp.value = NIGHT_COMP * (gain - 1) / (NIGHT_EYE_MAX - 1);
    // 街の灯り: 日の入りの少し前から点き、薄明の間に灯りきる
    u.uDark.value = Math.max(0, Math.min(1, (0.05 - hs) / 0.15));
    u.uHaze.value = haze;
    u.uHorizon.value.copy(o.horizonColor);
    u.uOpacity.value = o.opacity;
    u.uTime.value = o.time;
    this.mesh.visible = o.opacity > 0.002;
  }
}
