// 噴射炎（と固体ロケットの煙）。近景のシーン（メートル単位）に置く。
//
// 炎は「軸のまわりの回転面」を何枚か重ねて、加算合成で描く。面が視線に正対している所（＝炎の中心）ほど明るく、
// 輪郭に近いほど暗くすることで、面なのに中まで詰まった炎のように見える。色は 1 を大きく超える HDR の値で、
// エンジンのブルームで光る。形は頂点シェーダーで作る（長さ・根元の半径・広がり方を uniform で変えられる）ので、
// 高度が上がって気圧が下がると、太く広がって薄くなる、という変化を 1 つのメッシュで出せる。

import * as THREE from '../../vendor/three/three.module.min.js';
import {
  LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG, NOISE_GLSL,
} from '../render/engine.js';

const VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  attribute vec3 aOffset;
  attribute float aSeed;
  uniform float uTime, uLength, uRadius, uSpread, uTaper, uFlicker;
  varying float vS;
  varying float vFacing;
  varying float vSeed;
  varying vec2 vDir;
  float radiusAt(float s) {
    // 根元の半径から、出てすぐ広がり、先へ行くほどゆるく広がり、最後はすぼまる
    float grow = uSpread * (1.0 - exp(-s * 6.0)) + uSpread * 0.6 * s;
    float taper = mix(1.0, 1.0 - smoothstep(0.35, 1.0, s), uTaper);
    return uRadius * (1.0 + grow) * taper;
  }
  void main() {
    float s = -position.y;                 // 0 = ノズルの出口、1 = 炎の先
    vec2 d = position.xz;                  // 軸のまわりの単位円
    float wob = 1.0 + uFlicker * (0.2 + s)
      * (sin(s * 37.0 - uTime * 31.0 + aSeed * 6.3) + 0.6 * sin(s * 71.0 - uTime * 53.0 + aSeed * 11.0));
    float r = radiusAt(s);
    float slope = (radiusAt(s + 0.02) - r) / (0.02 * uLength);   // 半径の変化率（法線の傾き）
    vec3 p = aOffset + vec3(d.x * r * wob, -s * uLength, d.y * r * wob);
    vec3 n = normalize(normalMatrix * vec3(d.x, slope, d.y));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vFacing = abs(dot(n, normalize(-mv.xyz)));
    vS = s; vSeed = aSeed; vDir = d;
    gl_Position = projectionMatrix * mv;
    ${LOGDEPTH_VERT}
  }
`;

const FLAME_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${NOISE_GLSL}
  uniform float uTime, uIntensity, uPower, uNoise, uSpeed, uDiamonds, uFadeStart;
  uniform vec3 uColorA, uColorB;
  varying float vS;
  varying float vFacing;
  varying float vSeed;
  varying vec2 vDir;
  void main() {
    ${LOGDEPTH_FRAG}
    float body = pow(vFacing, uPower);
    float fade = 1.0 - smoothstep(uFadeStart, 1.0, vS);
    float n = fbm(vec3(vDir * 1.6 + vSeed * 7.0, vS * uNoise - uTime * uSpeed));
    float tex = mix(1.0, 0.25 + 1.5 * n, clamp(vS * 4.0, 0.0, 1.0));
    // ショックダイヤモンド: 軸に沿って明るい節が並ぶ（気圧のある所でだけ）
    float dia = 1.0 + uDiamonds * 3.5 * pow(0.5 + 0.5 * cos(vS * 6.2832 * 8.0 - 1.2), 6.0) * exp(-vS * 3.0);
    vec3 col = mix(uColorA, uColorB, smoothstep(0.0, 0.7, vS));
    gl_FragColor = vec4(col * (body * fade * tex * dia * uIntensity), 1.0);
  }
`;

// 煙は加算ではなく、ふつうの重ね合わせ。根元は炎に照らされて橙色、離れると白っぽい灰色
const SMOKE_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${NOISE_GLSL}
  uniform float uTime, uIntensity, uPower, uNoise, uSpeed, uFadeStart;
  uniform vec3 uColorA, uColorB;
  varying float vS;
  varying float vFacing;
  varying float vSeed;
  varying vec2 vDir;
  void main() {
    ${LOGDEPTH_FRAG}
    float n = fbm(vec3(vDir * 2.2 + vSeed * 7.0, vS * uNoise - uTime * uSpeed));
    float n2 = fbm(vec3(vDir * 5.0 - vSeed, vS * uNoise * 2.7 - uTime * uSpeed * 1.3));
    float a = pow(vFacing, uPower) * smoothstep(0.0, 0.06, vS) * (1.0 - smoothstep(uFadeStart, 1.0, vS));
    a *= clamp(0.15 + 1.5 * n, 0.0, 1.0) * uIntensity;
    vec3 col = mix(uColorA, uColorB, smoothstep(0.0, 0.3, vS)) * (0.55 + 0.75 * n2);
    gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
  }
