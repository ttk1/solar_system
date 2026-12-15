// 星空: 実在の恒星カタログ（data/stars.json。HYG Database 由来、V ≤ 6.5 の約 9000 星）と、
// 星座線・星の並び（data/constellations.json）。
//
// 恒星は J2000 の赤道座標を黄道座標へ回して天球に置き、等級から明るさと大きさ、色指数から色を決める。
// 固有運動は頂点シェーダーで経過年数ぶん動かす（数百年〜千年で星座がわずかに歪む）。
// データが読めない時は、乱数の星空で代える。

import * as THREE from '../../vendor/three/three.module.min.js';
import { LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG } from './engine.js';
import { SKY_RADIUS, equatorialToScene, equatorialVecToScene } from './coords.js';
import { track } from './busy.js';

const MAS = 4.84813681e-9;   // 1 ミリ秒角 [rad]

const STAR_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  attribute float aSize; attribute vec3 aPm; attribute float aSeed;
  uniform float uMinSize;
  uniform float uYears; uniform float uPxRatio; uniform float uZoom; uniform float uTwinkle; uniform float uTime;
  varying vec3 vColor; varying float vCore;
  void main() {
    // 等級と線形に対応する大きさで、限界の前後 1 等分をなだらかに消す
    float visible = smoothstep(uMinSize, uMinSize + 0.7, aSize);
    if (visible == 0.0) {
      gl_Position = vec4(2.0, 0.0, 0.0, 1.0);   // 画面外に置き、またたきも画素の計算も省く
      gl_PointSize = 1.0;
      return;
    }
    vec3 p = position + aPm * uYears;      // 固有運動（±2000 年程度なら接線の近似で足りる）
    // またたき（地表から見る時だけ。大気のゆらぎ）
    float tw = 1.0 + uTwinkle * 0.35 * sin(uTime * (7.0 + aSeed * 9.0) + aSeed * 40.0) * sin(uTime * 3.1 + aSeed * 17.0);
    vColor = color * (tw * visible);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    // 望遠（画角を狭める）にすると、星の像を少しだけ大きくする
    float s = aSize * (1.0 + 0.35 * log2(max(uZoom, 1.0)));
    gl_PointSize = s * uPxRatio;
    vCore = aSize;
    ${LOGDEPTH_VERT}
  }
`;
const STAR_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  uniform float uBright;
  varying vec3 vColor; varying float vCore;
  void main() {
    ${LOGDEPTH_FRAG}
    vec2 d = gl_PointCoord - 0.5;
    float r2 = dot(d, d);
    // 芯は鋭く、まわりに淡い光（明るい星ほど光の輪が目立つ）
    float core = exp(-r2 * 38.0);
    float halo = exp(-r2 * 9.0) * 0.22 * smoothstep(3.0, 6.0, vCore);
    float a = core + halo - 0.012;
    if (a <= 0.0) discard;
    gl_FragColor = vec4(vColor * uBright * a, 1.0);
  }
`;

export class StarField {
  /** @param {THREE.Scene} scene @param {THREE.WebGLRenderer} renderer */
  constructor(scene, renderer) {
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.constellations = new THREE.Group();
    this.asterisms = new THREE.Group();
    this.constellations.visible = this.asterisms.visible = false;
    scene.add(this.group, this.constellations, this.asterisms);
    this.uniforms = {
      uYears: { value: 0 }, uPxRatio: { value: renderer.getPixelRatio() }, uBright: { value: 1.3 },
      uZoom: { value: 1 }, uTwinkle: { value: 0 }, uTime: { value: 0 }, uMinSize: { value: 1.9 },
    };
    this.brightness = 1.3;
    this._dim = 0;
    this._lineMats = [];
    this._labels = [];
    this._addRandomStars();
    this.ready = track(Promise.all([this._loadCatalog(), this._loadConstellations()]));
  }

