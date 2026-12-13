// 機体・発射台・機内のモデルを組むための道具（形状づくり・模様づくり）。
// js/mission/models.js と js/mission/cockpit.js が使う。外部のモデル・画像は使わず、Three.js の形状と canvas の模様で作る。

import * as THREE from '../../vendor/three/three.module.min.js';

// ---------------------------------------------------------------------------
// 小道具
// ---------------------------------------------------------------------------
/** 種から決まる乱数（絵が毎回同じになるように） */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function canvasTexture(w, h, draw, { srgb = true, repeat = true } = {}) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** ぼんやりした斑点をたくさん重ねて、むらを作る */
export function mottle(ctx, w, h, rand, count, color, alphaMax, sizeMin, sizeMax) {
  for (let i = 0; i < count; i++) {
    const x = rand() * w, y = rand() * h, s = sizeMin + rand() * (sizeMax - sizeMin);
    const [r, g, b] = color(rand);
    const grad = ctx.createRadialGradient(x, y, 0, x, y, s);
    grad.addColorStop(0, `rgba(${r | 0},${g | 0},${b | 0},${(alphaMax * rand()).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r | 0},${g | 0},${b | 0},0)`);
    ctx.fillStyle = grad;
    // 継ぎ目が出ないよう、端をまたぐ斑点は反対側にも描く
    for (const dx of [0, -w, w]) for (const dy of [0, -h, h]) {
      if (x + dx + s < 0 || x + dx - s > w || y + dy + s < 0 || y + dy - s > h) continue;
      ctx.save(); ctx.translate(dx, dy); ctx.fillRect(x - s, y - s, s * 2, s * 2); ctx.restore();
    }
  }
}

/** 形状をまとめて 1 つのジオメトリにする（同じ材質のものを 1 回の描画で済ませる） */
export class Builder {
  constructor() { this.p = []; this.n = []; this.u = []; this.i = []; }
  add(geo, matrix = null) {
    const base = this.p.length / 3;
    const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
    const nm = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
    const v = new THREE.Vector3();
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k);
      if (matrix) v.applyMatrix4(matrix);
      this.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(nor, k);
      if (nm) v.applyMatrix3(nm).normalize();
      this.n.push(v.x, v.y, v.z);
      this.u.push(uv ? uv.getX(k) : 0, uv ? uv.getY(k) : 0);
    }
    if (geo.index) for (let k = 0; k < geo.index.count; k++) this.i.push(base + geo.index.getX(k));
    else for (let k = 0; k < pos.count; k++) this.i.push(base + k);
    geo.dispose();
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setIndex(this.i);
    return g;
  }
  mesh(material) { return new THREE.Mesh(this.build(), material); }
}

const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _t = new THREE.Vector3();
/** 平行移動・回転（オイラー角 XYZ）・拡大の行列 */
export function TRS(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(_t.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));
}
/** 2 点 a → b を結ぶ、半径 r の棒 */
export function strut(a, b, r, radial = 8) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  const g = new THREE.CylinderGeometry(r, r, len, radial, 1, false);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()),
    new THREE.Vector3(1, 1, 1));
  return [g, m];
}

/**
 * 回転体を作る。profile は [半径, 高さ] の並びで、**下から上へ**並べると外向きの面になる
 * （平らなふたは、下向きなら中心 → 縁、上向きなら縁 → 中心の順）。
 *   smooth: 断面の折れ目をなめらかにつなぐ（ドームやオジーブ）。false なら折れ目ごとに角が立つ
 *   tile:   模様 1 枚ぶんの大きさ [m]（周方向は整数回になるよう丸める）
 *   vMap:   [y0, y1] を与えると、模様の縦を高さで決める（y0 → 0、y1 → 1）。周方向は 1 回
 *   arc:    [開始角, 終了角]（一部だけ作る時）
 *   flip:   内向きの面にする
 */
