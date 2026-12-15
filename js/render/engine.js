// 描画の土台: レンダラー、3 つのシーン（宇宙・近景・船内）、HDR の描画先、ブルーム、トーンマッピング。
//
// シーンは 3 つある。
//   scene      … 宇宙（天体・星・軌跡）。単位は「描画ユニット」（1 AU = 48）。対数深度バッファで、手元から天球まで描く。
//   localScene … 近景（宇宙船・発射台）。単位はメートルで、原点は注目している機体。宇宙の単位のままだと、
//                数メートルの機体は float32 の精度でも深度の精度でも潰れるので、宇宙を描いた後に深度だけ消して、
//                同じ向き・同じ画角のカメラ（localCamera）で上から重ねる。
//   innerScene … 船内（ISS のモジュールの中）。近景と同じカメラ・同じ深度のまま、近景の後に続けて描く。シーンを分けるのは、
//                光を分けるため（Three.js の光は、シーンの中の全部の材質に当たる。船内を近景に置くと、太陽の光が壁を
//                すり抜けて船内を照らす。影で防ぐには、機体の全体を覆う細かい影の地図が要る）。船内は自分の灯りだけで照らし、
//                窓や開口の向こうには、先に描いた近景（機体の外観）と宇宙が、そのまま見える。
// どれも線形の HDR（half float）の描画先に描き、明るい所をにじませて（ブルーム）、最後にトーンマッピングして画面へ出す。
// 太陽や噴射炎は 1 を大きく超える明るさで描くので、光って見える。

import * as THREE from '../../vendor/three/three.module.js';
import { OrbitControls } from '../../vendor/three/OrbitControls.js';

// 影の縁のぼかし（PCF）を、決まった 4×4 の格子で読むようにする。同梱の版（0.187）は、画素ごとにノイズで回した
// 5 点だけを読み、縁が細かい点々の模様になる（キューポラの円筒の上の影で目立った。0.161 の PCFSoft はノイズを
// 使わなかった）。格子の 16 点は、比較つきの双線形で読むので、半径 2 画素ほどのぼかしなら段も出ない。
// 置き換えるのは平面の影（太陽の平行光）の関数だけ。点光源の影（使っていない）はそのまま。
{
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const head = 'float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;';
  const i = chunk.indexOf(head);
  const j = i < 0 ? -1 : chunk.indexOf(') * 0.2;', i);
  if (j < 0 || !chunk.slice(i, j).includes('vogelDiskSample( 4, 5, phi )')) {
    console.error('engine: 影のチャンクに置き換え先が無い（Three.js の版で変わった）');
  } else {
    THREE.ShaderChunk.shadowmap_pars_fragment = chunk.slice(0, i) + `
      shadow = 0.0;
      for ( int sy = 0; sy < 4; sy ++ ) {
        for ( int sx = 0; sx < 4; sx ++ ) {
          vec2 o = ( vec2( float( sx ), float( sy ) ) - 1.5 ) / 1.5;
          shadow += texture( shadowMap, vec3( shadowCoord.xy + o * radius, shadowCoord.z ) );
        }
      }
      shadow *= 1.0 / 16.0;` + chunk.slice(j + ') * 0.2;'.length);
  }
}

