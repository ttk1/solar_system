// ISS の外装の細部。取り付け金具や配線、機器の内訳、骨組みの割り付けは見た目からの推定。
import * as THREE from '../../vendor/three/three.module.min.js';
import { Builder, TRS, revolve } from './kit.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const silver = 0xc3c7cb, steel = 0x7b8289, joint = 0x464d54, ivory = 0xe5e4dc;

// 同じ材質で一度に描く。取り付け面の陰や金具ごとの色は組み立てる時に頂点に持たせる。
export class OuterBuilder extends Builder {
  constructor() {
    super();
    this.colors = [];
  }
  // start は部品を足す直前の p.length。色の指定が無かった部品は白で埋める。
  paint(start, color, shade) {
    const c = new THREE.Color(color);
    while (this.colors.length < start) this.colors.push(1, 1, 1);
    for (let i = start; i < this.p.length; i += 3) {
      const a = shade ? shade(this.p[i], this.p[i + 1], this.p[i + 2]) : 1;
      this.colors.push(c.r * a, c.g * a, c.b * a);
    }
  }
  build() {
    const g = super.build();
    while (this.colors.length < this.p.length) this.colors.push(1, 1, 1);
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    return g;
  }
}

// 端が金具に埋まる細い管。ふたは作らず、断面の頂点を両隣の面で共有する。
export function tube(b, a, z, r, color = silver, n = 4) {
  const axis = z.clone().sub(a);
  if (axis.lengthSq() < 1e-10) return;
  axis.normalize();
  const u = V(0, 0, 0).crossVectors(axis, Math.abs(axis.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0)).normalize();
  const v = V(0, 0, 0).crossVectors(axis, u), p = V(0, 0, 0);
  const start = b.p.length;
  for (let k = 0; k < n; k++) {
    const ang = 2 * Math.PI * k / n;
    p.copy(u).multiplyScalar(Math.cos(ang)).addScaledVector(v, Math.sin(ang));
    for (const end of [a, z]) {
      b.p.push(end.x + p.x * r, end.y + p.y * r, end.z + p.z * r);
      b.n.push(p.x, p.y, p.z);
      b.u.push(0, 0);
    }
    const i = start / 3 + 2 * k, j = start / 3 + 2 * ((k + 1) % n);
    b.i.push(i, j, i + 1, i + 1, j, j + 1);
  }
  b.paint(start, color);
}

// 長手の桁と横枠を先に作り、その節点だけに筋交いを渡す。対面の筋交いの向きをそろえる。
export function lattice(frame, trim, z0, z1, hx, hy, n, r) {
  const dz = (z1 - z0) / n, sides = [-1, 1];
  for (const sx of sides) for (const sy of sides) {
    const x = sx * hx, y = sy * hy;
    tube(frame, V(x, y, z0), V(x, y, z1), r * 1.36, 0xffffff, 6);
    for (let i = 0; i <= n; i++) block(trim, steel, TRS(x, y, z0 + dz * i), 3 * r, 3 * r, 3.8 * r);
  }
  for (let k = 0; k <= n; k++) {
    const z = z0 + k * dz, f = k % 2 ? 1 : -1;
    for (const s of sides) {
      tube(frame, V(-hx, s * hy, z), V(hx, s * hy, z), r, 0xffffff);
      tube(frame, V(s * hx, -hy, z), V(s * hx, hy, z), r, 0xffffff);
      if (k === n) continue;
      tube(frame, V(s * hx, -f * hy, z), V(s * hx, f * hy, z + dz), r * 0.9, 0xe0e4e8);
      tube(frame, V(-f * hx, s * hy, z), V(f * hx, s * hy, z + dz), r * 0.9, 0xe0e4e8);
    }
  }
}

