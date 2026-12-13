// アルテミス II の機体（SLS Block 1 ＋ Orion）・発射台・コックピットの 3D モデル。
//
// どれも Three.js の形状から手で組んである（外部のモデル・画像は使わない。模様は canvas に描く）。
// 近景のシーン（js/render/engine.js の localScene、単位はメートル）に置く前提で、寸法は実物に合わせてある。
// ロゴや文字は入れていない。
//
// 機体の座標: +Y が機首、原点はコア段の底（エンジン取り付け面）の中心。SRB は ±X、発射台の塔は −Z の側。

import * as THREE from '../../vendor/three/three.module.min.js';
import {
  LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG, NOISE_GLSL,
} from '../render/engine.js';
import { Plume, createGlowTexture } from './plumes.js';

// ---------------------------------------------------------------------------
// 寸法 [m]
// ---------------------------------------------------------------------------
const HEIGHT = 98.3;              // 全高
const CORE_R = 4.2;               // コア段の半径（直径 8.4 m）
const CORE_TOP = 64.6;            // コア段の長さ
const LVSA_TOP = 73.0;            // LVSA（8.4 m → 5.1 m の円錐）の上端
const ICPS_R = 2.55;              // ICPS の半径（直径 5.1 m）
const ICPS_TOP = 76.6;
const OSA_TOP = 78.1;             // Orion ステージアダプター
const SA_TOP = 79.0;              // 宇宙船アダプター（ICPS 側に残る）
const ESM_R = 2.05;               // ESM の半径（直径 4.1 m）
const ESM_BOTTOM = 79.2;
const ESM_TOP = 81.9;
const CM_BASE = 83.1;             // クルーモジュールの底
const CM_R = 2.51;                // クルーモジュールの底の半径（直径 5.02 m）
const SRB_R = 1.855;              // SRB の半径（直径 3.71 m）
const SRB_X = 6.35;               // SRB の軸の位置
const FAIRING_R = 2.53;

