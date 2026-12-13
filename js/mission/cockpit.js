// Orion の機内（パイロット視点）。船長席（前列の左）に座った目の位置から、機内をぐるりと見回せる。
//
// 形は、円錐形の与圧室（底の半径 2.3 m、頂部にドッキング用のトンネル）を実寸に近い大きさで組んである:
// 窓 4 つ（正面側に 2、側面に 2）、頭上のトンネルとハッチ、側面のハッチ、表示装置 3 面とスイッチ盤、
// 操縦桿（回転用・並進用）、座席 4 つと乗員、収納、配線、手すり、機内灯。実物の細部は公開の写真の印象に
// 基づく「それらしい形」で、寸法や配置は正確ではない。ロゴ・文字の入った表示は入れていない。
//
// 座標: 原点 = 目の位置、−Z = 正面の窓の向き、+Y = 頭の上。与圧室の軸（頂部の向き）は、目から見て
// 上・やや後ろへ傾いている（正面の窓の壁を、ほぼ正面から見る向き）。
//
// 光: 材質は光を受ける（MeshStandardMaterial）。窓の穴のあいた壁が太陽の光をさえぎって影を落とすので、
// 窓から入った光が、窓の形のまま内壁や計器盤に当たって動く（js/mission/lighting.js の太陽の影）。
// 機内灯（頂部の白い灯り）と表示装置の光は、このファイルの中で置く。

import * as THREE from '../../vendor/three/three.module.min.js';
import { rng, canvasTexture, mottle, Builder, TRS, strut, windowShape } from './kit.js';

// ---- 与圧室の形（「機体の座標」: +Y が頂部の向き、底が y = 0） ----
const R0 = 2.3, R1 = 0.62, Y1 = 2.6;                   // 底の半径、頂部（トンネルの口）の半径と高さ
const SLOPE = (R0 - R1) / Y1;
const HALF = Math.atan(SLOPE), CH = Math.cos(HALF), SH = Math.sin(HALF);
const rAt = y => R0 - SLOPE * y;
const BETA = 25 * Math.PI / 180;                       // 視線（正面）が、底面に対して上を向く角
const EYE = new THREE.Vector3(-0.42, 0.9, -0.75);      // 目の位置（機体の座標）
const SEAT_DX = 0.84;                                  // 左右の席の間隔
const TUNNEL_TOP = 3.05;

/** 壁の上の点。az は −Z 側を 0 として +X 側へ回る方位角、inset は壁から内側へ離す距離 */
function wallPoint(az, y, inset = 0, out = new THREE.Vector3()) {
  const s = Math.sin(az), c = Math.cos(az), r = rAt(y);
  return out.set(s * (r - inset * CH), y - inset * SH, -c * (r - inset * CH));
}
/** 壁の、内向きの法線 */
function wallNormal(az, out = new THREE.Vector3()) {
  return out.set(-Math.sin(az) * CH, -SH, Math.cos(az) * CH);
}

// 窓: az（方位角）、y（中心の高さ）、wb・wt（下・上の幅）、h（斜面に沿った高さ）、r（角の丸み）
const D = Math.PI / 180;
const WINDOWS = [
  { az: -16.2 * D, y: 1.25, wb: 0.74, wt: 0.57, h: 0.6, r: 0.09 },       // 正面・左（船長の前）
  { az: 16.2 * D, y: 1.25, wb: 0.74, wt: 0.57, h: 0.6, r: 0.09 },        // 正面・右
  { az: -80 * D, y: 1.14, wb: 0.50, wt: 0.40, h: 0.42, r: 0.07 },        // 側面・左
  { az: 80 * D, y: 1.14, wb: 0.50, wt: 0.40, h: 0.42, r: 0.07 },         // 側面・右
];
/** 窓の輪郭（grow だけ外へ広げたもの）を、(方位角, 高さ) の点の列にする */
function windowOutline(w, grow = 0, n = 10) {
  const s = windowShape(w.wb + grow * 2, w.wt + grow * 2, w.h + grow * 2, w.r + grow);
  return s.getPoints(n).map(p => [w.az + p.x / rAt(w.y), w.y + p.y * CH]);
}

