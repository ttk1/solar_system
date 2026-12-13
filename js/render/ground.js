// 地表モードの足元の地面。
//
// 地球のテクスチャは、いちばん細かい 8K でも 1 画素が約 5 km で、地表から見ると足元が大きな四角のにじみになる。
// そこで、地表モードの間は、近景のシーン（メートル単位。js/render/engine.js）に「その場所の地面」を置く。
// 色は、その地点の地球のテクスチャの色を基準にして（海なら水面、陸ならその土地の色、雪氷なら白）、細かい模様は
// 位置から手続きで作る。遠くは地平線の色（大気の霞）へ溶けていく。実際のその場所の地形や建物を写したものではない。
//
// 形は、地球の丸みに沿って下がる円盤（中心ほど細かく割る）。目の高さは EYE_HEIGHT で、地平線までは約 12 km。
// 丸みで向こう側が隠れるので、円盤の端は見えない。座標は、x = 東、y = 上、z = 南（メートル）。

import * as THREE from '../../vendor/three/three.module.min.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG, NOISE_GLSL } from './engine.js';

/** 目の高さ [m]（小高い所に立った高さ。足元の模様と、遠くの広がりの両方が見える） */
export const EYE_HEIGHT = 12;
const EARTH_RADIUS = 6371e3;
const RADIUS = 150e3;
/** 地平線が水平より下がる角 [rad]（目の高さから） */
export const GROUND_HORIZON_DIP = Math.acos(EARTH_RADIUS / (EARTH_RADIUS + EYE_HEIGHT));

const VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  varying vec3 vPos;
  varying vec3 vView;
  varying vec3 vN, vTx, vTz;       // 視点の座標での、法線・東向き・南向き
  void main() {
    vPos = position;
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
  uniform vec3 uSunDir;            // 近景のシーンの座標での、太陽の向き
  uniform vec3 uBase;              // その地点の地面の色（テクスチャから。線形）
  uniform vec2 uSeed;              // 場所ごとに模様を変えるためのずらし [m]
  uniform float uWater, uSnow;     // 水面か（0/1）、雪氷の度合い
  uniform float uDaylight, uSun, uHaze, uOpacity, uTime;
  varying vec3 vPos;
  varying vec3 vView;
  varying vec3 vN, vTx, vTz;
  float waves(vec2 p) {
    // うねりと、細かいさざ波（風下へゆっくり流れる）
    return fbm(vec3(p * 0.035 + vec2(uTime * 0.05, 0.0), uTime * 0.07)) * 0.7
         + fbm(vec3(p * 0.35 + vec2(0.0, uTime * 0.2), uTime * 0.25)) * 0.3;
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
    vec3 N = normalize(vN), V = normalize(vView);
    vec3 L = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
    vec3 col;
    float gloss = 0.0;
    if (uWater > 0.5) {
      // 水面: 深い所は暗い青。波で法線を傾けて、空の色の映り込みと、太陽の照り返しを出す
      float fw = 1.0 - smoothstep(300.0, 6000.0, d);
      float e = 0.6;
      float h0 = waves(p), hx = waves(p + vec2(e, 0.0)), hz = waves(p + vec2(0.0, e));
      vec2 slope = vec2(hx - h0, hz - h0) / e * 1.6 * fw;
      N = normalize(N - vTx * slope.x - vTz * slope.y);
      col = mix(uBase * 0.55, uBase * 1.25, n1) * (0.9 + 0.2 * n2);
      gloss = 1.0;
    } else {
      // 陸: テクスチャの色を基準に、明るさと色みのむらを重ねる（乾いた所は黄みへ、茂った所は暗く）
      col = uBase * (0.60 + 0.62 * n1);
      col = mix(col, col * vec3(1.16, 1.03, 0.80), smoothstep(0.45, 0.75, n2) * 0.55);
      col = mix(col, col * vec3(0.70, 0.86, 0.66), smoothstep(0.55, 0.30, n2) * 0.45);
      col *= (0.70 + 0.60 * n3) * (0.84 + 0.32 * n4);
      // 雪氷: 白く、くぼみに青い影
      vec3 snow = vec3(0.86, 0.90, 0.95) * (0.80 + 0.25 * n3) - vec3(0.10, 0.06, 0.0) * smoothstep(0.5, 0.2, n2);
      col = mix(col, snow, uSnow);
      gloss = 0.12 * uSnow;
    }
    float ndl = max(dot(N, L), 0.0);
    // 太陽の光（日食で欠けたぶん暗くなる）と、空からの明かり。夜はごくわずかに残す
    vec3 lit = col * (ndl * 0.95 * uSun + 0.22 * uDaylight + 0.006);
    float fres = pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 5.0) * gloss;      // 底は 0〜1 に切る（負の数の累乗は NaN になる）
    float glint = pow(max(dot(reflect(-V, N), L), 0.0), 180.0) * gloss * 5.0 * uSun;
    lit = mix(lit, uHorizon, fres * 0.7) + vec3(1.0, 0.95, 0.85) * glint;
    // 霞: 遠いほど地平線の色へ（大気を切っている時は、霞も無い）
    float haze = (1.0 - exp(-d / 38000.0)) * uHaze;
    lit = mix(lit, uHorizon, haze * 0.9);
    // 円盤の端は、透かして消す（上空から見下ろすと、端が見える。その先は、宇宙から見た地球の絵につながる）
    float edge = 1.0 - smoothstep(${(RADIUS * 0.55).toFixed(1)}, ${RADIUS.toFixed(1)}, length(vPos.xz));
    gl_FragColor = vec4(lit, uOpacity * edge);
  }