// 表と裏で模様を分けた幕。折り目の形は残し、反射は折り目の前後の傾きを平均してつなぐ。
// 薄い幕の表裏は面の向きで描き分ける。幅の端は隣の模様を拾わないよう少し内側を使う。
export function sheet(b, y0, y1, z0, z1, rows, depth) {
  const step = (y1 - y0) / rows;
  const fold = k => (k % 2 ? -0.5 : 0.5) * depth * (0.75 + 0.25 * Math.sin(k * 1.71));
  for (let i = 0; i < rows; i++) {
    const a = y0 + step * i;
    for (const s of [1, -1]) {
      const k = b.p.length / 3, u = s === 1 ? 0 : 0.5;
      for (let j = 0; j < 2; j++) {
        const row = i + j, x = fold(row) + s * 0.01;
        const tilt = (fold(row - 1) - fold(row + 1)) / (2 * step);
        const nx = 1 / Math.hypot(1, tilt);
        b.p.push(x, a + step * j, z0, x, a + step * j, z1);
        b.n.push(s * nx, s * nx * tilt, 0, s * nx, s * nx * tilt, 0);
        const v = (i + j) / 16;
        b.u.push(u + 0.008, v, u + 0.492, v);
      }
      if (s === 1) b.i.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      else b.i.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
}

// 長手に伸びるマスト。両側の桁をつないだ格子と、幕を収める根元と先端の箱。
export function mastFrame(b, root, end, w) {
  const lo = root + 0.6;
  block(b, steel, TRS(0, root, 0), 0.9, 1.2, 1.18);
  for (const s of [-1, 1]) {
    const z = s * (w + 0.55) / 2;
    block(b, ivory, TRS(0, lo - 0.19, z), 0.5, 0.42, w - 0.55);
    block(b, steel, TRS(0, lo - 0.36, z), 0.54, 0.105, w - 0.58);
    block(b, silver, TRS(0, end - 0.075, z), 0.23, 0.15, w - 0.55);
    for (const x of [-0.19, 0.19]) tube(b, V(x, lo, 0.31 * s), V(x, end, 0.31 * s), 0.051, ivory);
  }
  for (const x of [-0.19, 0.19]) {
    for (let i = 0; i < 22; i++) {
      const z = i % 2 ? 0.31 : -0.31, dy = (end - lo) / 22;
      tube(b, V(x, lo + i * dy, z), V(x, lo + (i + 1) * dy, -z), 0.042, silver, 3);
      if (i % 2 === 0) tube(b, V(x, lo + i * dy, z), V(x, lo + i * dy, -z), 0.037, steel, 3);
    }
  }
  block(b, steel, TRS(0, end - 0.11, 0), 0.51, 0.18, 1.24);
}

// 放熱板。局所の −X へ伸ばし、両縁の管を継手でつなぐ。裏には浅い三角形の支え。
export function radiator(tiles, trim, m, len, n) {
  const pitch = len / n;
  const pt = (x, y, z) => V(-x, y, z).applyMatrix4(m);
  for (let k = 0; k < n; k++) {
    const a = k * pitch, h = k % 2 ? 0.037 : -0.037;
    // 影の地図の 1 画素に満たないすき間は点列になって光が漏れる。隣の板と端を合わせ、目地は模様で描く。
    const g = new THREE.PlaneGeometry(Math.hypot(pitch, 2 * h), 3.3);
    const t = m.clone().multiply(TRS(-a - pitch / 2, 0, 0, 0, 0, Math.atan2(2 * h, pitch))).multiply(TRS(0, 0, 0, -Math.PI / 2));
    const start = tiles.p.length;
    tiles.add(g, t);
    tiles.paint(start, k === 0 ? 0xd1d2d4 : 0xffffff);
    for (const s of [-1, 1]) {
      const z = 1.59 * s;
      tube(trim, pt(a, h, z), pt(a + pitch, -h, z), 0.068, silver);
      block(trim, steel, m.clone().multiply(TRS(-a, h, z)), 0.22, 0.19, 0.22);
      tube(trim, pt(a, h, z), pt(a + pitch / 2, -0.28, 0), 0.05, silver, 3);
      tube(trim, pt(a + pitch / 2, -0.28, 0), pt(a + pitch, -h, z), 0.05, silver, 3);
    }
  }
}

export function block(b, color, m, w, h, d) {
  const start = b.p.length;
  b.add(new THREE.BoxGeometry(w, h, d), m);
  b.paint(start, color);
}

// 角を落とした機器。底の近くを暗くし、架台を挟んで少し浮かす。取り付け面から外への向きが局所 +Y。
export function equipment(b, trim, m, w, h, d, tint = 0xffffff) {
  const r = Math.min(0.085, w * 0.1, h * 0.12, d * 0.1), x = w / 2, y = h / 2, z = d / 2;
  const start = b.p.length;
  const ring = [[x - r, z], [x, z - r], [x, -z + r], [x - r, -z],
    [-x + r, -z], [-x, -z + r], [-x, z - r], [-x + r, z]];
  const pos = [], uv = [], idx = [];
  for (let i = 0; i < 8; i++) {
    const a = ring[i], c = ring[(i + 1) % 8];
    for (const [v, inset] of [[-y, r], [-y + r, 0], [y - r, 0], [y, r]]) {
      for (const p of [a, c]) {
        pos.push(p[0] * (1 - inset / x), v, p[1] * (1 - inset / z));
        // 面取りの狭い面には地の部分だけを貼る。
        const u = p === a ? 0 : 1;
        uv.push(i % 2 ? u : 0.45 + 0.05 * u, (v + y) / h);
      }
    }
    const j = 8 * i;
    for (let k = j; k < j + 6; k += 2) idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
  }
  for (const s of [-1, 1]) {
    const j = pos.length / 3;
    for (const [u, v] of ring) {
      pos.push(u * (1 - r / x), s * y, v * (1 - r / z));
      uv.push(0.5 + u / w, 0.5 - v / d);
    }
    for (let k = 1; k < 7; k++) {
      if (s > 0) idx.push(j, j + k, j + k + 1);
      else idx.push(j, j + k + 1, j + k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  b.add(g, m);
  b.paint(start, tint, (px, py, pz) => {
    const e = m.elements;
    const height = (px - e[12]) * e[4] + (py - e[13]) * e[5] + (pz - e[14]) * e[6];
    return height < -y + r * 0.5 ? 0.35 : height < 0 ? 0.67 : 1;
  });
  block(trim, joint, m.clone().multiply(TRS(0, -y, 0)), w * 0.87, r * 2, d * 0.86);
  block(trim, silver, m.clone().multiply(TRS(0, y - r * 0.15, 0)), w * 0.73, r * 1.3, d * 0.14);
}

// 軸まわりの取り付け位置。手すりは結合部の口や窓の正面を避けた列に分ける。
export function fittings(b, m, lo, hi, r, angles, russian = false) {
  const pt = (a, h, dr) => V(Math.cos(a) * (r + dr), h, Math.sin(a) * (r + dr)).applyMatrix4(m);
  const count = Math.max(1, Math.round((hi - lo) / 1.9));
  for (const a of angles) {
    for (let i = 0; i < count; i++) {
      const y0 = lo + (hi - lo) * i / count + 0.15, y1 = lo + (hi - lo) * (i + 1) / count - 0.15;
      tube(b, pt(a, y0, 0.145), pt(a, y1, 0.145), 0.037, russian ? ivory : 0xcac7a3);
      for (const h of [y0, y1]) {
        tube(b, pt(a, h, -0.035), pt(a, h, 0.15), 0.049, steel);
        tube(b, pt(a, h, -0.04), pt(a, h, 0.05), 0.095, joint, 5);
      }
    }
  }
  // 沿わせた配線の束を端で壁に戻し、途中をバンドで押さえる。
  const a = angles[0] + 0.18;
  for (const off of [0, 0.054]) {
    const p = pt(a + off, lo + 0.28, 0.082), q = pt(a + off, hi - 0.28, 0.082);
    const col = off ? silver : joint;
    tube(b, pt(a + off, lo + 0.08, -0.025), p, 0.047, col);
    tube(b, p, q, 0.047, col);
    tube(b, q, pt(a + off, hi - 0.08, -0.025), 0.047, col);
  }
  for (let i = 0; i < count; i++) {
    const h = lo + (hi - lo) * (i + 0.5) / count;
    tube(b, pt(a - 0.04, h, 0.12), pt(a + 0.094, h, 0.12), 0.043, ivory);
  }
  // 貫通部の覆い、下にのぞく暗いパッキン
  const th = angles[angles.length - 1] - 0.25;
  const cover = m.clone().multiply(TRS(0, lo + (hi - lo) * 0.35, 0, 0, -th, 0));
  block(b, joint, cover.clone().multiply(TRS(r, 0, 0)), 0.14, 0.64, 0.52);
  block(b, ivory, cover.multiply(TRS(r + 0.076, 0, 0)), 0.16, 0.56, 0.46);
}

// ドッキング口に向かって細くなる肩の縁。管のように丸くせず、帯の両側に面を取る。
export function rim(b, m, h, r, color = silver) {
  const start = b.p.length;
  b.add(revolve([[r - 0.04, h - 0.08], [r + 0.048, h - 0.035], [r + 0.048, h + 0.035], [r - 0.04, h + 0.08]], { seg: 28 }), m);
  b.paint(start, color);
}