`;

/** 軸に沿った単位の筒（半径 1、y は 0 → −1）を、ノズルの数だけ並べたジオメトリ */
function plumeGeometry(nozzles, radial = 28, rings = 28) {
  const pos = [], off = [], seed = [], idx = [];
  nozzles.forEach((nz, k) => {
    const base = pos.length / 3;
    for (let i = 0; i <= rings; i++) {
      // 根元に輪を寄せる（広がり始めの形をなめらかに）
      const s = Math.pow(i / rings, 1.6);
      for (let j = 0; j <= radial; j++) {
        const th = j / radial * Math.PI * 2;
        pos.push(Math.cos(th), -s, Math.sin(th));
        off.push(nz.x, nz.y, nz.z);
        seed.push(k * 0.37 + 0.11);
      }
    }
    const w = radial + 1;
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < radial; j++) {
        const a = base + i * w + j, b = a + 1, c = a + w, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aOffset', new THREE.Float32BufferAttribute(off, 3));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
  g.setIndex(idx);
  return g;
}

function layer(geometry, smoke, order) {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: smoke ? SMOKE_FRAG : FLAME_FRAG,
    uniforms: {
      uTime: { value: 0 }, uLength: { value: 10 }, uRadius: { value: 1 }, uSpread: { value: 0 }, uTaper: { value: 1 },
      uFlicker: { value: 0.03 }, uIntensity: { value: 0 }, uPower: { value: 2 }, uNoise: { value: 6 }, uSpeed: { value: 8 },
      uDiamonds: { value: 0 }, uFadeStart: { value: 0.15 },
      uColorA: { value: new THREE.Color(1, 1, 1) }, uColorB: { value: new THREE.Color(1, 1, 1) },
    },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;       // 形は頂点シェーダーで作るので、元の境界では判定できない
  mesh.renderOrder = order;
  mesh.visible = false;
  return mesh;
}

let glowTexture = null;
/** ノズルの所の「まぶしさ」に使う、中心が明るい円の画像 */
export function createGlowTexture() {
  if (glowTexture) return glowTexture;
  const s = 128, cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const ctx = cv.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(255,255,255,0.75)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.22)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.04)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  glowTexture = new THREE.CanvasTexture(cv);
  return glowTexture;
}

const mix = (a, b, t) => a + (b - a) * t;

// エンジンの種類ごとの見た目。関数は (p = 気圧 0〜1) → 値。色は線形の HDR
const PRESETS = {
  // 固体ロケットブースター: 非常に明るい白〜橙。高度が上がると太く広がる。大気の中では太い煙を引く
  srb: {
    outer: { radius: 1.9, length: p => mix(190, 115, p), spread: p => mix(3.8, 0.3, p), power: p => mix(1.1, 1.7, p),
      intensity: p => mix(0.4, 0.85, p), noise: 7, speed: 9, flicker: 0.035, fade: 0.05,
      a: [4.2, 2.5, 1.0], b: [2.4, 0.62, 0.1] },
    core: { radius: 1.45, length: p => mix(90, 60, p), spread: p => mix(1.2, 0.1, p), power: p => 3.0,
      intensity: p => mix(0.8, 1.3, p), noise: 9, speed: 14, flicker: 0.02, fade: 0.05,
      a: [5.5, 4.6, 3.2], b: [3.6, 1.8, 0.5] },
    smoke: { radius: 2.6, length: p => 520, spread: p => mix(7, 4.2, p), power: p => 1.25,
      intensity: p => Math.min(1, p * 6) * 0.95, noise: 9, speed: 2.2, flicker: 0.01, fade: 0.45,
      a: [2.6, 1.4, 0.55], b: [0.78, 0.78, 0.8] },
    glow: { size: 22, color: [2.4, 1.6, 0.8] },
  },
  // RS-25（液体水素）: 青白く、ほとんど透明。ノズルの直後にショックダイヤモンド
  rs25: {
    outer: { radius: 1.15, length: p => mix(75, 30, p), spread: p => mix(5.0, 0.05, p), power: p => mix(1.6, 2.4, p),
      intensity: p => mix(0.16, 0.5, p), noise: 8, speed: 16, flicker: 0.015, fade: 0.05,
      a: [2.2, 2.9, 5.0], b: [0.7, 1.1, 3.0] },
    core: { radius: 0.75, length: p => mix(22, 17, p), spread: p => mix(0.7, 0.0, p), power: p => 3.5,
      intensity: p => mix(0.5, 1.3, p), noise: 10, speed: 22, flicker: 0.01, fade: 0.05, diamonds: p => p,
      a: [2.4, 2.9, 4.4], b: [0.7, 1.2, 3.2] },
    glow: { size: 6, color: [0.5, 0.75, 1.5] },
  },
  // RL10（ICPS）: 真空で大きく広がる、ごく淡い青
  rl10: {
    outer: { radius: 1.05, length: p => 20, spread: p => 2.6, power: p => 1.8,
      intensity: p => 0.11, noise: 6, speed: 12, flicker: 0.01, fade: 0.0,
      a: [1.0, 1.6, 3.6], b: [0.3, 0.6, 2.0] },
    core: { radius: 0.6, length: p => 7, spread: p => 0.6, power: p => 3.0,
      intensity: p => 0.75, noise: 8, speed: 18, flicker: 0.01, fade: 0.0,
      a: [1.5, 2.1, 3.8], b: [0.5, 0.9, 2.6] },
    glow: { size: 4, color: [0.4, 0.65, 1.4] },
  },
  // AJ10（Orion の主エンジン。ハイパーゴリック）: ほぼ透明で、淡い桃色がかった白
  aj10: {
    outer: { radius: 0.72, length: p => 10, spread: p => 2.0, power: p => 1.8,
      intensity: p => 0.06, noise: 6, speed: 12, flicker: 0.01, fade: 0.0,
      a: [2.4, 2.0, 2.6], b: [1.0, 0.6, 1.3] },
    core: { radius: 0.4, length: p => 4, spread: p => 0.5, power: p => 3.0,
      intensity: p => 0.8, noise: 8, speed: 18, flicker: 0.01, fade: 0.0,
      a: [2.4, 2.1, 2.5], b: [1.1, 0.7, 1.3] },
    glow: { size: 2.4, color: [0.9, 0.75, 0.9] },
  },
  // LAS の投棄モーター（固体。短時間だけ強く噴く）
  jettison: {
    outer: { radius: 0.35, length: p => 22, spread: p => 1.4, power: p => 1.5,
      intensity: p => 0.9, noise: 8, speed: 14, flicker: 0.04, fade: 0.05,
      a: [4.2, 2.6, 1.1], b: [2.6, 0.8, 0.16] },
    core: { radius: 0.25, length: p => 10, spread: p => 0.4, power: p => 3.0,
      intensity: p => 1.2, noise: 8, speed: 18, flicker: 0.02, fade: 0.05,
      a: [5.5, 4.6, 3.2], b: [3.6, 1.8, 0.5] },
  },
};

/**
 * 噴射炎。
 *   const plume = new Plume('srb', [new THREE.Vector3(0, -4.5, 0)]);
 *   parent.add(plume.group);         // ノズルの出口の位置は、親の座標系で渡す。軸は −Y
 *   plume.set(推力 0〜1, 気圧 0〜1, 時刻 [s]);
 * ノズルの向きを変えたい時は、nozzles の代わりに group ごと回す。
 */
export class Plume {
  constructor(kind, nozzles) {
    const preset = this.preset = PRESETS[kind];
    this.group = new THREE.Group();
    const geometry = plumeGeometry(nozzles);
    this.layers = [];
    if (preset.smoke) this.layers.push({ def: preset.smoke, mesh: layer(geometry, true, 1) });
    this.layers.push({ def: preset.outer, mesh: layer(geometry, false, 2) });
    this.layers.push({ def: preset.core, mesh: layer(geometry, false, 3) });
    for (const l of this.layers) {
      const u = l.mesh.material.uniforms;
      u.uRadius.value = l.def.radius; u.uNoise.value = l.def.noise; u.uSpeed.value = l.def.speed;
      u.uFlicker.value = l.def.flicker; u.uFadeStart.value = l.def.fade;
      u.uColorA.value.setRGB(...l.def.a); u.uColorB.value.setRGB(...l.def.b);
      this.group.add(l.mesh);
    }
    this.glows = [];
    if (preset.glow) {
      for (const nz of nozzles) {
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
          map: createGlowTexture(), color: new THREE.Color(...preset.glow.color),
          blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
        }));
        sprite.position.copy(nz).y -= preset.outer.radius * 1.5;
        sprite.renderOrder = 4;
        sprite.visible = false;
        this.group.add(sprite);
        this.glows.push(sprite);
      }
    }
    this.thrust = 0;
  }

  /**
   * @param {number} thrust 推力 0〜1（0 なら描かない）
   * @param {number} pressure 気圧 0〜1（1 = 海面、0 = 真空）
   * @param {number} time 揺らぎ用の時刻 [s]
   */
  set(thrust, pressure, time) {
    this.thrust = thrust;
    const on = thrust > 0.002;
    const p = Math.min(1, Math.max(0, pressure));
    for (const l of this.layers) {
      l.mesh.visible = on;
      if (!on) continue;
      const u = l.mesh.material.uniforms, d = l.def;
      u.uTime.value = time;
      u.uLength.value = d.length(p) * (0.35 + 0.65 * thrust);
      u.uSpread.value = d.spread(p);
      u.uPower.value = d.power(p);
      u.uIntensity.value = d.intensity(p) * thrust;
      u.uDiamonds.value = d.diamonds ? d.diamonds(p) : 0;
    }
    for (const g of this.glows) {
      g.visible = on;
      if (!on) continue;
      const s = this.preset.glow.size * (0.6 + 0.4 * thrust) * (1 + 0.05 * Math.sin(time * 47));
      g.scale.set(s, s, 1);
      g.material.opacity = thrust;
    }
  }
}