  // データが読めるまで（読めない時はずっと）の、乱数の星空
  _addRandomStars() {
    const n = 2500, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      arr[i * 3] = SKY_RADIUS * Math.sin(ph) * Math.cos(th);
      arr[i * 3 + 1] = SKY_RADIUS * Math.cos(ph);
      arr[i * 3 + 2] = SKY_RADIUS * Math.sin(ph) * Math.sin(th);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    this._random = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x99a0b0, size: 1.5, sizeAttenuation: false }));
    this._random.frustumCulled = false;
    this.group.add(this._random);
  }

  async _loadCatalog() {
    let data;
    try {
      const r = await fetch('data/stars.json');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      data = await r.json();
    } catch (e) {
      console.info('恒星カタログを読めないので、乱数の星空で動きます:', e.message);
      return false;
    }
    const stars = data.stars, n = stars.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), pm = new Float32Array(n * 3);
    const size = new Float32Array(n), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const [ra, dec, mag, rgb, pmra, pmdec] = stars[i];
      equatorialToScene(ra, dec, SKY_RADIUS, pos, i * 3);
      // 固有運動 [rad/年] を、東向き（赤経の方向）と北向き（赤緯の方向）の接線ベクトルに分ける
      const ca = Math.cos(ra), sa = Math.sin(ra), cd = Math.cos(dec), sd = Math.sin(dec);
      const pa = pmra * MAS, pd = pmdec * MAS;
      equatorialVecToScene(pa * -sa + pd * -sd * ca, pa * ca + pd * -sd * sa, pd * cd, SKY_RADIUS, pm, i * 3);
      // 明るさ: 等級の差を実際（1 等級 = 2.51 倍）より緩く圧縮して、暗い星も見えるようにする
      const b = Math.min(2.6, Math.pow(10, -0.4 * mag * 0.42));
      col[i * 3] = ((rgb >> 16) & 255) / 255 * b;
      col[i * 3 + 1] = ((rgb >> 8) & 255) / 255 * b;
      col[i * 3 + 2] = (rgb & 255) / 255 * b;
      size[i] = 2.6 + Math.max(0, 6.5 - mag) * 0.7;
      seed[i] = (i * 0.6180339887) % 1;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aPm', new THREE.BufferAttribute(pm, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
      vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(g, m);
    points.frustumCulled = false;
    this.group.remove(this._random);
    this._random.geometry.dispose(); this._random.material.dispose();
    this._random = null;
    this.group.add(points);
    return true;
  }

  // 天球に置く文字（画面上で一定の大きさ、常にカメラ向き）
  _makeLabel(text, cssColor, px) {
    const fs = 44, pad = 8;
    const cv = document.createElement('canvas');
    let ctx = cv.getContext('2d');
    const font = `${fs}px "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Meiryo", sans-serif`;
    ctx.font = font;
    cv.width = Math.ceil(ctx.measureText(text).width) + pad * 2;
    cv.height = fs + pad * 2;
    ctx = cv.getContext('2d');
    ctx.font = font; ctx.fillStyle = cssColor; ctx.textBaseline = 'middle';
    ctx.fillText(text, pad, cv.height / 2);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, sizeAttenuation: false, opacity: 0.8 });
    const sp = new THREE.Sprite(mat);
    sp.userData = { px, aspect: cv.width / cv.height };
    this._labels.push(sp);
    return sp;
  }

  _buildLayer(group, items, lineColor, lineOpacity, labelColor, labelPx) {
    const verts = [], v = [0, 0, 0];
    for (const it of items) {
      for (const line of it.l) {
        for (let i = 0; i < line.length - 1; i++) {
          equatorialToScene(line[i][0], line[i][1], SKY_RADIUS, v); verts.push(v[0], v[1], v[2]);
          equatorialToScene(line[i + 1][0], line[i + 1][1], SKY_RADIUS, v); verts.push(v[0], v[1], v[2]);
        }
      }
      const label = this._makeLabel(it.n, labelColor, labelPx);
      equatorialToScene(it.p[0], it.p[1], SKY_RADIUS, v);
      label.position.set(v[0], v[1], v[2]);
      group.add(label);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
    const mat = new THREE.LineBasicMaterial({ color: lineColor, transparent: true, opacity: lineOpacity, blending: THREE.AdditiveBlending, depthWrite: false });
    mat.userData.baseOpacity = lineOpacity;
    this._lineMats.push(mat);
    const lines = new THREE.LineSegments(g, mat);
    lines.frustumCulled = false;
    group.add(lines);
  }

  async _loadConstellations() {
    try {
      const r = await fetch('data/constellations.json');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      this._buildLayer(this.constellations, data.constellations, 0x5577b8, 0.5, '#9db6e6', 15);
      this._buildLayer(this.asterisms, data.asterisms, 0xc8a850, 0.65, '#e6cf88', 17);
      this._layoutLabels();
      return true;
    } catch (e) {
      console.info('星座線のデータを読めないので、星座線は出せません:', e.message);
      return false;
    }
  }

  // 文字の大きさを、画面の高さと画角に合わせる（sizeAttenuation: false のスプライトは、画面の高さに対する比で決まる）
  _layoutLabels(fov = 50) {
    const k = 2 * Math.tan(fov * Math.PI / 360) / window.innerHeight;
    for (const sp of this._labels) {
      const s = sp.userData.px * k;
      sp.scale.set(s * sp.userData.aspect, s, 1);
    }
    this._fov = fov; this._h = window.innerHeight;
  }

  setVisible(on) { this.group.visible = on; }
  setBrightness(x) { this.brightness = x; }

  /**
   * 毎フレーム呼ぶ。
   * @param {number} years 元期からの経過年数（固有運動）
   * @param {{dim?:number, moonContrast?:number, fov:number, twinkle?:number, time:number}} o dim = 空でどれだけ暗くするか（0〜1）
   */
  update(years, o) {
    const u = this.uniforms;
    const dim = o.dim ?? 0;
    u.uYears.value = years;
    u.uBright.value = this.brightness * (1 - dim) * (1 - dim);
    // 暗夜は 6.5 等までそのまま、満月の空では 3〜4 等付近を境にする（見た目の値）
    const lost = o.moonContrast < 1 ? Math.min(3.5, -6.7 * Math.log10(o.moonContrast)) : 0;
    u.uMinSize.value = 2.6 + (lost - 1) * 0.7;
    u.uZoom.value = 50 / o.fov;
    u.uTwinkle.value = o.twinkle ?? 0;
    u.uTime.value = o.time;
    u.uPxRatio.value = this.renderer.getPixelRatio();
    if (dim !== this._dim) {
      this._dim = dim;
      for (const m of this._lineMats) m.opacity = m.userData.baseOpacity * (1 - 0.8 * dim);
      for (const sp of this._labels) sp.material.opacity = 0.8 * (1 - 0.7 * dim);
    }
    if (o.fov !== this._fov || window.innerHeight !== this._h) this._layoutLabels(o.fov);
  }
}