`;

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
    this.uniforms = {
      uHorizon: { value: new THREE.Color(0.55, 0.68, 0.85) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uBase: { value: new THREE.Color(0.10, 0.14, 0.07) }, uSeed: { value: new THREE.Vector2() },
      uWater: { value: 0 }, uSnow: { value: 0 },
      uDaylight: { value: 1 }, uSun: { value: 1 }, uHaze: { value: 1 }, uOpacity: { value: 1 }, uTime: { value: 0 },
    };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, transparent: true, side: THREE.DoubleSide,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this._m = new THREE.Matrix4();
    this._south = new THREE.Vector3();
    /** いまの地点の種類（'water' | 'snow' | 'land'。表示用） */
    this.kind = 'land';
  }

  /**
   * 観測地点を決める。
   * @param {number} lat @param {number} lon 緯度・経度 [度]（模様を場所ごとに変えるのに使う）
   * @param {{r:number,g:number,b:number}|null} srgb その地点の地球のテクスチャの色（0〜1 の sRGB）。読めない時は null
   */
  setPlace(lat, lon, srgb) {
    const u = this.uniforms;
    u.uSeed.value.set(lon * 3571.0, lat * 2203.0);
    const c = srgb ?? { r: 0.30, g: 0.36, b: 0.22 };
    const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    const water = c.b > c.r * 1.25 && c.b >= c.g * 0.98 && lum < 0.33;
    const snow = Math.max(0, Math.min(1, (Math.min(c.r, c.g, c.b) - 0.62) / 0.2));
    this.kind = water ? 'water' : snow > 0.5 ? 'snow' : 'land';
    u.uWater.value = water ? 1 : 0;
    u.uSnow.value = water ? 0 : snow;
    // 宇宙から見た色は、大気の散乱と、広い範囲の平均で白っぽい。地面の反射率としては、少し濃くする
    u.uBase.value.setRGB(c.r, c.g, c.b, THREE.SRGBColorSpace);
    if (water) u.uBase.value.multiplyScalar(0.9); else u.uBase.value.multiplyScalar(0.8);
  }

  /**
   * 毎フレーム（地表モードの間）。向きは宇宙のシーンの軸で渡す（近景のシーンは、同じ軸を使う）。
   * @param {{east:THREE.Vector3, up:THREE.Vector3, north:THREE.Vector3, sunDir:THREE.Vector3, horizonColor:THREE.Color,
   *          sunVisible:number, haze:number, opacity:number, time:number, height?:number}} o
   *   sunVisible: 太陽の見えている割合（日食で減る）、haze: 大気の濃さ（0 = 大気なし）、
   *   height: 目の高さ [m]（省くと EYE_HEIGHT。地表から宇宙へ上がっていく時に、地面を下へ離していく）
   */
  update(o) {
    const u = this.uniforms;
    this._south.copy(o.north).negate();
    this.mesh.quaternion.setFromRotationMatrix(this._m.makeBasis(o.east, o.up, this._south));
    // 形は目の高さ EYE_HEIGHT で作ってあるので、それより高いぶんだけ下へずらす
    this.mesh.position.copy(o.up).multiplyScalar(-Math.max(0, (o.height ?? EYE_HEIGHT) - EYE_HEIGHT));
    u.uSunDir.value.copy(o.sunDir);
    const alt = o.sunDir.dot(o.up);
    const k = Math.max(0, Math.min(1, (alt + 0.12) / 0.27));
    const day = k * k * (3 - 2 * k);
    // 空からの明かりは大気があってこそ。大気を切った時は、太陽の直射だけ（影の側は暗い）
    u.uDaylight.value = day * o.sunVisible * o.haze;
    const s = Math.max(0, Math.min(1, (alt + 0.01) / 0.06));
    u.uSun.value = s * o.sunVisible;
    u.uHaze.value = o.haze;
    u.uHorizon.value.copy(o.horizonColor);
    u.uOpacity.value = o.opacity;
    u.uTime.value = o.time;
    this.mesh.visible = o.opacity > 0.002;
  }
}
