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
import { screenAtlas, buttonPanelTexture, SCREEN_KINDS, tube, sagPoints } from './issModules.js';
import { keyboardTexture, softBox, surfaceGrain, threads } from './issCabinSurface.js';
import { cupolaLight } from './issCupolaLight.js';

// 外観のモデルのキューポラと同じ寸法 [m]（目から測った高さ。上 = 天頂の側）
const Z_TOP = 0.7;                // トランクウィリティの外壁（ここから真下の窓の面まで 1.5 m = 公表の高さ。ESA の諸元）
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

const BOLT_ROWS = [[0.49, 40], [0.56, 44]];
// 枠の地は暗い塗装。ガラスの押さえと継ぎ目で光を拾い、ボルトの根元に小さい陰を落とす。
function frameMap(round) {
  return canvasTexture(round ? 512 : 128, 512, (c, w, h) => {
    if (round) {
      c.translate(w / 2, h / 2);
      const scale = w / (2 * (R_BOT - WALL));
      c.scale(scale, scale);
      const g = c.createRadialGradient(0, 0, 0.42, 0, 0, 0.73);
      for (const [t, color] of [[0, '#202328'], [0.1, '#282a31'], [0.16, '#3c3e42'], [0.31, '#34363b'], [0.58, '#2d3036'], [0.64, '#26282e'], [0.66, '#36383d'], [0.84, '#34363b'], [1, '#202329']]) g.addColorStop(t, color);
      c.fillStyle = g; c.fillRect(-1, -1, 2, 2);
      for (const [r, n] of BOLT_ROWS) for (let i = 0; i < n; i++) {
        const a = (i + 0.5) / n * 2 * Math.PI;
        c.fillStyle = '#121418ae'; c.beginPath(); c.arc(r * Math.cos(a), r * Math.sin(a), 0.009, 0, 7); c.fill();
      }
    } else {
      const g = c.createLinearGradient(0, 0, 0, h);
      for (const [t, color] of [[0, '#282b30'], [0.22, '#393c40'], [0.54, '#303338'], [0.82, '#27292e'], [0.94, '#212429'], [1, '#323439']]) g.addColorStop(t, color);
      c.fillStyle = g; c.fillRect(0, 0, w, h);
      c.fillStyle = '#17191e'; c.fillRect(0, 38, w, 8);
      c.fillStyle = '#494d53'; c.fillRect(0, 46, w, 4);
    }
  }, { repeat: false });
}