const FS_VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// 明るい所だけを取り出して半分の大きさへ（しきい値はなだらかに立ち上げる）
const PREFILTER_FRAG = /* glsl */`
  uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThreshold; uniform float uKnee;
  varying vec2 vUv;
  vec3 pick(vec2 uv) {
    vec3 c = texture2D(tSrc, uv).rgb;
    // 壊れた値（NaN・無限大）は 0 にする。1 画素でも混じると、縮小を重ねるたびに広がって、四角いブロックが
    // ちらつく（min・clamp は、NaN を通してしまうことがある。素通しかどうかは GPU による）
    // （「長さの 2 乗が、ある大きな数より小さい」が成り立たない時、と書く。NaN との比較は必ず偽になるので、NaN も無限大も拾える）
    if (!(dot(c, c) < 1e30)) c = vec3(0.0);
    c = clamp(c, vec3(0.0), vec3(64.0));                  // 点のようなぎらつきを抑える
    float br = max(c.r, max(c.g, c.b));
    float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
    soft = soft * soft / (4.0 * uKnee + 1e-4);
    return c * max(soft, br - uThreshold) / max(br, 1e-4);
  }
  void main() {
    vec2 d = uTexel * 0.5;
    vec3 s = pick(vUv + vec2(-d.x, -d.y)) + pick(vUv + vec2(d.x, -d.y)) + pick(vUv + vec2(-d.x, d.y)) + pick(vUv + vec2(d.x, d.y));
    gl_FragColor = vec4(s * 0.25, 1.0);
  }
`;
// 縮小（dual filtering の下り）
const DOWN_FRAG = /* glsl */`
  uniform sampler2D tSrc; uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec2 d = uTexel;
    vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
    s += texture2D(tSrc, vUv + vec2(-d.x, -d.y)).rgb + texture2D(tSrc, vUv + vec2(d.x, -d.y)).rgb
       + texture2D(tSrc, vUv + vec2(-d.x, d.y)).rgb + texture2D(tSrc, vUv + vec2(d.x, d.y)).rgb;
    gl_FragColor = vec4(s / 8.0, 1.0);
  }
`;
// 拡大（上り。加算で 1 段上に足し込む）
const UP_FRAG = /* glsl */`
  uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uWeight;
  varying vec2 vUv;
  void main() {
    vec2 d = uTexel;
    vec3 s = texture2D(tSrc, vUv + vec2(-2.0 * d.x, 0.0)).rgb + texture2D(tSrc, vUv + vec2(2.0 * d.x, 0.0)).rgb
           + texture2D(tSrc, vUv + vec2(0.0, -2.0 * d.y)).rgb + texture2D(tSrc, vUv + vec2(0.0, 2.0 * d.y)).rgb;
    s += (texture2D(tSrc, vUv + vec2(-d.x, d.y)).rgb + texture2D(tSrc, vUv + vec2(d.x, d.y)).rgb
        + texture2D(tSrc, vUv + vec2(-d.x, -d.y)).rgb + texture2D(tSrc, vUv + vec2(d.x, -d.y)).rgb) * 2.0;
    gl_FragColor = vec4(s / 12.0 * uWeight, 1.0);
  }
`;
// 合成: シーン + ブルーム → 露出 → トーンマッピング（ACES の近似）→ sRGB。最後に、帯が出ないよう粒を少し足す
const COMPOSITE_FRAG = /* glsl */`
  uniform sampler2D tScene; uniform sampler2D tBloom;
  uniform float uBloom; uniform float uExposure; uniform float uFade;
  varying vec2 vUv;
  vec3 aces(vec3 x) {
    // Stephen Hill による ACES の当てはめ（RRT + ODT）
    const mat3 inM = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
    const mat3 outM = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
    x = inM * x;
    vec3 a = x * (x + 0.0245786) - 0.000090537;
    vec3 b = x * (0.983729 * x + 0.4329510) + 0.238081;
    return clamp(outM * (a / b), 0.0, 1.0);
  }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main() {
    vec3 scene = texture2D(tScene, vUv).rgb, bloom = texture2D(tBloom, vUv).rgb;
    // 壊れた値（NaN・無限大）の画素は、黒にする（どこかのシェーダーが出しても、画面に広げない）
    if (!(dot(scene, scene) < 1e30)) scene = vec3(0.0);
    if (!(dot(bloom, bloom) < 1e30)) bloom = vec3(0.0);
    vec3 c = max(scene, vec3(0.0)) + bloom * uBloom;
    c = aces(c * uExposure * 1.6);
    c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(c * uFade, 1.0);
  }
`;

const BLOOM_LEVELS = 6;

export class Engine {
  /** @param {HTMLElement} container キャンバスを入れる要素 */
  constructor(container) {
    const renderer = this.renderer = new THREE.WebGLRenderer({
      antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance', alpha: false,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.autoClear = false;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // 色空間の変換は合成のシェーダーで自分で行う
    // 影（シャドウマップ）。影を落とす光は近景のシーン（機体・機内）にだけ置く（js/mission/lighting.js）。
    // 宇宙のシーンには影を落とす光が無いので、そちらの描画には影響しない
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;   // 同梱の版に PCFSoft は無い（縁のぼかしは、このファイルの先頭で格子の 16 点に替えた）
    container.appendChild(renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.001, 60000);
    this.camera.position.set(0, 120, 240);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.zoomSpeed = 1.2;

    this.localScene = new THREE.Scene();
    this.localCamera = new THREE.PerspectiveCamera(50, 1, 0.05, 2e6);
    /** 近景を描くか（機体が見える時だけ真にする） */
    this.localActive = false;
    this.innerScene = new THREE.Scene();
    /** 船内を描くか（近景を描いている時だけ効く） */
    this.innerActive = false;

    /** ブルームの強さ（0 で切る）と露出 */
    this.bloom = 0.9;
    this.exposure = 1.0;
    /** 画面全体の明るさ（暗転の演出用。1 が通常） */
    this.fade = 1.0;

    // half float に描けるか（WebGL 2 では拡張が要る）。だめなら 8 ビットで代える（光のにじみは控えめになる）
    const gl = renderer.getContext();
    const hdr = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    this.hdr = hdr;
    const type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const samples = Math.min(4, renderer.capabilities.maxSamples || 0);
    this.rtScene = new THREE.WebGLRenderTarget(4, 4, { type, samples, depthBuffer: true, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
    this.rtBloom = [];
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      this.rtBloom.push(new THREE.WebGLRenderTarget(4, 4, { type, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter }));
    }

    // 全画面に 1 枚描くための道具
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    this._fsMesh = new THREE.Mesh(tri, null);
    this._fsMesh.frustumCulled = false;
    this._fsCam = new THREE.Camera();
    const mat = (fragmentShader, uniforms, extra = {}) => new THREE.ShaderMaterial({
      vertexShader: FS_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra,
    });
    this._prefilter = mat(PREFILTER_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1.0 }, uKnee: { value: 0.5 } });
    this._down = mat(DOWN_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this._up = mat(UP_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } },
      { blending: THREE.AdditiveBlending, transparent: true });
    this._composite = mat(COMPOSITE_FRAG, {
      tScene: { value: null }, tBloom: { value: null }, uBloom: { value: 1 }, uExposure: { value: 1 }, uFade: { value: 1 },
    });

    this.width = 0; this.height = 0;
    this.resize();
  }

