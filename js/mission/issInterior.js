// ISS の船内: キューポラ（地球を見下ろす観測用の出窓）の中。
//
// キューポラは、トランクウィリティ（第 3 結合部）の地球の側に付いた、六角錐台の出窓。まわりに台形の窓が 6 枚、
// 真下（地球の向き）に丸い窓が 1 枚ある。ここでは、その内側の枠と壁、ロボットアームの操作卓、小物を作る（窓の外は、
// 外観のモデル js/mission/issModel.js と、宇宙のシーンの地球がそのまま見える）。形は外観のモデルのキューポラと同じ寸法で、
// 窓の位置も合わせてある。見た目は NASA の写真（iss038e013587・iss036e029210・iss023e039983）に寄せた: 枠は黒に近い色で、
// 銀色のボルトが窓の縁に並び、窓の縁には赤茶の層が見え、窓と窓の間の柱に水色の手すりが付く。乗組員は描かない。
// 資料と推定の線引きは docs/iss.md。
//
// 座標: 原点 = 目（キューポラの中央）。−Z = 地球の向き（真下の丸い窓の向き）、+Y = 進行方向、+X = 右舷。
// 外観のモデルの座標（+X 進行方向、+Y 天頂、+Z 右舷）とは、X → Z、Y → X、Z → Y の対応。

import * as THREE from '../../vendor/three/three.module.min.js';
import { Builder, TRS, strut, canvasTexture, rng } from './kit.js';
import { screenAtlas, buttonPanelTexture, SCREEN_KINDS } from './issModules.js';

// 外観のモデルのキューポラと同じ寸法 [m]（目から測った高さ。上 = 天頂の側）
const Z_TOP = 0.5;                // トランクウィリティの外壁
const Z_MID = -0.05;              // 円筒の部分と、六角錐台の境目
const Z_BOT = -0.8;               // 真下の丸い窓の面
const R_MID = 1.42, R_BOT = 0.78; // 六角錐台の、角までの半径（境目・窓の面）
const WALL = 0.05;                // 壁の厚み（内側の面は、このぶん内へ寄せる）
// トランクウィリティへ続く口: 船内の通り道（js/mission/issModules.js の HATCH・HATCH_R）と同じ、角の丸い四角
const PORT = 0.635, PORT_R = 0.24;

/** 窓の縁の断面（内側 → 外側）の縞: 押さえの枠、銀色、赤茶の層、銀色、外の枠 */
function revealTexture() {
  return canvasTexture(8, 64, (ctx, w, h) => {
    const bands = [[0, '#2a2c31'], [0.22, '#9a9ea4'], [0.34, '#7a3426'], [0.52, '#b0b3b8'], [0.6, '#5b2b22'], [0.7, '#202226']];
    for (let i = 0; i < bands.length; i++) {
      const y0 = bands[i][0] * h, y1 = (bands[i + 1]?.[0] ?? 1) * h;
      ctx.fillStyle = bands[i][1]; ctx.fillRect(0, y0, w, y1 - y0);
    }
  });
}