/** ボルトの頭: 底の半径 r の六角形から、高さ h の頂点へすぼまる低い錐（+Y 向き。三角形 6 枚。法線は丸みを帯びた頭に見えるよう傾ける） */
function boltHead(r = 0.0042, h = 0.0035) {
  const pos = [0, h, 0], nor = [0, 1, 0], idx = [];
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a), k = Math.hypot(1, 0.9);
    pos.push(r * c, 0, r * s); nor.push(c / k, 0.9 / k, s / k);
    idx.push(0, 1 + (i + 1) % 6, 1 + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** 角の丸い四角の輪郭（中心が原点、半分の幅 h、角の丸み r） */
function roundedSquare(h, r, n = 9) {
  const out = [];
  for (let c = 0; c < 4; c++) {
    const cx = [1, -1, -1, 1][c] * (h - r), cy = [1, 1, -1, -1][c] * (h - r);
    for (let i = 0; i <= n; i++) { const a = c * Math.PI / 2 + i / n * Math.PI / 2; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  }
  return out;
}

// 光を焼くための小分け。輪郭はそのままに、押さえの丸みと断面の銀色の層で法線を傾ける。
// 各組は幅に沿った位置と傾き。断面はガラスの側ほど奥になる。
const frameProfile = [[0, 0], [0.23, 0], [0.5, 0], [0.76, 0], [0.9, 0], [0.966, 0.09], [1, 0.86]];
const revealProfile = [[0, -0.32], [0.28, 0], [0.36, -0.21], [0.45, 0.08], [0.57, 0], [0.67, -0.18], [0.74, 0.06], [0.8, 0], [1, 0]];
function frameStrip(b, a, c, d, e, profile = frameProfile, cols = 7) {
  const [p, q, r, s] = [a, c, d, e].map(x => new THREE.Vector3(...x));
  const along = q.clone().sub(p).normalize();
  const n = along.clone().cross(s.clone().sub(p)).normalize();
  const bevel = n.clone().cross(along);
  const start = b.p.length / 3;
  for (const [j, [t, slope]] of profile.entries()) {
    const left = p.clone().lerp(s, t), right = q.clone().lerp(r, t);
    const normal = n.clone().addScaledVector(bevel, slope).normalize();
    for (let i = 0; i <= cols; i++) {
      const point = left.clone().lerp(right, i / cols);
      b.p.push(point.x, point.y, point.z);
      b.n.push(normal.x, normal.y, normal.z);
      b.u.push(i / cols, t);
      if (i && j) {
        const k = start + j * (cols + 1) + i, prev = k - cols - 1;
        b.i.push(prev - 1, prev, k, prev - 1, k, k - 1);
      }
    }
  }
}

/**
 * キューポラの中を作る。
 * @returns {{ group: THREE.Group, update(dt: number, time: number): void, setEarthLight(x: number, light?: object): void, setCabinLight(level: number): void }}
 *   group は、目を原点にして置く（−Z を地球の向き、+Y を進行方向に合わせる）。外観のモデルは、
 *   createIss().cupola.eye が同じ点に来るように置く。
 */
export function createCupola({ open = false } = {}) {
  const group = new THREE.Group();
  const std = o => new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0, side: THREE.DoubleSide, ...o });
  const light = cupolaLight(Z_BOT - 0.02, 0.42), grain = surfaceGrain(false);
  const steel = { roughnessMap: grain };
  const painted = round => std({ map: frameMap(round), roughnessMap: grain, metalness: 0.09, roughness: 0.74 });
  const pouch = canvasTexture(256, 192, (c, w, h) => {
    c.fillStyle = '#a68767'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#715c48'; c.fillRect(13, 77, w - 26, 9);
    c.fillStyle = '#b09576'; c.fillRect(13, 68, w - 26, 12);
    threads(c, w, h, true);
    c.beginPath(); c.roundRect(10, 10, w - 20, h - 20, 12);
    c.strokeStyle = '#806950'; c.lineWidth = 4; c.stroke();
    c.beginPath(); c.roundRect(15, 15, w - 30, h - 30, 10);
    c.setLineDash([4, 3]); c.strokeStyle = '#ceb89b'; c.lineWidth = 1.5; c.stroke();
  });
  const mats = {
    frame: painted(false),
    ring: painted(true),
    glass: light.glass,
    band: std({ color: 0x393c42, roughness: 0.76, roughnessMap: grain }),
    top: std({ color: 0xa5a9ae, roughness: 0.78 }),
    reveal: std({ map: revealTexture(), roughness: 0.36, metalness: 0.42 }),
    bolt: std({ ...steel, color: 0xc3c6c9, roughness: 0.39, metalness: 0.71 }),
    trim: std({ ...steel, color: 0x93979e, roughness: 0.46, metalness: 0.6 }),
    dark: std({ color: 0x25272a, roughness: 0.71, roughnessMap: grain }),
    rail: std({ ...steel, color: 0x449ace, roughness: 0.46, metalness: 0.34 }),
    cable: std({ color: 0xe2e1da, roughness: 0.7 }),
    tan: std({ map: pouch, roughness: 1 }),
    keyboard: std({ map: keyboardTexture(), roughness: 0.65 }),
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
  /** 同じく目のほうを向き、「上」（ey）を地球の側（−Z）に取る置き方（操作卓の機器。写真で、操作卓の上は地球の側） */
  const facingDown = (p, toward = V(0, 0, 0)) => {
    const ez = toward.clone().sub(p).normalize(), ex = new THREE.Vector3().crossVectors(V(0, 0, -1), ez).normalize(), ey = new THREE.Vector3().crossVectors(ez, ex);
    return { ex, ey, ez, q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, ey, ez)) };
  };
  const box = (b, p, sx, sy, sz, q) => b.add(new THREE.BoxGeometry(sx, sy, sz), new THREE.Matrix4().compose(p, q, V(1, 1, 1)));
  const screen = (c, ex, ey, w, h, kind) => {
    const u0 = kind / SCREEN_KINDS, u1 = (kind + 1) / SCREEN_KINDS;
    const P = (a, b2) => c.clone().addScaledVector(ex, a * w / 2).addScaledVector(ey, b2 * h / 2).toArray();
    quad(B.display, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [u0, 0, u1, 0, u1, 1, u0, 1]);
  };
  /** たるんだケーブル: p0 から p1 へ、bulge（ベクトル）の向きにふくらんだ弧（周 4 角・6 区切りの 1 本の管） */
  const cable = (b, p0, p1, bulge, r = 0.006, n = 6) => tube(b, sagPoints(p0, p1, bulge, n), r, 4);
  /**
   * 小さなボルト（面から少し出た、銀色の頭）を、点 p に、向き n で置く。頭は、六角形の低い錐（三角形 6 枚）。
   * 写真（iss036e029210）のボルトは、径 1 cm ほどの小さな頭。円柱（ふた付き、24 枚）より軽く、目の位置からは見分けがつかない
   */
  const bolt = (p, n) => B.bolt.add(boltHead(), new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), n), V(1, 1, 1)));

  // ---- 窓の枠: 六角錐台の 6 つの面と、台形の窓 ----
  for (let k = 0; k < 6; k++) {
    const a0 = k * Math.PI / 3, a1 = a0 + Math.PI / 3, am = (a0 + a1) / 2, inset = 0.2;
    // 面の四隅（上 = 境目、下 = 窓の面）と、窓の四隅（外観のモデルのガラスと同じ位置）
    const O = [face(a0, am, Z_MID), face(a1, am, Z_MID), face(a1, am, Z_BOT), face(a0, am, Z_BOT)];
    const I = [face(a0 + inset * 0.7, am, Z_MID - 0.1), face(a1 - inset * 0.7, am, Z_MID - 0.1), face(a1 - inset, am, Z_BOT + 0.1), face(a0 + inset, am, Z_BOT + 0.1)];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      frameStrip(B.frame, O[i], O[j], I[j], I[i]);
    }
    // 窓の縁の断面（縞の模様。内側 = v 0、外側 = v 1）: 窓の四隅を、壁の外側の面までつなぐ
    const X = [face(a0 + inset * 0.7, am, Z_MID - 0.1, -0.02), face(a1 - inset * 0.7, am, Z_MID - 0.1, -0.02), face(a1 - inset, am, Z_BOT + 0.1, -0.02), face(a0 + inset, am, Z_BOT + 0.1, -0.02)];
    light.aperture(I);
    quad(B.glass, ...I.map((p, i) => V(...p).lerp(V(...X[i]), 0.61).toArray()));
    for (let i = 0; i < 4; i++) frameStrip(B.reveal, I[i], I[(i + 1) % 4], X[(i + 1) % 4], X[i], revealProfile, 4);
    // 窓の縁に並ぶボルト（写真では、窓のまわりを 2 列で囲む）。面の内向きの法線の向きに、少しだけ出す
    const n = new THREE.Vector3().crossVectors(V(...O[1]).sub(V(...O[0])), V(...O[3]).sub(V(...O[0]))).normalize();
    if (n.dot(V(...O[0])) > 0) n.negate();
    const cI = I.reduce((s, p) => s.add(V(...p)), V(0, 0, 0)).multiplyScalar(0.25);
    for (const [off, step] of [[0.03, 0.055], [0.07, 0.09]]) for (let i = 0; i < 4; i++) {
      const p0 = V(...I[i]), p1 = V(...I[(i + 1) % 4]), len = p0.distanceTo(p1), m = Math.max(2, Math.round(len / step));
      for (let j = 0; j < m; j++) {
        const p = p0.clone().lerp(p1, (j + 0.5) / m), out = p.clone().sub(cI);
        out.addScaledVector(n, -out.dot(n)).normalize();
        bolt(p.addScaledVector(out, off).addScaledVector(n, 0.0005), n);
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
    B.glass.add(new THREE.CircleGeometry(0.42, 80), TRS(0, 0, Z_BOT - 0.012));
    const ring = new THREE.RingGeometry(0.42, R_BOT - WALL, 80, 6);
    B.ring.add(ring, TRS(0, 0, Z_BOT + 0.01));
    B.trim.add(new THREE.TorusGeometry(0.43, 0.022, 8, 80), TRS(0, 0, Z_BOT + 0.02));
    // 丸い窓の縁の断面（縞）。円筒の v は高さに沿う（上 = 内側）
    B.reveal.add(new THREE.CylinderGeometry(0.42, 0.42, 0.08, 80, 1, true), TRS(0, 0, Z_BOT - 0.03, -Math.PI / 2, 0, 0));
    for (const [r, m] of BOLT_ROWS) for (let j = 0; j < m; j++) {
      const a = (j + 0.5) / m * 2 * Math.PI;
      bolt(V(r * Math.cos(a), r * Math.sin(a), Z_BOT + 0.0105), V(0, 0, 1));
    }
  }
  // 円筒の部分（境目から、トランクウィリティの外壁まで）
  B.band.add(new THREE.CylinderGeometry(R_MID - WALL, R_MID * Math.cos(Math.PI / 6), Z_TOP - Z_MID, 36, 4, true), TRS(0, 0, (Z_TOP + Z_MID) / 2, Math.PI / 2, 0, 0));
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
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bolt(V(x * (PORT + 0.045), y * (PORT + 0.045), Z_TOP - 0.1255), V(0, 0, -1));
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
  // 写真では、操作卓の「上」は地球の側（真下の丸い窓の側）: 表示器が窓の前の高い所に、その下（トランクウィリティの側）に
  // ノートパソコン、さらに下に、黒い机の板が操作卓の幅いっぱいに張り出し、その上に操作盤・操作桿・ノートパソコンの本体が載る。
  // 机の下は、機器とケーブルの詰まった台で、円筒の壁へつながる。
  {
    const A = -Math.PI / 2;
    for (const [i, da] of [-0.42, 0, 0.42].entries()) {
      const c = pol(A + da, 0.97, -0.2), { ex, ey, ez, q } = facingDown(c);
      box(B.dark, c, 0.3, 0.23, 0.05, q);
      screen(c.clone().addScaledVector(ez, 0.0255), ex, ey, 0.24, 0.18, [2, 0, 2][i]);
      B.trim.add(...strut(c.clone().addScaledVector(ez, -0.025), pol(A + da * 0.9, 1.22, 0.02), 0.012, 6));
    }
    // ここから下は、ノートパソコンの画面の中心 c0 と、その向き（ex = 目から見て右、ey = 上 = 地球の側、ez = 目へ向かう向き）で置く
    const c0 = pol(A, 0.98, 0.1), { ex, ey, ez, q } = facingDown(c0);
    const at = (x, y, z) => c0.clone().addScaledVector(ex, x).addScaledVector(ey, y).addScaledVector(ez, z);
    // ノートパソコン（画面と、机の上の本体）
    const basis = new THREE.Matrix4().makeBasis(ex, ey, ez);
    B.dark.add(softBox(0.34, 0.23, 0.014, 0.006), basis.setPosition(c0));
    screen(at(0, 0, 0.008), ex, ey, 0.3, 0.19, 0);
    B.dark.add(softBox(0.34, 0.016, 0.24, 0.007), basis.setPosition(at(0, -0.125, 0.12)));
    quad(B.keyboard, at(-0.15, -0.115, 0.22), at(0.15, -0.115, 0.22), at(0.15, -0.115, 0.02), at(-0.15, -0.115, 0.02));
    // 机の板（黒）と、前の縁の垂れ、縁に並ぶ白い面ファスナーの小片
    box(B.dark, at(0, -0.148, -0.02), 1.2, 0.03, 0.4, q);
    box(B.dark, at(0, -0.18, 0.175), 1.2, 0.06, 0.02, q);
    for (let i = 0; i < 9; i++) box(B.cable, at(-0.52 + i * 0.13, -0.175, 0.187), 0.03, 0.028, 0.004, q);
    // 机の下の台（壁までつながる箱）と、その前の面の点検口、垂れ下がるケーブル
    box(B.dark, at(0, -0.34, -0.12), 0.9, 0.34, 0.3, q);
    for (const x of [-0.25, 0.2]) box(B.trim, at(x, -0.32, 0.032), 0.32, 0.2, 0.01, q);
    for (const [x0, x1, m] of [[-0.35, -0.05, 'cable'], [0.05, 0.3, 'cable'], [-0.1, 0.4, 'dark']]) cable(B[m], at(x0, -0.165, 0.1), at(x1, -0.3, 0.035), ez.clone().multiplyScalar(0.05).addScaledVector(ey, -0.04), 0.006);
    // 押しボタンの操作盤（机の左。面を、目と机の上の間の向きへ起こす）
    {
      const nz = ey.clone().multiplyScalar(0.55).addScaledVector(ez, 0.85).normalize(), ny = new THREE.Vector3().crossVectors(nz, ex);
      const qp = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, ny, nz)), c = at(-0.47, -0.07, 0.03);
      box(B.dark, c, 0.3, 0.17, 0.1, qp);
      const f = c.clone().addScaledVector(nz, 0.051), P = (a, b2) => f.clone().addScaledVector(ex, a * 0.14).addScaledVector(ny, b2 * 0.075).toArray();
      quad(B.buttons, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1));
    }
    // 平行に動かす操作桿（机の上の銀色の箱と、T 字のつまみ）
    {
      const c = at(-0.26, -0.08, 0.1), k = c.clone().addScaledVector(ey, 0.05);
      box(B.bolt, c, 0.13, 0.1, 0.12, q);
      B.dark.add(...strut(k, k.clone().addScaledVector(ey, 0.05), 0.016, 8));
      B.dark.add(...strut(k.clone().addScaledVector(ey, 0.05).addScaledVector(ex, -0.045), k.clone().addScaledVector(ey, 0.05).addScaledVector(ex, 0.045), 0.011, 6));
    }
    // 回す操作桿（机の右。黒い台から、上へ起きた握り）
    {
      const c = at(0.3, -0.1, 0.08);
      box(B.dark, c, 0.09, 0.06, 0.09, q);
      B.dark.add(...strut(c.clone().addScaledVector(ey, 0.03), c.clone().addScaledVector(ey, 0.16).addScaledVector(ez, 0.03), 0.022, 8));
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
    const m = new THREE.Matrix4().makeRotationFromQuaternion(q);
    B.tan.add(softBox(0.17, 0.12, 0.05, 0.02), m.setPosition(c));
    const flap = c.clone().add(V(0, 0, 0.07)).addScaledVector(c.clone().setZ(0).normalize(), -0.02);
    B.tan.add(softBox(0.14, 0.1, 0.045, 0.017), m.setPosition(flap));
  }
  // カメラ（大きなレンズ）: 窓の 1 枚の前に、腕で留めてある
  {
    const am = 11 * Math.PI / 6, c = pol(am, 0.6, -0.5), out = V(...face(am, am, Z_BOT + 0.25, 0)).sub(c).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), out);
    B.dark.add(new THREE.BoxGeometry(0.13, 0.08, 0.1), new THREE.Matrix4().compose(c, q, V(1, 1, 1)));
    B.dark.add(new THREE.CylinderGeometry(0.035, 0.032, 0.16, 16), new THREE.Matrix4().compose(c.clone().addScaledVector(out, 0.11), q, V(1, 1, 1)));
    B.trim.add(...strut(c, V(...face(am + 0.35, am, -0.3, WALL)), 0.008, 6));
  }

  for (const [k, b] of Object.entries(B)) if (b.p.length) {
    const mesh = b.mesh(mats[k]);
    if (k !== 'glass') {
      light.bake(mesh, k);
      mesh.castShadow = mesh.receiveShadow = true;
    }
    group.add(mesh);
  }
  return {
    group,
    update() {},
    setEarthLight: light.setEarthLight,
    setCabinLight: light.setCabinLight,
  };
}