export function revolve(profile, { seg = 48, smooth = false, tile = 4, vMap = null, arc = null, flip = false } = {}) {
  const n = profile.length;
  const len = [0];
  for (let i = 1; i < n; i++) len.push(len[i - 1] + Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]));
  const segN = [];
  for (let i = 0; i < n - 1; i++) {
    const dr = profile[i + 1][0] - profile[i][0], dy = profile[i + 1][1] - profile[i][1], l = Math.hypot(dr, dy) || 1;
    segN.push([dy / l, -dr / l]);
  }
  const rMax = Math.max(...profile.map(p => p[0]));
  const a0 = arc ? arc[0] : 0, da = arc ? arc[1] - arc[0] : Math.PI * 2;
  const uRep = vMap ? 1 : Math.max(1, Math.round(rMax * da / tile));
  const sign = flip ? -1 : 1;
  const pos = [], nor = [], uv = [], idx = [];
  const ring = (r, y, nr, ny, v) => {
    for (let j = 0; j <= seg; j++) {
      const th = a0 + da * j / seg, c = Math.cos(th), s = Math.sin(th);
      pos.push(r * c, y, r * s);
      nor.push(sign * nr * c, sign * ny, sign * nr * s);
      uv.push(j / seg * uRep, v);
    }
  };
  const vOf = i => (vMap ? (profile[i][1] - vMap[0]) / (vMap[1] - vMap[0]) : len[i] / tile);
  const quads = (r0, r1) => {
    for (let j = 0; j < seg; j++) {
      const a = r0 + j, b = a + 1, c = r1 + j, d = c + 1;
      if (flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
    }
  };
  const w = seg + 1;
  if (smooth) {
    for (let i = 0; i < n; i++) {
      const p = segN[Math.max(0, i - 1)], q = segN[Math.min(n - 2, i)];
      let nr = p[0] + q[0], ny = p[1] + q[1];
      const l = Math.hypot(nr, ny) || 1;
      ring(profile[i][0], profile[i][1], nr / l, ny / l, vOf(i));
    }
    for (let i = 0; i < n - 1; i++) quads(i * w, (i + 1) * w);
  } else {
    for (let i = 0; i < n - 1; i++) {
      ring(profile[i][0], profile[i][1], segN[i][0], segN[i][1], vOf(i));
      ring(profile[i + 1][0], profile[i + 1][1], segN[i][0], segN[i][1], vOf(i + 1));
      quads(i * 2 * w, (i * 2 + 1) * w);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** 楕円のドームの断面。from・to は角度 [度]（−90 = 下の頂点、0 = 赤道、90 = 上の頂点） */
export function domeProfile(R, yCenter, h, from, to, n = 12) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = (from + (to - from) * i / n) * Math.PI / 180;
    out.push([Math.max(0, R * Math.cos(a)), yCenter + h * Math.sin(a)]);
  }
  return out;
}
/** オジーブ（接線オジーブ）の断面: (r0, y0) から (r1, y1) へ、根元で円筒になめらかにつながる */
export function ogiveProfile(r0, y0, r1, y1, n = 18) {
  const R = r0 - r1, L = y1 - y0, rho = (R * R + L * L) / (2 * R);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([r1 + Math.sqrt(Math.max(0, rho * rho - (L * t) * (L * t))) + R - rho, y0 + L * t]);
  }
  return out;
}
/** 角の丸い台形（窓の形）。幅は下 wBottom・上 wTop、高さ h、角の半径 r。中心が原点 */
export function windowShape(wBottom, wTop, h, r) {
  const pts = [[-wBottom / 2, -h / 2], [wBottom / 2, -h / 2], [wTop / 2, h / 2], [-wTop / 2, h / 2]];
  const shape = new THREE.Shape();
  for (let i = 0; i < 4; i++) {
    const p = pts[i], prev = pts[(i + 3) % 4], next = pts[(i + 1) % 4];
    const toPrev = new THREE.Vector2(prev[0] - p[0], prev[1] - p[1]).normalize().multiplyScalar(r);
    const toNext = new THREE.Vector2(next[0] - p[0], next[1] - p[1]).normalize().multiplyScalar(r);
    if (i === 0) shape.moveTo(p[0] + toPrev.x, p[1] + toPrev.y);
    else shape.lineTo(p[0] + toPrev.x, p[1] + toPrev.y);
    shape.quadraticCurveTo(p[0], p[1], p[0] + toNext.x, p[1] + toNext.y);
  }
  shape.closePath();
  return shape;
}