/** 角の丸い四角の輪郭（中心が原点、半分の幅 h、角の丸み r） */
function roundedSquare(h, r, n = 5) {
  const out = [];
  for (let c = 0; c < 4; c++) {
    const cx = [1, -1, -1, 1][c] * (h - r), cy = [1, 1, -1, -1][c] * (h - r);
    for (let i = 0; i <= n; i++) { const a = c * Math.PI / 2 + i / n * Math.PI / 2; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  }
  return out;
}

/**
 * キューポラの中を作る。
 * @returns {{ group: THREE.Group, update(dt: number, time: number): void, setEarthLight(x: number): void }}
 *   group は、目を原点にして置く（−Z を地球の向き、+Y を進行方向に合わせる）。外観のモデルは、
 *   createIss().cupola.eye が同じ点に来るように置く。
 */
export function createCupola({ open = false } = {}) {
  const group = new THREE.Group();
  const std = o => new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0, side: THREE.DoubleSide, ...o });
  const mats = {
    frame: std({ color: 0x2f3136, roughness: 0.6 }),                         // 窓の枠（黒に近い灰色）
    band: std({ color: 0x45484e, roughness: 0.65 }),                         // 円筒の部分
    top: std({ color: 0xb9bcc0, roughness: 0.7 }),                           // トランクウィリティの側の、口のまわり
    reveal: std({ map: revealTexture(), roughness: 0.45, metalness: 0.2 }),  // 窓の縁の断面
    bolt: std({ color: 0xb7babf, roughness: 0.35, metalness: 0.6 }),
    trim: std({ color: 0x8d9198, roughness: 0.5, metalness: 0.3 }),
    dark: std({ color: 0x15171a, roughness: 0.55 }),
    rail: std({ color: 0x3a8fd6, roughness: 0.4 }),                          // 手すりは水色（写真の青いアルマイト）
    cable: std({ color: 0xe2e1da, roughness: 0.7 }),
    tan: std({ color: 0x8c7356, roughness: 0.95 }),                          // 留めてある布の袋（写真の茶色の袋）
    buttons: std({ map: buttonPanelTexture(), roughness: 0.6 }),
    display: new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: screenAtlas(), emissiveIntensity: 0.6, roughness: 0.25, side: THREE.DoubleSide }),
  };
  const B = Object.fromEntries(Object.keys(mats).map(k => [k, new Builder()]));
  const rand = rng(1311);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const quad = (b, p0, p1, p2, p3, uv = [0, 0, 1, 0, 1, 1, 0, 1]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...p0, ...p1, ...p2, ...p3], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    b.add(g);
  };
  // 六角錐台の面の上の点（角度 a・高さ z）。外観のモデルと同じ式で、壁の厚みぶんだけ内側
  const face = (a, am, z, inward = WALL) => {
    const R = R_BOT + (R_MID - R_BOT) * (z - Z_BOT) / (Z_MID - Z_BOT);
    const r = R * Math.cos(Math.PI / 6) / Math.cos(a - am) - inward;
    return [r * Math.cos(a), r * Math.sin(a), z];
  };
  const pol = (a, r, z) => V(r * Math.cos(a), r * Math.sin(a), z);
  /** 目のほうを向いた置き方の回転（ex = 目から見て右、ey = 上の側、ez = 目へ向かう向き） */
  const facing = (p, toward = V(0, 0, 0)) => {
    const ez = toward.clone().sub(p).normalize(), ex = new THREE.Vector3().crossVectors(V(0, 0, 1), ez).normalize(), ey = new THREE.Vector3().crossVectors(ez, ex);
    return { ex, ey, ez, q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, ey, ez)) };
  };
  const box = (b, p, sx, sy, sz, q) => b.add(new THREE.BoxGeometry(sx, sy, sz), new THREE.Matrix4().compose(p, q, V(1, 1, 1)));
  const screen = (c, ex, ey, w, h, kind) => {
    const u0 = kind / SCREEN_KINDS, u1 = (kind + 1) / SCREEN_KINDS;
    const P = (a, b2) => c.clone().addScaledVector(ex, a * w / 2).addScaledVector(ey, b2 * h / 2).toArray();
    quad(B.display, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [u0, 0, u1, 0, u1, 1, u0, 1]);
  };
  /** たるんだケーブル: p0 から p1 へ、bulge（ベクトル）の向きにふくらんだ弧 */
  const cable = (b, p0, p1, bulge, r = 0.006, n = 8) => {
    let prev = p0;
    for (let i = 1; i <= n; i++) {
      const t = i / n, p = p0.clone().lerp(p1, t).addScaledVector(bulge, Math.sin(Math.PI * t));
      b.add(...strut(prev, p, r, 5));
      prev = p;
    }
  };
  /** 小さなボルト（面から少し出た、銀色の丸い頭）を、点 p に、向き n で置く */
  const bolt = (p, n) => B.bolt.add(new THREE.CylinderGeometry(0.006, 0.006, 0.01, 6), new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), n), V(1, 1, 1)));

  // ---- 窓の枠: 六角錐台の 6 つの面と、台形の窓 ----
  for (let k = 0; k < 6; k++) {
    const a0 = k * Math.PI / 3, a1 = a0 + Math.PI / 3, am = (a0 + a1) / 2, inset = 0.2;
    // 面の四隅（上 = 境目、下 = 窓の面）と、窓の四隅（外観のモデルのガラスと同じ位置）
    const O = [face(a0, am, Z_MID), face(a1, am, Z_MID), face(a1, am, Z_BOT), face(a0, am, Z_BOT)];
    const I = [face(a0 + inset * 0.7, am, Z_MID - 0.1), face(a1 - inset * 0.7, am, Z_MID - 0.1), face(a1 - inset, am, Z_BOT + 0.1), face(a0 + inset, am, Z_BOT + 0.1)];
    quad(B.frame, O[0], O[1], I[1], I[0]); quad(B.frame, O[1], O[2], I[2], I[1]);
    quad(B.frame, O[2], O[3], I[3], I[2]); quad(B.frame, O[3], O[0], I[0], I[3]);
    // 窓の縁の断面（縞の模様。内側 = v 0、外側 = v 1）: 窓の四隅を、壁の外側の面までつなぐ
    const X = [face(a0 + inset * 0.7, am, Z_MID - 0.1, -0.02), face(a1 - inset * 0.7, am, Z_MID - 0.1, -0.02), face(a1 - inset, am, Z_BOT + 0.1, -0.02), face(a0 + inset, am, Z_BOT + 0.1, -0.02)];
    for (let i = 0; i < 4; i++) quad(B.reveal, I[i], I[(i + 1) % 4], X[(i + 1) % 4], X[i], [0, 0, 1, 0, 1, 1, 0, 1]);
    // 窓の縁に並ぶボルト（写真では、窓のまわりを 2 列で囲む）。面の内向きの法線の向きに、少しだけ出す
    const n = new THREE.Vector3().crossVectors(V(...O[1]).sub(V(...O[0])), V(...O[3]).sub(V(...O[0]))).normalize();
    if (n.dot(V(...O[0])) > 0) n.negate();
    const cI = I.reduce((s, p) => s.add(V(...p)), V(0, 0, 0)).multiplyScalar(0.25);
    for (const [off, step] of [[0.03, 0.055], [0.07, 0.09]]) for (let i = 0; i < 4; i++) {
      const p0 = V(...I[i]), p1 = V(...I[(i + 1) % 4]), len = p0.distanceTo(p1), m = Math.max(2, Math.round(len / step));
      for (let j = 0; j < m; j++) {
        const p = p0.clone().lerp(p1, (j + 0.5) / m), out = p.clone().sub(cI);
        out.addScaledVector(n, -out.dot(n)).normalize();
        bolt(p.addScaledVector(out, off).addScaledVector(n, 0.004), n);
      }
    }
    // 窓と窓の間の柱（角 a0）に、水色の手すり。根元の 2 か所で、柱から浮かせて留める
    const r0 = V(...face(a0, am, Z_BOT + 0.14, WALL + 0.055)), r1 = V(...face(a0, am, Z_MID - 0.22, WALL + 0.055));
    B.rail.add(...strut(r0, r1, 0.015, 8));
    for (const [p, z] of [[r0, Z_BOT + 0.14], [r1, Z_MID - 0.22]]) B.rail.add(...strut(p, V(...face(a0, am, z, WALL)), 0.011, 6));
    // 窓のよろい戸を開け閉めするつまみ（窓ごとに 1 つ、上の縁の内側）
    B.trim.add(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 12), TRS(...face(am, am, Z_MID - 0.045, 0.09), Math.PI / 2, 0, am));
  }
  // 真下の丸い窓のまわり（六角形の底から、丸い窓の縁まで）と、縁のボルト 2 列
  {
    const ring = new THREE.RingGeometry(0.42, R_BOT - WALL, 48, 1);
    B.frame.add(ring, TRS(0, 0, Z_BOT + 0.01));
    B.trim.add(new THREE.TorusGeometry(0.43, 0.022, 8, 40), TRS(0, 0, Z_BOT + 0.02));
    // 丸い窓の縁の断面（縞）。円筒の v は高さに沿う（上 = 内側）
    B.reveal.add(new THREE.CylinderGeometry(0.42, 0.42, 0.08, 40, 1, true), TRS(0, 0, Z_BOT - 0.03, -Math.PI / 2, 0, 0));
    for (const [r, m] of [[0.49, 40], [0.56, 44]]) for (let j = 0; j < m; j++) {
      const a = (j + 0.5) / m * 2 * Math.PI;
      bolt(V(r * Math.cos(a), r * Math.sin(a), Z_BOT + 0.016), V(0, 0, 1));
    }
  }
  // 円筒の部分（境目から、トランクウィリティの外壁まで）
  B.band.add(new THREE.CylinderGeometry(R_MID - WALL, R_MID * Math.cos(Math.PI / 6), Z_TOP - Z_MID, 36, 1, true), TRS(0, 0, (Z_TOP + Z_MID) / 2, Math.PI / 2, 0, 0));
  // 背中の側: トランクウィリティへ続く口。船内の通り道と同じ角の丸い四角に開け、短い筒と縁の金具でつなぐ
  // （丸い口と四角い通り道を、ここでそろえる）。open でなければ、暗い筒でふさぐ
  {
    const disc = Array.from({ length: 48 }, (_, i) => new THREE.Vector2((R_MID - WALL) * Math.cos(i / 48 * 2 * Math.PI), (R_MID - WALL) * Math.sin(i / 48 * 2 * Math.PI)));
    const shape = new THREE.Shape(disc), port = roundedSquare(PORT, PORT_R);
    shape.holes.push(new THREE.Path(port.map(p => new THREE.Vector2(p[0], p[1]))));
    B.top.add(new THREE.ShapeGeometry(shape), TRS(0, 0, Z_TOP));
    // 口の筒（目の側へ 0.12 m 張り出す）と、その端の縁の金具、赤茶の封じの線
    const ringAt = (pts, z) => pts.map(p => [p[0], p[1], z]);
    const A = ringAt(port, Z_TOP - 0.12), Bz = ringAt(port, Z_TOP);
    for (let i = 0; i < port.length; i++) { const j = (i + 1) % port.length; quad(B.trim, A[i], A[j], Bz[j], Bz[i]); }
    const flange = new THREE.Shape(roundedSquare(PORT + 0.08, PORT_R + 0.05).map(p => new THREE.Vector2(p[0], p[1])));
    flange.holes.push(new THREE.Path(port.map(p => new THREE.Vector2(p[0], p[1]))));
    B.trim.add(new THREE.ShapeGeometry(flange), TRS(0, 0, Z_TOP - 0.12));
    const seal = new THREE.Shape(roundedSquare(PORT + 0.02, PORT_R + 0.01).map(p => new THREE.Vector2(p[0], p[1])));
    seal.holes.push(new THREE.Path(port.map(p => new THREE.Vector2(p[0], p[1]))));
    B.reveal.add(new THREE.ShapeGeometry(seal), TRS(0, 0, Z_TOP - 0.125));
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bolt(V(x * (PORT + 0.045), y * (PORT + 0.045), Z_TOP - 0.126), V(0, 0, -1));
    if (!open) {
      for (let i = 0; i < port.length; i++) { const j = (i + 1) % port.length; quad(B.dark, Bz[i], Bz[j], ringAt(port, Z_TOP + 0.5)[j], ringAt(port, Z_TOP + 0.5)[i]); }
      B.dark.add(new THREE.ShapeGeometry(new THREE.Shape(port.map(p => new THREE.Vector2(p[0], p[1])))), TRS(0, 0, Z_TOP + 0.5));
    }
  }
  // 円筒の部分の手すり（輪）と、機器の箱
  B.rail.add(new THREE.TorusGeometry(R_MID - WALL - 0.07, 0.015, 6, 48), TRS(0, 0, Z_MID + 0.14));
  for (const a of [0.5, 2.6]) {
    B.trim.add(new THREE.BoxGeometry(0.34, 0.07, 0.24), TRS((R_MID - 0.12) * Math.cos(a), (R_MID - 0.12) * Math.sin(a), Z_MID + 0.34, 0, 0, a + Math.PI / 2));
  }

  // ---- ロボットアーム（カナダアーム 2）の操作卓: 後ろ（−Y）の側の、円筒の部分に組む ----
  // 写真（iss023e039983・iss036e029229・iss036e029210）の並び: 窓の前に表示器が 3 台、その下にノートパソコン、左に押しボタンの操作盤と
  // 平行に動かす操作桿（銀色の箱）、右に回す操作桿（握り）。どの面の前にあるかは推定（docs/iss.md）
  {
    const A = -Math.PI / 2;
    for (const [i, da] of [-0.42, 0, 0.42].entries()) {
      const c = pol(A + da, 0.97, -0.2), { ex, ey, ez, q } = facing(c);
      box(B.dark, c, 0.3, 0.23, 0.05, q);
      screen(c.clone().addScaledVector(ez, 0.0255), ex, ey, 0.24, 0.18, [2, 0, 2][i]);
      B.trim.add(...strut(c.clone().addScaledVector(ez, -0.025), pol(A + da * 0.9, 1.22, 0.02), 0.012, 6));
    }
    // ノートパソコン（画面は目のほうへ、本体は手前の台の上）
    {
      const c = pol(A, 0.98, 0.1), { ex, ey, ez, q } = facing(c);
      box(B.dark, c, 0.34, 0.23, 0.014, q);
      screen(c.clone().addScaledVector(ez, 0.008), ex, ey, 0.3, 0.19, 0);
      const base = c.clone().addScaledVector(ey, -0.12).addScaledVector(ez, 0.12);
      box(B.dark, base, 0.34, 0.016, 0.24, q);
      box(B.band, base.clone().addScaledVector(ey, -0.03), 0.5, 0.03, 0.3, q);                  // 台
      B.trim.add(...strut(base.clone().addScaledVector(ey, -0.04), pol(A, 1.24, 0.0), 0.015, 6));
    }
    // 押しボタンの操作盤
    {
      const c = pol(A - 0.6, 1.0, 0.1), { ex, ey, ez, q } = facing(c);
      box(B.dark, c, 0.36, 0.2, 0.1, q);
      const f = c.clone().addScaledVector(ez, 0.051), P = (a, b2) => f.clone().addScaledVector(ex, a * 0.17).addScaledVector(ey, b2 * 0.09).toArray();
      quad(B.buttons, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1));
    }
    // 平行に動かす操作桿（銀色の箱と、T 字のつまみ）
    {
      const c = pol(A - 0.32, 0.9, -0.02), { ex, ez, q } = facing(c);
      box(B.bolt, c, 0.15, 0.13, 0.1, q);
      const k = c.clone().addScaledVector(ez, 0.05);
      B.dark.add(...strut(k, k.clone().addScaledVector(ez, 0.06), 0.018, 8));
      B.dark.add(...strut(k.clone().addScaledVector(ez, 0.06).addScaledVector(ex, -0.05), k.clone().addScaledVector(ez, 0.06).addScaledVector(ex, 0.05), 0.012, 6));
    }
    // 回す操作桿（黒い握り）
    {
      const c = pol(A + 0.36, 0.9, -0.02), { ey, ez, q } = facing(c);
      box(B.dark, c, 0.1, 0.08, 0.08, q);
      B.dark.add(...strut(c.clone().addScaledVector(ez, 0.04), c.clone().addScaledVector(ez, 0.1).addScaledVector(ey, 0.12), 0.022, 8));
    }
    // 機器をつなぐケーブル（白と黒）
    for (const [a0, z0, a1, z1, mat] of [[-0.42, -0.1, -0.6, 0.05, 'cable'], [0, -0.1, 0.05, 0.02, 'cable'], [0.42, -0.1, 0.36, -0.05, 'dark'], [-0.32, 0.0, -0.1, 0.25, 'dark'], [0.36, 0.0, 0.5, 0.3, 'cable'], [-0.6, 0.15, -0.8, 0.35, 'cable']]) {
      cable(B[mat], pol(A + a0, 1.12, z0), pol(A + a1, 1.18, z1), V(0, 0, -1).multiplyScalar(0.05 + rand() * 0.06).add(pol(A, -0.08, 0)), 0.006);
    }
  }
  // ---- 小物: 枠に留めた布の袋（茶色）、大きなレンズのカメラ ----
  // 袋は、真下の窓に近い柱の根元に（写真 iss038e013587）。面に沿わせて置く
  for (const [a, z] of [[Math.PI / 3 + 0.1, Z_BOT + 0.07], [4 * Math.PI / 3 - 0.08, Z_BOT + 0.07]]) {
    const am = (Math.floor(a / (Math.PI / 3)) + 0.5) * Math.PI / 3;           // a を含む面の、まん中の角度
    const c = V(...face(a, am, z, WALL + 0.03)), { q } = facing(c, V(0, 0, z + 0.05));
    box(B.tan, c, 0.17, 0.12, 0.05, q);
    box(B.tan, c.clone().add(V(0, 0, 0.07)).addScaledVector(c.clone().setZ(0).normalize(), -0.02), 0.14, 0.1, 0.045, q);
  }
  // カメラ（大きなレンズ）: 窓の 1 枚の前に、腕で留めてある
  {
    const am = 11 * Math.PI / 6, c = pol(am, 0.6, -0.5), out = V(...face(am, am, Z_BOT + 0.25, 0)).sub(c).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), out);
    B.dark.add(new THREE.BoxGeometry(0.13, 0.08, 0.1), new THREE.Matrix4().compose(c, q, V(1, 1, 1)));
    B.dark.add(new THREE.CylinderGeometry(0.035, 0.032, 0.16, 16), new THREE.Matrix4().compose(c.clone().addScaledVector(out, 0.11), q, V(1, 1, 1)));
    B.trim.add(...strut(c, V(...face(am + 0.35, am, -0.3, WALL)), 0.008, 6));
  }

  for (const [k, b] of Object.entries(B)) if (b.p.length) group.add(b.mesh(mats[k]));
  group.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  // 地球からの照り返し（窓から入る青白い光）と、船内の弱い灯り
  const earthGlow = new THREE.PointLight(0xa8c4ff, 0.5, 4, 2);
  earthGlow.position.set(0, 0, Z_BOT + 0.15);
  const cabin = new THREE.PointLight(0xfff1dc, 0.2, 3, 2);
  cabin.position.set(0, 0, Z_TOP - 0.1);
  group.add(earthGlow, cabin);

  return {
    group,
    /** 毎フレーム呼ぶ（いまは動くものが無い） */
    update() {},
    /** 地球からの照り返しの強さ（0〜1。夜の側では 0 に近づける） */
    setEarthLight(x) { earthGlow.intensity = 0.5 * Math.max(0, Math.min(1, x)); },
  };
}
