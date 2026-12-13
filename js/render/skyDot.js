// 空に浮かぶ 1 つの光の点（地表から見上げた ISS）。星（js/render/stars.js）と同じ見え方: 等級から明るさと大きさを
// 決め、鋭い芯と淡い光の輪で描き、望遠で少し大きくする。瞬かせない（ISS は、星より大きく、近くを動くので、
// 大気のゆらぎで瞬いて見えることはほとんど無い）。
//
// 置き方: 点の頂点は、カメラからの向き × 1（描画の単位）に置き、オブジェクトの位置（倍精度）をカメラの位置にする
// （カメラのそばに描くものは、カメラからの相対位置で持つ。CLAUDE.md のはまりどころ）。ISS は月より手前にいるので、
// 深度は見ずに、天体の上に重ねる（地平線の下は、呼ぶ側が出さない。足元の地面は近景のシーンで後から描かれる）。

import * as THREE from '../../vendor/three/three.module.min.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG } from './engine.js';

const VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  uniform float uSize; uniform float uPxRatio; uniform float uZoom;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    // 星と同じ: 望遠（画角を狭める）にすると、像を少しだけ大きくする
    gl_PointSize = uSize * (1.0 + 0.35 * log2(max(uZoom, 1.0))) * uPxRatio;
    ${LOGDEPTH_VERT}
  }
`;
const FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  uniform vec3 uColor; uniform float uSize;
  void main() {
    ${LOGDEPTH_FRAG}
    vec2 d = gl_PointCoord - 0.5;
    float r2 = dot(d, d);
    // 星と同じ形: 芯は鋭く、まわりに淡い光（明るいほど光の輪が目立つ）
    float core = exp(-r2 * 38.0);
    float halo = exp(-r2 * 9.0) * 0.22 * smoothstep(3.0, 6.0, uSize);
    float a = core + halo - 0.012;
    if (a <= 0.0) discard;
    gl_FragColor = vec4(uColor * a, 1.0);
  }
`;

/** 色（日に照らされた白い機体。太陽の光の色に寄せた、わずかに暖かい白） */
const TINT = [1.0, 0.97, 0.92];

export class SkyDot {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.uniforms = {
      uColor: { value: new THREE.Vector3() }, uSize: { value: 4 }, uPxRatio: { value: 1 }, uZoom: { value: 1 },
    };
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);
  }

  /**
   * 点を出す。
   * @param {THREE.Vector3} camPos カメラの位置（描画の座標）
   * @param {THREE.Vector3} dir カメラから点への向き（描画の座標の単位ベクトル）
   * @param {{mag:number, bright:number, pxRatio:number, fov:number}} o mag: 等級、bright: 全体の明るさの係数
   *   （星の明るさの設定 × 空の明るさで沈める量）
   */
  show(camPos, dir, o) {
    const p = this.points, a = p.geometry.attributes.position;
    p.position.copy(camPos);
    a.array[0] = dir.x; a.array[1] = dir.y; a.array[2] = dir.z;
    a.needsUpdate = true;
    // 等級 → 明るさ・大きさ: 星（js/render/stars.js の _loadCatalog）と同じ式。明るさの上限だけ、星（2.6）より上げる
    // （ISS はいちばん明るい恒星より明るくなる。上げないと、−2 等と −4 等の違いが出ない）
    const b = Math.min(4, Math.pow(10, -0.4 * o.mag * 0.42)) * o.bright;
    this.uniforms.uColor.value.set(TINT[0] * b, TINT[1] * b, TINT[2] * b);
    this.uniforms.uSize.value = 2.6 + Math.max(0, 6.5 - o.mag) * 0.7;
    this.uniforms.uPxRatio.value = o.pxRatio;
    this.uniforms.uZoom.value = 50 / o.fov;
    p.visible = true;
  }

  hide() { this.points.visible = false; }
  get visible() { return this.points.visible; }
  /** 点の大きさ [px]（ラベルをその上に置くため） */
  get sizePx() { return this.uniforms.uSize.value * (1 + 0.35 * Math.log2(Math.max(this.uniforms.uZoom.value, 1))); }
}