/** 三角形の向きを、内向き（基準の法線の側）にそろえる。法線は三角形ごとに平ら、または与えた関数から */
function finishInward(pos, uv, normalOf) {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), ref = new THREE.Vector3();
  const nor = new Float32Array(pos.length);
  for (let k = 0; k < pos.length; k += 9) {
    a.fromArray(pos, k); b.fromArray(pos, k + 3); c.fromArray(pos, k + 6);
    n.subVectors(b, a).cross(ref.subVectors(c, a));
    normalOf(ref.copy(a).add(b).add(c).multiplyScalar(1 / 3), ref);
    if (n.dot(ref) < 0) {
      for (let j = 0; j < 3; j++) { const t = pos[k + 3 + j]; pos[k + 3 + j] = pos[k + 6 + j]; pos[k + 6 + j] = t; }
      if (uv) { const k2 = k / 3 * 2; for (let j = 0; j < 2; j++) { const t = uv[k2 + 2 + j]; uv[k2 + 2 + j] = uv[k2 + 4 + j]; uv[k2 + 4 + j] = t; } }
    }
  }
  for (let k = 0; k < pos.length; k += 3) {
    normalOf(a.fromArray(pos, k), ref);
    nor[k] = ref.x; nor[k + 1] = ref.y; nor[k + 2] = ref.z;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
/** 位置（機体の座標）から、その方位角の壁の内向きの法線 */
const inwardAt = (p, out) => wallNormal(Math.atan2(p.x, -p.z), out);

/**
 * 円錐の壁（内側の面）。窓の所に穴をあける。壁は (方位角, 高さ) の格子で作り、窓のまわりだけは
 * 輪郭つきの形を三角形に割って、同じ式で円錐へ写す（格子の線と頂点をそろえて、すき間を作らない）
 */
function buildWall(inset, azRange = null) {
  const NA = 96, NY = 20, da = Math.PI * 2 / NA, dy = Y1 / NY;
  const pos = [], uv = [];
  const p = new THREE.Vector3();
  const put = (az, y) => { wallPoint(az, y, inset, p); pos.push(p.x, p.y, p.z); uv.push(az * 1.55, y * 0.95); };
  // 窓ごとの、格子にそろえた囲み（方位角と高さの番号の範囲）
  const boxes = WINDOWS.map(w => {
    const half = (w.wb / 2 + 0.11) / rAt(w.y), hy = (w.h / 2 + 0.11) * CH;
    return {
      w, a0: Math.floor((w.az - half) / da), a1: Math.ceil((w.az + half) / da),
      y0: Math.max(0, Math.floor((w.y - hy) / dy)), y1: Math.min(NY, Math.ceil((w.y + hy) / dy)),
    };
  });
  const inBox = (ia, iy) => boxes.some(b => ia >= b.a0 && ia < b.a1 && iy >= b.y0 && iy < b.y1);
  const half = NA / 2;
  for (let ia = -half; ia < half; ia++) {
    if (azRange && (ia * da < azRange[0] || (ia + 1) * da > azRange[1])) continue;
    for (let iy = 0; iy < NY; iy++) {
      if (!azRange && inBox(ia, iy)) continue;
      const a0 = ia * da, a1 = a0 + da, y0 = iy * dy, y1 = y0 + dy;
      put(a0, y0); put(a1, y0); put(a1, y1); put(a0, y0); put(a1, y1); put(a0, y1);
    }
  }
  if (!azRange) {
    for (const b of boxes) {
      const k = rAt(b.w.y);                               // 方位角 → 長さ（割り方を素直にするため）
      const outer = [];
      for (let i = b.a0; i <= b.a1; i++) outer.push(new THREE.Vector2(i * da * k, b.y0 * dy));
      for (let j = b.y0 + 1; j <= b.y1; j++) outer.push(new THREE.Vector2(b.a1 * da * k, j * dy));
      for (let i = b.a1 - 1; i >= b.a0; i--) outer.push(new THREE.Vector2(i * da * k, b.y1 * dy));
      for (let j = b.y1 - 1; j > b.y0; j--) outer.push(new THREE.Vector2(b.a0 * da * k, j * dy));
      const shape = new THREE.Shape(outer);
      shape.holes.push(new THREE.Path(windowOutline(b.w, 0, 10).map(q => new THREE.Vector2(q[0] * k, q[1]))));
      const g = new THREE.ShapeGeometry(shape).toNonIndexed();
      const gp = g.attributes.position;
      for (let i = 0; i < gp.count; i++) put(gp.getX(i) / k, gp.getY(i));
      g.dispose();
    }
  }
  return finishInward(pos, uv, inwardAt);
}

/** 窓の縁に沿った帯: 輪郭 A（grow0・inset0）と輪郭 B（grow1・inset1）を結ぶ面 */
function windowBand(w, grow0, inset0, grow1, inset1, n = 10) {
  const A = windowOutline(w, grow0, n), B = windowOutline(w, grow1, n);
  const pos = [], pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3(), pd = new THREE.Vector3();
  for (let i = 0; i < A.length; i++) {
    const j = (i + 1) % A.length;
    wallPoint(A[i][0], A[i][1], inset0, pa); wallPoint(A[j][0], A[j][1], inset0, pb);
    wallPoint(B[i][0], B[i][1], inset1, pc); wallPoint(B[j][0], B[j][1], inset1, pd);
    pos.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z, pd.x, pd.y, pd.z, pa.x, pa.y, pa.z, pd.x, pd.y, pd.z, pc.x, pc.y, pc.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
  return g;
}
/** 窓の穴をふさぐ面（ガラス） */
function windowPane(w, inset) {
  const k = rAt(w.y);
  const g = new THREE.ShapeGeometry(new THREE.Shape(windowOutline(w, 0.004, 10).map(q => new THREE.Vector2(q[0] * k, q[1])))).toNonIndexed();
  const gp = g.attributes.position, pos = [], uv = [], p = new THREE.Vector3();
  for (let i = 0; i < gp.count; i++) {
    const az = gp.getX(i) / k, y = gp.getY(i);
    wallPoint(az, y, inset, p); pos.push(p.x, p.y, p.z);
    uv.push((az - w.az) * k / w.wb + 0.5, (y - w.y) / (w.h * CH) + 0.5);
  }
  g.dispose();
  return finishInward(pos, uv, inwardAt);
}
/** 壁に沿った四角い当て板（収納・ハッチなど）。方位角 az0〜az1、高さ y0〜y1、壁から inset だけ内側 */
function wallPatch(az0, az1, y0, y1, inset, na = 8, ny = 4) {
  const pos = [], uv = [], p = new THREE.Vector3();
  const put = (i, j) => {
    wallPoint(az0 + (az1 - az0) * i / na, y0 + (y1 - y0) * j / ny, inset, p);
    pos.push(p.x, p.y, p.z); uv.push(i / na, j / ny);
  };
  for (let i = 0; i < na; i++) for (let j = 0; j < ny; j++) { put(i, j); put(i + 1, j); put(i + 1, j + 1); put(i, j); put(i + 1, j + 1); put(i, j + 1); }
  return finishInward(pos, uv, inwardAt);
}

// ---------------------------------------------------------------------------
// 模様
// ---------------------------------------------------------------------------
function textures() {
  // 内壁: 明るい灰色の当て布のパネル。継ぎ目・留め具・面ファスナー・小さな注意書きの札（文字は無い）
  const wall = canvasTexture(1024, 1024, (ctx, w, h) => {
    const r = rng(131);
    ctx.fillStyle = '#8f9399'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 500, q => { const l = 120 + q() * 60; return [l, l + 2, l + 5]; }, 0.2, 16, 90);
    const c = 256;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const x = i * c, y = j * c;
      // パネルの縁は暗く（くぼみ）、内側はわずかにふくらんで見えるように
      const g = ctx.createLinearGradient(x, y, x, y + c);
      g.addColorStop(0, 'rgba(255,255,255,0.10)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.16)');
      ctx.fillStyle = g; ctx.fillRect(x + 5, y + 5, c - 10, c - 10);
      ctx.strokeStyle = 'rgba(20,22,26,0.75)'; ctx.lineWidth = 5; ctx.strokeRect(x + 1, y + 1, c - 2, c - 2);
      ctx.strokeStyle = 'rgba(235,238,242,0.22)'; ctx.lineWidth = 1.5; ctx.strokeRect(x + 6, y + 6, c - 12, c - 12);
      // 縫い目
      ctx.setLineDash([5, 5]); ctx.strokeStyle = 'rgba(40,42,48,0.35)'; ctx.lineWidth = 1;
      ctx.strokeRect(x + 16, y + 16, c - 32, c - 32); ctx.setLineDash([]);
      // 留め具
      ctx.fillStyle = 'rgba(52,55,62,0.95)';
      for (const [dx, dy] of [[14, 14], [c - 14, 14], [14, c - 14], [c - 14, c - 14], [c / 2, 14], [c / 2, c - 14]]) {
        ctx.beginPath(); ctx.arc(x + dx, y + dy, 4.5, 0, Math.PI * 2); ctx.fill();
      }
      // 面ファスナー（黒・紺の四角）と札
      for (let k = 0; k < 3; k++) {
        if (r() < 0.3) {
          ctx.fillStyle = r() < 0.5 ? 'rgba(18,20,26,0.92)' : 'rgba(28,40,78,0.9)';
          ctx.fillRect(x + 30 + r() * (c - 110), y + 30 + r() * (c - 90), 30 + r() * 40, 18 + r() * 14);
        }
      }
      if (r() < 0.3) {
        const lx = x + 36 + r() * (c - 130), ly = y + 40 + r() * (c - 110);
        ctx.fillStyle = r() < 0.5 ? '#d9c24a' : '#e8e8e2'; ctx.fillRect(lx, ly, 54, 22);
        ctx.fillStyle = 'rgba(30,30,30,0.75)';
        for (let k = 0; k < 3; k++) ctx.fillRect(lx + 5, ly + 5 + k * 5, 20 + r() * 22, 2);
      }
    }
  });
  // 表示装置のまわりの盤: 濃い灰色。スイッチの枠、表示灯、つまみの目盛り
  const panel = canvasTexture(2048, 640, (ctx, w, h) => {
    const r = rng(173);
    ctx.fillStyle = '#2b2e34'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 300, q => { const l = 34 + q() * 22; return [l, l + 1, l + 4]; }, 0.3, 14, 80);
    // 区画の線と、ねじ
    ctx.strokeStyle = 'rgba(8,9,11,0.9)'; ctx.lineWidth = 3;
    for (const x of [300, 1748]) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (const y of [118, 470]) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    ctx.fillStyle = 'rgba(120,124,132,0.8)';
    for (let x = 20; x < w; x += 144) for (const y of [12, 106, 130, 458, 482, h - 12]) { ctx.beginPath(); ctx.arc(x, y, 3.4, 0, Math.PI * 2); ctx.fill(); }
    // スイッチの列（枠と、上の小さな札・表示灯）
    const row = (x0, x1, y, pitch) => {
      for (let x = x0; x < x1; x += pitch) {
        ctx.fillStyle = '#16181c'; ctx.fillRect(x, y, pitch - 12, 44);
        ctx.strokeStyle = 'rgba(150,154,162,0.55)'; ctx.lineWidth = 1.5; ctx.strokeRect(x + 0.5, y + 0.5, pitch - 13, 43);
        ctx.fillStyle = 'rgba(210,214,220,0.8)'; ctx.fillRect(x + 4, y - 10, (pitch - 20) * (0.5 + r() * 0.5), 3);
        const q = r();
        ctx.fillStyle = q < 0.2 ? '#ffb02e' : q < 0.5 ? '#3ddc84' : q < 0.56 ? '#ff5a4a' : '#3a3d44';
        ctx.fillRect(x + 6, y + 5, 9, 5);
      }
    };
    row(330, 1730, 40, 46); row(330, 1730, 500, 46); row(330, 1730, 566, 46);
    row(24, 290, 150, 44); row(24, 290, 230, 44); row(24, 290, 310, 44); row(24, 290, 390, 44);
    row(1768, 2030, 150, 44); row(1768, 2030, 230, 44); row(1768, 2030, 310, 44); row(1768, 2030, 390, 44);
    // 回すつまみ（目盛りの輪）
    for (const [x, y] of [[80, 60], [190, 60], [1830, 60], [1950, 60], [100, 545], [220, 545], [1840, 545], [1960, 545]]) {
      ctx.strokeStyle = 'rgba(210,214,220,0.75)'; ctx.lineWidth = 1.5;
      for (let k = 0; k < 9; k++) {
        const a = Math.PI * (0.75 + 1.5 * k / 8);
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * 30, y + Math.sin(a) * 30); ctx.lineTo(x + Math.cos(a) * 36, y + Math.sin(a) * 36); ctx.stroke();
      }
    }
    // 表示装置 3 面の枠（黒い縁と、縁に並ぶ小さなキー）
    for (let s = 0; s < 3; s++) {
      const x0 = 330 + s * 474, y0 = 132, sw = 452, sh = 324;
      ctx.fillStyle = '#0b0c0e'; ctx.fillRect(x0, y0, sw, sh);
      ctx.strokeStyle = 'rgba(160,164,172,0.5)'; ctx.lineWidth = 2; ctx.strokeRect(x0 + 1, y0 + 1, sw - 2, sh - 2);
      ctx.fillStyle = '#3a3d44';
      for (let k = 0; k < 8; k++) { ctx.fillRect(x0 + 34 + k * 50, y0 + sh - 15, 30, 10); ctx.fillRect(x0 + 34 + k * 50, y0 + 5, 30, 10); }
      for (let k = 0; k < 5; k++) { ctx.fillRect(x0 + 5, y0 + 40 + k * 54, 10, 30); ctx.fillRect(x0 + sw - 15, y0 + 40 + k * 54, 10, 30); }
    }
  }, { repeat: false });
  // 布（収納袋・座席）
  const fabric = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(191);
    ctx.fillStyle = '#b9b9b2'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(r() * w, r() * h, 1 + r() * 9, 1);
      ctx.fillRect(r() * w, r() * h, 1, 1 + r() * 9);
    }
    mottle(ctx, w, h, r, 60, q => { const l = 90 + q() * 60; return [l, l, l - 4]; }, 0.2, 14, 60);
    ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(40,40,40,0.45)'; ctx.lineWidth = 1;
    ctx.strokeRect(10, 10, w - 20, h - 20); ctx.setLineDash([]);
  });
  // 収納（底のまわりの引き出し）: 扉の区切り・取っ手・札
  const locker = canvasTexture(1024, 256, (ctx, w, h) => {
    const r = rng(211);
    ctx.fillStyle = '#7d8086'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 200, q => { const l = 95 + q() * 60; return [l, l + 2, l + 5]; }, 0.2, 14, 70);
    for (let i = 0; i < 8; i++) {
      const x = i * 128;
      ctx.strokeStyle = 'rgba(15,16,20,0.85)'; ctx.lineWidth = 4; ctx.strokeRect(x + 3, 6, 122, h - 12);
      ctx.strokeStyle = 'rgba(15,16,20,0.6)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x + 3, h / 2); ctx.lineTo(x + 125, h / 2); ctx.stroke();
      for (const y of [h * 0.25, h * 0.75]) {
        ctx.fillStyle = '#1b1d21'; ctx.fillRect(x + 44, y - 7, 40, 14);
        ctx.fillStyle = '#c9ccd2'; ctx.fillRect(x + 48, y - 3, 32, 6);
        ctx.fillStyle = r() < 0.5 ? '#d9c24a' : '#e6e6e0'; ctx.fillRect(x + 12, y - 30, 34, 13);
      }
    }
  });
  // 打ち上げ時に窓を覆う、LAS のフェアリングの内側
  const cover = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(163);
    ctx.fillStyle = '#4a4c50'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 120, q => { const l = 60 + q() * 36; return [l, l, l]; }, 0.25, 10, 50);
    ctx.fillStyle = 'rgba(16,16,18,0.85)';
    for (let k = 0; k < 4; k++) { ctx.fillRect(k * w / 4, 0, 6, h); ctx.fillRect(0, k * h / 4, w, 4); }
  });
  // ガラスの照り返し（ごく淡い斜めの筋と、細かい擦り傷）
  const glass = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, h, w, 0);
    g.addColorStop(0.0, 'rgba(120,150,190,0)'); g.addColorStop(0.42, 'rgba(120,150,190,0)');
    g.addColorStop(0.5, 'rgba(150,180,220,0.5)'); g.addColorStop(0.56, 'rgba(120,150,190,0.06)');
    g.addColorStop(0.7, 'rgba(150,180,220,0.26)'); g.addColorStop(0.76, 'rgba(120,150,190,0)'); g.addColorStop(1.0, 'rgba(120,150,190,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const r = rng(151);
    ctx.strokeStyle = 'rgba(200,210,230,0.22)'; ctx.lineWidth = 0.6;
    for (let i = 0; i < 16; i++) {
      const x = r() * w, y = r() * h;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (r() - 0.5) * 40, y + (r() - 0.5) * 12); ctx.stroke();
    }
  }, { repeat: false });
  return { wall, panel, fabric, locker, cover, glass };
}