  /** 画面の大きさに合わせる（毎フレーム呼んでよい。変わっていなければ何もしない） */
  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    if (w === this.width && h === this.height) return false;
    this.width = w; this.height = h;
    const { renderer } = this;
    renderer.setSize(w, h);
    const pr = renderer.getPixelRatio();
    const pw = Math.max(2, Math.floor(w * pr)), ph = Math.max(2, Math.floor(h * pr));
    this.rtScene.setSize(pw, ph);
    let bw = pw, bh = ph;
    for (const rt of this.rtBloom) {
      bw = Math.max(2, bw >> 1); bh = Math.max(2, bh >> 1);
      rt.setSize(bw, bh);
    }
    for (const cam of [this.camera, this.localCamera]) { cam.aspect = w / h; cam.updateProjectionMatrix(); }
    return true;
  }

  _pass(material, target) {
    this._fsMesh.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this._fsMesh, this._fsCam);
  }

  /** 1 フレーム描く */
  render() {
    const { renderer, rtScene, rtBloom } = this;
    renderer.setRenderTarget(rtScene);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, true);
    renderer.render(this.scene, this.camera);
    if (this.localActive) {
      // 近景は、宇宙の深度を消してから重ねる。向きと画角は宇宙のカメラに合わせる（位置は呼ぶ側が決める）
      const lc = this.localCamera;
      lc.quaternion.copy(this.camera.quaternion);
      if (lc.fov !== this.camera.fov) { lc.fov = this.camera.fov; lc.updateProjectionMatrix(); }
      renderer.clearDepth();
      renderer.render(this.localScene, lc);
      // 船内は、近景の深度を残したまま続けて描く（船内の壁が、その向こうの機体を隠す。開口の向こうは、先に描いた絵が見える）
      if (this.innerActive) renderer.render(this.innerScene, lc);
    }

    const bloomOn = this.bloom > 0;
    if (bloomOn) {
      const size = rt => this._tmp.set(1 / rt.width, 1 / rt.height);
      this._tmp ??= new THREE.Vector2();
      this._prefilter.uniforms.tSrc.value = rtScene.texture;
      this._prefilter.uniforms.uTexel.value.copy(size(rtScene));
      this._pass(this._prefilter, rtBloom[0]);
      for (let i = 1; i < rtBloom.length; i++) {
        this._down.uniforms.tSrc.value = rtBloom[i - 1].texture;
        this._down.uniforms.uTexel.value.copy(size(rtBloom[i - 1]));
        this._pass(this._down, rtBloom[i]);
      }
      for (let i = rtBloom.length - 2; i >= 0; i--) {
        this._up.uniforms.tSrc.value = rtBloom[i + 1].texture;
        this._up.uniforms.uTexel.value.copy(size(rtBloom[i + 1]));
        this._pass(this._up, rtBloom[i]);
      }
    }
    const u = this._composite.uniforms;
    u.tScene.value = rtScene.texture;
    u.tBloom.value = rtBloom[0].texture;
    u.uBloom.value = bloomOn ? this.bloom / BLOOM_LEVELS * 1.6 : 0;
    u.uExposure.value = this.exposure;
    u.uFade.value = this.fade;
    this._pass(this._composite, null);
  }

  /** 今の画面を PNG の Blob にする（スクリーンショット用。描いた直後に呼ぶ） */
  toBlob() {
    this.render();
    return new Promise(resolve => this.renderer.domElement.toBlob(resolve, 'image/png'));
  }
}

export { THREE };

// ---- シェーダーの共通部品 ----
// 対数深度バッファを使うので、自前のシェーダーにも Three.js の該当チャンクを入れる（入れないと深度が合わず、
// 遠くのものが手前に描かれる）。
export const LOGDEPTH_VERT_PARS = '#include <common>\n#include <logdepthbuf_pars_vertex>';
export const LOGDEPTH_VERT = '#include <logdepthbuf_vertex>';
export const LOGDEPTH_FRAG_PARS = '#include <common>\n#include <logdepthbuf_pars_fragment>';
export const LOGDEPTH_FRAG = '#include <logdepthbuf_fragment>';

// 値ノイズと fbm（手続き的な模様に使う）
export const NOISE_GLSL = /* glsl */`
  float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  float vnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  float fbm(vec3 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + vec3(17.1, 3.7, 9.2); a *= 0.5; }
    return s;
  }
`;