// ---------------------------------------------------------------------------
// 小道具
// ---------------------------------------------------------------------------
/** 種から決まる乱数（絵が毎回同じになるように） */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(w, h, draw, { srgb = true, repeat = true } = {}) {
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
function mottle(ctx, w, h, rand, count, color, alphaMax, sizeMin, sizeMax) {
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
class Builder {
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
function TRS(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(_t.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));
}
/** 2 点 a → b を結ぶ、半径 r の棒 */
function strut(a, b, r, radial = 8) {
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
function revolve(profile, { seg = 48, smooth = false, tile = 4, vMap = null, arc = null, flip = false } = {}) {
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
function domeProfile(R, yCenter, h, from, to, n = 12) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = (from + (to - from) * i / n) * Math.PI / 180;
    out.push([Math.max(0, R * Math.cos(a)), yCenter + h * Math.sin(a)]);
  }
  return out;
}
/** オジーブ（接線オジーブ）の断面: (r0, y0) から (r1, y1) へ、根元で円筒になめらかにつながる */
function ogiveProfile(r0, y0, r1, y1, n = 18) {
  const R = r0 - r1, L = y1 - y0, rho = (R * R + L * L) / (2 * R);
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([r1 + Math.sqrt(Math.max(0, rho * rho - (L * t) * (L * t))) + R - rho, y0 + L * t]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 模様（canvas に描く）と材質
// ---------------------------------------------------------------------------
let _mats = null;
function materials() {
  if (_mats) return _mats;

  // 周囲の映り込み用の、ごく簡単な環境（上は暗い宇宙、水平に淡い明るみ、下は地球の青い照り返し）。
  // 金属の質感（銀色のタイル・金色の断熱材）は、映り込むものが無いと真っ黒になる
  const env = canvasTexture(256, 128, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#05070c');
    g.addColorStop(0.38, '#1a2230');
    g.addColorStop(0.5, '#8a97ab');
    g.addColorStop(0.62, '#3d5f8f');
    g.addColorStop(1, '#16335c');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const sun = ctx.createRadialGradient(w * 0.7, h * 0.3, 0, w * 0.7, h * 0.3, 22);
    sun.addColorStop(0, 'rgba(255,250,235,1)'); sun.addColorStop(1, 'rgba(255,250,235,0)');
    ctx.fillStyle = sun; ctx.fillRect(0, 0, w, h);
  }, { repeat: false });
  env.mapping = THREE.EquirectangularReflectionMapping;

  // コア段の断熱材（オレンジ色の吹き付けフォーム）: むら、吹き付けの横縞、細かい粒
  const foam = canvasTexture(512, 512, (ctx, w, h) => {
    const r = rng(11);
    ctx.fillStyle = '#c56f29'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 500, q => [215 + q() * 30, 125 + q() * 35, 45 + q() * 25], 0.16, 10, 60);
    mottle(ctx, w, h, r, 400, q => [120 + q() * 30, 60 + q() * 20, 18], 0.13, 8, 50);
    for (let y = 0; y < h; y += 14 + r() * 12) {
      ctx.fillStyle = `rgba(80,38,8,${(0.05 + r() * 0.08).toFixed(3)})`;
      ctx.fillRect(0, y, w, 1 + r() * 1.5);
    }
    for (let i = 0; i < 9000; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(255,190,110,0.10)' : 'rgba(70,30,5,0.10)';
      ctx.fillRect(r() * w, r() * h, 1.2, 1.2);
    }
  });

  // 白い外板: かすかなパネルの継ぎ目と汚れ
  const white = canvasTexture(512, 512, (ctx, w, h) => {
    const r = rng(23);
    ctx.fillStyle = '#e9e9e5'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 260, q => [200 + q() * 30, 200 + q() * 30, 195 + q() * 30], 0.12, 12, 70);
    ctx.strokeStyle = 'rgba(60,60,60,0.22)'; ctx.lineWidth = 1;
    for (let k = 0; k <= 4; k++) {
      ctx.beginPath(); ctx.moveTo(k * w / 4 + 0.5, 0); ctx.lineTo(k * w / 4 + 0.5, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k * h / 4 + 0.5); ctx.lineTo(w, k * h / 4 + 0.5); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(70,70,70,0.25)';
    for (let x = 0; x < w; x += 16) for (const y of [4, h / 4 + 4, h / 2 + 4, 3 * h / 4 + 4]) ctx.fillRect(x + 7, y, 1.5, 1.5);
  });

  // SRB: 全長ぶんを 1 枚に描く（下が後部スカート、上がノーズ）。セグメントの継ぎ目と、黒い帯・市松の目印
  const srb = canvasTexture(256, 1024, (ctx, w, h) => {
    const r = rng(37);
    ctx.fillStyle = '#ecebe6'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 200, q => [205 + q() * 25, 203 + q() * 25, 195 + q() * 25], 0.14, 10, 60);
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = `rgba(120,115,105,${(0.03 + r() * 0.05).toFixed(3)})`;
      ctx.fillRect(r() * w, 0, 1 + r() * 2, h);
    }
    const yOf = v => h * (1 - v);                        // v = 0 が下端
    ctx.fillStyle = 'rgba(70,72,76,0.8)';
    for (const v of [0.085, 0.165, 0.25, 0.41, 0.57, 0.73, 0.89]) ctx.fillRect(0, yOf(v) - 1.5, w, 3);
    ctx.fillStyle = '#1b1c1e';
    ctx.fillRect(0, yOf(0.915), w, 10);                    // 前部スカートの黒い帯
    const cell = w / 16;                                   // 市松の目印（写真測量用）
    for (const v0 of [0.47, 0.105]) for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      if ((a + b) % 2 === 0) {
        ctx.fillRect(w * 0.25 + a * cell, yOf(v0) + b * cell, cell, cell);
        ctx.fillRect(w * 0.75 + a * cell, yOf(v0) + b * cell, cell, cell);
      }
    }
    ctx.fillRect(w * 0.5 - cell * 0.5, yOf(0.80), cell, cell * 3);
  }, { repeat: false });
  srb.wrapS = THREE.RepeatWrapping;

  // クルーモジュール: 銀色の反射テープを貼った耐熱タイル
  const tile = canvasTexture(512, 512, (ctx, w, h) => {
    const r = rng(41);
    ctx.fillStyle = '#b4b8be'; ctx.fillRect(0, 0, w, h);
    const c = 32;
    for (let y = 0; y < h; y += c) for (let x = 0; x < w; x += c) {
      const l = 178 + r() * 22;
      ctx.fillStyle = `rgb(${l | 0},${(l + 3) | 0},${(l + 8) | 0})`;
      ctx.fillRect(x + 1, y + 1, c - 2, c - 2);
    }
    ctx.strokeStyle = 'rgba(40,42,48,0.4)'; ctx.lineWidth = 1.2;
    for (let k = 0; k <= w / c; k++) {
      ctx.beginPath(); ctx.moveTo(k * c, 0); ctx.lineTo(k * c, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k * c); ctx.lineTo(w, k * c); ctx.stroke();
    }
  });

  // 金色の多層断熱材（MLI）: しわの寄った箔
  const mli = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(53);
    ctx.fillStyle = '#a9812f'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) {
      const x = r() * w, y = r() * h, s = 8 + r() * 26, l = r();
      ctx.fillStyle = l < 0.5 ? `rgba(240,200,110,${(0.10 + r() * 0.22).toFixed(3)})` : `rgba(70,45,10,${(0.10 + r() * 0.22).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(x + (r() - 0.5) * s, y + (r() - 0.5) * s);
      ctx.lineTo(x + (r() - 0.5) * s, y + (r() - 0.5) * s);
      ctx.lineTo(x + (r() - 0.5) * s, y + (r() - 0.5) * s);
      ctx.closePath(); ctx.fill();
    }
  });

  // 太陽電池パドル: 左半分が表（セル）、右半分が裏
  const solar = canvasTexture(512, 256, (ctx, w, h) => {
    const r = rng(67), hw = w / 2;
    ctx.fillStyle = '#b58f3c'; ctx.fillRect(0, 0, hw, h);              // 金色の縁
    const g = ctx.createLinearGradient(0, 0, hw, h);
    g.addColorStop(0, '#0b1740'); g.addColorStop(1, '#122a63');
    ctx.fillStyle = g; ctx.fillRect(8, 8, hw - 16, h - 16);
    const nx = 10, ny = 8, cw = (hw - 16) / nx, ch = (h - 16) / ny;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      ctx.fillStyle = `rgba(${40 + r() * 30 | 0},${70 + r() * 40 | 0},${150 + r() * 50 | 0},${(0.08 + r() * 0.12).toFixed(3)})`;
      ctx.fillRect(8 + i * cw + 1, 8 + j * ch + 1, cw - 2, ch - 2);
    }
    ctx.strokeStyle = 'rgba(150,165,205,0.55)'; ctx.lineWidth = 1;
    for (let i = 0; i <= nx; i++) { ctx.beginPath(); ctx.moveTo(8 + i * cw, 8); ctx.lineTo(8 + i * cw, h - 8); ctx.stroke(); }
    for (let j = 0; j <= ny; j++) { ctx.beginPath(); ctx.moveTo(8, 8 + j * ch); ctx.lineTo(hw - 8, 8 + j * ch); ctx.stroke(); }
    // 裏: 濃い灰色の基板に、金色の配線
    ctx.fillStyle = '#26282c'; ctx.fillRect(hw, 0, hw, h);
    ctx.strokeStyle = '#8f7433'; ctx.lineWidth = 2;
    ctx.strokeRect(hw + 6, 6, hw - 12, h - 12);
    ctx.lineWidth = 1;
    for (let j = 1; j < 6; j++) { ctx.beginPath(); ctx.moveTo(hw + 6, j * h / 6); ctx.lineTo(w - 6, j * h / 6); ctx.stroke(); }
    ctx.fillStyle = '#3a3d42';
    for (let i = 0; i < 4; i++) ctx.fillRect(hw + 30 + i * 55, h / 2 - 5, 26, 10);
  }, { repeat: false });

  // コンクリート
  const concrete = canvasTexture(512, 512, (ctx, w, h) => {
    const r = rng(79);
    ctx.fillStyle = '#8f8e88'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 500, q => { const l = 90 + q() * 90; return [l, l, l - 6]; }, 0.14, 8, 60);
    ctx.strokeStyle = 'rgba(40,40,40,0.35)'; ctx.lineWidth = 1.5;
    for (let k = 0; k <= 4; k++) {
      ctx.beginPath(); ctx.moveTo(k * w / 4, 0); ctx.lineTo(k * w / 4, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k * h / 4); ctx.lineTo(w, k * h / 4); ctx.stroke();
    }
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `rgba(30,28,25,${(0.04 + r() * 0.08).toFixed(3)})`;
      ctx.fillRect(r() * w, r() * h, 2 + r() * 5, 30 + r() * 120);
    }
  });

  const std = o => new THREE.MeshStandardMaterial({ envMap: env, envMapIntensity: 0.3, ...o });
  _mats = {
    env,
    foam: std({ map: foam, roughness: 0.95, metalness: 0, envMapIntensity: 0.12 }),
    foamDark: std({ map: foam, color: 0x8a8078, roughness: 0.95, envMapIntensity: 0.1 }),
    tan: std({ map: foam, color: 0xf2e2b8, roughness: 0.9, envMapIntensity: 0.15 }),
    white: std({ map: white, roughness: 0.5, metalness: 0.02, envMapIntensity: 0.3 }),
    whiteDouble: std({ map: white, roughness: 0.5, metalness: 0.02, side: THREE.DoubleSide }),
    srb: std({ map: srb, roughness: 0.55, metalness: 0.02 }),
    steel: std({ color: 0x8a8e94, roughness: 0.45, metalness: 0.7, envMapIntensity: 0.8 }),
    darkSteel: std({ color: 0x3c3f44, roughness: 0.6, metalness: 0.5, envMapIntensity: 0.5 }),
    nozzle: std({ color: 0x34373c, roughness: 0.4, metalness: 0.85, envMapIntensity: 0.9, side: THREE.DoubleSide }),
    base: std({ color: 0xb9b8b0, roughness: 0.85 }),
    black: std({ color: 0x0c0d0f, roughness: 0.9, envMapIntensity: 0.05, side: THREE.DoubleSide }),
    tile: std({ map: tile, roughness: 0.34, metalness: 0.6, envMapIntensity: 1.5 }),
    heatShield: std({ color: 0x5a4c40, roughness: 0.92, envMapIntensity: 0.1 }),
    glass: std({ color: 0x05070a, roughness: 0.06, metalness: 0.95, envMapIntensity: 1.3 }),
    gold: std({ map: mli, bumpMap: mli, bumpScale: 0.6, roughness: 0.36, metalness: 0.9, envMapIntensity: 1.0, side: THREE.DoubleSide }),
    radiator: std({ map: white, roughness: 0.3, metalness: 0.15, envMapIntensity: 0.5 }),
    solar: std({ map: solar, roughness: 0.28, metalness: 0.45, envMapIntensity: 0.9 }),
    concrete: std({ map: concrete, roughness: 0.95, envMapIntensity: 0.05 }),
    towerSteel: std({ color: 0x8c9096, roughness: 0.7, metalness: 0.3, envMapIntensity: 0.25 }),
    deck: std({ map: white, color: 0x858a92, roughness: 0.85, envMapIntensity: 0.08 }),
  };
  return _mats;
}

// ---------------------------------------------------------------------------
// 機体の部品
// ---------------------------------------------------------------------------
/**
 * 部品の入れ物。切り離して回す時に、部品の中心（pivot）のまわりで回るよう、外側のグループを中心に置き、
 * 内側のグループを逆向きにずらしてある。形状は内側（inner）に、機体の座標のまま足す。
 */
function makePart(name, pivot) {
  const g = new THREE.Group();
  g.name = name;
  g.position.copy(pivot);
  const inner = new THREE.Group();
  inner.position.copy(pivot).negate();
  g.add(inner);
  g.userData.rest = pivot.clone();
  g.userData.inner = inner;
  return g;
}

/** SRB 1 本ぶんの形状（軸は x = 0、機体の外側が +X）。左右で共有する */
function srbGeometries() {
  const body = new Builder()
    .add(revolve([[2.65, -2.5], [2.42, -0.4], [SRB_R, 1.0]], { vMap: [-2.5, 49.5] }))
    .add(revolve([[SRB_R, 1.0], [SRB_R, 44.6]], { vMap: [-2.5, 49.5] }))
    .add(revolve([[SRB_R, 44.6], [0.98, 48.2]], { vMap: [-2.5, 49.5] }))
    .add(revolve(domeProfile(0.98, 48.2, 1.3, 0, 90, 8), { vMap: [-2.5, 49.5], smooth: true }))
    // 配線のトンネル（外側の面を縦に走る）
    .add(new THREE.BoxGeometry(0.3, 40, 0.45), TRS(SRB_R + 0.1, 22.5, 0));
  const rings = new Builder();
  for (const y of [2.3, 5.6, 9.6, 18.0, 26.4, 34.8, 43.2]) {
    rings.add(new THREE.CylinderGeometry(SRB_R + 0.07, SRB_R + 0.07, 0.32, 48, 1, false), TRS(0, y, 0));
  }
  // 分離モーターの覆い（ノーズと後部スカート）
  for (const a of [-0.5, -0.17, 0.17, 0.5]) {
    rings.add(new THREE.BoxGeometry(0.28, 0.9, 0.3), TRS(-1.5 * Math.cos(a), 46.3, 1.5 * Math.sin(a), 0, a, -0.25));
    rings.add(new THREE.BoxGeometry(0.3, 0.8, 0.3), TRS(-2.5 * Math.cos(a), -1.3, 2.5 * Math.sin(a), 0, a, 0.1));
  }
  const nozzle = new Builder()
    .add(revolve([[1.88, -4.5], [1.72, -3.9], [1.45, -3.2], [1.15, -2.55], [0.95, -2.1]], { smooth: true, seg: 40 }))
    .add(revolve([[0, -2.5], [2.65, -2.5]]));
  return { body: body.build(), rings: rings.build(), nozzle: nozzle.build() };
}

function buildSrb(M, geo, sign) {
  const part = makePart(sign > 0 ? 'srbR' : 'srbL', new THREE.Vector3(sign * SRB_X, 22, 0));
  const inner = part.userData.inner;
  // inner の原点を SRB の軸に置き直す（左側は 180° 回して、トンネルが外を向くようにする）
  inner.position.set(0, -22, 0);
  if (sign < 0) inner.rotation.y = Math.PI;
  inner.add(new THREE.Mesh(geo.body, M.srb), new THREE.Mesh(geo.rings, M.steel), new THREE.Mesh(geo.nozzle, M.nozzle));
  const plume = new Plume('srb', [new THREE.Vector3(0, -4.5, 0)]);
  inner.add(plume.group);
  return { part, plume };
}

function buildCore(M) {
  const part = makePart('core', new THREE.Vector3(0, 32, 0));
  const inner = part.userData.inner;
  const foam = new Builder()
    .add(revolve([[3.95, 0], [CORE_R, 1.6]], { tile: 6.6, seg: 64 }))
    .add(revolve([[CORE_R, 1.6], [CORE_R, CORE_TOP]], { tile: 6.6, seg: 64 }))
    .add(revolve([[CORE_R, CORE_TOP], [ICPS_R + 0.02, LVSA_TOP]], { tile: 6.6, seg: 64 }))
    // 配線のトンネル
    .add(new THREE.BoxGeometry(0.55, 57, 0.3), TRS(0, 33, CORE_R + 0.1));
  // インタータンクの縦リブ
  for (let k = 0; k < 72; k++) {
    const a = k / 72 * Math.PI * 2;
    foam.add(new THREE.BoxGeometry(0.11, 6.8, 0.14), TRS(Math.cos(a) * (CORE_R + 0.04), 47.1, Math.sin(a) * (CORE_R + 0.04), 0, -a + Math.PI / 2, 0));
  }
  // 液体酸素の配管 2 本（インタータンクからエンジン部へ）と、その覆い
  for (const sx of [-1, 1]) {
    const x = sx * 1.55, z = -Math.sqrt((CORE_R + 0.22) ** 2 - x * x);
    foam.add(new THREE.CylinderGeometry(0.23, 0.23, 41, 12), TRS(x, 24.5, z));
    foam.add(new THREE.BoxGeometry(0.6, 2.4, 0.5), TRS(x, 45.5, z + 0.1));
    foam.add(new THREE.BoxGeometry(0.6, 2.4, 0.5), TRS(x, 3.6, z + 0.1));
  }
  inner.add(foam.mesh(M.foam));

  // LVSA の内側と、コア段の上の鏡板（ICPS が離れた後に見える）
  const dark = new Builder()
    .add(revolve([[CORE_R - 0.05, CORE_TOP], [ICPS_R - 0.03, LVSA_TOP]], { flip: true, seg: 48 }))
    .add(revolve(domeProfile(CORE_R - 0.06, CORE_TOP - 0.3, 1.6, 0, 90, 8), { smooth: true, seg: 48 }));
  inner.add(dark.mesh(M.foamDark));

  const metal = new Builder().add(revolve([[0, 0], [3.95, 0]], { seg: 48 }));
  // SRB の取り付け（後部の支柱と、インタータンクの前部の梁）
  for (const sx of [-1, 1]) {
    for (const dz of [-0.9, 0.9]) {
      metal.add(...strut(new THREE.Vector3(sx * 4.0, 2.4, dz * 1.6), new THREE.Vector3(sx * (SRB_X - 1.7), 2.9, dz), 0.14));
    }
    metal.add(new THREE.BoxGeometry(0.9, 0.8, 1.0), TRS(sx * (CORE_R + 0.42), 46.6, 0));
  }
  inner.add(metal.mesh(M.base));

  // RS-25 のノズル 4 基（正方形に並ぶ）
  const nozzles = new Builder();
  const exits = [];
  const bell = () => revolve([[1.2, -3.0], [1.14, -2.3], [0.96, -1.4], [0.68, -0.6], [0.36, 0.05], [0.3, 0.3]], { smooth: true, seg: 32 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    nozzles.add(bell(), TRS(sx * 1.85, 0, sz * 1.85));
    nozzles.add(new THREE.CylinderGeometry(0.5, 0.42, 0.5, 16), TRS(sx * 1.85, 0.3, sz * 1.85));
    exits.push(new THREE.Vector3(sx * 1.85, -3.0, sz * 1.85));
  }
  inner.add(nozzles.mesh(M.nozzle));
  const plume = new Plume('rs25', exits);
  inner.add(plume.group);
  return { part, plume };
}

function buildIcps(M) {
  const part = makePart('icps', new THREE.Vector3(0, 70.5, 0));
  const inner = part.userData.inner;
  const white = new Builder()
    .add(revolve([[ICPS_R, LVSA_TOP], [ICPS_R, ICPS_TOP]], { tile: 4 }))
    .add(revolve([[ICPS_R, ICPS_TOP], [2.7, OSA_TOP]], { tile: 4 }))
    .add(revolve([[2.7, OSA_TOP], [FAIRING_R, SA_TOP]], { tile: 4 }));
  inner.add(white.mesh(M.white));
  // 継ぎ目の帯
  const bands = new Builder();
  for (const [y, r] of [[ICPS_TOP, ICPS_R + 0.03], [OSA_TOP, 2.73], [LVSA_TOP + 0.1, ICPS_R + 0.03]]) {
    bands.add(new THREE.CylinderGeometry(r, r, 0.16, 48, 1, true), TRS(0, y, 0));
  }
  // タンクの間の支柱（V 字に組む）、推力構造、ヘリウムの球形タンク
  for (let k = 0; k < 12; k++) {
    const a0 = k / 12 * Math.PI * 2, a1 = a0 + (k % 2 ? 1 : -1) * 0.26;
    bands.add(...strut(new THREE.Vector3(Math.cos(a0) * 2.3, 72.3, Math.sin(a0) * 2.3), new THREE.Vector3(Math.cos(a1) * 1.55, 69.9, Math.sin(a1) * 1.55), 0.06, 6));
  }
  bands.add(revolve([[0.32, 66.55], [1.05, 67.95]], { seg: 24 }));
  for (let k = 0; k < 4; k++) {
    const a = k / 4 * Math.PI * 2 + 0.6;
    bands.add(new THREE.SphereGeometry(0.34, 16, 12), TRS(Math.cos(a) * 1.9, 70.9, Math.sin(a) * 1.9));
  }
  inner.add(bands.mesh(M.steel));
  // 液体水素タンクの下の鏡板と、液体酸素タンク（淡い色の断熱材）
  const tanks = new Builder()
    .add(revolve(domeProfile(ICPS_R - 0.02, LVSA_TOP, 1.3, -90, 0, 10), { smooth: true, tile: 4 }))
    .add(revolve(domeProfile(1.75, 69.0, 1.3, -90, 90, 20), { smooth: true, tile: 4 }));
  inner.add(tanks.mesh(M.tan));
  // 宇宙船アダプターの内側
  inner.add(new THREE.Mesh(revolve([[2.66, OSA_TOP], [FAIRING_R - 0.04, SA_TOP]], { flip: true }), M.black));
  // RL10 のノズル（炭素複合材の長い延長ノズル）
  const nozzle = revolve([[1.07, 62.9], [1.02, 63.6], [0.86, 64.5], [0.6, 65.4], [0.34, 66.2], [0.22, 66.6]], { smooth: true, seg: 36 });
  inner.add(new THREE.Mesh(nozzle, M.nozzle));
  const plume = new Plume('rl10', [new THREE.Vector3(0, 62.9, 0)]);
  inner.add(plume.group);
  return { part, plume };
}

function buildFairing(M, k) {
  const a0 = k * Math.PI * 2 / 3 + 0.03 + Math.PI / 6, a1 = (k + 1) * Math.PI * 2 / 3 - 0.03 + Math.PI / 6, am = (a0 + a1) / 2;
  const part = makePart(`fairing${k}`, new THREE.Vector3(Math.cos(am) * FAIRING_R, 81, Math.sin(am) * FAIRING_R));
  const geo = revolve([[FAIRING_R, SA_TOP], [FAIRING_R, CM_BASE]], { arc: [a0, a1], seg: 20, tile: 4 });
  part.userData.inner.add(new THREE.Mesh(geo, M.whiteDouble));
  part.userData.angle = am;
  return part;
}

function buildLas(M) {
  const part = makePart('las', new THREE.Vector3(0, 89, 0));
  const inner = part.userData.inner;
  const white = new Builder()
    .add(revolve([[FAIRING_R, CM_BASE], [FAIRING_R, 83.5]], { tile: 4 }))
    .add(revolve(ogiveProfile(FAIRING_R, 83.5, 0.62, 90.2, 22), { smooth: true, tile: 4 }))
    .add(revolve([[0.62, 90.2], [0.46, 90.9]], { tile: 2 }))
    .add(revolve([[0.46, 90.9], [0.46, 96.3]], { tile: 2 }))
    .add(revolve(ogiveProfile(0.46, 96.3, 0.02, HEIGHT, 10), { smooth: true, tile: 2 }));
  inner.add(white.mesh(M.whiteDouble));
  const grey = new Builder();
  for (const y of [91.3, 93.9, 95.0, 96.3]) grey.add(new THREE.CylinderGeometry(0.5, 0.5, 0.18, 24, 1, true), TRS(0, y, 0));
  // 緊急脱出モーターのノズル 4 つ（斜め下向き）
  const jets = [];
  for (let k = 0; k < 4; k++) {
    const a = k / 4 * Math.PI * 2 + Math.PI / 4;
    grey.add(new THREE.CylinderGeometry(0.1, 0.22, 0.6, 12, 1, true),
      new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * 0.6, 93.5, Math.sin(a) * 0.6),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -a, -0.45, 'YXZ')), new THREE.Vector3(1, 1, 1)));
    jets.push(new THREE.Vector3(Math.cos(a) * 0.62, 94.9, Math.sin(a) * 0.62));
  }
  inner.add(grey.mesh(M.darkSteel));
  // 投棄モーター（塔の上部から斜めに噴く。ここでは軸に沿って下向きに描く）
  const plume = new Plume('jettison', jets);
  inner.add(plume.group);
  return { part, plume };
}

/** 太陽電池パドル 4 枚。deploy 0（畳んだ状態）〜 1（展開） */
function buildArrays(M) {
  const group = new THREE.Group();
  const wings = [];
  const panelGeo = (() => {
    // 表（+Y の面。模様の左半分）と裏（−Y の面。右半分）を 1 つの形状に入れる
    const L = 2.05, W = 1.0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0.012, -W, L, 0.012, -W, L, 0.012, W, 0, 0.012, W,
      0, -0.012, -W, L, -0.012, -W, L, -0.012, W, 0, -0.012, W], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0.5, 0, 0.5, 1, 0, 1, 0.5, 0, 1, 0, 1, 1, 0.5, 1], 2));
    g.setIndex([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7]);
    return g;
  })();
  const yokeGeo = (() => {
    const b = new Builder();
    b.add(...strut(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.9, 0, -0.75), 0.035, 6));
    b.add(...strut(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.9, 0, 0.75), 0.035, 6));
    b.add(...strut(new THREE.Vector3(0.9, 0, -0.95), new THREE.Vector3(0.9, 0, 0.95), 0.03, 6));
    b.add(new THREE.CylinderGeometry(0.11, 0.11, 0.3, 12), TRS(0, 0, 0, 0, 0, Math.PI / 2));
    return b.build();
  })();
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + k * Math.PI / 2;
    const root = new THREE.Group();
    root.position.set(Math.cos(a) * (ESM_R + 0.06), 79.95, Math.sin(a) * (ESM_R + 0.06));
    root.rotation.y = -a;                               // ローカルの +X が外向き
    const hinge = new THREE.Group();                    // 根元の蝶番（畳むと機首の向きへ立つ）
    const roll = new THREE.Group();                     // パドルの長軸まわりの回転（太陽を向く）
    root.add(hinge); hinge.add(roll);
    roll.add(new THREE.Mesh(yokeGeo, M.steel));
    const panels = [];
    let parent = roll, x = 0.9;
    for (let i = 0; i < 3; i++) {
      const fold = new THREE.Group();
      fold.position.x = x;
      fold.add(new THREE.Mesh(panelGeo, M.solar));
      parent.add(fold);
      panels.push(fold);
      parent = fold; x = 2.1;
    }
    group.add(root);
    wings.push({ hinge, roll, panels });
  }
  const smooth = (e0, e1, v) => { const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  function setDeploy(d) {
    const up = (1 - smooth(0, 0.5, d)) * Math.PI / 2, f = (1 - smooth(0.4, 1, d)) * Math.PI;
    for (const w of wings) {
      w.hinge.rotation.z = up;
      w.panels[1].rotation.z = -f * 0.985;
      w.panels[2].rotation.z = f * 0.985;
    }
  }
  function setRoll(angle) { for (const w of wings) w.roll.rotation.x = angle; }
  setDeploy(0);
  return { group, setDeploy, setRoll };
}

function buildEsm(M) {
  const part = makePart('esm', new THREE.Vector3(0, 80.8, 0));
  const inner = part.userData.inner;
  // 放熱板で覆われた胴と、クルーモジュールアダプター
  const body = new Builder()
    .add(revolve([[ESM_R, ESM_BOTTOM + 0.45], [ESM_R, ESM_TOP - 0.3]], { tile: 2.15 }))
    .add(revolve([[ESM_R + 0.02, ESM_TOP], [2.42, 82.75], [2.47, CM_BASE - 0.05]], { tile: 2.6 }));
  inner.add(body.mesh(M.radiator));
  // 金色の断熱材: 胴の上下の帯、底面、エンジンまわり
  const gold = new Builder()
    .add(revolve([[ESM_R + 0.025, ESM_BOTTOM], [ESM_R + 0.025, ESM_BOTTOM + 0.45]], { tile: 1.2 }))
    .add(revolve([[ESM_R + 0.025, ESM_TOP - 0.3], [ESM_R + 0.025, ESM_TOP]], { tile: 1.2 }))
    .add(revolve([[0.25, ESM_BOTTOM - 0.25], [1.2, ESM_BOTTOM - 0.05], [ESM_R + 0.025, ESM_BOTTOM]], { tile: 1.2 }));
  inner.add(gold.mesh(M.gold));
  const metal = new Builder();
  // 姿勢制御スラスターの台（4 か所）と小さなノズル
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
    metal.add(new THREE.BoxGeometry(0.32, 0.6, 0.5), TRS(c * (ESM_R + 0.14), 80.9, s * (ESM_R + 0.14), 0, -a, 0));
    for (const dy of [-0.2, 0.2]) {
      metal.add(new THREE.CylinderGeometry(0.05, 0.09, 0.18, 10), TRS(c * (ESM_R + 0.36), 80.9 + dy, s * (ESM_R + 0.36), 0, -a, Math.PI / 2));
    }
    for (const dt of [-1, 1]) {
      metal.add(new THREE.CylinderGeometry(0.05, 0.09, 0.18, 10),
        TRS(c * (ESM_R + 0.14) - s * dt * 0.32, 80.9, s * (ESM_R + 0.14) + c * dt * 0.32, Math.PI / 2, -a, 0));
    }
  }
  // 配管の覆い（縦に走る）
  for (const a of [0.5, 2.1, 3.7, 5.3]) {
    metal.add(new THREE.BoxGeometry(0.1, 2.0, 0.22), TRS(Math.cos(a) * (ESM_R + 0.04), 80.55, Math.sin(a) * (ESM_R + 0.04), 0, -a, 0));
  }
  inner.add(metal.mesh(M.steel));
  // クルーモジュールアダプターの通信アンテナ（平らな黒い板）4 枚
  const dark = new Builder();
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4;
    dark.add(new THREE.BoxGeometry(0.05, 0.55, 0.7), TRS(Math.cos(a) * 2.3, 82.42, Math.sin(a) * 2.3, 0, -a, 0.42));
  }
  inner.add(dark.mesh(M.darkSteel));
  // 主エンジン（AJ10）と、補助エンジン 8 基
  const nozzles = new Builder()
    .add(revolve([[0.75, 77.9], [0.7, 78.25], [0.55, 78.7], [0.36, 79.05], [0.22, 79.25]], { smooth: true, seg: 32 }));
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2 + Math.PI / 8;
    nozzles.add(new THREE.CylinderGeometry(0.06, 0.14, 0.4, 12, 1, true), TRS(Math.cos(a) * 1.5, ESM_BOTTOM - 0.22, Math.sin(a) * 1.5));
  }
  inner.add(nozzles.mesh(M.nozzle));
  const arrays = buildArrays(M);
  inner.add(arrays.group);
  const plume = new Plume('aj10', [new THREE.Vector3(0, 77.9, 0)]);
  inner.add(plume.group);
  return { part, plume, arrays };
}

/** 角の丸い台形（窓の形）。幅は下 wBottom・上 wTop、高さ h、角の半径 r。中心が原点 */
function windowShape(wBottom, wTop, h, r) {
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

function buildCm(M) {
  const part = makePart('cm', new THREE.Vector3(0, 84.4, 0));
  const inner = part.userData.inner;
  const top = 85.75, rTop = 0.98;
  const shell = new Builder()
    .add(revolve([[CM_R, CM_BASE + 0.05], [rTop, top]], { tile: 1.3, seg: 64 }))
    .add(revolve([[rTop, top], [0.8, 86.2]], { tile: 1.3, seg: 48 }))
    .add(revolve([[0.8, 86.2], [0.64, 86.3]], { tile: 1.3, seg: 48 }));
  inner.add(shell.mesh(M.tile));
  const dark = new Builder()
    .add(revolve([[0.64, 86.3], [0, 86.3]], { seg: 32 }))                          // ドッキング口のふた
    .add(new THREE.CylinderGeometry(0.5, 0.5, 0.12, 32, 1, false), TRS(0, 86.34, 0));
  inner.add(dark.mesh(M.darkSteel));
  // 耐熱シールド（底のゆるい球面）
  const hs = [];
  for (let i = 0; i <= 10; i++) { const t = i / 10 * Math.PI / 2; hs.push([(CM_R - 0.14) * Math.sin(t), CM_BASE - 0.14 - 0.42 * Math.cos(t)]); }
  const shield = new Builder()
    .add(revolve(hs, { smooth: true, seg: 64 }))
    .add(revolve([[CM_R - 0.14, CM_BASE - 0.14], [CM_R + 0.01, CM_BASE + 0.06]], { seg: 64 }));   // 肩の部分
  inner.add(shield.mesh(M.heatShield));

  // 窓 4 枚（円錐の面に沿わせる）と、その枠
  const slope = (rTop - CM_R) / (top - CM_BASE - 0.05);                             // dr/dy
  const cn = 1 / Math.hypot(1, slope), sn = -slope * cn;                            // 面の法線の（動径, 上）成分
  const glass = new Builder(), frame = new Builder();
  const place = (a, y, shape, outer) => {
    const r = CM_R + slope * (y - CM_BASE - 0.05);
    const n = new THREE.Vector3(Math.cos(a) * cn, sn, Math.sin(a) * cn);
    const t = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const u = new THREE.Vector3().crossVectors(n, t);
    const at = d => new THREE.Matrix4().makeBasis(t, u, n).setPosition(Math.cos(a) * r + n.x * d, y + n.y * d, Math.sin(a) * r + n.z * d);
    glass.add(new THREE.ShapeGeometry(shape, 6), at(0.022));
    frame.add(new THREE.ShapeGeometry(outer, 6), at(0.012));
  };
  for (const da of [-0.26, 0.26]) {
    place(Math.PI / 2 + da, 84.75, windowShape(0.5, 0.36, 0.4, 0.07), windowShape(0.62, 0.46, 0.5, 0.1));
  }
  for (const da of [-0.82, 0.82]) {
    place(Math.PI / 2 + da, 84.45, windowShape(0.36, 0.28, 0.32, 0.06), windowShape(0.46, 0.37, 0.41, 0.08));
  }
  // 側面のハッチ（塔の側）の枠と窓
  place(-Math.PI / 2, 84.4, windowShape(0.22, 0.22, 0.22, 0.1), windowShape(0.95, 0.8, 1.05, 0.2));
  // 姿勢制御スラスターの噴射口（暗い丸）: 下の縁の近くに 2 つずつ 4 か所、上部に 4 か所
  const port = (a, y, size) => {
    const r = CM_R + slope * (y - CM_BASE - 0.05);
    const n = new THREE.Vector3(Math.cos(a) * cn, sn, Math.sin(a) * cn);
    const t = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const u = new THREE.Vector3().crossVectors(n, t);
    frame.add(new THREE.CircleGeometry(size, 14),
      new THREE.Matrix4().makeBasis(t, u, n).setPosition(Math.cos(a) * r + n.x * 0.012, y + n.y * 0.012, Math.sin(a) * r + n.z * 0.012));
  };
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4;
    port(a - 0.09, 83.5, 0.085); port(a + 0.09, 83.5, 0.085);
    port(a + Math.PI / 4, 85.5, 0.06);
  }
  inner.add(glass.mesh(M.glass), frame.mesh(M.darkSteel));
  return { part };
}

// ---------------------------------------------------------------------------
// 機体
// ---------------------------------------------------------------------------
const CONFIGS = {
  stack: ['srbL', 'srbR', 'core', 'icps', 'fairing0', 'fairing1', 'fairing2', 'las', 'esm'],
  core: ['core', 'icps', 'fairing0', 'fairing1', 'fairing2', 'las', 'esm'],
  coreNoLas: ['core', 'icps', 'esm', 'cm'],
  upper: ['icps', 'esm', 'cm'],
  orion: ['esm', 'cm'],
  cm: ['cm'],
};
const DEPLOYED = { stack: 0, core: 0, coreNoLas: 0, upper: 1, orion: 1, cm: 1 };
const FOCUS_Y = { stack: 46, core: 52, coreNoLas: 54, upper: 75, orion: 81.6, cm: 84.5 };

// 切り離した部品の動き（機体の座標系で）。vel [m/s]、acc [m/s²]、spin [rad/s]、life [s]、far [m]（これより離れたら消す）
const JETTISON = {
  srbs: (name, part) => {
    const s = name === 'srbR' ? 1 : -1;
    return { vel: [s * 6, -2, 0], acc: [s * 0.6, -9, 0], spin: [0.01, 0, -s * 0.05], life: 45, far: 4000 };
  },
  las: () => ({ vel: [6, 20, 14], acc: [3, 30, 8], accTime: 1.5, acc2: [1, -16, 3], spin: [0.12, 0, -0.2], life: 30, far: 5000 }),
  fairings: (name, part) => {
    const a = part.userData.angle;
    return { vel: [Math.cos(a) * 9, -1, Math.sin(a) * 9], acc: [Math.cos(a), -14, Math.sin(a)], spin: [Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9], life: 25, far: 4000 };
  },
  core: () => ({ vel: [0, -1.6, 0], acc: [0, 0, 0], spin: [0.006, 0, 0.003], life: 900, far: 2500 }),
  icps: () => ({ vel: [0, -0.5, 0.05], acc: [0, 0, 0], spin: [0.002, 0.001, 0.003], life: 3600, far: 1500 }),
  sm: () => ({ vel: [0, -1.8, 0], acc: [0, 0, 0], spin: [0.03, 0.01, 0.02], life: 600, far: 2500 }),
};
const JETTISON_PARTS = {
  srbs: ['srbL', 'srbR'], las: ['las'], fairings: ['fairing0', 'fairing1', 'fairing2'], core: ['core'], icps: ['icps'], sm: ['esm'],
};

/**
 * SLS Block 1 ＋ Orion の全体を作る。
 * @returns {{
 *   group: THREE.Group, height: number,
 *   setConfig(name: string): void, focusY(name?: string): number,
 *   setThrust(t: {srb?: number, core?: number, icps?: number, esm?: number}): void,
 *   update(dt: number, time: number, pressure: number): void,
 *   jettison(part: string): void, resetEffects(): void,
 *   setArrayRoll(angle: number): void, parts: Object<string, THREE.Group>, light: THREE.PointLight,
 * }}
 */
export function createLaunchVehicle() {
  const M = materials();
  const group = new THREE.Group();
  const parts = {};
  const srbGeo = srbGeometries();
  const srbL = buildSrb(M, srbGeo, -1), srbR = buildSrb(M, srbGeo, 1);
  const core = buildCore(M), icps = buildIcps(M), las = buildLas(M), esm = buildEsm(M), cm = buildCm(M);
  for (const p of [srbL.part, srbR.part, core.part, icps.part, buildFairing(M, 0), buildFairing(M, 1), buildFairing(M, 2), las.part, esm.part, cm.part]) {
    parts[p.name] = p;
    group.add(p);
  }
  // 噴射炎が機体と発射台を照らす光（SRB が燃えている間だけ強い）
  const light = new THREE.PointLight(0xffb070, 0, 0, 2);
  light.position.set(0, -25, 0);
  group.add(light);

  let config = 'stack';
  let deploy = 0;
  const thrust = { srb: 0, core: 0, icps: 0, esm: 0 };
  /** 切り離して飛んでいる部品: 部品 → 動きの状態 */
  const flying = new Map();

  function applyVisibility() {
    for (const [name, part] of Object.entries(parts)) {
      if (!flying.has(part)) part.visible = CONFIGS[config].includes(name);
    }
    // 畳んだパドルはフェアリングの中にあるので、フェアリングがある間は描かない
    esm.arrays.group.visible = config !== 'stack' && config !== 'core';
  }
  function restore(part) {
    part.position.copy(part.userData.rest);
    part.rotation.set(0, 0, 0);
  }

  function setConfig(name) {
    if (!CONFIGS[name]) throw new Error(`知らない形態: ${name}`);
    config = name;
    applyVisibility();
  }

  function jettison(what) {
    const make = JETTISON[what];
    if (!make) throw new Error(`知らない部品: ${what}`);
    for (const name of JETTISON_PARTS[what]) {
      const part = parts[name];
      restore(part);
      part.visible = true;
      const def = make(name, part);
      flying.set(part, { ...def, age: 0, v: new THREE.Vector3(...def.vel) });
    }
  }

  function resetEffects() {
    for (const part of flying.keys()) restore(part);
    flying.clear();
    deploy = DEPLOYED[config];
    esm.arrays.setDeploy(deploy);
    applyVisibility();
  }

  const attached = name => CONFIGS[config].includes(name) && !flying.has(parts[name]);

  function update(dt, time, pressure = 0) {
    // 切り離した部品を進める
    for (const [part, st] of flying) {
      st.age += dt;
      const acc = st.accTime !== undefined && st.age > st.accTime ? st.acc2 : st.acc;
      st.v.x += acc[0] * dt; st.v.y += acc[1] * dt; st.v.z += acc[2] * dt;
      part.position.addScaledVector(st.v, dt);
      part.rotation.x += st.spin[0] * dt; part.rotation.y += st.spin[1] * dt; part.rotation.z += st.spin[2] * dt;
      if (st.age > st.life || part.position.distanceTo(part.userData.rest) > st.far) {
        flying.delete(part);
        restore(part);
        part.visible = CONFIGS[config].includes(part.name);
      }
    }
    // 太陽電池パドルの展開（約 9 秒かけて開く）
    const target = DEPLOYED[config];
    if (deploy !== target) {
      deploy = target > deploy ? Math.min(target, deploy + dt / 9) : target;
      esm.arrays.setDeploy(deploy);
    }
    // 噴射炎。切り離した SRB は、燃え残りの炎が数秒で消える
    const srbOf = b => {
      const st = flying.get(b.part);
      if (st) return Math.max(0, 0.22 - st.age * 0.07);
      return attached(b.part.name) ? thrust.srb : 0;
    };
    srbL.plume.set(srbOf(srbL), pressure, time);
    srbR.plume.set(srbOf(srbR), pressure, time + 3.1);
    core.plume.set(attached('core') ? thrust.core : 0, pressure, time);
    icps.plume.set(attached('icps') ? thrust.icps : 0, 0, time);
    esm.plume.set(attached('esm') && config !== 'upper' ? thrust.esm : 0, 0, time);
    const lasSt = flying.get(las.part);
    las.plume.set(lasSt && lasSt.age < 1.5 ? 1 : 0, pressure, time);
    const srbOn = attached('srbL') ? thrust.srb : 0;
    light.intensity = 9000 * srbOn * (1 + 0.08 * Math.sin(time * 43)) + 500 * (attached('core') ? thrust.core : 0);
  }

  setConfig('stack');
  esm.arrays.setDeploy(0);
  update(0, 0, 1);

  return {
    group,
    height: HEIGHT,
    parts,
    light,
    setConfig,
    focusY: name => FOCUS_Y[name ?? config],
    setThrust(t) { thrust.srb = t.srb ?? 0; thrust.core = t.core ?? 0; thrust.icps = t.icps ?? 0; thrust.esm = t.esm ?? 0; },
    update,
    jettison,
    resetEffects,
    /** 太陽電池パドルを長軸まわりに回す [rad]（0 でセルが機首の向き） */
    setArrayRoll: angle => esm.arrays.setRoll(angle),
  };
}

// ---------------------------------------------------------------------------
// 発射台（LC-39B）
// ---------------------------------------------------------------------------
const DECK_TOP = -2.5;            // 移動式発射台の床の上面（SRB の後部スカートが載る）
const DECK_BOTTOM = -10.1;
const PAD_TOP = -16.8;            // 発射台（コンクリートの台）の上面
const GROUND = -29.0;             // まわりの地面
const GROUND_RADIUS = 150e3;      // 地面の円盤の半径
const EARTH_RADIUS = 6371e3;

const GROUND_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  varying vec3 vPos;
  varying vec3 vView;
  varying vec3 vNormalV;
  void main() {
    vPos = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = -mv.xyz;
    vNormalV = normalMatrix * normal;
    gl_Position = projectionMatrix * mv;
    ${LOGDEPTH_VERT}
  }
`;
// 地面: 位置（東西 x・南北 z [m]）から、海・砂浜・湿地・発射台まわりの舗装・クローラーウェイを手続きで塗る
const GROUND_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${NOISE_GLSL}
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;          // 近景のシーンの座標での、太陽の向き
  uniform float uDaylight, uOpacity, uRadius;
  varying vec3 vPos;
  varying vec3 vView;
  varying vec3 vNormalV;
  float band(float x, float c, float w) { return 1.0 - smoothstep(w * 0.5 - 1.0, w * 0.5 + 1.0, abs(x - c)); }
  void main() {
    ${LOGDEPTH_FRAG}
    vec2 p = vPos.xz;
    float dist = length(p);
    float fine = 1.0 - smoothstep(1500.0, 9000.0, length(vView));       // 細かい模様は遠くで消す（ちらつき防止）
    float n1 = fbm(vec3(p * 0.00045, 1.0));
    float n2 = fbm(vec3(p * 0.004, 5.0));
    float n3 = mix(0.5, fbm(vec3(p * 0.06, 9.0)), fine);
    // 陸: 低木の茂みと湿地
    vec3 land = mix(vec3(0.085, 0.150, 0.055), vec3(0.200, 0.250, 0.095), smoothstep(0.3, 0.7, n1));
    land = mix(land, vec3(0.300, 0.260, 0.140), smoothstep(0.52, 0.72, n2) * 0.55);
    land *= 0.65 + 0.7 * n3;
    // 内陸の水面（ラグーンと点在する池）
    float lagoon = smoothstep(0.0, 500.0, -p.x - 4200.0 - 2600.0 * (n1 - 0.5)) * (1.0 - smoothstep(9000.0, 12000.0, -p.x + 3000.0 * (n2 - 0.5)));
    float ponds = smoothstep(0.60, 0.64, fbm(vec3(p * 0.0011, 3.0))) * (1.0 - smoothstep(-900.0, -300.0, -abs(p.x) - abs(p.y) * 0.3 + 600.0));
    float inland = max(lagoon, ponds * step(600.0, dist));
    // 海岸線（東側が大西洋）
    float coast = 880.0 + 0.16 * p.y + 240.0 * (fbm(vec3(p.y * 0.0007, 0.0, 7.0)) - 0.5);
    float sea = smoothstep(-12.0, 12.0, p.x - coast);
    float beach = (1.0 - sea) * (1.0 - smoothstep(20.0, 95.0, coast - p.x));
    float depth = clamp((p.x - coast) / 2500.0, 0.0, 1.0);
    vec3 seaCol = mix(vec3(0.050, 0.200, 0.220), vec3(0.012, 0.055, 0.130), sqrt(depth));
    float surf = sea * exp(-abs(p.x - coast - 22.0) / 14.0) * smoothstep(0.35, 0.7, fbm(vec3(p * 0.03, 2.0))) * fine;
    vec3 col = mix(land, vec3(0.020, 0.060, 0.075), inland);
    col = mix(col, vec3(0.62, 0.56, 0.42), beach);
    // 発射台まわり: 八角形の敷地、外周の道路、クローラーウェイ（南へ出て西へ折れる）、道路
    float oct = max(max(abs(p.x), abs(p.y)), (abs(p.x) + abs(p.y)) * 0.7071);
    vec3 gravel = vec3(0.34, 0.33, 0.29) * (0.8 + 0.4 * n3);
    col = mix(col, gravel, (1.0 - smoothstep(340.0, 356.0, oct)) * (1.0 - inland));
    col = mix(col, vec3(0.40, 0.40, 0.385) * (0.85 + 0.3 * n3), 1.0 - smoothstep(175.0, 185.0, oct));
    float road = band(oct, 430.0, 9.0);
    road = max(road, band(p.x, -260.0, 8.0) * step(430.0, oct) * step(p.y, 1700.0));
    road = max(road, band(p.y, 520.0, 8.0) * step(430.0, oct) * step(p.x, 300.0));
    col = mix(col, vec3(0.085, 0.085, 0.09), road * (1.0 - sea));
    float cwA = step(60.0, p.y) * step(p.y, 1730.0);
    float cwB = step(p.x, 21.0) * step(-9000.0, p.x);
    float trackA = (band(abs(p.x), 13.5, 12.0)) * cwA;
    float trackB = (band(abs(p.y - 1700.0), 13.5, 12.0)) * cwB * step(1670.0, p.y);
    float medianA = band(p.x, 0.0, 15.0) * cwA, medianB = band(p.y, 1700.0, 15.0) * cwB;
    col = mix(col, vec3(0.10, 0.15, 0.06), max(medianA, medianB) * 0.8);
    col = mix(col, vec3(0.46, 0.42, 0.35) * (0.85 + 0.3 * n3), max(trackA, trackB));
    col = mix(col, seaCol, sea);
    col = mix(col, vec3(0.75), surf * 0.8);
    // 光: 太陽（平らな地面）＋空からの明かり。海は太陽の照り返し
    vec3 N = normalize(vNormalV), V = normalize(vView);
    vec3 L = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
    float ndl = max(dot(N, L), 0.0);
    // 標準の材質（太陽の強さ 3 で、反射率 × 3/π）と明るさがそろうようにする
    vec3 lit = col * (ndl * 0.95 * uDaylight + 0.2 * uDaylight + 0.012);
    float glint = pow(max(dot(reflect(-V, N), L), 0.0), 220.0) * max(sea, inland) * 6.0 * uDaylight;
    float fres = pow(1.0 - max(dot(N, V), 0.0), 5.0) * max(sea, inland);
    lit = mix(lit, uHorizon, fres * 0.6) + vec3(1.0, 0.95, 0.85) * glint;
    // 霞: 遠いほど地平線の色へ
    float haze = 1.0 - exp(-length(vView) / 42000.0);
    lit = mix(lit, uHorizon, haze * 0.92);
    float edge = 1.0 - smoothstep(uRadius * 0.6, uRadius, dist);
    gl_FragColor = vec4(lit, uOpacity * edge);
  }
`;

// 発射の煙（炎の溝から南北へ噴き出す、もくもくした雲）: 球の集まりを、輪郭が薄くなるように描く
const CLOUD_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  attribute vec3 aCenter;
  attribute float aRadius;
  attribute float aSeed;
  uniform float uLevel, uTime;
  varying float vFacing;
  varying vec3 vSeedPos;
  varying float vHeat;
  varying float vUp;
  void main() {
    float grow = smoothstep(0.0, 1.0, uLevel);
    // 煙は溝の出口から外へ広がる: 中心を原点から遠ざけながら、球をふくらませる
    vec3 c = vec3(aCenter.x * (0.4 + 0.6 * grow), aCenter.y, aCenter.z * (0.2 + 0.8 * grow));
    c.y += 3.0 * sin(uTime * 0.25 + aSeed * 9.0) * grow;
    float r = aRadius * (0.3 + 0.7 * grow) * (1.0 + 0.07 * sin(uTime * 0.9 + aSeed * 20.0));
    vec3 p = c + position * r;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
    vSeedPos = position * 1.9 + aSeed * 13.0;
    vHeat = exp(-length(aCenter.xz) / 45.0);
    vUp = normal.y;
    gl_Position = projectionMatrix * mv;
    ${LOGDEPTH_VERT}
  }
`;
const CLOUD_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${NOISE_GLSL}
  uniform float uLevel, uTime, uDaylight, uGlow;
  varying float vFacing;
  varying vec3 vSeedPos;
  varying float vHeat;
  varying float vUp;
  void main() {
    ${LOGDEPTH_FRAG}
    float n = fbm(vSeedPos + vec3(0.0, -uTime * 0.12, 0.0));
    float n2 = fbm(vSeedPos * 2.6 + vec3(uTime * 0.07, 0.0, 3.0));
    float a = smoothstep(0.18, 0.7, vFacing) * clamp(-0.1 + 1.9 * n, 0.0, 1.0) * smoothstep(0.0, 0.25, uLevel);
    // 上の面は日が当たって明るく、下とくぼみは暗い（もくもくした立体感）
    float shade = (0.5 + 0.5 * vUp) * (0.55 + 0.75 * n2);
    vec3 base = mix(vec3(0.42, 0.41, 0.42), vec3(0.95, 0.94, 0.92), shade) * (0.05 + 0.95 * uDaylight);
    vec3 hot = vec3(2.4, 1.2, 0.4) * uGlow * vHeat * (0.5 + n);
    gl_FragColor = vec4(base + hot, a * 0.95);
  }
`;

/** 8 つの角（下の 4 点・上の 4 点）から、平らな面の箱（台形の土台）を作る */
function hull(bottom, top) {
  const P = [...bottom, ...top].map(p => new THREE.Vector3(...p));
  const quads = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]];
  const pos = [], uv = [];
  for (const q of quads) {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const v = P[q[k]];
      pos.push(v.x, v.y, v.z);
      uv.push(v.x / 18, (v.z + v.y * 0.5) / 18);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/**
 * 発射台（LC-39B）のまわりを作る。原点 = 発射台の上のロケットの底の中心、+Y = 上、+X = 東（海）、−Z = 北。
 * @returns {{
 *   group: THREE.Group,
 *   setEnvironment(env: {horizonColor?: THREE.Color, sunDir?: THREE.Vector3, daylight?: number}): void,
 *   setAltitude(h: number): void,
 *   setExhaust(level: number, time: number): void,
 * }}
 */
export function createLaunchSite() {
  const M = materials();
  const group = new THREE.Group();

  // ---- 地面（地球の丸みに沿って下がる円盤。中心ほど細かく割る） ----
  const groundGeo = (() => {
    const radial = 96, rings = 40, pos = [], nor = [], idx = [];
    for (let i = 0; i <= rings; i++) {
      const d = GROUND_RADIUS * Math.pow(i / rings, 3.2);
      const drop = d * d / (2 * EARTH_RADIUS);
      for (let j = 0; j <= radial; j++) {
        const a = j / radial * Math.PI * 2;
        pos.push(Math.cos(a) * d, GROUND - drop, Math.sin(a) * d);
        const t = d / EARTH_RADIUS;
        nor.push(Math.cos(a) * t, 1, Math.sin(a) * t);
      }
    }
    const w = radial + 1;
    for (let i = 0; i < rings; i++) for (let j = 0; j < radial; j++) {
      const a = i * w + j, b = a + 1, c = a + w, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    return g;
  })();
  const groundMat = new THREE.ShaderMaterial({
    vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG, transparent: true,
    uniforms: {
      uHorizon: { value: new THREE.Color(0.55, 0.68, 0.85) }, uSunDir: { value: new THREE.Vector3(0.4, 0.7, 0.5).normalize() },
      uDaylight: { value: 1 }, uOpacity: { value: 1 }, uRadius: { value: GROUND_RADIUS },
    },
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.frustumCulled = false;
  ground.renderOrder = -2;
  group.add(ground);

  // ---- 近くの構造物（高度が上がったらまとめて消す） ----
  const structures = new THREE.Group();
  group.add(structures);

  // 発射台: 炎の溝（南北に走る、幅 18 m）をはさんで東西 2 つの台。南側にクローラーが上る斜路
  const pad = new Builder();
  for (const s of [-1, 1]) {
    const x0 = s * 9, x1 = s * 58, xb = s * 150;
    const bottom = [[x0, GROUND, 150], [xb, GROUND, 190], [xb, GROUND, -190], [x0, GROUND, -150]];
    const top = [[x0, PAD_TOP, 62], [x1, PAD_TOP, 62], [x1, PAD_TOP, -62], [x0, PAD_TOP, -62]];
    if (s < 0) { bottom.reverse(); top.reverse(); }
    pad.add(hull(bottom, top));
    // 斜路（勾配 5%）
    const r0 = s * 9, r1 = s * 36;
    const rb = [[r0, GROUND, 310], [r1, GROUND, 310], [r1, GROUND, 62], [r0, GROUND, 62]];
    const rt = [[r0, GROUND + 0.05, 310], [r1, GROUND + 0.05, 310], [r1, PAD_TOP, 62], [r0, PAD_TOP, 62]];
    if (s < 0) { rb.reverse(); rt.reverse(); }
    pad.add(hull(rb, rt));
  }
  // 溝の底と、炎を南北へ分ける山形の偏向板
  pad.add(new THREE.BoxGeometry(18, 0.5, 420), TRS(0, GROUND + 0.2, 0));
  pad.add(hull([[-9, GROUND, 14], [9, GROUND, 14], [9, GROUND, -14], [-9, GROUND, -14]],
    [[-9, PAD_TOP - 1.5, 0.6], [9, PAD_TOP - 1.5, 0.6], [9, PAD_TOP - 1.5, -0.6], [-9, PAD_TOP - 1.5, -0.6]]));
  structures.add(pad.mesh(M.concrete));

  // 移動式発射台（ML）: 排気の穴のあいた床と、それを支える台座
  const deck = new Builder();
  const dh = DECK_TOP - DECK_BOTTOM, dy = (DECK_TOP + DECK_BOTTOM) / 2;
  deck.add(new THREE.BoxGeometry(41, dh, 25), TRS(0, dy, -19.5));       // 北（塔の下）
  deck.add(new THREE.BoxGeometry(41, dh, 11), TRS(0, dy, 12.5));        // 南
  deck.add(new THREE.BoxGeometry(9, dh, 14), TRS(-16, dy, 0));          // 西
  deck.add(new THREE.BoxGeometry(9, dh, 14), TRS(16, dy, 0));           // 東
  for (const x of [-17, 17]) for (const z of [-28, -8, 14]) {
    deck.add(new THREE.CylinderGeometry(1.6, 1.9, DECK_BOTTOM - PAD_TOP, 12), TRS(x, (DECK_BOTTOM + PAD_TOP) / 2, z));
  }
  // 後部のサービスマスト 2 本（コア段の根元に燃料をつなぐ）
  for (const x of [-3.4, 3.4]) deck.add(new THREE.BoxGeometry(2.2, 9.5, 2.6), TRS(x, DECK_TOP + 4.75, -8.6));
  // 床のへりの手すり（細い帯）と、SRB を支える台 8 つ
  for (const [w, d, x, z] of [[41.4, 0.3, 0, -32.1], [41.4, 0.3, 0, 18.1], [0.3, 50.4, -20.6, -7], [0.3, 50.4, 20.6, -7]]) {
    deck.add(new THREE.BoxGeometry(w, 1.1, d), TRS(x, DECK_TOP + 0.55, z));
  }
  structures.add(deck.mesh(M.deck));

  // 鉄骨: 塔・腕・避雷塔を、箱の複製（インスタンス）でまとめて描く
  const beams = [];
  const beam = (a, b, t) => beams.push([new THREE.Vector3(...a), new THREE.Vector3(...b), t]);
  // 移動式発射台の塔（床の上に約 108 m。ロケットの北側）
  const TW = 6.2, TZ = -22, levels = 18, LH = 6.0, T0 = DECK_TOP;
  for (let i = 0; i < levels; i++) {
    const y0 = T0 + i * LH, y1 = y0 + LH;
    const c = [[-TW, TZ - TW], [TW, TZ - TW], [TW, TZ + TW], [-TW, TZ + TW]];
    for (let k = 0; k < 4; k++) {
      const [x0, z0] = c[k], [x1, z1] = c[(k + 1) % 4];
      beam([x0, y0, z0], [x0, y1, z0], 0.7);                            // 柱
      beam([x0, y1, z0], [x1, y1, z1], 0.4);                            // 梁
      if (i % 2 === k % 2) beam([x0, y0, z0], [x1, y1, z1], 0.28); else beam([x1, y0, z1], [x0, y1, z0], 0.28);   // 筋交い
    }
  }
  const towerTop = T0 + levels * LH;
  beam([0, towerTop, TZ], [0, towerTop + 9, TZ], 0.5);                  // 頂部のマスト
  // 塔から機体へ伸びる腕（乗員の通路・各段の配管）
  const arm = (y, len, t, x = 0) => {
    for (const dx of [-1.2, 1.2]) for (const dyy of [0, 2.4]) beam([x + dx, y + dyy, TZ + TW], [x + dx, y + dyy, TZ + TW + len], t);
    for (let k = 0; k < 4; k++) {
      const z = TZ + TW + len * k / 4, z1 = TZ + TW + len * (k + 1) / 4;
      beam([x - 1.2, y, z], [x - 1.2, y + 2.4, z1], 0.14); beam([x + 1.2, y + 2.4, z], [x + 1.2, y, z1], 0.14);
    }
  };
  arm(83.0, 11.2, 0.3);            // 乗員の搭乗用の腕（先端に白い小部屋）
  arm(74.0, 12.6, 0.3);            // ICPS の配管
  arm(61.5, 11.3, 0.3);            // コア段の前部
  arm(46.0, 11.3, 0.3);            // インタータンク
  // 避雷塔 3 本（細い鉄骨の塔＋白いマスト）
  const LT = [[190, -120], [-190, -120], [0, 230]];
  const ltMasts = [];
  for (const [lx, lz] of LT) {
    const lv = 12, lh = 12.5, base = PAD_TOP;
    for (let i = 0; i < lv; i++) {
      const w0 = 7 - 5.6 * i / lv, w1 = 7 - 5.6 * (i + 1) / lv, y0 = base + i * lh, y1 = y0 + lh;
      const c0 = [[-w0, -w0], [w0, -w0], [w0, w0], [-w0, w0]], c1 = [[-w1, -w1], [w1, -w1], [w1, w1], [-w1, w1]];
      for (let k = 0; k < 4; k++) {
        const k1 = (k + 1) % 4;
        beam([lx + c0[k][0], y0, lz + c0[k][1]], [lx + c1[k][0], y1, lz + c1[k][1]], 0.45);
        beam([lx + c1[k][0], y1, lz + c1[k][1]], [lx + c1[k1][0], y1, lz + c1[k1][1]], 0.22);
        beam([lx + c0[k][0], y0, lz + c0[k][1]], [lx + c1[k1][0], y1, lz + c1[k1][1]], 0.2);
      }
    }
    ltMasts.push([lx, base + lv * lh, lz]);
    // 塔の足元の基礎（台の外なので、地面まで下ろす）
    beam([lx, GROUND, lz], [lx, base, lz], 6);
  }
  const beamMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), M.towerSteel, beams.length);
  const up = new THREE.Vector3(0, 1, 0), mid = new THREE.Vector3(), dir = new THREE.Vector3(), mm = new THREE.Matrix4(), qq = new THREE.Quaternion();
  beams.forEach(([a, b, t], k) => {
    dir.subVectors(b, a);
    const len = dir.length();
    qq.setFromUnitVectors(up, dir.normalize());
    mm.compose(mid.addVectors(a, b).multiplyScalar(0.5), qq, new THREE.Vector3(t, len, t));
    beamMesh.setMatrixAt(k, mm);
  });
  beamMesh.frustumCulled = false;
  structures.add(beamMesh);

  // 白いもの: 搭乗用の小部屋、塔の各階の床、避雷塔のマスト、給水塔のタンク
  const whites = new Builder();
  whites.add(new THREE.BoxGeometry(4.2, 4.0, 4.6), TRS(0, 84.4, -6.9));
  const floors = new Builder();
  for (let i = 2; i < levels; i += 2) floors.add(new THREE.BoxGeometry(TW * 2 - 0.6, 0.25, TW * 2 - 0.6), TRS(0, T0 + i * LH, TZ));
  // 塔の中のエレベーターの筒
  floors.add(new THREE.BoxGeometry(3.2, levels * LH, 3.2), TRS(-2.2, T0 + levels * LH / 2, TZ - 2.2));
  structures.add(floors.mesh(M.deck));
  for (const [x, y, z] of ltMasts) whites.add(new THREE.CylinderGeometry(0.35, 0.8, 30, 10), TRS(x, y + 15, z));
  // 給水塔（発射の時に水を流して音と熱を和らげる）
  const WX = 250, WZ = -210;                                         // 発射台の北東
  whites.add(new THREE.CylinderGeometry(11, 11, 12, 28), TRS(WX, PAD_TOP + 76, WZ));
  whites.add(new THREE.SphereGeometry(11, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2), TRS(WX, PAD_TOP + 82, WZ, 0, 0, 0, 1, 0.45, 1));
  whites.add(new THREE.CylinderGeometry(1.8, 1.8, 82, 12), TRS(WX, PAD_TOP + 29, WZ));
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * Math.PI * 2;
    whites.add(...strut(new THREE.Vector3(WX + Math.cos(a) * 16, GROUND, WZ + Math.sin(a) * 16), new THREE.Vector3(WX + Math.cos(a) * 9, PAD_TOP + 70, WZ + Math.sin(a) * 9), 0.7, 8));
  }
  structures.add(whites.mesh(M.white));

  // 夜間の投光器（暗い時だけ点ける）
  const floods = [];
  for (const [x, z] of [[170, 250], [-170, 250]]) {
    const l = new THREE.PointLight(0xdfe8ff, 0, 0, 2);
    l.position.set(x, 55, z);
    structures.add(l);
    floods.push(l);
  }

  // ---- 発射の煙 ----
  const cloud = (() => {
    const r = rng(97), base = new THREE.IcosahedronGeometry(1, 2);
    const bp = base.attributes.position, bn = base.attributes.normal;
    const pos = [], nor = [], cen = [], rad = [], seed = [];
    const puff = (x, y, z, s) => {
      const sd = r();
      for (let k = 0; k < bp.count; k++) {
        pos.push(bp.getX(k), bp.getY(k), bp.getZ(k));
        nor.push(bn.getX(k), bn.getY(k), bn.getZ(k));
        cen.push(x, y, z); rad.push(s); seed.push(sd);
      }
    };
    // 溝の南北の出口から、外へ・上へ広がる
    for (const dir of [-1, 1]) {
      for (let k = 0; k < 22; k++) {
        const t = k / 21, d = 30 + t * 300;
        puff((r() - 0.5) * (30 + t * 190), PAD_TOP - 10 + t * (10 + 38 * r()), dir * d + (r() - 0.5) * 40, 16 + t * 36 + r() * 16);
      }
    }
    // 台のまわり
    for (let k = 0; k < 12; k++) {
      const a = r() * Math.PI * 2, d = 26 + r() * 60;
      puff(Math.cos(a) * d, PAD_TOP - 4 + r() * 10, Math.sin(a) * d, 13 + r() * 16);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aCenter', new THREE.Float32BufferAttribute(cen, 3));
    g.setAttribute('aRadius', new THREE.Float32BufferAttribute(rad, 1));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
    base.dispose();
    const mat = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG, transparent: true, depthWrite: false,
      uniforms: { uLevel: { value: 0 }, uTime: { value: 0 }, uDaylight: { value: 1 }, uGlow: { value: 0 } },
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.renderOrder = 1;
    return mesh;
  })();
  structures.add(cloud);

  let daylight = 1;
  return {
    group,
    /**
     * 空と霞の色を合わせる。
     *   horizonColor: 地平線の色（線形）。sunDir: 太陽の向き（**近景のシーンの座標**での単位ベクトル。
     *   DirectionalLight に渡すのと同じ向き）。daylight: 0（夜）〜 1（昼）
     */
    setEnvironment({ horizonColor, sunDir, daylight: d } = {}) {
      const u = groundMat.uniforms;
      if (horizonColor) u.uHorizon.value.copy(horizonColor);
      if (sunDir) u.uSunDir.value.copy(sunDir).normalize();
      if (d !== undefined) {
        daylight = d;
        u.uDaylight.value = d;
        cloud.material.uniforms.uDaylight.value = d;
        const night = 1 - Math.min(1, d / 0.35);
        for (const l of floods) l.intensity = 1.7e5 * night;
      }
    },
    /** 高度 [m]。高くなるほど地面を薄くして、遠景（地球の球）へなじませる。構造物は 15 km で消す */
    setAltitude(h) {
      const k = 1 - Math.min(1, Math.max(0, (h - 18000) / 27000));
      groundMat.uniforms.uOpacity.value = k * k * (3 - 2 * k);
      ground.visible = k > 0;
      structures.visible = h < 15000;
    },
    /** 発射の煙。level 0（なし）〜 1（広がりきった状態）、time [s]（揺らぎ用） */
    setExhaust(level, time) {
      cloud.visible = level > 0.01;
      const u = cloud.material.uniforms;
      u.uLevel.value = level; u.uTime.value = time;
      u.uGlow.value = Math.max(0, 1 - level) * 0.9 + 0.25;
    },
  };
}

// ---------------------------------------------------------------------------
// コックピット（パイロット視点）
// ---------------------------------------------------------------------------
/**
 * Orion の機内から窓の外を見る視点。原点 = 目の位置、−Z = 視線（窓の外）、+Y = 頭の上。
 * 外の光に左右されないよう、材質は光を受けないもの（色を直接決める）で作ってある。
 * @returns {{ group: THREE.Group, setCovered(covered: boolean): void }}
 */
export function createCockpit() {
  const group = new THREE.Group();
  const WZ = -0.72;                                   // 窓のある壁までの距離
  const basic = o => new THREE.MeshBasicMaterial(o);

  // 内壁の模様: 暗い布張りのパネルと、ところどころの留め具・面ファスナー
  const wallTex = canvasTexture(512, 512, (ctx, w, h) => {
    const r = rng(131);
    ctx.fillStyle = '#23262b'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 300, q => { const l = 22 + q() * 30; return [l, l + 2, l + 6]; }, 0.3, 10, 60);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 2;
    for (let k = 0; k <= 4; k++) {
      ctx.beginPath(); ctx.moveTo(k * w / 4, 0); ctx.lineTo(k * w / 4, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k * h / 4); ctx.lineTo(w, k * h / 4); ctx.stroke();
    }
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(70,74,82,0.8)' : 'rgba(120,112,90,0.5)';
      ctx.fillRect(r() * w, r() * h, 14 + r() * 30, 8 + r() * 10);
    }
    ctx.fillStyle = 'rgba(150,155,165,0.7)';
    for (let k = 0; k < 4; k++) for (let j = 0; j < 4; j++) for (const [dx, dy] of [[8, 8], [120, 8], [8, 120], [120, 120]]) {
      ctx.beginPath(); ctx.arc(k * w / 4 + dx, j * h / 4 + dy, 2.2, 0, Math.PI * 2); ctx.fill();
    }
  });
  wallTex.repeat.set(1.6, 1.6);

  // 窓: 正面に大きいもの 1 枚、左右に 1 枚ずつ（首を振ると見える）
  // 画角 50° で、正面の窓が画面の 6 割ほどを占め、下に計器盤の上の部分が見える配置
  const W = { wb: 0.96, wt: 0.74, h: 0.46, r: 0.09 };
  const centers = [[0, 0.105], [-1.22, 0.105], [1.22, 0.105]];
  const wall = new THREE.Shape();
  wall.moveTo(-1.95, -1.2); wall.lineTo(1.95, -1.2); wall.lineTo(1.95, 1.25); wall.lineTo(-1.95, 1.25); wall.closePath();
  const offsetPath = (cx, cy, grow) => {
    const s = windowShape(W.wb + grow * 2, W.wt + grow * 2, W.h + grow * 2, W.r + grow);
    const pts = s.getPoints(8).map(p => new THREE.Vector2(p.x + cx, p.y + cy));
    return pts;
  };
  for (const [cx, cy] of centers) wall.holes.push(new THREE.Path(offsetPath(cx, cy, 0)));
  const wallMesh = new THREE.Mesh(new THREE.ShapeGeometry(wall, 8), basic({ map: wallTex, color: 0xb0b4bc }));
  wallMesh.position.z = WZ;
  group.add(wallMesh);

  // 窓枠: 奥行きのある枠（外側は暗く、内側の縁は少し明るい）と、留めねじ
  const frames = new Builder(), rims = new Builder(), bolts = new Builder();
  for (const [cx, cy] of centers) {
    const ring = (grow0, grow1, depth, target) => {
      const s = new THREE.Shape(offsetPath(cx, cy, grow1));
      s.holes.push(new THREE.Path(offsetPath(cx, cy, grow0)));
      const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 8 });
      target.add(g, TRS(0, 0, WZ));
    };
    ring(0.01, 0.058, 0.04, frames);
    ring(0, 0.011, 0.055, rims);
    // ねじ
    const outline = offsetPath(cx, cy, 0.036);
    for (let k = 0; k < outline.length; k += 4) {
      bolts.add(new THREE.CircleGeometry(0.0034, 10), TRS(outline[k].x, outline[k].y, WZ + 0.0415));
    }
  }
  group.add(frames.mesh(basic({ color: 0x191b1f })), rims.mesh(basic({ color: 0x3a3e45 })), bolts.mesh(basic({ color: 0x5c6068 })));

  // ガラスの照り返し（ごく淡い斜めの筋。加算で重ねる）
  const glassTex = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, h, w, 0);
    g.addColorStop(0.0, 'rgba(120,150,190,0.0)');
    g.addColorStop(0.42, 'rgba(120,150,190,0.0)');
    g.addColorStop(0.5, 'rgba(150,180,220,0.55)');
    g.addColorStop(0.56, 'rgba(120,150,190,0.08)');
    g.addColorStop(0.7, 'rgba(150,180,220,0.3)');
    g.addColorStop(0.76, 'rgba(120,150,190,0.0)');
    g.addColorStop(1.0, 'rgba(120,150,190,0.0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const r = rng(151);
    ctx.strokeStyle = 'rgba(200,210,230,0.25)'; ctx.lineWidth = 0.6;
    for (let i = 0; i < 14; i++) {
      const x = r() * w, y = r() * h;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + (r() - 0.5) * 40, y + (r() - 0.5) * 12); ctx.stroke();
    }
  }, { repeat: false });
  const glassMat = basic({ map: glassTex, color: 0x30343c, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false });
  const glass = new Builder();
  for (const [cx, cy] of centers) {
    const g = new THREE.ShapeGeometry(new THREE.Shape(offsetPath(0, 0, 0.004)), 8);
    // 模様の座標を、窓の大きさに合わせて 0〜1 に振り直す
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let k = 0; k < p.count; k++) uv.setXY(k, p.getX(k) / (W.wb + 0.02) + 0.5, p.getY(k) / (W.h + 0.02) + 0.5);
    glass.add(g, TRS(cx, cy, WZ - 0.012));
  }
  const glassMesh = glass.mesh(glassMat);
  glassMesh.renderOrder = 5;
  group.add(glassMesh);

  // 打ち上げ時に窓を覆っている、LAS のフェアリングの内側（白っぽい面に補強のリブ）
  const coverTex = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(163);
    ctx.fillStyle = '#3b3d40'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 120, q => { const l = 50 + q() * 30; return [l, l, l]; }, 0.25, 10, 50);
    ctx.fillStyle = 'rgba(18,18,20,0.8)';
    for (let k = 0; k < 4; k++) { ctx.fillRect(k * w / 4, 0, 5, h); ctx.fillRect(0, k * h / 4, w, 3); }
  });
  coverTex.repeat.set(3, 2);
  const cover = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 2.6), basic({ map: coverTex, color: 0x9a9a98 }));
  cover.position.set(0, 0.05, WZ - 0.09);
  cover.visible = false;
  group.add(cover);

  // 側面・天井・床（壁の裏へ外が見えないよう、箱で囲む）
  const box = new Builder();
  box.add(new THREE.PlaneGeometry(1.8, 2.45), TRS(-1.95, 0.025, WZ + 0.9, 0, Math.PI / 2, 0));
  box.add(new THREE.PlaneGeometry(1.8, 2.45), TRS(1.95, 0.025, WZ + 0.9, 0, -Math.PI / 2, 0));
  box.add(new THREE.PlaneGeometry(3.9, 1.8), TRS(0, 1.25, WZ + 0.9, Math.PI / 2, 0, 0));
  box.add(new THREE.PlaneGeometry(3.9, 1.8), TRS(0, -1.2, WZ + 0.9, -Math.PI / 2, 0, 0));
  group.add(box.mesh(basic({ map: wallTex, color: 0x6f737a })));

  // 計器盤: 窓の下の、手前へ傾いた盤に画面が 3 枚
  const screenTex = canvasTexture(1024, 128, (ctx, w, h) => {
    const r = rng(173);
    ctx.fillStyle = '#02060a'; ctx.fillRect(0, 0, w, h);
    const sw = w / 3;
    for (let s = 0; s < 3; s++) {
      const x0 = s * sw;
      ctx.fillStyle = '#041018'; ctx.fillRect(x0 + 6, 6, sw - 12, h - 12);
      ctx.strokeStyle = 'rgba(60,160,200,0.5)'; ctx.lineWidth = 1;
      for (let k = 1; k < 6; k++) { ctx.beginPath(); ctx.moveTo(x0 + 6, k * h / 6); ctx.lineTo(x0 + sw - 6, k * h / 6); ctx.stroke(); }
      if (s === 1) {
        // 中央: 姿勢の球と目盛り
        const cx = x0 + sw / 2, cy = h / 2;
        ctx.fillStyle = '#12507a'; ctx.beginPath(); ctx.arc(cx, cy, 50, Math.PI * 1.08, Math.PI * 2.08); ctx.fill();
        ctx.fillStyle = '#6b4a22'; ctx.beginPath(); ctx.arc(cx, cy, 50, Math.PI * 0.08, Math.PI * 1.08); ctx.fill();
        ctx.strokeStyle = '#e8f4ff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(cx, cy, 50, 0, Math.PI * 2); ctx.stroke();
        // 両脇に数値の帯（読めない表示）
        ctx.fillStyle = 'rgba(210,235,255,0.85)';
        for (const sx of [-1, 1]) for (let j = 0; j < 7; j++) ctx.fillRect(cx + sx * 110 - 20, 16 + j * 14, 14 + r() * 26, 5);
        ctx.beginPath(); ctx.moveTo(cx - 40, cy); ctx.lineTo(cx - 12, cy); ctx.moveTo(cx + 12, cy); ctx.lineTo(cx + 40, cy); ctx.stroke();
        ctx.strokeStyle = '#ffd23a'; ctx.beginPath(); ctx.moveTo(cx - 8, cy + 6); ctx.lineTo(cx, cy); ctx.lineTo(cx + 8, cy + 6); ctx.stroke();
      } else {
        // 左右: 折れ線と棒グラフ、読めない細かい表示
        ctx.strokeStyle = s === 0 ? '#45e0a0' : '#ffb84a'; ctx.lineWidth = 2;
        ctx.beginPath();
        for (let k = 0; k <= 24; k++) {
          const x = x0 + 16 + k * (sw * 0.55 - 32) / 24, y = h * 0.5 + Math.sin(k * 0.5 + s) * 22 + (r() - 0.5) * 12;
          if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        for (let k = 0; k < 6; k++) {
          ctx.fillStyle = k % 3 === 0 ? '#58c8ff' : '#2b88b8';
          const bh = 14 + r() * 70;
          ctx.fillRect(x0 + sw * 0.58 + k * 22, h - 16 - bh, 13, bh);
        }
        ctx.fillStyle = 'rgba(210,235,255,0.85)';
        for (let j = 0; j < 2; j++) for (let k = 0; k < 6; k++) if (r() < 0.75) ctx.fillRect(x0 + 16 + k * 25, 14 + j * 9, 8 + r() * 12, 4);
      }
    }
  }, { repeat: false });
  const consoleGroup = new THREE.Group();
  consoleGroup.position.set(0, -0.19, WZ + 0.03);
  consoleGroup.rotation.x = -0.12;                    // 上の辺を少し奥へ倒す（画面が目の方を向く）
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.9), basic({ map: wallTex, color: 0x50545c }));
  panel.position.y = -0.45;
  const screens = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.115), basic({ map: screenTex, color: new THREE.Color(1.5, 1.5, 1.5) }));
  screens.position.set(0, -0.078, 0.004);
  const bezel = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.135), basic({ color: 0x0b0c0e }));
  bezel.position.set(0, -0.078, 0.002);
  // 盤の上の縁（日よけ）と、両脇のスイッチの列
  const hood = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.014, 0.06), basic({ color: 0x15171a }));
  hood.position.set(0, -0.002, 0.03);
  const switchTex = canvasTexture(128, 128, (ctx, w, h) => {
    const r = rng(181);
    ctx.fillStyle = '#16181b'; ctx.fillRect(0, 0, w, h);
    for (let j = 0; j < 5; j++) for (let k = 0; k < 6; k++) {
      ctx.fillStyle = '#2c3036'; ctx.fillRect(8 + k * 20, 8 + j * 24, 12, 16);
      ctx.fillStyle = r() < 0.25 ? '#ffb030' : r() < 0.5 ? '#40d080' : '#9aa0a8';
      ctx.fillRect(11 + k * 20, 10 + j * 24, 6, 4);
    }
  }, { repeat: false });
  const sw1 = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.125), basic({ map: switchTex, color: 0xd0d0d0 }));
  sw1.position.set(-0.6, -0.078, 0.003);
  const sw2 = sw1.clone(); sw2.position.x = 0.6;
  consoleGroup.add(panel, bezel, screens, hood, sw1, sw2);
  group.add(consoleGroup);

  return {
    group,
    /** true で、窓の外が LAS のフェアリングに覆われた状態にする（打ち上げから LAS 投棄まで） */
    setCovered(covered) { cover.visible = !!covered; glassMesh.visible = !covered; },
  };
}

// 確認用のページなどから使う
export { createGlowTexture };