// ---------------------------------------------------------------------------
// 表示装置の画面（値を実際に描く）
// ---------------------------------------------------------------------------
const SW = 640, SCREEN_H = 480;       // 画面 1 枚の画素数
const FONT = '"Segoe UI", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Meiryo", sans-serif';
const C_TEXT = '#e6f2ff', C_DIM = '#7f9bb5', C_GREEN = '#52e39a', C_CYAN = '#58c8ff', C_AMBER = '#ffb84a', C_LINE = 'rgba(88,200,255,0.35)';
const pad2 = n => String(Math.floor(Math.abs(n))).padStart(2, '0');
const fmtKm = m => {
  const km = m / 1000;
  return km >= 1000 ? Math.round(km).toLocaleString('en-US') : km >= 100 ? km.toFixed(0) : km.toFixed(1);
};
function fmtMet(s) {
  if (!Number.isFinite(s)) return '--/--:--:--';
  const sign = s < 0 ? '-' : '+', a = Math.abs(s);
  const d = Math.floor(a / 86400), h = Math.floor(a % 86400 / 3600), m = Math.floor(a % 3600 / 60), sec = Math.floor(a % 60);
  return `T${sign} ${d}/${pad2(h)}:${pad2(m)}:${pad2(sec)}`;
}
function frame(ctx, title) {
  ctx.fillStyle = '#03080d'; ctx.fillRect(0, 0, SW, SCREEN_H);
  ctx.strokeStyle = C_LINE; ctx.lineWidth = 2; ctx.strokeRect(8, 8, SW - 16, SCREEN_H - 16);
  ctx.fillStyle = 'rgba(88,200,255,0.12)'; ctx.fillRect(9, 9, SW - 18, 34);
  ctx.fillStyle = C_CYAN; ctx.font = `600 20px ${FONT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(title, 22, 27);
}
/** 左の画面: 姿勢指示器と、速さ・高度・加速度 */
function drawFlight(ctx, d) {
  frame(ctx, '飛行');
  const cx = SW / 2, cy = 250, R = 150;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  ctx.translate(cx, cy); ctx.rotate(-(d.roll || 0));
  const pp = 3.4;                                              // 1° あたりの画素
  const off = (d.pitch || 0) * 180 / Math.PI * pp;
  ctx.fillStyle = '#1d5f9e'; ctx.fillRect(-400, -800 + off, 800, 800);
  ctx.fillStyle = '#6a4a25'; ctx.fillRect(-400, off, 800, 800);
  ctx.strokeStyle = '#f2f7ff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-400, off); ctx.lineTo(400, off); ctx.stroke();
  ctx.font = `15px ${FONT}`; ctx.fillStyle = '#f2f7ff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let a = -90; a <= 90; a += 10) {
    if (a === 0) continue;
    const y = off - a * pp, wl = a % 30 === 0 ? 60 : 34;
    ctx.beginPath(); ctx.moveTo(-wl, y); ctx.lineTo(wl, y); ctx.stroke();
    if (a % 30 === 0) { ctx.fillText(String(Math.abs(a)), -wl - 18, y); ctx.fillText(String(Math.abs(a)), wl + 18, y); }
  }
  ctx.restore();
  ctx.strokeStyle = '#dfeaf5'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  // 機体の印と、ロールの目盛り
  ctx.strokeStyle = '#ffd23a'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(cx - 70, cy); ctx.lineTo(cx - 24, cy); ctx.lineTo(cx - 12, cy + 12); ctx.moveTo(cx + 70, cy); ctx.lineTo(cx + 24, cy); ctx.lineTo(cx + 12, cy + 12); ctx.stroke();
  ctx.fillStyle = '#ffd23a'; ctx.fillRect(cx - 3, cy - 3, 6, 6);
  ctx.strokeStyle = '#dfeaf5'; ctx.lineWidth = 2;
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const t = (a - 90) * Math.PI / 180, l = a % 30 === 0 ? 14 : 8;
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(t) * (R + 2), cy + Math.sin(t) * (R + 2)); ctx.lineTo(cx + Math.cos(t) * (R + 2 + l), cy + Math.sin(t) * (R + 2 + l)); ctx.stroke();
  }
  // 左: 速さ、右: 高度（枠の中に数字）
  const box = (x, label, value, unit, color) => {
    ctx.fillStyle = 'rgba(3,8,13,0.86)'; ctx.fillRect(x, cy - 44, 132, 88);
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.strokeRect(x, cy - 44, 132, 88);
    ctx.textAlign = 'center';
    ctx.fillStyle = C_DIM; ctx.font = `15px ${FONT}`; ctx.fillText(label, x + 66, cy - 28);
    ctx.fillStyle = color; ctx.font = `600 30px ${FONT}`; ctx.fillText(value, x + 66, cy + 2);
    ctx.fillStyle = C_DIM; ctx.font = `14px ${FONT}`; ctx.fillText(unit, x + 66, cy + 30);
  };
  box(18, '速さ', (d.speed >= 1e4 ? (d.speed / 1000).toFixed(2) : Math.round(d.speed || 0).toLocaleString('en-US')), d.speed >= 1e4 ? 'km/s' : 'm/s', C_GREEN);
  box(SW - 150, '高度', fmtKm(d.altitude || 0), 'km', C_GREEN);
  // 下: 加速度の帯
  const g = Math.max(0, d.accelG || 0);
  ctx.textAlign = 'left'; ctx.fillStyle = C_DIM; ctx.font = `15px ${FONT}`; ctx.fillText('加速度', 22, 440);
  ctx.strokeStyle = C_LINE; ctx.strokeRect(90, 428, 400, 24);
  ctx.fillStyle = g > 4 ? C_AMBER : C_GREEN; ctx.fillRect(92, 430, Math.min(396, 396 * g / 6), 20);
  for (let k = 1; k < 6; k++) { ctx.fillStyle = 'rgba(3,8,13,0.9)'; ctx.fillRect(90 + k * 400 / 6, 428, 2, 24); }
  ctx.fillStyle = C_TEXT; ctx.font = `600 22px ${FONT}`; ctx.textAlign = 'right'; ctx.fillText(`${g.toFixed(2)} G`, SW - 22, 440);
}
/** 中央の画面: 段階・経過時間・地球と月までの距離・軌道の図 */
function drawMission(ctx, d) {
  frame(ctx, 'ミッション');
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = C_AMBER; ctx.font = `600 30px ${FONT}`; ctx.fillText(d.phase || '—', 24, 80);
  ctx.fillStyle = C_GREEN; ctx.font = `600 46px ${FONT}`; ctx.fillText(fmtMet(d.met), 24, 136);
  const rowAt = (y, label, value, unit) => {
    ctx.fillStyle = C_DIM; ctx.font = `19px ${FONT}`; ctx.textAlign = 'left'; ctx.fillText(label, 24, y);
    ctx.fillStyle = C_TEXT; ctx.font = `600 27px ${FONT}`; ctx.textAlign = 'right'; ctx.fillText(value, SW - 86, y);
    ctx.fillStyle = C_DIM; ctx.font = `17px ${FONT}`; ctx.textAlign = 'left'; ctx.fillText(unit, SW - 78, y + 2);
  };
  const dE = d.earthDistance || 0, dM = d.moonDistance || 0;
  rowAt(196, '地球の中心から', fmtKm(dE), 'km');
  rowAt(236, '月の中心まで', fmtKm(dM), 'km');
  rowAt(276, '速さ', ((d.speed || 0) / 1000).toFixed(3), 'km/s');
  ctx.strokeStyle = C_LINE; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(20, 308); ctx.lineTo(SW - 20, 308); ctx.stroke();
  // 軌道の図: 左に地球、右に月。その間の、地球からの距離の割合の所に機体の印
  const x0 = 80, x1 = SW - 80, y = 388;
  ctx.strokeStyle = 'rgba(127,155,181,0.6)'; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#2f7fd6'; ctx.beginPath(); ctx.arc(x0, y, 26, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#b9bdc4'; ctx.beginPath(); ctx.arc(x1, y, 11, 0, Math.PI * 2); ctx.fill();
  const f = dE + dM > 0 ? Math.min(1, Math.max(0, dE / (dE + dM))) : 0;
  const xs = x0 + (x1 - x0) * f;
  ctx.fillStyle = C_AMBER; ctx.beginPath(); ctx.moveTo(xs, y - 22); ctx.lineTo(xs - 9, y - 40); ctx.lineTo(xs + 9, y - 40); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = C_AMBER; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(xs, y - 22); ctx.lineTo(xs, y + 14); ctx.stroke();
  ctx.fillStyle = C_DIM; ctx.font = `16px ${FONT}`; ctx.textAlign = 'center';
  ctx.fillText('地球', x0, y + 48); ctx.fillText('月', x1, y + 48);
  ctx.fillStyle = C_TEXT; ctx.fillText(`${(f * 100).toFixed(1)} %`, xs, y + 34);
}
/** 右の画面: 機体の状態（客室・電力・推進薬）と、主エンジン */
function drawSystems(ctx, d, time) {
  frame(ctx, '機体');
  const wob = (k, a) => Math.sin(time * 0.31 + k * 1.7) * a;
  const met = Math.max(0, d.met || 0);
  const rows = [
    ['客室の気圧', 101.3 + wob(1, 0.15), 'kPa', 0.92, C_GREEN],
    ['酸素', 21.0 + wob(2, 0.08), '%', 0.7, C_GREEN],
    ['二酸化炭素', 0.32 + wob(3, 0.02), 'kPa', 0.3, C_CYAN],
    ['室温', 22.4 + wob(4, 0.2), '℃', 0.55, C_CYAN],
    ['電力', 6.2 + wob(5, 0.25), 'kW', 0.62, C_GREEN],
    ['推進薬', Math.max(8, 100 - met / 86400 * 4.2 - (met > 90000 ? 38 : 0)), '%', null, C_AMBER],
  ];
  ctx.textBaseline = 'middle';
  rows.forEach(([label, v, unit, frac, color], i) => {
    const y = 78 + i * 48;
    ctx.textAlign = 'left'; ctx.fillStyle = C_DIM; ctx.font = `19px ${FONT}`; ctx.fillText(label, 24, y);
    ctx.textAlign = 'right'; ctx.fillStyle = C_TEXT; ctx.font = `600 24px ${FONT}`; ctx.fillText(v.toFixed(unit === '%' && frac === null ? 0 : v < 10 ? 2 : 1), 300, y);
    ctx.textAlign = 'left'; ctx.fillStyle = C_DIM; ctx.font = `16px ${FONT}`; ctx.fillText(unit, 308, y + 1);
    const f = frac === null ? v / 100 : frac;
    ctx.strokeStyle = C_LINE; ctx.lineWidth = 1.5; ctx.strokeRect(372, y - 10, 244, 20);
    ctx.fillStyle = color; ctx.fillRect(374, y - 8, 240 * Math.min(1, Math.max(0, f)), 16);
  });
  const on = (d.thrust || 0) > 0.02;
  ctx.fillStyle = on ? 'rgba(255,184,74,0.18)' : 'rgba(88,200,255,0.08)'; ctx.fillRect(20, 378, SW - 40, 78);
  ctx.strokeStyle = on ? C_AMBER : C_LINE; ctx.lineWidth = 2; ctx.strokeRect(20, 378, SW - 40, 78);
  ctx.textAlign = 'left'; ctx.fillStyle = C_DIM; ctx.font = `19px ${FONT}`; ctx.fillText('エンジン', 36, 417);
  ctx.fillStyle = on ? C_AMBER : C_GREEN; ctx.font = `600 30px ${FONT}`; ctx.fillText(on ? '噴射中' : '待機', 150, 417);
  ctx.textAlign = 'right'; ctx.fillStyle = C_TEXT; ctx.font = `600 26px ${FONT}`; ctx.fillText(`${Math.round((d.thrust || 0) * 100)} %`, SW - 36, 417);
}

// ---------------------------------------------------------------------------
// 乗員（オレンジ色の与圧服の、簡単な人の形）と座席
// ---------------------------------------------------------------------------
function limb(b, p0, p1, r) {
  const a = new THREE.Vector3(...p0), c = new THREE.Vector3(...p1), d = new THREE.Vector3().subVectors(c, a), len = d.length();
  b.add(new THREE.CapsuleGeometry(r, len, 4, 10), new THREE.Matrix4().compose(
    a.clone().add(c).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, 1, 1)));
}
/**
 * 座席 1 つ（と、座っている乗員）。原点 = 座った人の目の位置。座席は背もたれを後ろへ倒した形。
 * withHead: 頭（ヘルメット）を描くか（自分の席では描かない）、arms: 腕を操縦桿へ伸ばすか
 */
function buildSeat(mats, { crew = true, withHead = true, reach = 0.3 } = {}) {
  const g = new THREE.Group();
  const frame = new Builder(), cushion = new Builder();
  const self = !withHead;        // 自分の席（頭・腕は描かない。視界をふさぐものを目の近くに置かない）
  // 背もたれ・頭の支え・座面・足の支え
  cushion.add(new THREE.BoxGeometry(0.46, 0.78, 0.07), TRS(0, -0.36, 0.2, 0.12, 0, 0));
  if (self) cushion.add(new THREE.BoxGeometry(0.24, 0.18, 0.07), TRS(0, 0.02, 0.25, 0.05, 0, 0));
  else cushion.add(new THREE.BoxGeometry(0.3, 0.2, 0.09), TRS(0, 0.02, 0.165, 0.05, 0, 0));
  if (!self) {
    cushion.add(new THREE.BoxGeometry(0.1, 0.24, 0.14), TRS(-0.19, 0.0, 0.11, 0, 0.25, 0));
    cushion.add(new THREE.BoxGeometry(0.1, 0.24, 0.14), TRS(0.19, 0.0, 0.11, 0, -0.25, 0));
  }
  cushion.add(new THREE.BoxGeometry(0.46, 0.07, 0.5), TRS(0, -0.72, -0.06, -0.3, 0, 0));
  cushion.add(new THREE.BoxGeometry(0.4, 0.05, 0.36), TRS(0, -0.86, -0.44, 0.9, 0, 0));
  // 骨組み（側面のレールと、床へ下りる支柱）
  for (const s of [-1, 1]) {
    frame.add(...strut(new THREE.Vector3(s * 0.25, 0.1, 0.24), new THREE.Vector3(s * 0.25, -0.76, 0.14), 0.02));
    frame.add(...strut(new THREE.Vector3(s * 0.25, -0.76, 0.14), new THREE.Vector3(s * 0.25, -0.62, -0.32), 0.02));
    frame.add(...strut(new THREE.Vector3(s * 0.25, -0.62, -0.32), new THREE.Vector3(s * 0.22, -1.0, -0.58), 0.018));
    frame.add(...strut(new THREE.Vector3(s * 0.25, -0.4, 0.2), new THREE.Vector3(s * 0.32, -0.95, 0.5), 0.022));
    frame.add(...strut(new THREE.Vector3(s * 0.25, -0.74, 0.1), new THREE.Vector3(s * 0.3, -1.05, -0.05), 0.022));
    // 肩のベルトの巻き取り
    frame.add(new THREE.BoxGeometry(0.05, 0.03, 0.05), TRS(s * 0.1, 0.13, 0.2));
  }
  frame.add(...strut(new THREE.Vector3(-0.25, 0.1, 0.24), new THREE.Vector3(0.25, 0.1, 0.24), 0.02));
  g.add(cushion.mesh(mats.seat), frame.mesh(mats.metal));
  if (crew) {
    const suit = new Builder(), dark = new Builder(), white = new Builder();
    if (!self) {
      // 胴・肩・腰
      limb(suit, [0, -0.22, 0.1], [0, -0.58, 0.08], 0.17);
      limb(suit, [-0.19, -0.2, 0.1], [0.19, -0.2, 0.1], 0.085);
      dark.add(new THREE.BoxGeometry(0.4, 0.05, 0.012), TRS(0, -0.55, -0.08));
      // 胸の接続部と首の輪
      dark.add(new THREE.CylinderGeometry(0.13, 0.13, 0.04, 20), TRS(0, -0.13, 0.08));
      dark.add(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 12), TRS(0.07, -0.3, -0.075, Math.PI / 2, 0, 0));
      // 与圧服へ空気と冷却水を送るホース（胸から座席の脇の接続口へ）
      const hose = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.07, -0.3, -0.09), new THREE.Vector3(0.2, -0.4, -0.2), new THREE.Vector3(0.33, -0.62, -0.08), new THREE.Vector3(0.35, -0.95, 0.25),
      ]);
      g.add(new THREE.Mesh(new THREE.TubeGeometry(hose, 24, 0.022, 8), mats.hose));
    }
    for (const s of [-1, 1]) {
      if (!self) {
        // 腕: 肩 → ひじ → 手（操縦桿のあたり）
        limb(suit, [s * 0.23, -0.22, 0.08], [s * 0.28, -0.46, -0.06], 0.062);
        limb(suit, [s * 0.28, -0.46, -0.06], [s * 0.27, -0.4, -reach], 0.055);
        limb(dark, [s * 0.27, -0.4, -reach], [s * 0.27, -0.385, -reach - 0.07], 0.05);     // 手袋
        // 肩のベルト
        dark.add(new THREE.BoxGeometry(0.05, 0.44, 0.012), TRS(s * 0.1, -0.3, -0.06, 0.1, 0, s * 0.1));
      }
      // 脚: 腰 → ひざ → 足先（自分の脚は、計器を隠さないよう低く伸ばした姿勢に）
      const ky = self ? -0.7 : -0.52, kz = self ? -0.44 : -0.4;
      limb(suit, [s * 0.1, self ? -0.7 : -0.62, 0.04], [s * 0.14, ky, kz], 0.08);
      limb(suit, [s * 0.14, ky, kz], [s * 0.14, ky - 0.32, kz - 0.24], 0.068);
      limb(dark, [s * 0.14, ky - 0.34, kz - 0.26], [s * 0.14, ky - 0.36, kz - 0.4], 0.058);   // 靴
    }
    if (withHead) {
      white.add(new THREE.SphereGeometry(0.155, 24, 18), TRS(0, 0.0, 0.03));
      // 顔の前のバイザー（球の前側の一部だけ）
      const visor = new THREE.Mesh(new THREE.SphereGeometry(0.159, 20, 12, Math.PI * 1.5 - 0.95, 1.9, 0.72, 1.12), mats.visor);
      visor.position.z = 0.03;
      g.add(visor);
    }
    g.add(suit.mesh(mats.suit), dark.mesh(mats.suitDark), white.mesh(mats.helmet));
  }
  return g;
}

// ---------------------------------------------------------------------------
/**
 * Orion の機内を作る。原点 = 目の位置（船長席）、−Z = 正面の窓の向き、+Y = 頭の上。
 * @returns {{
 *   group: THREE.Group,
 *   setCovered(covered: boolean): void,
 *   setTelemetry(data: object): void,
 *   update(dt: number, time: number): void,
 *   setSunlight(dir: THREE.Vector3, intensity: number): void,
 * }}
 */
export function createCockpit() {
  const T = textures();
  const std = o => new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, ...o });
  const mats = {
    wall: std({ map: T.wall, vertexColors: true }),
    panel: std({ map: T.panel, roughness: 0.7 }),
    dark: std({ color: 0x1c1e22, roughness: 0.8 }),
    trim: std({ color: 0x565b64, roughness: 0.55, metalness: 0.35 }),
    metal: std({ color: 0x8b9098, roughness: 0.42, metalness: 0.75 }),
    seat: std({ map: T.fabric, color: 0x4a5564 }),
    bag: std({ map: T.fabric, color: 0xe6e4dc }),
    locker: std({ map: T.locker }),
    yellow: std({ color: 0xd8a81e, roughness: 0.55 }),
    blue: std({ color: 0x2c5fb0, roughness: 0.6 }),
    red: std({ color: 0xb02a22, roughness: 0.5 }),
    suit: std({ map: T.fabric, color: 0xe5701e }),
    suitDark: std({ color: 0x23262b, roughness: 0.7 }),
    helmet: std({ color: 0xe8e8e4, roughness: 0.35 }),
    visor: std({ color: 0x0a0c10, roughness: 0.08, metalness: 0.9 }),
    cover: std({ map: T.cover }),
    cable: std({ color: 0x15171a, roughness: 0.6 }),
    hose: std({ color: 0x9a9da3, roughness: 0.7 }),
    led: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.5, 2.3) }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1.6, 0.7) }),
  };
  T.wall.repeat.set(1, 1);

  const group = new THREE.Group();
  // 機体の座標で作るものの入れ物（目の座標へ写す: 回して、目の位置を原点へ）
  const cabin = new THREE.Group();
  cabin.rotation.x = -BETA;
  cabin.position.copy(EYE).negate().applyAxisAngle(new THREE.Vector3(1, 0, 0), -BETA);
  group.add(cabin);
  const add = (parent, mesh, { cast = true, receive = true } = {}) => { mesh.castShadow = cast; mesh.receiveShadow = receive; parent.add(mesh); return mesh; };

  // ---- 壁（窓の穴つき）。底に近いほど・頂部に近いほど少し暗く（奥まった所の陰り） ----
  const wallGeo = buildWall(0);
  {
    const p = wallGeo.attributes.position, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const k = 0.55 + 0.45 * Math.min(1, y / 0.7) - 0.2 * Math.max(0, (y - 2.0) / 0.6);
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
    }
    wallGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  add(cabin, new THREE.Mesh(wallGeo, mats.wall));

  // ---- 窓枠・ガラス ----
  const frames = [], rims = [], sills = [], panes = [];
  for (const w of WINDOWS) {
    frames.push(windowBand(w, 0.012, 0.05, 0.075, 0.035));     // 内側の枠の面
    frames.push(windowBand(w, 0.075, 0.035, 0.1, 0.0));        // 枠の外側の斜面
    rims.push(windowBand(w, 0.0, 0.0, 0.012, 0.05));           // 穴の縁（内側へ立ち上がる）
    sills.push(windowBand(w, 0.0, 0.0, -0.012, -0.09));        // 窓の厚み（外へ向かう筒。暗い）
    panes.push(windowPane(w, -0.02));
  }
  const merge = list => { const b = new Builder(); for (const g of list) b.add(g); return b.build(); };
  // 枠の面は表裏どちらから見ても正しく照らされるよう、両面の材質にする
  add(cabin, new THREE.Mesh(merge(frames), std({ color: 0x6a707a, roughness: 0.5, metalness: 0.35, side: THREE.DoubleSide })));
  add(cabin, new THREE.Mesh(merge(rims), std({ color: 0x9aa0a8, roughness: 0.4, metalness: 0.6, side: THREE.DoubleSide })));
  add(cabin, new THREE.Mesh(merge(sills), std({ color: 0x0c0d0f, side: THREE.DoubleSide })), { cast: false });
  const glass = new THREE.Mesh(merge(panes), new THREE.MeshBasicMaterial({
    map: T.glass, color: 0x2a2e36, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }));
  glass.renderOrder = 5;
  cabin.add(glass);
  // 窓枠の留めねじ
  {
    const b = new Builder(), p = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Quaternion();
    for (const w of WINDOWS) {
      const o = windowOutline(w, 0.045, 3);
      for (let k = 0; k < o.length; k += 2) {
        wallPoint(o[k][0], o[k][1], 0.048, p); wallNormal(o[k][0], n);
        q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
        b.add(new THREE.CylinderGeometry(0.006, 0.006, 0.006, 8), new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)));
      }
    }
    add(cabin, b.mesh(mats.metal), { cast: false });
  }

  // ---- 打ち上げ時の覆い（窓の外をふさぐ。太陽の光もさえぎる） ----
  const cover = add(cabin, new THREE.Mesh(wallPatch(-110 * D, 110 * D, 0.55, 1.95, -0.13, 40, 6), mats.cover));
  T.cover.repeat.set(10, 3);
  cover.visible = false;

  // ---- 底（後ろの隔壁）と、そのまわりの収納 ----
  {
    const floor = new THREE.Mesh(new THREE.CircleGeometry(R0, 64), std({ map: T.locker, color: 0x70747a }));
    floor.rotation.x = -Math.PI / 2;
    add(cabin, floor, { cast: false });
    // 収納: 壁に沿った段（上面と前面）
    const front = [], p = new THREE.Vector3();
    const N = 48, yTop = 0.42, rIn = rAt(yTop) - 0.42;
    const pos = [], uv = [];
    for (let i = 0; i < N; i++) {
      const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2;
      const q = (a, r, y, u, v) => { pos.push(Math.sin(a) * r, y, -Math.cos(a) * r); uv.push(u, v); };
      // 前面
      q(a0, rIn, 0, i / 6, 0); q(a1, rIn, 0, (i + 1) / 6, 0); q(a1, rIn, yTop, (i + 1) / 6, 1);
      q(a0, rIn, 0, i / 6, 0); q(a1, rIn, yTop, (i + 1) / 6, 1); q(a0, rIn, yTop, i / 6, 1);
      // 上面
      const rO = rAt(yTop);
      q(a0, rIn, yTop, i / 6, 0); q(a1, rIn, yTop, (i + 1) / 6, 0); q(a1, rO, yTop, (i + 1) / 6, 0.5);
      q(a0, rIn, yTop, i / 6, 0); q(a1, rO, yTop, (i + 1) / 6, 0.5); q(a0, rO, yTop, i / 6, 0.5);
    }
    const ref = new THREE.Vector3();
    const g = finishInward(pos, uv, (pt, out) => (pt.y > yTop - 1e-3 ? out.set(0, 1, 0) : out.set(-pt.x, 0, -pt.z).normalize()));
    add(cabin, new THREE.Mesh(g, mats.locker));
    void front; void p; void ref;
  }

  // ---- 頂部: ドッキング用のトンネルとハッチ、輪の形の機内灯、手すり ----
  {
    const b = new Builder();
    // トンネルの内壁（内向きの筒）と、ふた
    const tube = new THREE.CylinderGeometry(R1, R1, TUNNEL_TOP - Y1, 40, 1, true);
    tube.scale(-1, 1, 1);
    b.add(tube, TRS(0, (TUNNEL_TOP + Y1) / 2, 0));
    add(cabin, b.mesh(std({ map: T.wall, color: 0x9a9da3 })), { cast: false });
    const hatch = new Builder();
    hatch.add(new THREE.CircleGeometry(R1, 40), TRS(0, TUNNEL_TOP - 0.02, 0, Math.PI / 2, 0, 0));
    add(cabin, hatch.mesh(std({ color: 0x6a6e75, roughness: 0.6, metalness: 0.4 })));
    const metal = new Builder();
    metal.add(new THREE.TorusGeometry(R1 + 0.02, 0.035, 10, 48), TRS(0, Y1 - 0.01, 0, Math.PI / 2, 0, 0));
    metal.add(new THREE.TorusGeometry(R1 - 0.07, 0.022, 8, 40), TRS(0, TUNNEL_TOP - 0.06, 0, Math.PI / 2, 0, 0));
    for (let k = 0; k < 6; k++) {
      const a = k / 6 * Math.PI * 2;
      metal.add(...strut(new THREE.Vector3(Math.cos(a) * 0.12, TUNNEL_TOP - 0.05, Math.sin(a) * 0.12), new THREE.Vector3(Math.cos(a) * (R1 - 0.08), TUNNEL_TOP - 0.05, Math.sin(a) * (R1 - 0.08)), 0.016, 6));
      // 締め金具
      metal.add(new THREE.BoxGeometry(0.07, 0.05, 0.05), TRS(Math.cos(a + 0.5) * (R1 - 0.04), Y1 + 0.2, Math.sin(a + 0.5) * (R1 - 0.04), 0, -a - 0.5, 0));
    }
    metal.add(new THREE.TorusGeometry(0.12, 0.02, 8, 24), TRS(0, TUNNEL_TOP - 0.1, 0, Math.PI / 2, 0, 0));    // ハッチの取っ手
    add(cabin, metal.mesh(mats.metal));
    // 機内灯: トンネルの口のまわりの白い灯り 4 本
    const led = new Builder(), p = new THREE.Vector3(), n = new THREE.Vector3();
    for (const az of [45, 135, 225, 315]) {
      const a = az * D;
      wallPoint(a, 2.3, 0.025, p); wallNormal(a, n);
      const m = new THREE.Matrix4().lookAt(p, p.clone().add(n), new THREE.Vector3(0, 1, 0)).setPosition(p);
      led.add(new THREE.BoxGeometry(0.34, 0.035, 0.012), m);
    }
    cabin.add(led.mesh(mats.led));
    // 手すり（黄色）: トンネルの口の両脇
    const rail = new Builder();
    for (const az of [-90, 90]) {
      const a = az * D;
      const p0 = wallPoint(a - 0.22, 2.42, 0.09), p1 = wallPoint(a + 0.22, 2.42, 0.09);
      rail.add(...strut(p0, p1, 0.013, 8));
      rail.add(...strut(p0, wallPoint(a - 0.22, 2.42, 0), 0.011, 6));
      rail.add(...strut(p1, wallPoint(a + 0.22, 2.42, 0), 0.011, 6));
    }
    // 窓の脇の手がかり（青）
    const grip = new Builder();
    for (const w of WINDOWS.slice(0, 2)) {
      const a = w.az + Math.sign(w.az) * (w.wb / 2 + 0.2) / rAt(w.y);
      const p0 = wallPoint(a, w.y - 0.13, 0.07), p1 = wallPoint(a, w.y + 0.13, 0.07);
      grip.add(...strut(p0, p1, 0.011, 8));
      grip.add(...strut(p0, wallPoint(a, w.y - 0.13, 0), 0.009, 6));
      grip.add(...strut(p1, wallPoint(a, w.y + 0.13, 0), 0.009, 6));
    }
    add(cabin, rail.mesh(mats.yellow)); add(cabin, grip.mesh(mats.blue));
  }

  // ---- 壁の骨組み（輪と縦の梁）、配線、通風のホース ----
  {
    const ribs = new Builder();
    for (const y of [0.48, 1.86, 2.2]) ribs.add(new THREE.TorusGeometry(rAt(y) - 0.012, 0.022, 8, 96), TRS(0, y, 0, Math.PI / 2, 0, 0));
    for (const az of [-165, -135, -105, -48, 48, 105, 165]) {
      const a = az * D;
      ribs.add(...strut(wallPoint(a, 0.42, 0.012), wallPoint(a, Y1, 0.012), 0.02, 6));
    }
    add(cabin, ribs.mesh(mats.trim));
    // 配線の束: 輪に沿って走る黒い管と、ところどころの留め具
    const cables = new Builder(), clamps = new Builder();
    const run = (y, a0, a1, inset, r) => {
      const pts = [];
      for (let k = 0; k <= 24; k++) pts.push(wallPoint((a0 + (a1 - a0) * k / 24) * D, y + 0.015 * Math.sin(k * 1.3), inset));
      cables.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, r, 6));
      for (let k = 2; k <= 22; k += 5) clamps.add(new THREE.BoxGeometry(0.03, 0.05, 0.035), new THREE.Matrix4().setPosition(pts[k]));
    };
    run(1.95, 30, 150, 0.035, 0.014); run(1.99, 32, 150, 0.03, 0.009); run(1.95, -150, -30, 0.035, 0.014); run(1.99, -150, -34, 0.03, 0.009);
    run(0.56, 100, 175, 0.03, 0.012); run(0.56, -175, -100, 0.03, 0.012);
    add(cabin, cables.mesh(mats.cable), { cast: false }); add(cabin, clamps.mesh(mats.metal), { cast: false });
    // 通風のホース（蛇腹）: 右の壁から下へ
    const hose = new Builder();
    const hp = [wallPoint(112 * D, 1.75, 0.08), wallPoint(118 * D, 1.4, 0.16), wallPoint(120 * D, 1.0, 0.14), wallPoint(116 * D, 0.5, 0.2)];
    hose.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hp), 40, 0.045, 10));
    for (let k = 0; k <= 22; k++) {
      const c = new THREE.CatmullRomCurve3(hp), pt = c.getPoint(k / 22), tg = c.getTangent(k / 22);
      hose.add(new THREE.TorusGeometry(0.047, 0.006, 6, 14), new THREE.Matrix4().compose(pt, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), tg), new THREE.Vector3(1, 1, 1)));
    }
    add(cabin, hose.mesh(mats.hose));
  }

  // ---- 側面のハッチ（右後ろ。小窓つき）、収納袋、消火器 ----
  {
    const hz = 132 * D;
    add(cabin, new THREE.Mesh(wallPatch(hz - 0.3, hz + 0.3, 0.52, 1.78, 0.035, 10, 8), std({ map: T.wall, color: 0xa4a8ae })));
    const trim = new Builder(), p = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Quaternion();
    const at = (az, y, inset) => { wallPoint(az, y, inset, p); wallNormal(az, n); q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n); return new THREE.Matrix4().compose(p.clone(), q.clone(), new THREE.Vector3(1, 1, 1)); };
    // 枠の帯（4 辺）
    for (const y of [0.52, 1.78]) for (let k = 0; k < 10; k++) trim.add(new THREE.BoxGeometry(0.09, 0.05, 0.03), at(hz - 0.3 + 0.6 * (k + 0.5) / 10, y, 0.045));
    for (const a of [hz - 0.3, hz + 0.3]) for (let k = 0; k < 12; k++) trim.add(new THREE.BoxGeometry(0.05, 0.11, 0.03), at(a, 0.52 + 1.26 * (k + 0.5) / 12, 0.045));
    // 締め金具と、窓の縁
    for (const [da, y] of [[-0.24, 0.75], [0.24, 0.75], [-0.24, 1.55], [0.24, 1.55], [-0.24, 1.15], [0.24, 1.15]]) trim.add(new THREE.BoxGeometry(0.07, 0.1, 0.05), at(hz + da, y, 0.06));
    trim.add(new THREE.TorusGeometry(0.125, 0.02, 8, 28), at(hz, 1.42, 0.045));
    add(cabin, trim.mesh(mats.trim));
    const win = new THREE.Mesh(new THREE.CircleGeometry(0.115, 28), std({ color: 0x05070a, roughness: 0.08, metalness: 0.9 }));
    win.applyMatrix4(at(hz, 1.42, 0.042)); cabin.add(win);
    const handle = new Builder();
    handle.add(...strut(wallPoint(hz - 0.12, 0.98, 0.11), wallPoint(hz + 0.12, 0.98, 0.11), 0.014, 8));
    handle.add(...strut(wallPoint(hz - 0.12, 0.98, 0.11), wallPoint(hz - 0.12, 0.98, 0.03), 0.012, 6));
    handle.add(...strut(wallPoint(hz + 0.12, 0.98, 0.11), wallPoint(hz + 0.12, 0.98, 0.03), 0.012, 6));
    add(cabin, handle.mesh(mats.yellow));
    // 収納袋（白い布の袋を、ベルトで壁に留めてある）
    const bags = new Builder(), straps = new Builder();
    const bag = (az, y, w, h, d) => {
      const m = at(az * D, y, d / 2 + 0.01);
      const g = new THREE.BoxGeometry(w, h, d, 3, 3, 2);
      const gp = g.attributes.position;        // 角を丸めて、ふくらんだ袋に見せる
      for (let i = 0; i < gp.count; i++) {
        const x = gp.getX(i) / (w / 2), yy = gp.getY(i) / (h / 2);
        const k = 1 - 0.16 * (x * x * yy * yy);
        gp.setXYZ(i, gp.getX(i) * k, gp.getY(i) * k, gp.getZ(i) * (1 + 0.25 * (1 - x * x) * (1 - yy * yy)));
      }
      g.computeVertexNormals();
      bags.add(g, m);
      for (const dx of [-w * 0.25, w * 0.25]) straps.add(new THREE.BoxGeometry(0.035, h + 0.06, d + 0.035), new THREE.Matrix4().multiplyMatrices(m, TRS(dx, 0, 0.012)));
    };
    bag(-118, 0.95, 0.5, 0.36, 0.2); bag(-140, 0.82, 0.4, 0.3, 0.18); bag(-125, 1.45, 0.42, 0.26, 0.14);
    bag(160, 0.9, 0.46, 0.34, 0.2); bag(-165, 1.4, 0.5, 0.3, 0.16); bag(48, 2.05, 0.3, 0.16, 0.08); bag(-48, 2.05, 0.3, 0.16, 0.08);
    add(cabin, bags.mesh(mats.bag)); add(cabin, straps.mesh(mats.suitDark));
    // 消火器（赤い筒）と、非常用の機材の箱
    const red = new Builder();
    const fm = at(-152 * D, 1.05, 0.08);
    red.add(new THREE.CylinderGeometry(0.055, 0.055, 0.34, 16), new THREE.Matrix4().multiplyMatrices(fm, TRS(0, 0, 0)));
    red.add(new THREE.SphereGeometry(0.055, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.Matrix4().multiplyMatrices(fm, TRS(0, 0.17, 0)));
    add(cabin, red.mesh(mats.red));
    const fx = new Builder();
    fx.add(new THREE.CylinderGeometry(0.018, 0.022, 0.06, 10), new THREE.Matrix4().multiplyMatrices(fm, TRS(0, 0.23, 0)));
    fx.add(new THREE.BoxGeometry(0.14, 0.03, 0.06), new THREE.Matrix4().multiplyMatrices(fm, TRS(0, -0.05, -0.03)));
    add(cabin, fx.mesh(mats.suitDark));
    // 通風の吹き出し口（丸い格子）
    const vents = new Builder();
    for (const [az, y] of [[-55, 1.9], [55, 1.9], [0, 2.12], [-100, 1.7], [100, 1.7]]) {
      vents.add(new THREE.TorusGeometry(0.05, 0.012, 6, 18), at(az * D, y, 0.012));
      vents.add(new THREE.CircleGeometry(0.05, 18), at(az * D, y, 0.006));
    }
    add(cabin, vents.mesh(mats.dark), { cast: false });
  }

  // ---- 計器盤（目の座標で組む）: 表示装置 3 面、スイッチ、日よけ、下の棚、中央の台 ----
  const consoleG = new THREE.Group();
  consoleG.position.set(SEAT_DX / 2, -0.40, -0.475);
  consoleG.rotation.x = -40 * D;
  group.add(consoleG);
  const CW = 1.56, CHh = 0.4875;                        // 盤の大きさ（模様の縦横比 2048:640）
  add(consoleG, new THREE.Mesh(new THREE.BoxGeometry(CW, CHh, 0.05), [mats.dark, mats.dark, mats.dark, mats.dark, mats.panel, mats.dark]).translateZ(-0.025));
  // 画面（盤の模様の中の枠の位置に合わせる）
  const screens = [];
  for (let s = 0; s < 3; s++) {
    const cv = document.createElement('canvas');
    cv.width = SW; cv.height = SCREEN_H;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const px = 330 + s * 474 + 226, py = 132 + 162;      // 枠の中心（模様の画素）
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.312, 0.234), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.25, 1.25, 1.25) }));
    m.position.set((px / 2048 - 0.5) * CW, (0.5 - py / 640) * CHh, 0.002);
    consoleG.add(m);
    screens.push({ cv, ctx: cv.getContext('2d'), tex });
  }
  {
    const dark = new Builder(), metal = new Builder(), levers = new Builder(), lamps = new Builder();
    // 日よけ（盤の上の縁から手前へ張り出す）と、盤の縁
    dark.add(new THREE.BoxGeometry(CW + 0.06, 0.022, 0.13), TRS(0, CHh / 2 + 0.008, 0.045, 0.25, 0, 0));
    dark.add(new THREE.BoxGeometry(0.03, CHh + 0.03, 0.1), TRS(-CW / 2 - 0.015, 0, 0.02));
    dark.add(new THREE.BoxGeometry(0.03, CHh + 0.03, 0.1), TRS(CW / 2 + 0.015, 0, 0.02));
    // 画面の枠の立ち上がり
    for (let s = 0; s < 3; s++) {
      const x = ((330 + s * 474 + 226) / 2048 - 0.5) * CW, y = (0.5 - 294 / 640) * CHh;
      for (const [w, h, dx, dy] of [[0.35, 0.012, 0, 0.126], [0.35, 0.012, 0, -0.126], [0.012, 0.25, -0.172, 0], [0.012, 0.25, 0.172, 0]]) dark.add(new THREE.BoxGeometry(w, h, 0.014), TRS(x + dx, y + dy, 0.007));
    }
    // スイッチのレバー（保護の枠つき）: 盤の模様の列の位置に立てる
    const r = rng(229);
    const sw = (px, py) => {
      const x = (px / 2048 - 0.5) * CW, y = (0.5 - py / 640) * CHh;
      const up = r() < 0.6 ? 0.45 : -0.45;
      levers.add(new THREE.CylinderGeometry(0.0035, 0.0045, 0.022, 6), TRS(x, y + Math.sin(up) * 0.008, 0.012, Math.PI / 2 - up, 0, 0));
      metal.add(new THREE.BoxGeometry(0.004, 0.026, 0.016), TRS(x - 0.011, y, 0.008));
      metal.add(new THREE.BoxGeometry(0.004, 0.026, 0.016), TRS(x + 0.011, y, 0.008));
    };
    for (const py of [62, 522, 588]) for (let px = 347; px < 1730; px += 46) sw(px, py);
    for (const py of [172, 252, 332, 412]) { for (let px = 40; px < 290; px += 44) sw(px, py); for (let px = 1784; px < 2030; px += 44) sw(px, py); }
    // 回すつまみ
    for (const [px, py] of [[80, 60], [190, 60], [1830, 60], [1950, 60], [100, 545], [220, 545], [1840, 545], [1960, 545]]) {
      const x = (px / 2048 - 0.5) * CW, y = (0.5 - py / 640) * CHh;
      dark.add(new THREE.CylinderGeometry(0.016, 0.019, 0.02, 16), TRS(x, y, 0.01, Math.PI / 2, 0, 0));
      metal.add(new THREE.BoxGeometry(0.003, 0.014, 0.004), TRS(x, y + 0.006, 0.021));
    }
    // 下の棚: カーソルを動かす装置 2 つ（握りと小さな球）と、入力用の小さな盤
    const shelf = TRS(0, -CHh / 2 - 0.075, 0.07, 0.95, 0, 0);
    const onShelf = (g, m) => new THREE.Matrix4().multiplyMatrices(shelf, m);
    dark.add(new THREE.BoxGeometry(1.0, 0.17, 0.03), shelf);
    for (const x of [-0.3, 0.3]) {
      dark.add(new THREE.BoxGeometry(0.12, 0.1, 0.035), onShelf(null, TRS(x, 0, 0.03)));
      metal.add(new THREE.SphereGeometry(0.016, 14, 10), onShelf(null, TRS(x + 0.025, 0.01, 0.055)));
      for (let k = 0; k < 3; k++) lamps.add(new THREE.BoxGeometry(0.012, 0.008, 0.004), onShelf(null, TRS(x - 0.035 + k * 0.016, -0.03, 0.05)));
    }
    for (let j = 0; j < 3; j++) for (let k = 0; k < 6; k++) dark.add(new THREE.BoxGeometry(0.017, 0.017, 0.008), onShelf(null, TRS(-0.055 + k * 0.022, -0.028 + j * 0.024, 0.02)));
    add(consoleG, dark.mesh(mats.dark)); add(consoleG, metal.mesh(mats.metal), { cast: false });
    add(consoleG, levers.mesh(mats.metal), { cast: false });
    consoleG.add(lamps.mesh(mats.lamp));
    // 盤を支える腕（左右の壁へ）と、裏の箱
    const sup = new Builder();
    sup.add(new THREE.BoxGeometry(CW - 0.1, CHh - 0.08, 0.16), TRS(0, 0, -0.13));
    sup.add(...strut(new THREE.Vector3(-CW / 2, 0.1, -0.1), new THREE.Vector3(-CW / 2 - 0.3, 0.25, -0.3), 0.022));
    sup.add(...strut(new THREE.Vector3(CW / 2, 0.1, -0.1), new THREE.Vector3(CW / 2 + 0.3, 0.25, -0.3), 0.022));
    add(consoleG, sup.mesh(mats.trim));
  }
  // 中央の台（席の間を後ろへ走る）と、操縦桿
  {
    const dark = new Builder(), metal = new Builder(), grip = new Builder();
    dark.add(new THREE.BoxGeometry(0.24, 0.14, 0.62), TRS(SEAT_DX / 2, -0.66, -0.1, -0.12, 0, 0));
    for (let k = 0; k < 5; k++) metal.add(new THREE.BoxGeometry(0.05, 0.012, 0.03), TRS(SEAT_DX / 2 - 0.07 + (k % 2) * 0.14, -0.585, -0.3 + k * 0.09, -0.12, 0, 0));
    // 船長の右手: 回転用の操縦桿（握りの付いた棒）。左手: 並進用（T 字の握り）
    const stick = (x, kind) => {
      dark.add(new THREE.BoxGeometry(0.075, 0.05, 0.09), TRS(x, -0.43, -0.34));
      metal.add(...strut(new THREE.Vector3(x, -0.43, -0.34), new THREE.Vector3(x, -0.43, 0.02), 0.014, 8));          // 席へ伸びる腕
      metal.add(...strut(new THREE.Vector3(x, -0.43, 0.02), new THREE.Vector3(x + Math.sign(x) * 0.05, -0.6, 0.12), 0.014, 8));
      if (kind === 'rot') {
        metal.add(new THREE.CylinderGeometry(0.01, 0.012, 0.05, 10), TRS(x, -0.385, -0.34, -0.15, 0, 0));
        grip.add(new THREE.CapsuleGeometry(0.019, 0.07, 4, 12), TRS(x, -0.325, -0.348, -0.15, 0, 0));
        grip.add(new THREE.BoxGeometry(0.012, 0.012, 0.012), TRS(x - 0.012, -0.285, -0.365));
      } else {
        metal.add(new THREE.CylinderGeometry(0.009, 0.009, 0.045, 10), TRS(x, -0.385, -0.34));
        grip.add(new THREE.CapsuleGeometry(0.014, 0.06, 4, 10), TRS(x, -0.355, -0.34, 0, 0, Math.PI / 2));
      }
    };
    stick(0.27, 'rot'); stick(-0.27, 'trans');
    stick(SEAT_DX + 0.27, 'rot'); stick(SEAT_DX - 0.27, 'trans');
    add(group, dark.mesh(mats.dark)); add(group, metal.mesh(mats.metal)); add(group, grip.mesh(mats.suitDark));
  }

  // ---- 座席と乗員 ----
  {
    // 自分（船長）の席: 頭は描かない。腕と脚は見下ろすと見える
    add(group, buildSeat(mats, { withHead: false, reach: 0.3 }));
    const pilot = buildSeat(mats, { reach: 0.3 });
    pilot.position.set(SEAT_DX, 0, 0);
    group.add(pilot);
    // 後列（足の側へ一段下がった所）
    for (const x of [0.02, SEAT_DX - 0.02]) {
      const s = buildSeat(mats, { reach: 0.2 });
      s.position.set(x, -0.42, 0.98);
      group.add(s);
    }
    group.traverse(o => { if (o.isMesh && o.material && o.material.isMeshStandardMaterial) { o.castShadow = true; o.receiveShadow = true; } });
    glass.castShadow = false;
  }

  // ---- 光: 機内灯（頂部の白い灯り）と、表示装置の光 ----
  const lampA = new THREE.PointLight(0xfff0dc, 0.3, 6, 2), lampB = new THREE.PointLight(0xfff0dc, 0.3, 6, 2);
  lampA.position.copy(wallPoint(-90 * D, 2.25, 0.35)); lampB.position.copy(wallPoint(90 * D, 2.25, 0.35));
  cabin.add(lampA, lampB);
  // 目の近くの、ごく弱い光（与圧服や画面からの照り返しの代わり。手前を向いた面の形が分かるように）
  const near = new THREE.PointLight(0xe6ecff, 0.09, 4, 2);
  near.position.set(SEAT_DX / 2, 0.2, 0.4);
  group.add(near);
  const screenGlow = new THREE.PointLight(0x9fd0ff, 0.1, 2.5, 2);
  screenGlow.position.set(SEAT_DX / 2, -0.25, -0.28);
  group.add(screenGlow);
  // 窓から入った太陽の光の照り返し（内壁に当たった光が、機内全体をほんのり明るくする）
  const bounce = new THREE.PointLight(0xfff2e0, 0, 7, 2);
  bounce.position.copy(new THREE.Vector3(0, 1.1, -0.2));
  cabin.add(bounce);

  // 窓の外向きの法線（目の座標）。太陽がどの窓から差し込むかの判定に使う
  const windowOut = WINDOWS.map(w => wallNormal(w.az).negate().applyAxisAngle(new THREE.Vector3(1, 0, 0), -BETA));
  let covered = false, sunAuto = null, sunSet = null;
  const _d = new THREE.Vector3(), _qi = new THREE.Quaternion();

  let data = { met: NaN, phase: '', altitude: 0, speed: 0, accelG: 0, earthDistance: 0, moonDistance: 0, pitch: 0, yaw: 0, roll: 0, thrust: 0 };
  let clock = 0, next = 0;
  const DRAW = [drawFlight, drawMission, drawSystems];
  const redraw = (s, time) => { DRAW[s](screens[s].ctx, data, time); screens[s].tex.needsUpdate = true; };
  for (let s = 0; s < 3; s++) redraw(s, 0);

  return {
    group,
    /** true で、窓の外が LAS のフェアリングに覆われた状態にする（打ち上げから LAS 投棄まで） */
    setCovered(c) { covered = !!c; cover.visible = covered; glass.visible = !covered; },
    /** 計器に出す値を渡す（毎フレーム呼んでよい。画面の描き直しは update が 1 秒に数回だけ行う） */
    setTelemetry(d) { data = { ...data, ...d }; },
    /**
     * 太陽の向き（機内の group の親と同じ座標での単位ベクトル）と強さ（0〜1）を渡す。窓から差し込む光の
     * 照り返しの計算に使う。呼ばなければ、同じシーンの中の、影を落とす DirectionalLight から自動で読む
     */
    setSunlight(dir, intensity) { sunSet = { dir: dir.clone(), intensity }; },
    /** 毎フレーム呼ぶ（画面の描き直し・灯りのゆらぎ・差し込む光の照り返し） */
    update(dt, time) {
      clock += dt;
      if (clock >= 0.07) { clock = 0; redraw(next, time); next = (next + 1) % 3; }
      // 太陽の向きを、機内の座標に直す
      let inten = 0;
      if (sunSet) { _d.copy(sunSet.dir); inten = sunSet.intensity; }
      else {
        if (sunAuto === null) {
          sunAuto = false;
          let root = group; while (root.parent) root = root.parent;
          root.traverse(o => { if (o.isDirectionalLight && o.shadow && o.castShadow && !sunAuto) sunAuto = o; });
        }
        if (sunAuto) { _d.subVectors(sunAuto.position, sunAuto.target.position).normalize(); inten = sunAuto.intensity / 3; }
      }
      let through = 0;
      if (inten > 0 && !covered) {
        group.getWorldQuaternion(_qi).invert();
        _d.applyQuaternion(_qi);
        for (const n of windowOut) through += Math.max(0, n.dot(_d) - 0.25);
      }
      bounce.intensity = 0.9 * Math.min(1.2, through) * inten;
      const flick = 1 + 0.015 * Math.sin(time * 37.0);
      lampA.intensity = lampB.intensity = (covered ? 0.5 : 0.3) * flick;
      screenGlow.intensity = 0.1 + 0.01 * Math.sin(time * 2.3);
    },
  };
}
