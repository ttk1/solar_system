// Orion の機内（パイロット視点）。船長席（前列の左）に寝た目の位置から、機内をぐるりと見回せる。
//
// 配置は、公開されている写真と NASA の説明に合わせてある（出典と、推定で埋めた所の一覧は docs/mission.md）:
//   ・座席は、背中を底（耐熱シールドの側）に向けて仰向けに寝る向き。顔は頂部（ドッキング用のトンネル）を向く。
//   ・頭の側の斜めの壁（黒い内張りの帯）に、窓が 4 つ横に並ぶ。
//   ・顔の前（頂部の側）に、表示装置 3 面とスイッチ盤 7 枚の計器盤が、天井から吊ってある。
//     窓は、計器盤の向こう（頭の上の側）に見える。
//   ・前列が船長（左）とパイロット（右）、後列（足の側）がミッションスペシャリスト 2 人。
//   ・側面ハッチは乗員の右側。ハッチから見ると、前列が左・後列が右になる。
// 機内に描く文字（表示装置・スイッチの札）は、すべて英語（実機で使う略号）。ロゴ・ワッペンは入れていない。
// 乗組員（人の形・与圧服・ヘルメット）は描かない。座席は空で、ベルトを当て物の上に置いてある。
//
// 座標（公開の決まり）: 原点 = 目の位置、−Z = 目から、船長の前の窓の中心への向き、+Y = 頭の上、+X = 右。
// 中身は「機体の座標」（+Y が頂部、−Z が頭の側、乗員の右が −X）で作り、cabin グループで目の座標へ写す。
// 視点を変えても（setViewpoint）向きは変わらず、目の位置だけが動く。
//
// 光: 材質は光を受ける（MeshStandardMaterial）。窓の穴のあいた壁が太陽の光をさえぎって影を落とすので、
// 窓から入った光が、窓の形のまま内壁や計器盤に当たって動く（js/mission/lighting.js の太陽の影）。
// 機内灯と表示装置の光は、このファイルの中で置く。

import * as THREE from '../../vendor/three/three.module.js';
import { rng, canvasTexture, mottle, Builder, TRS, strut, revolve, windowShape } from './kit.js';

const D = Math.PI / 180;

// ---- 与圧室の形（機体の座標） ----
// 壁は円錐（軸からの傾き 約 33°。Orion の外形は 32.5°）。見える範囲は、床（y = FLOOR）から天井（y = YC）まで
const R0 = 2.3, SLOPE = (2.3 - 0.62) / 2.6;            // y = 0 での半径と、高さ 1 m あたりに細くなる量
const HALF = Math.atan(SLOPE), CH = Math.cos(HALF), SH = Math.sin(HALF);
const rAt = y => R0 - SLOPE * y;
const YB = 0.4, YC = 2.0, FLOOR = 0.45;                // 壁を作る範囲の下端、天井（前方隔壁）、床
const RT = 0.46, RTO = 0.72, TUNNEL_TOP = 2.62;        // トンネルの内側の半径、口の輪の外側の半径、ハッチの高さ
const BAND_AZ = 75 * D, BAND_Y = 1.1;                  // 窓のまわりの黒い内張りの範囲（方位角 ±75°、この高さより上）
const HATCH_AZ = -97 * D, HATCH_HALF = 0.36, HATCH_Y0 = 1.05, HATCH_Y1 = 1.85;   // 側面ハッチ（乗員の右）

/** 壁の上の点。az は頭の側（−Z）を 0 として、乗員の左（+X）へ回る方位角。inset は壁から内側へ離す距離 */
function wallPoint(az, y, inset = 0, out = new THREE.Vector3()) {
  const s = Math.sin(az), c = Math.cos(az), r = rAt(y);
  return out.set(s * (r - inset * CH), y - inset * SH, -c * (r - inset * CH));
}
/** 壁の、内向きの法線 */
function wallNormal(az, out = new THREE.Vector3()) {
  return out.set(-Math.sin(az) * CH, -SH, Math.cos(az) * CH);
}
/** 壁に取り付ける物の行列: x = 方位角が増える向き、y = 壁に沿って上、z = 内向き */
function wallFrame(az, y, inset = 0) {
  const n = wallNormal(az), t = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
  return new THREE.Matrix4().makeBasis(t, new THREE.Vector3().crossVectors(n, t), n).setPosition(wallPoint(az, y, inset));
}

// 窓: az（方位角）、y（中心の高さ）、wb・wt（下・上の幅）、h（斜面に沿った高さ）、r（角の丸み）
const WINDOWS = [
  { az: 15 * D, y: 1.42, wb: 0.50, wt: 0.43, h: 0.48, r: 0.08 },        // 前・左（船長の前）
  { az: -15 * D, y: 1.42, wb: 0.50, wt: 0.43, h: 0.48, r: 0.08 },       // 前・右（パイロットの前）
  { az: 52 * D, y: 1.42, wb: 0.58, wt: 0.49, h: 0.52, r: 0.09 },        // 側面・左
  { az: -52 * D, y: 1.42, wb: 0.58, wt: 0.49, h: 0.52, r: 0.09 },       // 側面・右
];
/** 窓の輪郭（grow だけ外へ広げたもの）を、(方位角, 高さ) の点の列にする */
function windowOutline(w, grow = 0, n = 10) {
  const s = windowShape(w.wb + grow * 2, w.wt + grow * 2, w.h + grow * 2, Math.max(0.01, w.r + grow));
  return s.getPoints(n).map(p => [w.az + p.x / rAt(w.y), w.y + p.y * CH]);
}

// ---- 目の位置（機体の座標）と、視線の向き ----
// 船長は、前・左の窓の真下に寝ている。視線の基準（−Z）は、席の目から、その窓の中心への向き
const WIN0 = wallPoint(WINDOWS[0].az, WINDOWS[0].y);
const SEAT_X = WIN0.x;                                  // 席の左右の位置（機体の軸から）
const EYE_Y = 0.95, EYE_Z = -0.82;                      // 前列の目の高さと、頭の側への位置
const EYES = { seat: new THREE.Vector3(SEAT_X, EYE_Y, EYE_Z) };
const GAZE = WIN0.clone().sub(EYES.seat).normalize();   // x 成分は 0
EYES.window = WIN0.clone().addScaledVector(GAZE, -0.28);   // 窓に顔を寄せた位置（同じ視線の上）
// 寝た姿勢のものを置く向き: 手元の +X → 乗員の右（−X）、+Y → 頭の側（−Z）、+Z → 背中の側（−Y）
const LYING = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0)));

/** 三角形の向きを、内向き（基準の法線の側）にそろえる。法線は与えた関数から */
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
function buildWall() {
  const NA = 96, NY = 16, da = Math.PI * 2 / NA, dy = (YC - YB) / NY;
  const pos = [], uv = [];
  const p = new THREE.Vector3();
  const put = (az, y) => { wallPoint(az, y, 0, p); pos.push(p.x, p.y, p.z); uv.push(az * 1.55, y * 0.95); };
  // 窓ごとの、格子にそろえた囲み（方位角と高さの番号の範囲）
  const boxes = WINDOWS.map(w => {
    const half = (w.wb / 2 + 0.11) / rAt(w.y), hy = (w.h / 2 + 0.11) * CH;
    return {
      w, a0: Math.floor((w.az - half) / da + 1e-6), a1: Math.ceil((w.az + half) / da - 1e-6),
      y0: Math.max(0, Math.floor((w.y - hy - YB) / dy)), y1: Math.min(NY, Math.ceil((w.y + hy - YB) / dy)),
    };
  });
  const inBox = (ia, iy) => boxes.some(b => ia >= b.a0 && ia < b.a1 && iy >= b.y0 && iy < b.y1);
  for (let ia = -NA / 2; ia < NA / 2; ia++) {
    for (let iy = 0; iy < NY; iy++) {
      if (inBox(ia, iy)) continue;
      const a0 = ia * da, a1 = a0 + da, y0 = YB + iy * dy, y1 = y0 + dy;
      put(a0, y0); put(a1, y0); put(a1, y1); put(a0, y0); put(a1, y1); put(a0, y1);
    }
  }
  for (const b of boxes) {
    const k = rAt(b.w.y);                               // 方位角 → 長さ（割り方を素直にするため）
    const Y = j => YB + j * dy;
    const outer = [];
    for (let i = b.a0; i <= b.a1; i++) outer.push(new THREE.Vector2(i * da * k, Y(b.y0)));
    for (let j = b.y0 + 1; j <= b.y1; j++) outer.push(new THREE.Vector2(b.a1 * da * k, Y(j)));
    for (let i = b.a1 - 1; i >= b.a0; i--) outer.push(new THREE.Vector2(i * da * k, Y(b.y1)));
    for (let j = b.y1 - 1; j > b.y0; j--) outer.push(new THREE.Vector2(b.a0 * da * k, Y(j)));
    const shape = new THREE.Shape(outer);
    shape.holes.push(new THREE.Path(windowOutline(b.w, 0, 10).map(q => new THREE.Vector2(q[0] * k, q[1]))));
    const g = new THREE.ShapeGeometry(shape).toNonIndexed();
    const gp = g.attributes.position;
    for (let i = 0; i < gp.count; i++) put(gp.getX(i) / k, gp.getY(i));
    g.dispose();
  }
  const geo = finishInward(pos, uv, inwardAt);
  // 色: 窓のまわりは黒い内張り、ほかは白い内壁（床に近いほど少し暗く）。三角形ごとに決めて、境目をくっきりさせる
  const gp = geo.attributes.position, col = new Float32Array(gp.count * 3);
  for (let i = 0; i < gp.count; i += 3) {
    const x = (gp.getX(i) + gp.getX(i + 1) + gp.getX(i + 2)) / 3, y = (gp.getY(i) + gp.getY(i + 1) + gp.getY(i + 2)) / 3, z = (gp.getZ(i) + gp.getZ(i + 1) + gp.getZ(i + 2)) / 3;
    const band = Math.abs(Math.atan2(x, -z)) < BAND_AZ && y > BAND_Y;
    for (let j = 0; j < 3; j++) {
      const k = band ? 0.05 : 0.72 + 0.28 * Math.min(1, (gp.getY(i + j) - YB) / 0.7);
      col[(i + j) * 3] = k; col[(i + j) * 3 + 1] = k; col[(i + j) * 3 + 2] = band ? k * 1.06 : k;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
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
function windowPane(w, grow, inset) {
  const k = rAt(w.y);
  const g = new THREE.ShapeGeometry(new THREE.Shape(windowOutline(w, grow, 10).map(q => new THREE.Vector2(q[0] * k, q[1])))).toNonIndexed();
  const gp = g.attributes.position, pos = [], uv = [], p = new THREE.Vector3();
  for (let i = 0; i < gp.count; i++) {
    const az = gp.getX(i) / k, y = gp.getY(i);
    wallPoint(az, y, inset, p); pos.push(p.x, p.y, p.z);
    uv.push((az - w.az) * k / w.wb + 0.5, (y - w.y) / (w.h * CH) + 0.5);
  }
  g.dispose();
  return finishInward(pos, uv, inwardAt);
}
/** 壁に沿った四角い当て板（当て布・ハッチなど）。方位角 az0〜az1、高さ y0〜y1、壁から inset だけ内側 */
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
// 計器盤の割り付け（模様と立体の両方が、同じ表を使う）
// ---------------------------------------------------------------------------
// 盤の大きさ [m] と、模様の画素数。画素の x は乗員の左 → 右、y は頭の側 → 足の側
const CON = { W: 1.44, H: 0.4275, TW: 2048, TH: 608, DUX: [156, 789, 1422], DUW: 469, DUY: 18, DUH: 384 };
const conX = px => (px / CON.TW - 0.5) * CON.W, conY = py => (0.5 - py / CON.TH) * CON.H;
const SCREEN_W = 0.27, SCREEN_HT = 0.2025;              // 画面の大きさ [m]（4:3）
const SW_LABELS = [
  'DU 1', 'DU 2', 'DU 3', 'PDU A', 'PDU B', 'GPS', 'IMU', 'ST TRK', 'CAB FAN', 'CO2', 'O2', 'N2', 'H2O', 'SUIT', 'GLY', 'RAD',
  'S-BAND', 'UHF', 'AUD A', 'AUD B', 'VOX', 'ICOM', 'CAM', 'REC', 'RCS A', 'RCS B', 'CM RCS', 'OMS-E', 'AUX', 'TVC', 'HTR A', 'HTR B',
  'FLOOD', 'PNL', 'DIM', 'SIG', 'BATT 1', 'BATT 2', 'BATT 3', 'BATT 4', 'BUS A', 'BUS B', 'SAW 1', 'SAW 2', 'SAW 3', 'SAW 4', 'XTIE', 'GND',
  'PYRO A', 'PYRO B', 'ARM', 'SAFE', 'FBC', 'DROGUE', 'MAIN', 'CMUS',
];
/** スイッチの位置の表: { px, py, striped（黄黒の縞の保護枠）, label } */
function consoleSwitches() {
  const out = [];
  let li = 0;
  const push = (px, py, striped = false) => out.push({ px, py, striped, label: SW_LABELS[li++ % SW_LABELS.length] });
  for (let s = 0; s < 3; s++) for (let k = 0; k < 8; k++) push(CON.DUX[s] + 40 + k * 55.5, 528);            // 画面の下の盤 3 枚
  for (const x0 of [625, 1258]) for (let j = 0; j < 3; j++) for (let i = 0; i < 2; i++) push(x0 + 47 + i * 70, 232 + j * 68);   // 画面の間の盤
  for (const x0 of [0, 1892]) for (let j = 0; j < 4; j++) for (let i = 0; i < 2; i++) push(x0 + 43 + i * 70, 190 + j * 84);     // 両端の盤
  for (const x0 of [625, 1258]) for (let i = 0; i < 2; i++) push(x0 + 47 + i * 70, 528, true);               // 火工品（縞の枠）
  return out;
}
const CON_KNOBS = [[707, 84], [1340, 84], [78, 84], [1970, 84]];        // 回すつまみ（画素）
const CON_PANELS = [                                                   // スイッチ盤 7 枚: [x, y, 幅, 高さ, 題]
  [4, 8, 148, 592, 'LIGHTING'], [1896, 8, 148, 592, 'AUDIO'],
  [629, 8, 156, 592, 'C&W'], [1262, 8, 156, 592, 'SM POWER'],
  [160, 412, 461, 188, 'AVIONICS'], [793, 412, 461, 188, 'ECLSS'], [1426, 412, 461, 188, 'PROP / COMM'],
];

// ---------------------------------------------------------------------------
// 模様
// ---------------------------------------------------------------------------
const LABEL_FONT = 'Arial, "Liberation Sans", "DejaVu Sans", sans-serif';
function textures() {
  // 内壁: 白い当て板。継ぎ目・留め具・面ファスナーの小片・小さな札（文字は無い）
  const wall = canvasTexture(1024, 1024, (ctx, w, h) => {
    const r = rng(131);
    ctx.fillStyle = '#d6d7d3'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 400, q => { const l = 190 + q() * 50; return [l, l, l - 3]; }, 0.16, 20, 110);
    const c = 256;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const x = i * c, y = j * c;
      const g = ctx.createLinearGradient(x, y, x, y + c);
      g.addColorStop(0, 'rgba(255,255,255,0.10)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.07)');
      ctx.fillStyle = g; ctx.fillRect(x + 4, y + 4, c - 8, c - 8);
      ctx.strokeStyle = 'rgba(70,72,78,0.55)'; ctx.lineWidth = 3; ctx.strokeRect(x + 1, y + 1, c - 2, c - 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5; ctx.strokeRect(x + 5, y + 5, c - 10, c - 10);
      ctx.fillStyle = 'rgba(120,124,130,0.9)';
      for (const [dx, dy] of [[14, 14], [c - 14, 14], [14, c - 14], [c - 14, c - 14], [c / 2, 14], [c / 2, c - 14]]) {
        ctx.beginPath(); ctx.arc(x + dx, y + dy, 3.6, 0, Math.PI * 2); ctx.fill();
      }
      // 面ファスナーの小片（黒・青・黄）と、白い札
      for (let k = 0; k < 3; k++) {
        if (r() < 0.28) {
          const q = r();
          ctx.fillStyle = q < 0.4 ? 'rgba(24,26,32,0.92)' : q < 0.75 ? 'rgba(36,70,150,0.9)' : 'rgba(214,180,48,0.92)';
          ctx.fillRect(x + 30 + r() * (c - 110), y + 30 + r() * (c - 90), 26 + r() * 30, 16 + r() * 12);
        }
      }
      if (r() < 0.25) {
        const lx = x + 36 + r() * (c - 130), ly = y + 40 + r() * (c - 110);
        ctx.fillStyle = '#f4f4ee'; ctx.fillRect(lx, ly, 54, 22);
        ctx.strokeStyle = 'rgba(60,60,60,0.6)'; ctx.lineWidth = 1; ctx.strokeRect(lx + 0.5, ly + 0.5, 53, 21);
        ctx.fillStyle = 'rgba(40,40,40,0.7)';
        for (let k = 0; k < 3; k++) ctx.fillRect(lx + 5, ly + 5 + k * 5, 20 + r() * 22, 1.5);
      }
    }
  });
  // 計器盤の面: 黒いスイッチ盤 7 枚（白い札）と、表示装置 3 面の枠の地。
  // 実機（飛行中の写真 art002e004439・art002e042105）は、盤の地が黒く、札が盤の中の灯りで橙に光る
  // （実物大模型 jsc2022e044970 の盤は紫がかった紺だが、実機に合わせた）。glow = true で、光る札だけを描く（emissiveMap）
  const drawPanel = (ctx, w, h, glow) => {
    const r = rng(173);
    const ink = glow ? '#ff9a45' : '#eef0f4', inkDim = glow ? 'rgba(255,154,69,0.8)' : 'rgba(242,243,246,0.75)';
    ctx.fillStyle = glow ? '#000' : '#141518'; ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const [x, y, pw, ph, title] of CON_PANELS) {
      if (!glow) {
        ctx.fillStyle = '#25262b'; ctx.fillRect(x, y, pw, ph);
        ctx.strokeStyle = 'rgba(6,6,8,0.95)'; ctx.lineWidth = 3; ctx.strokeRect(x + 1.5, y + 1.5, pw - 3, ph - 3);
        ctx.strokeStyle = 'rgba(150,152,160,0.3)'; ctx.lineWidth = 1; ctx.strokeRect(x + 5.5, y + 5.5, pw - 11, ph - 11);
        ctx.fillStyle = 'rgba(176,180,188,0.9)';
        for (const [dx, dy] of [[11, 11], [pw - 11, 11], [11, ph - 11], [pw - 11, ph - 11]]) { ctx.beginPath(); ctx.arc(x + dx, y + dy, 3.2, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.fillStyle = ink; ctx.font = `bold 15px ${LABEL_FONT}`;
      ctx.fillText(title, x + pw / 2, y + (ph > 300 && pw < 200 ? 28 : 26));
      ctx.strokeStyle = glow ? 'rgba(255,154,69,0.75)' : 'rgba(238,240,244,0.7)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(x + 14, y + 40); ctx.lineTo(x + pw - 14, y + 40); ctx.stroke();
    }
    if (!glow) {
      mottle(ctx, w, h, r, 160, q => { const l = 26 + q() * 26; return [l, l, l + 4]; }, 0.14, 14, 80);
      // 表示装置の枠の地（画面と縁のキーは立体で置く）
      for (const x0 of CON.DUX) { ctx.fillStyle = '#0b0b0d'; ctx.fillRect(x0 + 3, CON.DUY, CON.DUW - 6, CON.DUH); }
    }
    // スイッチ: 保護枠の台と、上の札
    for (const s of consoleSwitches()) {
      if (!glow) {
        if (s.striped) {
          ctx.save(); ctx.beginPath(); ctx.rect(s.px - 24, s.py - 28, 48, 56); ctx.rect(s.px - 18, s.py - 22, 36, 44); ctx.clip('evenodd');
          ctx.fillStyle = '#e2bd1c'; ctx.fillRect(s.px - 24, s.py - 28, 48, 56);
          ctx.strokeStyle = '#111'; ctx.lineWidth = 5;
          for (let k = -80; k < 80; k += 12) { ctx.beginPath(); ctx.moveTo(s.px + k, s.py - 30); ctx.lineTo(s.px + k + 40, s.py + 30); ctx.stroke(); }
          ctx.restore();
        }
        ctx.fillStyle = '#0d0d11'; ctx.fillRect(s.px - 17, s.py - 21, 34, 42);
        ctx.strokeStyle = 'rgba(190,194,202,0.8)'; ctx.lineWidth = 1.5; ctx.strokeRect(s.px - 16.5, s.py - 20.5, 33, 41);
      }
      ctx.fillStyle = ink; ctx.font = `bold 11px ${LABEL_FONT}`;
      ctx.fillText(s.label, s.px, s.py - (s.striped ? 37 : 30));
      ctx.fillStyle = inkDim; ctx.font = `9px ${LABEL_FONT}`;
      ctx.fillText('ON', s.px - 24, s.py - 12); ctx.fillText('OFF', s.px - 25, s.py + 14);
    }
    // 回すつまみの目盛りと札
    for (const [x, y] of CON_KNOBS) {
      ctx.strokeStyle = glow ? 'rgba(255,154,69,0.85)' : 'rgba(238,240,244,0.85)'; ctx.lineWidth = 1.6;
      for (let k = 0; k < 7; k++) {
        const a = Math.PI * (0.8 + 1.4 * k / 6);
        ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * 27, y + Math.sin(a) * 27); ctx.lineTo(x + Math.cos(a) * 33, y + Math.sin(a) * 33); ctx.stroke();
      }
      ctx.fillStyle = ink; ctx.font = `9px ${LABEL_FONT}`;
      ctx.fillText('OFF', x - 38, y + 22); ctx.fillText('MAX', x + 39, y + 22);
    }
    // 警報の押しボタン（左の、画面の間の盤）。光る札の側では、点いている 2 つ（MAIN A・B）だけを明るく
    const lamp = (x, y, text, bg, fg, lit) => {
      if (!glow) {
        ctx.fillStyle = bg; ctx.fillRect(x, y, 64, 32);
        ctx.strokeStyle = 'rgba(200,204,212,0.8)'; ctx.lineWidth = 1.5; ctx.strokeRect(x + 0.5, y + 0.5, 63, 31);
      } else if (lit) { ctx.fillStyle = 'rgba(40,160,90,0.55)'; ctx.fillRect(x + 2, y + 2, 60, 28); }
      ctx.fillStyle = glow && !lit ? 'rgba(255,154,69,0.25)' : fg; ctx.font = `bold 11px ${LABEL_FONT}`; ctx.fillText(text, x + 32, y + 17);
    };
    lamp(641, 140, 'WARNING', '#3a0d0d', '#ff6a5a', false); lamp(709, 140, 'CAUTION', '#3a2c08', '#ffc94a', false);
    lamp(1274, 140, 'MAIN A', '#0d2a18', '#5fe39a', true); lamp(1342, 140, 'MAIN B', '#0d2a18', '#5fe39a', true);
    ctx.fillStyle = ink; ctx.font = `bold 11px ${LABEL_FONT}`;
    ctx.fillText('MASTER ALARM', 707, 186); ctx.fillText('BUS STATUS', 1340, 186);
  };
  const panel = canvasTexture(CON.TW, CON.TH, (ctx, w, h) => drawPanel(ctx, w, h, false), { repeat: false });
  const panelGlow = canvasTexture(CON.TW, CON.TH, (ctx, w, h) => drawPanel(ctx, w, h, true), { repeat: false });
  // 布: 収納袋に使う、織り目のある地
  const fabric = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(191);
    ctx.fillStyle = '#c4c4be'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(r() * w, r() * h, 1 + r() * 9, 1);
      ctx.fillRect(r() * w, r() * h, 1, 1 + r() * 9);
    }
    mottle(ctx, w, h, r, 60, q => { const l = 110 + q() * 60; return [l, l, l - 4]; }, 0.18, 14, 60);
  });
  // 当て布のキルト（縫い目の格子）
  const quilt = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(197);
    ctx.fillStyle = '#cfcfc8'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2200; i++) { ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)'; ctx.fillRect(r() * w, r() * h, 1 + r() * 7, 1); }
    for (let k = 0; k < 2; k++) {
      const y = k * 128;
      const g = ctx.createLinearGradient(0, y, 0, y + 128);
      g.addColorStop(0, 'rgba(0,0,0,0.22)'); g.addColorStop(0.12, 'rgba(255,255,255,0.10)'); g.addColorStop(0.85, 'rgba(0,0,0,0.0)'); g.addColorStop(1, 'rgba(0,0,0,0.22)');
      ctx.fillStyle = g; ctx.fillRect(0, y, w, 128);
    }
    ctx.strokeStyle = 'rgba(60,50,30,0.35)'; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(6, h); ctx.moveTo(w - 6, 0); ctx.lineTo(w - 6, h); ctx.stroke(); ctx.setLineDash([]);
  });
  // 座席の当て物: 白い布。縁の縫い目、中の横の縫い目 2 本、面ファスナーの白い小片（飛行中の写真 art002e025756）。
  // 当て物 1 つの各面に、0〜1 で 1 枚ずつ貼る（softBox の uv）
  const seat = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(199);
    ctx.fillStyle = '#e2e0d8'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) { ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)'; ctx.fillRect(r() * w, r() * h, 1 + r() * 5, 1); }
    mottle(ctx, w, h, r, 40, q => { const l = 200 + q() * 40; return [l, l, l - 6]; }, 0.12, 20, 70);
    // 縫い目で区切られた面のふくらみ（縫い目の際を暗く）
    for (const [y0, y1] of [[0, 0.36], [0.36, 0.68], [0.68, 1]]) {
      const g = ctx.createLinearGradient(0, y0 * h, 0, y1 * h);
      g.addColorStop(0, 'rgba(60,56,48,0.16)'); g.addColorStop(0.15, 'rgba(255,255,255,0.05)'); g.addColorStop(0.85, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(60,56,48,0.14)');
      ctx.fillStyle = g; ctx.fillRect(0, y0 * h, w, (y1 - y0) * h);
    }
    ctx.strokeStyle = 'rgba(96,92,82,0.55)'; ctx.lineWidth = 1.4; ctx.setLineDash([4, 3]);
    ctx.strokeRect(12, 12, w - 24, h - 24);
    for (const y of [0.36, 0.68]) { ctx.beginPath(); ctx.moveTo(12, y * h); ctx.lineTo(w - 12, y * h); ctx.stroke(); }
    ctx.setLineDash([]);
    // 面ファスナーの小片（毛羽立った、少し灰色がかった白）
    for (const [x, y, pw, ph] of [[30, 30, 54, 26], [w - 84, h - 60, 50, 24]]) {
      ctx.fillStyle = 'rgba(205,203,196,0.95)'; ctx.fillRect(x, y, pw, ph);
      for (let i = 0; i < 160; i++) { ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.25)' : 'rgba(120,118,110,0.25)'; ctx.fillRect(x + r() * pw, y + r() * ph, 1, 1); }
    }
  }, { repeat: false });
  // 座席の枠のレール（位置合わせの穴と番号）
  const rail = canvasTexture(32, 512, (ctx, w, h) => {
    ctx.fillStyle = '#b4b7bc'; ctx.fillRect(0, 0, w, h);
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, 'rgba(255,255,255,0.25)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.font = `bold 9px ${LABEL_FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let k = 0; k < 21; k++) {
      const y = 14 + k * 24;
      ctx.fillStyle = '#1a1b1e'; ctx.beginPath(); ctx.arc(11, y, 4.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#2a2c30'; ctx.fillText(String(k + 1), 24, y);
    }
  }, { repeat: false });
  // 収納（壁ぎわの白い箱）: 扉の区切り・取っ手・札
  const locker = canvasTexture(1024, 256, (ctx, w, h) => {
    const r = rng(211);
    ctx.fillStyle = '#d2d3cf'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 160, q => { const l = 185 + q() * 50; return [l, l, l - 3]; }, 0.16, 14, 70);
    for (let i = 0; i < 4; i++) {
      const x = i * 256;
      ctx.strokeStyle = 'rgba(60,62,68,0.7)'; ctx.lineWidth = 3; ctx.strokeRect(x + 4, 8, 248, h - 16);
      ctx.fillStyle = 'rgba(110,114,120,0.9)';
      for (const [dx, dy] of [[14, 18], [242, 18], [14, h - 18], [242, h - 18], [128, 18], [128, h - 18]]) { ctx.beginPath(); ctx.arc(x + dx, dy, 3.4, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#9a9da2'; ctx.fillRect(x + 96, h / 2 - 8, 64, 16);
      ctx.fillStyle = '#e9e9e4'; ctx.fillRect(x + 100, h / 2 - 4, 56, 8);
      if (r() < 0.6) { ctx.fillStyle = r() < 0.5 ? '#e2c544' : '#f4f4ee'; ctx.fillRect(x + 24, 40, 46, 16); ctx.fillStyle = 'rgba(40,40,40,0.7)'; ctx.fillRect(x + 28, 45, 30, 2); ctx.fillRect(x + 28, 50, 22, 2); }
    }
  });
  // 床（アルミの板。継ぎ目・留め具・足もとの収納の扉）
  const floor = canvasTexture(512, 512, (ctx, w, h) => {
    const r = rng(223);
    ctx.fillStyle = '#a4a7aa'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 220, q => { const l = 140 + q() * 60; return [l, l + 1, l + 3]; }, 0.2, 12, 70);
    for (let i = 0; i < 1500; i++) { ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)'; ctx.fillRect(r() * w, r() * h, 6 + r() * 30, 1); }
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const x = i * 256, y = j * 256;
      ctx.strokeStyle = 'rgba(40,42,46,0.8)'; ctx.lineWidth = 3; ctx.strokeRect(x + 2, y + 2, 252, 252);
      ctx.fillStyle = 'rgba(70,72,78,0.9)';
      for (let k = 0; k < 6; k++) for (const [dx, dy] of [[20 + k * 43, 12], [20 + k * 43, 244]]) { ctx.beginPath(); ctx.arc(x + dx, y + dy, 3, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = '#6f7277'; ctx.fillRect(x + 100, y + 118, 56, 20);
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
  return { wall, panel, panelGlow, fabric, quilt, seat, rail, locker, floor, cover, glass };
}

// ---------------------------------------------------------------------------
// 表示装置の画面（値を実際に描く）。文字はすべて英語。単位は米国の有人飛行の運用で使うもの
// （速さ ft/s、高度・距離 海里、加速度 G、気圧 psia、温度 °F）。決めた理由は docs/mission.md
// ---------------------------------------------------------------------------
const SW = 640, SCREEN_H = 480;       // 画面 1 枚の画素数
const MONO = '"DejaVu Sans Mono", "Liberation Mono", Consolas, "Courier New", monospace';
// 配色: 実機の写真（art002e004439。機内灯を消した時の計器盤）では、画面は黒い地に緑の文字と表で、見出しは明るい緑の
// 塗りの帯、姿勢の計器だけが白っぽい丸。それに寄せて緑の濃淡を主にし、橙は注意（噴射中・加速度が高い）にだけ使う（推定）
const C_TEXT = '#a9f7b8', C_DIM = '#3fa862', C_GREEN = '#5cf07e', C_CYAN = '#d2ffd9', C_AMBER = '#ffbe4a', C_LINE = 'rgba(70,190,110,0.5)';
const C_BAND = '#2f9a52';               // 見出しの帯と、選んでいる頁のキーの塗り（黒い文字を載せる）
const FT = 0.3048, NM = 1852;
// 段階の表示（親が渡す phaseId から）: [画面上部の短い表示, 航法の画面の長い表示]
const PHASES = {
  pad: ['PRELAUNCH', 'PRELAUNCH'], ignition: ['LIFTOFF', 'IGNITION / LIFTOFF'], ascent: ['ASCENT', 'ASCENT'],
  leo: ['ORBIT', 'EARTH ORBIT'], prm: ['PRM', 'PERIGEE RAISE MNVR'], arb: ['ARB', 'APOGEE RAISE BURN'],
  heo: ['HEO', 'HIGH EARTH ORBIT'], prb: ['PRB', 'PERIGEE RAISE BURN'], tli: ['TLI', 'TLI BURN'],
  outbound: ['COAST', 'OUTBOUND COAST'], otc: ['OTC', 'OUTBOUND TRAJ CORR'], flyby: ['FLYBY', 'LUNAR FLYBY'],
  return: ['COAST', 'RETURN COAST'], rtc: ['RTC', 'RETURN TRAJ CORR'], entry: ['ENTRY', 'ENTRY'], splash: ['SPLASH', 'SPLASHDOWN'],
};
const phaseOf = d => PHASES[d.phaseId] ?? ['---', '---'];
const pad2 = n => String(Math.floor(Math.abs(n))).padStart(2, '0');
const commas = v => Math.round(v).toLocaleString('en-US');
const fmtNm = m => { const v = m / NM; return v >= 100 ? commas(v) : v.toFixed(1); };
function fmtMet(s) {
  if (!Number.isFinite(s)) return '---/--:--:--';
  const a = Math.abs(s);
  const d = Math.floor(a / 86400), h = Math.floor(a % 86400 / 3600), m = Math.floor(a % 3600 / 60), sec = Math.floor(a % 60);
  return `${s < 0 ? '-' : ''}${String(d).padStart(3, '0')}/${pad2(h)}:${pad2(m)}:${pad2(sec)}`;
}
const txt = (ctx, s, x, y, size, color, align = 'left', weight = 'bold') => {
  ctx.font = `${weight} ${size}px ${MONO}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(s, x, y);
};
const SOFTKEYS = ['FLT', 'TRAJ', 'SYS', 'ECLSS', 'EPS', 'PROP', 'COMM', 'C&W'];
/** 画面の地: 上の帯（頁の名前・段階・経過時間）と、下の帯（縁のキーに対応する頁の名前） */
function frame(ctx, group, page, d, active) {
  ctx.fillStyle = '#020304'; ctx.fillRect(0, 0, SW, SCREEN_H);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = C_BAND; ctx.fillRect(0, 0, SW, 36);
  txt(ctx, group, 12, 19, 19, '#04140a'); txt(ctx, page, 12 + ctx.measureText(group + ' ').width, 19, 19, '#000');
  txt(ctx, phaseOf(d)[0], SW / 2 - 28, 19, 19, '#000', 'center');
  txt(ctx, 'MET', SW - 228, 19, 16, '#04140a'); txt(ctx, fmtMet(d.met), SW - 12, 19, 19, '#000', 'right');
  const kw = SW / SOFTKEYS.length;
  SOFTKEYS.forEach((k, i) => {
    const on = i === active;
    ctx.fillStyle = on ? C_BAND : '#030a05'; ctx.fillRect(i * kw + 2, SCREEN_H - 30, kw - 4, 28);
    ctx.strokeStyle = on ? C_GREEN : C_LINE; ctx.lineWidth = 1.2; ctx.strokeRect(i * kw + 2.5, SCREEN_H - 29.5, kw - 5, 27);
    txt(ctx, k, i * kw + kw / 2, SCREEN_H - 15, 15, on ? '#000' : C_DIM, 'center');
  });
}
/** 左の画面（DU1、船長の前）: 姿勢指示器と、速さ・高度・加速度 */
function drawFlight(ctx, d) {
  frame(ctx, 'GNC', 'PFD', d, 0);
  const cx = SW / 2, cy = 222, R = 128;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
  ctx.translate(cx, cy); ctx.rotate(-(d.roll || 0));
  const pp = 3.0;                                              // 1° あたりの画素
  const off = (d.pitch || 0) * 180 / Math.PI * pp;
  // 姿勢の球: 写真では白っぽい丸に見えるので、上を明るい灰、下を暗めの灰にし、目盛りは黒（色は推定）
  ctx.fillStyle = '#c9c8b9'; ctx.fillRect(-400, -800 + off, 800, 800);
  ctx.fillStyle = '#6b6858'; ctx.fillRect(-400, off, 800, 800);
  ctx.strokeStyle = '#121612'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-400, off); ctx.lineTo(400, off); ctx.stroke();
  for (let a = -90; a <= 90; a += 10) {
    if (a === 0) continue;
    const y = off - a * pp, wl = a % 30 === 0 ? 54 : 30;
    ctx.beginPath(); ctx.moveTo(-wl, y); ctx.lineTo(wl, y); ctx.stroke();
    if (a % 30 === 0) { txt(ctx, String(Math.abs(a)), -wl - 20, y, 14, '#121612', 'center'); txt(ctx, String(Math.abs(a)), wl + 20, y, 14, '#121612', 'center'); }
  }
  ctx.restore();
  ctx.strokeStyle = C_TEXT; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  // 機体の印と、ロールの目盛り
  ctx.strokeStyle = '#d4630f'; ctx.lineWidth = 4;              // 明るい球の上でも読める、濃い橙
  ctx.beginPath(); ctx.moveTo(cx - 62, cy); ctx.lineTo(cx - 22, cy); ctx.lineTo(cx - 11, cy + 11); ctx.moveTo(cx + 62, cy); ctx.lineTo(cx + 22, cy); ctx.lineTo(cx + 11, cy + 11); ctx.stroke();
  ctx.fillStyle = '#d4630f'; ctx.fillRect(cx - 3, cy - 3, 6, 6);
  ctx.strokeStyle = C_TEXT; ctx.lineWidth = 2;
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const t = (a - 90) * Math.PI / 180, l = a % 30 === 0 ? 13 : 7;
    ctx.beginPath(); ctx.moveTo(cx + Math.cos(t) * (R + 2), cy + Math.sin(t) * (R + 2)); ctx.lineTo(cx + Math.cos(t) * (R + 2 + l), cy + Math.sin(t) * (R + 2 + l)); ctx.stroke();
  }
  // 左: 速さ、右: 高度（枠の中に数字）
  const box = (x, label, value, unit) => {
    ctx.fillStyle = '#05080a'; ctx.fillRect(x, cy - 46, 140, 92);
    ctx.strokeStyle = C_LINE; ctx.lineWidth = 1.5; ctx.strokeRect(x + 0.5, cy - 45.5, 139, 91);
    txt(ctx, label, x + 70, cy - 28, 15, C_DIM, 'center');
    txt(ctx, value, x + 70, cy + 2, value.length > 7 ? 24 : 28, C_GREEN, 'center');
    txt(ctx, unit, x + 70, cy + 30, 14, C_DIM, 'center');
  };
  box(12, 'VEL', commas((d.speed || 0) / FT), 'FT/S');
  box(SW - 152, 'ALT', fmtNm(Math.max(0, d.altitude || 0)), 'NM');
  // 姿勢の数字と、加速度の帯
  const deg = v => { const x = (v || 0) * 180 / Math.PI; return (x < 0 ? '-' : '+') + Math.abs(x).toFixed(1).padStart(5, '0'); };
  ['R', 'P', 'Y'].forEach((k, i) => {
    const x = 30 + i * 204;
    txt(ctx, k, x, 380, 16, C_DIM); txt(ctx, deg([d.roll, d.pitch, d.yaw][i]), x + 150, 380, 20, C_TEXT, 'right'); txt(ctx, 'DEG', x + 156, 381, 12, C_DIM);
  });
  const g = Math.max(0, d.accelG || 0);
  txt(ctx, 'ACCEL', 12, 424, 16, C_DIM);
  ctx.strokeStyle = C_LINE; ctx.lineWidth = 1.5; ctx.strokeRect(86.5, 412.5, 400, 23);
  ctx.fillStyle = g > 4 ? C_AMBER : C_GREEN; ctx.fillRect(88, 414, Math.min(397, 397 * g / 6), 20);
  for (let k = 1; k < 6; k++) { ctx.fillStyle = '#020304'; ctx.fillRect(86 + k * 400 / 6, 412, 2, 24); }
  txt(ctx, `${g.toFixed(2)} G`, SW - 12, 424, 21, C_TEXT, 'right');
}
/** 中央の画面（DU2）: 段階・経過時間・地球と月までの距離・軌道の図 */
function drawMission(ctx, d) {
  frame(ctx, 'NAV', 'TRAJ', d, 1);
  txt(ctx, 'PHASE', 16, 66, 15, C_DIM); txt(ctx, phaseOf(d)[1], 16, 96, 28, C_CYAN);
  txt(ctx, 'MET', SW - 16, 66, 15, C_DIM, 'right'); txt(ctx, fmtMet(d.met), SW - 16, 96, 28, C_GREEN, 'right');
  ctx.strokeStyle = C_LINE; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(12, 122.5); ctx.lineTo(SW - 12, 122.5); ctx.stroke();
  const rowAt = (y, label, value, unit) => {
    txt(ctx, label, 16, y, 18, C_DIM); txt(ctx, value, SW - 92, y, 26, C_TEXT, 'right'); txt(ctx, unit, SW - 82, y + 2, 16, C_DIM);
  };
  const dE = d.earthDistance || 0, dM = d.moonDistance || 0;
  rowAt(154, 'EARTH DIST', fmtNm(dE), 'NM');
  rowAt(192, 'MOON DIST', fmtNm(dM), 'NM');
  rowAt(230, 'VEL', commas((d.speed || 0) / FT), 'FT/S');
  rowAt(268, 'ALT', fmtNm(Math.max(0, d.altitude || 0)), 'NM');
  ctx.beginPath(); ctx.moveTo(12, 294.5); ctx.lineTo(SW - 12, 294.5); ctx.stroke();
  // 軌道の図: 左に地球、右に月。その間の、地球からの距離の割合の所に機体の印
  const x0 = 84, x1 = SW - 84, y = 362;
  ctx.strokeStyle = C_LINE; ctx.setLineDash([6, 6]); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = C_BAND; ctx.beginPath(); ctx.arc(x0, y, 24, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = C_TEXT; ctx.beginPath(); ctx.arc(x1, y, 10, 0, Math.PI * 2); ctx.fill();
  const f = dE + dM > 0 ? Math.min(1, Math.max(0, dE / (dE + dM))) : 0;
  const xs = x0 + (x1 - x0) * f;
  ctx.fillStyle = C_CYAN; ctx.beginPath(); ctx.moveTo(xs, y - 20); ctx.lineTo(xs - 9, y - 37); ctx.lineTo(xs + 9, y - 37); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = C_CYAN; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(xs, y - 20); ctx.lineTo(xs, y + 12); ctx.stroke();
  txt(ctx, 'EARTH', x0, y + 44, 15, C_DIM, 'center'); txt(ctx, 'MOON', x1, y + 44, 15, C_DIM, 'center');
  txt(ctx, `${(f * 100).toFixed(1)} %`, Math.min(x1 - 70, Math.max(x0 + 70, xs)), y + 30, 16, C_TEXT, 'center');
}
/** 右の画面（DU3、パイロットの前）: 機体の状態（客室・電力・推進薬）と、主エンジン */
function drawSystems(ctx, d, time) {
  frame(ctx, 'SYS', 'SUMMARY', d, 2);
  const wob = (k, a) => Math.sin(time * 0.31 + k * 1.7) * a;
  const met = Math.max(0, d.met || 0);
  const rows = [
    ['ECLSS', 'CABIN PRESS', 14.7 + wob(1, 0.02), 'PSIA', 1, 0.92, C_GREEN],
    ['', 'PPO2', 3.08 + wob(2, 0.012), 'PSIA', 2, 0.7, C_GREEN],
    ['', 'PPCO2', 2.4 + wob(3, 0.15), 'MMHG', 1, 0.3, C_GREEN],
    ['', 'CABIN TEMP', 72.3 + wob(4, 0.4), 'DEG F', 1, 0.55, C_GREEN],
    ['EPS', 'BUS LOAD', 6.2 + wob(5, 0.25), 'KW', 2, 0.62, C_GREEN],
    ['PROP', 'SM PROP', Math.max(8, 100 - met / 86400 * 4.2 - (met > 90000 ? 38 : 0)), 'PCT', 0, null, C_GREEN],
  ];
  rows.forEach(([grp, label, v, unit, dig, frac, color], i) => {
    const y = 66 + i * 46;
    if (grp) txt(ctx, grp, 12, y, 14, C_CYAN);
    txt(ctx, label, 76, y, 17, C_DIM); txt(ctx, v.toFixed(dig), 318, y, 23, C_TEXT, 'right'); txt(ctx, unit, 326, y + 1, 14, C_DIM);
    const f = frac === null ? v / 100 : frac;
    ctx.strokeStyle = C_LINE; ctx.lineWidth = 1.5; ctx.strokeRect(400.5, y - 9.5, 226, 19);
    ctx.fillStyle = color; ctx.fillRect(402, y - 8, 223 * Math.min(1, Math.max(0, f)), 16);
  });
  const on = (d.thrust || 0) > 0.02;
  ctx.fillStyle = on ? 'rgba(255,190,74,0.16)' : '#070b0e'; ctx.fillRect(12, 346, SW - 24, 86);
  ctx.strokeStyle = on ? C_AMBER : C_LINE; ctx.lineWidth = 2; ctx.strokeRect(12.5, 346.5, SW - 25, 85);
  txt(ctx, 'MAIN ENG', 26, 372, 17, C_DIM); txt(ctx, on ? 'FIRING' : 'STBY', 26, 406, 30, on ? C_AMBER : C_GREEN);
  txt(ctx, 'THRUST', SW - 150, 372, 17, C_DIM, 'right'); txt(ctx, `${Math.round((d.thrust || 0) * 100)}`, SW - 70, 406, 30, C_TEXT, 'right'); txt(ctx, 'PCT', SW - 62, 408, 15, C_DIM);
}

// ---------------------------------------------------------------------------
// 座席。手元の座標は「立った人」の向きで組む（原点 = 座った人の目、+Y = 頭の上、−Z = 顔の向き、+X = 右）。
// 置く時に LYING で回して、仰向け（顔が頂部、頭が窓の側）にする。乗組員（人の形）は描かない
// ---------------------------------------------------------------------------
/**
 * 角を丸めた箱（当て物）。w・h・d は外寸、r は角の丸み、puff は +Z の面（表）のふくらみ [m]。
 * 角の丸みの帯に n 区間ずつ格子を割り当てて、丸みをなめらかにする。法線は丸みの中心から計算する。
 * uv は面ごとに位置から 0〜1 で貼る（当て物の模様が、面ごとに 1 枚ずつ乗る）
 */
function softBox(w, h, d, r, puff = 0, n = 2) {
  const half = [w / 2, h / 2, d / 2];
  const rr = Math.min(r, half[0] - 1e-4, half[1] - 1e-4, half[2] - 1e-4);
  const S = 2 * n + 2;
  const coord = (i, hh) => (i <= n ? -hh + rr * i / n : i >= S - n ? hh - rr * (S - i) / n : -hh + rr + (2 * hh - 2 * rr) * (i - n) / (S - 2 * n));
  const g = new THREE.BoxGeometry(1, 1, 1, S, S, S);
  const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
  const p = new THREE.Vector3(), q = new THREE.Vector3(), dir = new THREE.Vector3(), fn = new THREE.Vector3();
  const lim = half.map(v => v - rr);
  for (let k = 0; k < pos.count; k++) {
    const ix = Math.round((pos.getX(k) + 0.5) * S), iy = Math.round((pos.getY(k) + 0.5) * S), iz = Math.round((pos.getZ(k) + 0.5) * S);
    p.set(coord(ix, half[0]), coord(iy, half[1]), coord(iz, half[2]));
    fn.fromBufferAttribute(nor, k);
    q.set(Math.max(-lim[0], Math.min(lim[0], p.x)), Math.max(-lim[1], Math.min(lim[1], p.y)), Math.max(-lim[2], Math.min(lim[2], p.z)));
    dir.subVectors(p, q);
    if (dir.lengthSq() > 1e-14) dir.normalize(); else dir.copy(fn);
    p.copy(q).addScaledVector(dir, rr);
    if (puff && fn.z > 0.5) {
      // 表の面のふくらみ（平らな部分の中心で puff、丸みの帯の手前で 0）。法線もふくらみに合わせて傾ける
      const u = Math.max(-1, Math.min(1, p.x / lim[0])), v = Math.max(-1, Math.min(1, p.y / lim[1]));
      const a = 1 - u * u, b = 1 - v * v;
      p.z += puff * a * b;
      if (dir.z > 0.999) dir.set(puff * 2 * u / lim[0] * b, puff * 2 * v / lim[1] * a, 1).normalize();
    }
    pos.setXYZ(k, p.x, p.y, p.z);
    nor.setXYZ(k, dir.x, dir.y, dir.z);
    const ax = Math.abs(fn.x) > 0.5 ? 0 : Math.abs(fn.y) > 0.5 ? 1 : 2;
    const [ua, va] = ax === 0 ? [2, 1] : ax === 1 ? [0, 2] : [0, 1];
    uv.setXY(k, p.getComponent(ua) / (2 * half[ua]) + 0.5, p.getComponent(va) / (2 * half[va]) + 0.5);
  }
  return g;
}

/**
 * 穴をあけた板（押し出し）。outline は外形の点の列 [[u, v], …]、holes は穴（点の列か、{ c: [u, v], r } の丸）。
 * 板の厚み depth は、面の法線の向き（押し出しの向き）に、中心から ±depth/2
 */
function plate(outline, holes, depth) {
  const s = new THREE.Shape(outline.map(([u, v]) => new THREE.Vector2(u, v)));
  for (const h of holes) {
    if (h.r) { const p = new THREE.Path(); p.absarc(h.c[0], h.c[1], h.r, 0, Math.PI * 2, true); s.holes.push(p); }
    else s.holes.push(new THREE.Path(h.map(([u, v]) => new THREE.Vector2(u, v))));
  }
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 8 });
  g.translate(0, 0, -depth / 2);
  return g;
}
/** 板の置き方: 形の u 軸・v 軸を、与えた向きへ。押し出しの向きは u × v（右手系を保つ） */
function onPlane(u, v, x, y, z) {
  const U = new THREE.Vector3(...u), Vv = new THREE.Vector3(...v);
  return new THREE.Matrix4().makeBasis(U, Vv, new THREE.Vector3().crossVectors(U, Vv)).setPosition(x, y, z);
}
/** 長方形の穴（中心 cu・cv、幅 w・高さ h） */
const slot = (cu, cv, w, h) => [[cu - w / 2, cv - h / 2], [cu + w / 2, cv - h / 2], [cu + w / 2, cv + h / 2], [cu - w / 2, cv + h / 2]];
/** 2 点 a → b を結ぶ、平たい帯（ベルト）。幅の向きは、なるべく x 軸に沿わせる */
function band(a, b, width, thick) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  d.normalize();
  const xw = new THREE.Vector3(1, 0, 0).addScaledVector(d, -d.x).normalize();
  const zt = new THREE.Vector3().crossVectors(xw, d);
  const m = new THREE.Matrix4().makeBasis(xw, d, zt).setPosition(a.clone().add(b).multiplyScalar(0.5));
  return [new THREE.BoxGeometry(width, len, thick), m];
}
/** つる巻きばね（軸は +Y、高さ 0〜len） */
class Helix extends THREE.Curve {
  constructor(radius, len, turns) { super(); this.radius = radius; this.len = len; this.turns = turns; }
  getPoint(t, out = new THREE.Vector3()) {
    const a = t * this.turns * Math.PI * 2;
    return out.set(Math.cos(a) * this.radius, t * this.len, Math.sin(a) * this.radius);
  }
}
/**
 * 衝撃吸収の支柱（a → b）: 太い筒、細い棒、そのまわりのつる巻きばね（実機の写真 art002e042105 に、座席の脇の
 * 大きなばねが写っている）。筒と棒は body に、ばねは spring に足す
 */
function attenuator(body, spring, a, b, r = 0.024) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  const m = a.clone().lerp(b, 0.5);
  body.add(...strut(a, m, r, 12));
  body.add(...strut(m, b, r * 0.45, 8));
  body.add(new THREE.CylinderGeometry(r * 1.9, r * 1.9, 0.012, 14), new THREE.Matrix4().compose(a.clone().lerp(b, 0.04), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()), new THREE.Vector3(1, 1, 1)));
  body.add(new THREE.CylinderGeometry(r * 1.9, r * 1.9, 0.012, 14), new THREE.Matrix4().compose(a.clone().lerp(b, 0.96), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()), new THREE.Vector3(1, 1, 1)));
  const turns = Math.max(3, Math.round(len / 0.028));
  const g = new THREE.TubeGeometry(new Helix(r * 1.6, len * 0.9, turns), turns * 8, 0.0055, 4);
  spring.add(g, new THREE.Matrix4().compose(a.clone().lerp(b, 0.05), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, 1, 1)));
}

/**
 * 座席 1 つ。形は、NASA の座席の写真（jsc2022e046353〜046361: アルテミス I・II の座席の枠、
 * KSC-20220803-PH-FMX01_0031・0051: 機内に据えた座席、art002e025756・art002e042105: 飛行中）に寄せた:
 *   ・背中の下は、機械加工のアルミの長い板（パレット）。側面に、番号つきの調整の穴の列
 *   ・頭の受けは、穴のあいた湾曲した板 2 枚（ヘルメットの両脇）
 *   ・腰の下（寝た姿勢では、腰の先に立ち上がる）は、リブを並べたかご。両脇に、穴の並んだはしご形の側板が膝まで伸びる
 *   ・膝の先に、すねを受ける板（X 字に肉抜きした枠）と、穴あきの足の板（靴を留める突起つき）
 *   ・当て物は、白い布の座布団（縫い目と面ファスナーの小片）。5 点式の黒いベルトと、丸い留め金
 *   ・床との間は、ばねのついた衝撃吸収の支柱
 * 手元の座標は「座った人」の向き（原点 = 目、+Y = 頭の上、−Z = 顔の向き、+X = 右）。寝た姿勢では、
 * 太ももが頂部へ立ち、すねが足の側へ水平に伸びる（打ち上げの姿勢、写真 KSC-20220803-PH-FMX01_0031）。
 *   front: 前列（回転用のハンドコントローラーと、カーソル操作の装置が付く）
 *   self: 自分の席（目のすぐ脇に来る、頭の受けの湾曲した板を省く）、drop: 背もたれの面から床までの距離
 *   knee: 背中の板から膝までの距離、calf: 膝から足の板までの長さ
 * 戻り値: { group, footPan（足の板） }
 */
function buildSeat(mats, { front = true, self = false, drop = 0.5, knee = 0.42, calf = 0.36 } = {}) {
  const g = new THREE.Group();
  const pad = new Builder(), metal = new Builder(), rail = new Builder(), dark = new Builder(), blue = new Builder();
  const ti = new Builder(), coil = new Builder(), label = new Builder();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const PZ = 0.25;                                       // パレットの上面（背中の当て物を載せる面）
  const KY = -0.955, KZ = -knee;                         // 膝の軸
  const FY = KY - calf - 0.02;                           // 足の板の高さ
  const back = (x, y, z) => TRS(x, y, z, 0, Math.PI, 0); // 表（+Z の面）を顔の側（−Z）へ向ける
  // ---- 当て物（白い布） ----
  pad.add(softBox(0.40, 0.70, 0.055, 0.022, 0.012), back(0, -0.5, PZ - 0.0275));                      // 背中
  pad.add(softBox(0.25, 0.24, 0.05, 0.02, 0.008), back(0, 0.01, PZ - 0.025));                         // 頭
  pad.add(softBox(0.38, 0.62 - (0.42 - knee), 0.05, 0.02, 0.01), TRS(0, -0.928, (0.21 - knee + 0.02) / 2 + 0.0, -Math.PI / 2, 0, 0));   // 腰の下
  pad.add(softBox(0.32, calf - 0.06, 0.045, 0.02, 0.01), back(0, KY - 0.03 - (calf - 0.06) / 2, KZ + 0.04));                      // すね
  for (const s of [-1, 1]) {
    // 小さな当て物は、丸みの帯を 1 区間にして三角形を減らす
    pad.add(softBox(0.06, 0.24, 0.10, 0.022, 0, 1), TRS(s * 0.205, -0.30, PZ - 0.06, 0, s * 0.3, 0));     // 肩の両脇
    pad.add(softBox(0.06, 0.20, 0.12, 0.022, 0, 1), TRS(s * 0.205, -0.78, PZ - 0.07, 0, s * 0.15, 0));    // 腰の両脇
    pad.add(softBox(0.07, 0.26, 0.035, 0.014, 0, 1), TRS(s * 0.31, -0.5, 0.125));                          // ひじ掛け
    if (!self) pad.add(softBox(0.03, 0.17, 0.09, 0.012, 0, 1), TRS(s * 0.125, 0.02, PZ - 0.075));            // 頭の両脇
  }
  // ---- パレット（機械加工のアルミの板）と、番号つきの調整の穴の列 ----
  metal.add(new THREE.BoxGeometry(0.44, 1.10, 0.03), TRS(0, -0.39, PZ + 0.015));
  for (const x of [-0.12, 0.12]) metal.add(new THREE.BoxGeometry(0.03, 1.02, 0.05), TRS(x, -0.4, PZ + 0.055));   // 裏の補強
  for (const s of [-1, 1]) rail.add(new THREE.BoxGeometry(0.03, 1.06, 0.07), TRS(s * 0.235, -0.4, PZ + 0.02));
  // ---- 頭の受けの、穴のあいた湾曲した板（ヘルメットの両脇） ----
  if (!self) {
    const ear = plate([[-0.13, 0], [0.15, 0], [0.15, 0.06], [0.11, 0.15], [0.05, 0.18], [-0.03, 0.175], [-0.1, 0.12], [-0.13, 0.06]],
      [{ c: [0.07, 0.06], r: 0.014 }, { c: [0.0, 0.07], r: 0.014 }, { c: [-0.07, 0.045], r: 0.013 }, { c: [0.04, 0.125], r: 0.013 }, { c: [0.1, 0.1], r: 0.011 }], 0.01);
    for (const s of [-1, 1]) ti.add(ear.clone(), onPlane([0, 1, 0], [0, 0, -1], s * 0.145, 0, PZ));
    ear.dispose();
  }
  // ---- 腰の下のかご（リブ）と、膝まで伸びるはしご形の側板 ----
  const pan0 = PZ - 0.01, pan1 = KZ + 0.02;               // かごの奥行きの範囲（z）
  for (const x of [-0.15, -0.075, 0, 0.075, 0.15]) ti.add(new THREE.BoxGeometry(0.012, 0.045, pan0 - pan1), TRS(x, KY - 0.02, (pan0 + pan1) / 2));
  for (const z of [pan0 - 0.04, (pan0 + pan1) / 2, pan1 + 0.03]) ti.add(new THREE.BoxGeometry(0.36, 0.03, 0.012), TRS(0, KY - 0.025, z));
  {
    const u0 = -PZ - 0.01, u1 = knee + 0.03;             // u = −z（前へ）
    const slots = [];
    for (let k = 0; k < 6; k++) { const cu = u0 + 0.1 + k * (u1 - u0 - 0.22) / 5; slots.push(slot(cu, KY, 0.055, 0.045)); }
    slots.push({ c: [knee, KY], r: 0.012 });
    const side = plate([[u0, KY - 0.055], [u1, KY - 0.055], [u1 + 0.035, KY - 0.025], [u1 + 0.035, KY + 0.025], [u1, KY + 0.05], [u0 + 0.22, KY + 0.05], [u0 + 0.05, KY + 0.17], [u0, KY + 0.17]], slots, 0.012);
    for (const s of [-1, 1]) ti.add(side.clone(), onPlane([0, 0, -1], [0, 1, 0], s * 0.205, 0, 0));
    side.dispose();
  }
  metal.add(new THREE.CylinderGeometry(0.02, 0.02, 0.46, 14), TRS(0, KY, KZ, 0, 0, Math.PI / 2));     // 膝の軸
  for (const s of [-1, 1]) metal.add(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 16), TRS(s * 0.222, KY, KZ, 0, 0, Math.PI / 2));
  // ---- すねの受け: X 字に肉抜きした板と、穴の並んだ両脇の梁 ----
  {
    const y0 = KY - 0.01, y1 = FY + 0.02, yc = (y0 + y1) / 2, hw = 0.17, e = 0.025;
    const xPlate = plate([[-hw, y1], [hw, y1], [hw, y0], [-hw, y0]], [
      [[-hw + e + 0.02, y0 - e], [0, yc + 0.03], [hw - e - 0.02, y0 - e]],
      [[-hw + e + 0.02, y1 + e], [hw - e - 0.02, y1 + e], [0, yc - 0.03]],
      [[-hw + e, y0 - e - 0.025], [-hw + e, y1 + e + 0.025], [-0.035, yc]],
      [[hw - e, y0 - e - 0.025], [0.035, yc], [hw - e, y1 + e + 0.025]],
    ], 0.008);
    ti.add(xPlate, onPlane([1, 0, 0], [0, 1, 0], 0, 0, KZ + 0.07));
    // 札（黄色。文字は入れない）
    label.add(new THREE.BoxGeometry(0.05, 0.02, 0.002), TRS(0, yc, KZ + 0.0755));
    label.add(new THREE.BoxGeometry(0.07, 0.016, 0.002), TRS(0, y0 - 0.0125, KZ + 0.0755));
    const beamSlots = [];
    for (let k = 0; k < 5; k++) beamSlots.push(slot(-(y0 - 0.05 - k * (y0 - y1 - 0.1) / 4), -KZ - 0.035, 0.05, 0.02));
    const beam = plate([[-y0, -KZ - 0.065], [-y1 + 0.03, -KZ - 0.065], [-y1 + 0.03, -KZ - 0.005], [-y0, -KZ - 0.005]], beamSlots, 0.012);
    for (const s of [-1, 1]) ti.add(beam.clone(), onPlane([0, -1, 0], [0, 0, -1], s * 0.185, 0, 0));
    beam.dispose();
  }
  // ---- 肩のベルトの出口、ひじ掛けの支え、床との間の支柱（ばねつき） ----
  for (const s of [-1, 1]) {
    dark.add(new THREE.BoxGeometry(0.06, 0.012, 0.01), TRS(s * 0.075, -0.13, PZ - 0.057));
    metal.add(...strut(V(s * 0.235, -0.44, PZ), V(s * 0.31, -0.5, 0.14), 0.012, 6));
    metal.add(new THREE.BoxGeometry(0.012, 0.13, 0.13), TRS(s * 0.262, -0.84, 0.13));       // 腰の調整の板
    metal.add(new THREE.CylinderGeometry(0.016, 0.016, 0.05, 10), TRS(s * 0.285, -0.84, 0.13, 0, 0, Math.PI / 2));
    for (const [y0, y1] of [[-0.08, 0.06], [-0.86, -0.98]]) {
      const a = V(s * 0.235, y0, PZ + 0.07), b = V(s * 0.27, y1, drop);
      attenuator(metal, coil, a, b);
      dark.add(new THREE.CylinderGeometry(0.04, 0.045, 0.02, 12), TRS(b.x, b.y, drop - 0.01, Math.PI / 2, 0, 0));
    }
  }
  // 枠を横につなぐ太い管
  for (const y of [-0.2, -0.8]) metal.add(new THREE.CylinderGeometry(0.035, 0.035, 0.62, 14), TRS(0, y, Math.min(drop - 0.07, 0.36), 0, 0, Math.PI / 2));
  // ---- 足の板（穴あき。靴を留める突起つき）。打ち上げ・帰還の時だけ使い、前列のものは、飛行中は外してしまっておく ----
  const fp = new Builder();
  {
    const v0 = -KZ - 0.05, v1 = -KZ + 0.2;                 // v = −z（前へ）
    const holes = [];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) holes.push({ c: [-0.105 + i * 0.07, v0 + 0.06 + j * 0.065], r: 0.013 });
    fp.add(plate([[-0.16, v0], [0.16, v0], [0.17, v0 + 0.02], [0.17, v1 - 0.03], [0.14, v1], [-0.14, v1], [-0.17, v1 - 0.03], [-0.17, v0 + 0.02]], holes, 0.01),
      onPlane([1, 0, 0], [0, 0, -1], 0, FY, 0));
    for (const s of [-1, 1]) {
      fp.add(new THREE.BoxGeometry(0.05, 0.02, 0.03), TRS(s * 0.07, FY + 0.012, KZ - 0.09));      // 靴を留める突起
      fp.add(new THREE.BoxGeometry(0.012, 0.05, 0.22), TRS(s * 0.17, FY + 0.02, KZ - 0.07));      // 縁の立ち上がり
      fp.add(...strut(V(s * 0.185, FY + 0.04, KZ + 0.035), V(s * 0.17, FY + 0.01, KZ - 0.06), 0.01, 6));
    }
  }
  const footPan = fp.mesh(mats.metal);
  if (front) {
    // 右手: 回転用のハンドコントローラー（握りの付いた箱）。席の枠から伸びる腕に付く
    metal.add(...strut(V(0.25, -0.56, 0.24), V(0.31, -0.64, -0.07), 0.014));
    dark.add(new THREE.BoxGeometry(0.07, 0.09, 0.07), TRS(0.31, -0.65, -0.1));
    dark.add(new THREE.CylinderGeometry(0.026, 0.03, 0.02, 14), TRS(0.31, -0.65, -0.14, Math.PI / 2, 0, 0));
    dark.add(new THREE.CapsuleGeometry(0.02, 0.07, 4, 12), TRS(0.31, -0.64, -0.19, Math.PI / 2 - 0.2, 0, 0));
    dark.add(new THREE.BoxGeometry(0.014, 0.014, 0.012), TRS(0.31, -0.615, -0.24));
    // 左手: カーソル操作の装置（青いボタン 3 つの付いた黒い箱）
    metal.add(...strut(V(-0.25, -0.56, 0.24), V(-0.3, -0.64, -0.05), 0.014));
    dark.add(new THREE.BoxGeometry(0.075, 0.11, 0.035), TRS(-0.3, -0.65, -0.07));
    for (const [dx, dy] of [[-0.016, 0.025], [0.016, 0.025], [0, -0.005]]) blue.add(new THREE.CylinderGeometry(0.009, 0.009, 0.008, 10), TRS(-0.3 + dx, -0.65 + dy, -0.09, Math.PI / 2, 0, 0));
  }
  // 5 点式のベルト（黒い帯を、当て物の上に置いてある。当て物のふくらみに沿わせる）と、丸い留め金
  const strap = new Builder();
  for (const s of [-1, 1]) {
    strap.add(...band(V(s * 0.07, -0.14, 0.191), V(s * 0.045, -0.64, 0.181), 0.045, 0.006));            // 肩
    strap.add(...band(V(s * 0.195, -0.83, 0.19), V(s * 0.05, -0.7, 0.181), 0.045, 0.006));              // 腰
    metal.add(new THREE.BoxGeometry(0.052, 0.03, 0.01), TRS(s * 0.06, -0.4, 0.181, 0, 0, s * 0.05));      // 長さの調整の金具
    metal.add(new THREE.BoxGeometry(0.05, 0.035, 0.01), TRS(s * 0.05, -0.62, 0.178, 0, 0, s * 0.05));     // 差し込みの金具
  }
  strap.add(...band(V(0, -0.885, -0.06), V(0, -0.885, 0.17), 0.045, 0.006));                            // 股（腰の下の当て物の上）
  strap.add(...band(V(0, -0.89, 0.175), V(0, -0.715, 0.181), 0.045, 0.006));
  metal.add(new THREE.CylinderGeometry(0.04, 0.04, 0.016, 20), TRS(0, -0.68, 0.174, Math.PI / 2, 0, 0));   // 丸い留め金
  dark.add(new THREE.CylinderGeometry(0.016, 0.016, 0.006, 12), TRS(0, -0.68, 0.165, Math.PI / 2, 0, 0));
  g.add(pad.mesh(mats.seat), metal.mesh(mats.metal), rail.mesh(mats.rail), dark.mesh(mats.dark), blue.mesh(mats.blue), strap.mesh(mats.belt),
    ti.mesh(mats.ti), coil.mesh(mats.spring), label.mesh(mats.yellow), footPan);
  return { group: g, footPan };
}

// ---------------------------------------------------------------------------
/**
 * Orion の機内を作る。原点 = 目の位置、−Z = 目から船長の前の窓の中心への向き、+Y = 頭の上。
 * @returns {{
 *   group: THREE.Group,
 *   noseAxis: THREE.Vector3,                       機体の頂部（機首）の向き（group の座標での単位ベクトル。読むだけ）
 *   setViewpoint(name: 'seat' | 'window'): void,   目の位置を選ぶ（向きは変わらない）。既定は 'seat'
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
    wall: std({ map: T.wall, vertexColors: true, roughness: 0.85 }),
    white: std({ color: 0xd9dad6, roughness: 0.75 }),
    // 札は盤の中の灯りで光る（明るさは update で、機内灯が暗いほど強く）
    panel: std({ map: T.panel, emissiveMap: T.panelGlow, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.6 }),
    dark: std({ color: 0x18191d, roughness: 0.7 }),
    black: std({ color: 0x0b0c0e, roughness: 0.75 }),
    // 金属は、映り込む環境が無いと黒く沈むので、金属らしさ（metalness）は控えめにしてある
    trim: std({ color: 0x9b9fa6, roughness: 0.5, metalness: 0.3 }),
    metal: std({ color: 0xc3c6cb, roughness: 0.4, metalness: 0.35 }),
    rail: std({ map: T.rail, roughness: 0.45, metalness: 0.3 }),
    // 座席の枠（チタン。写真では、アルミのパレットより暖かい灰色で、つやが少ない）と、衝撃吸収のばね
    ti: std({ color: 0x9d968a, roughness: 0.5, metalness: 0.22 }),
    spring: std({ color: 0xa2a6ab, roughness: 0.32, metalness: 0.55 }),
    key: std({ color: 0xb6b9bf, roughness: 0.6 }),
    seat: std({ map: T.seat, color: 0xf2efe6 }),
    belt: std({ color: 0x141518, roughness: 0.8 }),
    tan: std({ map: T.quilt, color: 0xc9a25f }),
    bag: std({ map: T.fabric, color: 0xece8dc }),
    locker: std({ map: T.locker, roughness: 0.7 }),
    floor: std({ map: T.floor, roughness: 0.5, metalness: 0.3 }),
    yellow: std({ color: 0xd8a81e, roughness: 0.55 }),
    blue: std({ color: 0x2c63c8, roughness: 0.5 }),
    red: std({ color: 0xb3261e, roughness: 0.5 }),
    grip: std({ color: 0x23262b, roughness: 0.7 }),
    cover: std({ map: T.cover }),
    cable: std({ color: 0xdedfda, roughness: 0.6 }),
    duct: std({ color: 0xc9ccd0, roughness: 0.35, metalness: 0.4 }),
    led: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.47, 1.38) }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1.6, 0.7) }),
  };
  T.quilt.repeat.set(3, 3); T.cover.repeat.set(10, 3); T.floor.repeat.set(5, 5);

  const group = new THREE.Group();
  // 機体の座標で作るものの入れ物（目の座標へ写す）。向きは固定で、視点を変えると位置だけが動く
  const cabin = new THREE.Group();
  {
    const c = GAZE.y, s = -GAZE.z;                       // 視線 = (0, c, −s)
    cabin.quaternion.setFromRotationMatrix(new THREE.Matrix4().set(-1, 0, 0, 0, 0, -s, -c, 0, 0, -c, s, 0, 0, 0, 0, 1));
  }
  group.add(cabin);
  const noseAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(cabin.quaternion);
  const add = (parent, mesh) => { parent.add(mesh); return mesh; };

  // ---- 壁（窓の穴つき。窓のまわりは黒い内張り） ----
  add(cabin, new THREE.Mesh(buildWall(), mats.wall));

  // ---- 窓枠（黒い、段のついた深い枠）・ガラス ----
  const frames = [], rims = [], sills = [], panes = [];
  for (const w of WINDOWS) {
    rims.push(windowBand(w, 0.0, 0.0, 0.014, 0.045));            // 穴の縁（内側へ立ち上がる）
    frames.push(windowBand(w, 0.014, 0.045, 0.07, 0.03));        // 枠の面
    frames.push(windowBand(w, 0.07, 0.03, 0.1, 0.0));            // 枠の外側の斜面
    sills.push(windowBand(w, 0.0, 0.0, -0.012, -0.07));          // 窓の厚み（外へ向かう筒）
    sills.push(windowBand(w, -0.012, -0.07, -0.03, -0.075));     // 途中の段
    sills.push(windowBand(w, -0.03, -0.075, -0.04, -0.16));      // 外側のガラスまで
    panes.push(windowPane(w, -0.036, -0.155));
  }
  const merge = list => { const b = new Builder(); for (const g of list) b.add(g); return b.build(); };
  // 枠の面は表裏どちらから見ても正しく照らされるよう、両面の材質にする
  add(cabin, new THREE.Mesh(merge(frames), std({ color: 0x101114, roughness: 0.6, side: THREE.DoubleSide })));
  add(cabin, new THREE.Mesh(merge(rims), std({ color: 0x2a2c30, roughness: 0.4, metalness: 0.5, side: THREE.DoubleSide })));
  add(cabin, new THREE.Mesh(merge(sills), std({ color: 0x08090a, roughness: 0.5, side: THREE.DoubleSide })));
  const glass = new THREE.Mesh(merge(panes), new THREE.MeshBasicMaterial({
    map: T.glass, color: 0x2a2e36, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }));
  glass.renderOrder = 5;
  cabin.add(glass);

  // ---- 打ち上げ時の覆い（窓の外をふさぐ。太陽の光もさえぎる） ----
  const cover = add(cabin, new THREE.Mesh(wallPatch(-80 * D, 80 * D, 0.95, 1.98, -0.2, 40, 6), mats.cover));
  cover.visible = false;

  // ---- 床、壁ぎわの白い収納、当て布 ----
  {
    const floor = new THREE.Mesh(new THREE.CircleGeometry(rAt(FLOOR) + 0.02, 64), mats.floor);
    floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR;
    add(cabin, floor);
    // 収納: 頭の側（窓の下）は高く、黒い内張りの下の縁まで。ほかは低い
    const lockers = new Builder();
    const arc = (a0, a1) => [a0 - Math.PI / 2, a1 - Math.PI / 2];
    lockers.add(revolve([[1.5, FLOOR], [1.5, 1.0], [1.48, 1.05], [rAt(BAND_Y) + 0.01, BAND_Y]], { seg: 40, tile: 0.9, arc: arc(-BAND_AZ, BAND_AZ), flip: true }));
    lockers.add(revolve([[1.64, FLOOR], [1.64, 0.84], [rAt(0.88) + 0.01, 0.88]], { seg: 32, tile: 0.9, arc: arc(BAND_AZ, 250 * D), flip: true }));
    lockers.add(revolve([[1.64, FLOOR], [1.64, 0.84], [rAt(0.88) + 0.01, 0.88]], { seg: 12, tile: 0.9, arc: arc(-110 * D, -BAND_AZ), flip: true }));
    for (const s of [-1, 1]) lockers.add(new THREE.BoxGeometry(0.03, 0.62, 0.34), TRS(Math.sin(s * BAND_AZ) * 1.66, 0.76, -Math.cos(s * BAND_AZ) * 1.66, 0, -s * BAND_AZ, 0));
    add(cabin, lockers.mesh(mats.locker));
    // 黒い内張りの下の、白い縁
    const ledge = new Builder();
    ledge.add(revolve([[1.46, 1.035], [1.46, 1.075], [rAt(BAND_Y + 0.03), BAND_Y + 0.03]], { seg: 40, arc: arc(-BAND_AZ, BAND_AZ), flip: true }));
    add(cabin, ledge.mesh(mats.white));
    // 当て布（黄土色のキルト）: 足の側の壁と、天井ぎわ
    const tan = new Builder();
    for (const [a0, a1, y0, y1] of [
      [80, 104, 1.0, 1.9], [108, 150, 0.95, 1.55], [108, 150, 1.6, 1.95], [154, 172, 0.95, 1.9],
      [-172, -154, 0.95, 1.9], [-150, -121, 0.95, 1.9],
    ]) tan.add(wallPatch(a0 * D, a1 * D, y0, y1, 0.03, 8, 6));
    add(cabin, tan.mesh(mats.tan));
    // 衛生区画の扉（足の側の壁の白い扉。位置は推定）
    const door = new Builder(), dm = new Builder();
    door.add(wallPatch(174 * D, 186 * D, 0.92, 1.9, 0.035, 4, 6));
    dm.add(new THREE.BoxGeometry(0.03, 0.16, 0.03), wallFrame(184 * D, 1.4, 0.05));
    add(cabin, door.mesh(mats.white)); add(cabin, dm.mesh(mats.metal));
  }

  // ---- 天井（前方隔壁）と、ドッキング用のトンネル・ハッチ ----
  {
    const white = new Builder();
    const ring = new THREE.RingGeometry(RTO - 0.01, rAt(YC) + 0.02, 64);
    white.add(ring, TRS(0, YC, 0, Math.PI / 2, 0, 0));
    // トンネルの口の、太い白い輪（天井から下へ張り出す）と、トンネルの内壁
    white.add(revolve([[RT, 1.86], [RT + 0.04, 1.825], [RTO - 0.05, 1.83], [RTO, 1.88], [RTO, YC]], { seg: 56, smooth: true }));
    white.add(revolve([[RT, 1.86], [RT, TUNNEL_TOP]], { seg: 56, flip: true }));
    add(cabin, white.mesh(mats.white));
    const hatch = new Builder();
    hatch.add(new THREE.CircleGeometry(RT, 40), TRS(0, TUNNEL_TOP - 0.02, 0, Math.PI / 2, 0, 0));
    add(cabin, hatch.mesh(std({ color: 0x8b8e94, roughness: 0.55, metalness: 0.4 })));
    const metal = new Builder(), dark = new Builder();
    metal.add(new THREE.TorusGeometry(RT - 0.06, 0.02, 8, 40), TRS(0, TUNNEL_TOP - 0.06, 0, Math.PI / 2, 0, 0));
    for (let k = 0; k < 6; k++) {
      const a = k / 6 * Math.PI * 2;
      metal.add(...strut(new THREE.Vector3(Math.cos(a) * 0.1, TUNNEL_TOP - 0.05, Math.sin(a) * 0.1), new THREE.Vector3(Math.cos(a) * (RT - 0.07), TUNNEL_TOP - 0.05, Math.sin(a) * (RT - 0.07)), 0.014, 6));
      metal.add(new THREE.BoxGeometry(0.06, 0.05, 0.04), TRS(Math.cos(a + 0.5) * (RT - 0.03), 2.2, Math.sin(a + 0.5) * (RT - 0.03), 0, -a - 0.5, 0));
    }
    metal.add(new THREE.TorusGeometry(0.1, 0.018, 8, 24), TRS(0, TUNNEL_TOP - 0.1, 0, Math.PI / 2, 0, 0));     // ハッチの取っ手
    dark.add(new THREE.CircleGeometry(0.07, 20), TRS(0.2, TUNNEL_TOP - 0.03, 0.12, Math.PI / 2, 0, 0));       // ハッチの小窓
    // 天井の送風機（黒い筒）と、赤い箱
    for (const s of [-1, 1]) dark.add(new THREE.CylinderGeometry(0.075, 0.075, 0.13, 18), TRS(s * 0.52, 1.9, -0.68, 0, 0, Math.PI / 2));
    add(cabin, metal.mesh(mats.metal)); add(cabin, dark.mesh(mats.dark));
    const red = new Builder();
    red.add(new THREE.BoxGeometry(0.24, 0.07, 0.17), TRS(0.82, 1.955, -0.12, 0, 0.5, 0));
    add(cabin, red.mesh(mats.red));
    // 銀色の蛇腹のダクト（天井から足の側の壁へ）
    const duct = new Builder();
    for (const s of [-1, 1]) {
      const c = new THREE.CatmullRomCurve3([new THREE.Vector3(s * 0.55, 1.93, 0.62), new THREE.Vector3(s * 0.85, 1.9, 0.8), wallPoint(s * 138 * D, 1.62, 0.13), wallPoint(s * 146 * D, 1.0, 0.16)]);
      duct.add(new THREE.TubeGeometry(c, 36, 0.05, 10));
      for (let k = 0; k <= 30; k++) {
        const pt = c.getPoint(k / 30), tg = c.getTangent(k / 30);
        duct.add(new THREE.TorusGeometry(0.052, 0.006, 6, 14), new THREE.Matrix4().compose(pt, new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), tg), new THREE.Vector3(1, 1, 1)));
      }
    }
    add(cabin, duct.mesh(mats.duct));
  }

  // ---- 側面のハッチ（乗員の右。内側は黒い機構、中央に丸い小窓）と、その下の運動器具 ----
  {
    const a0 = HATCH_AZ - HATCH_HALF, a1 = HATCH_AZ + HATCH_HALF, ym = (HATCH_Y0 + HATCH_Y1) / 2;
    add(cabin, new THREE.Mesh(wallPatch(a0, a1, HATCH_Y0, HATCH_Y1, 0.04, 10, 8), mats.black));
    const frame = new Builder(), mech = new Builder(), metal = new Builder();
    // 枠の帯（4 辺。白）
    for (const y of [HATCH_Y0, HATCH_Y1]) for (let k = 0; k < 12; k++) frame.add(new THREE.BoxGeometry(0.075, 0.07, 0.05), wallFrame(a0 + (a1 - a0) * (k + 0.5) / 12, y, 0.045));
    for (const a of [a0, a1]) for (let k = 0; k < 10; k++) frame.add(new THREE.BoxGeometry(0.07, 0.1, 0.05), wallFrame(a, HATCH_Y0 + (HATCH_Y1 - HATCH_Y0) * (k + 0.5) / 10, 0.045));
    // 縁に並ぶ締め金具と、それをつなぐ棒
    for (let k = 0; k < 8; k++) {
      const u = (k + 0.5) / 8;
      for (const y of [HATCH_Y0 + 0.09, HATCH_Y1 - 0.09]) mech.add(new THREE.BoxGeometry(0.06, 0.05, 0.04), wallFrame(a0 + (a1 - a0) * u, y, 0.06));
    }
    for (let k = 0; k < 5; k++) for (const a of [a0 + 0.06, a1 - 0.06]) mech.add(new THREE.BoxGeometry(0.05, 0.06, 0.04), wallFrame(a, HATCH_Y0 + 0.16 + k * 0.12, 0.06));
    for (const y of [HATCH_Y0 + 0.09, HATCH_Y1 - 0.09]) mech.add(...strut(wallPoint(a0 + 0.05, y, 0.075), wallPoint(a1 - 0.05, y, 0.075), 0.01, 6));
    // 丸い小窓（銀の輪）と、歯車箱・取っ手
    metal.add(new THREE.TorusGeometry(0.125, 0.022, 10, 32), wallFrame(HATCH_AZ + 0.06, ym + 0.08, 0.06));
    metal.add(new THREE.CylinderGeometry(0.085, 0.085, 0.09, 20), new THREE.Matrix4().multiplyMatrices(wallFrame(HATCH_AZ - 0.13, ym - 0.1, 0.09), TRS(0, 0, 0, Math.PI / 2, 0, 0)));
    metal.add(...strut(wallPoint(HATCH_AZ - 0.13, ym - 0.1, 0.14), wallPoint(HATCH_AZ + 0.05, ym - 0.2, 0.14), 0.014, 8));
    add(cabin, frame.mesh(mats.white)); add(cabin, mech.mesh(mats.dark)); add(cabin, metal.mesh(mats.metal));
    const win = new THREE.Mesh(new THREE.CircleGeometry(0.115, 28), std({ color: 0x05070a, roughness: 0.08, metalness: 0.9 }));
    win.applyMatrix4(wallFrame(HATCH_AZ + 0.06, ym + 0.08, 0.056)); cabin.add(win);
    // 運動器具（フライホイール。ハッチの真下にあり、乗り込む時の踏み台にもなる）
    const fly = new Builder(), flyM = new Builder();
    const fm = TRS(Math.sin(HATCH_AZ) * 1.46, FLOOR + 0.13, -Math.cos(HATCH_AZ) * 1.46, 0, -HATCH_AZ, 0);
    fly.add(new THREE.BoxGeometry(0.46, 0.26, 0.3), fm);
    flyM.add(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 20), new THREE.Matrix4().multiplyMatrices(fm, TRS(0.08, 0.135, 0, 0, 0, 0)));
    flyM.add(new THREE.BoxGeometry(0.3, 0.012, 0.2), new THREE.Matrix4().multiplyMatrices(fm, TRS(-0.04, 0.137, 0)));
    add(cabin, fly.mesh(mats.dark)); add(cabin, flyM.mesh(mats.metal));
  }

  // ---- 機内灯（白い四角い灯り）、配線、黒い内張りの上の手がかり ----
  {
    const led = new Builder(), housing = new Builder();
    const lampOn = (m) => { housing.add(new THREE.BoxGeometry(0.34, 0.13, 0.04), m); led.add(new THREE.BoxGeometry(0.29, 0.085, 0.01), new THREE.Matrix4().multiplyMatrices(m, TRS(0, 0, 0.022))); };
    for (const az of [-42, 42]) lampOn(TRS(Math.sin(az * D) * 1.49, 0.9, -Math.cos(az * D) * 1.49, 0, -az * D, 0));     // 窓の下の収納の前面
    for (const [az, y] of [[112, 1.5], [-128, 1.5], [180, 1.72], [86, 1.78], [-152, 1.78]]) lampOn(wallFrame(az * D, y, 0.03));   // 足の側の壁
    add(cabin, housing.mesh(mats.white)); cabin.add(led.mesh(mats.led));
    // 配線の束（白と青）: 黒い内張りの上を、天井ぎわに沿って走る
    const cables = new Builder(), blue = new Builder(), clamps = new Builder();
    const run = (b, y, a0, a1, inset, r) => {
      const pts = [];
      for (let k = 0; k <= 24; k++) pts.push(wallPoint((a0 + (a1 - a0) * k / 24) * D, y + 0.012 * Math.sin(k * 1.3), inset));
      b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, r, 6));
      if (b === cables) for (let k = 2; k <= 22; k += 5) clamps.add(new THREE.BoxGeometry(0.03, 0.045, 0.03), new THREE.Matrix4().setPosition(pts[k]));
    };
    run(cables, 1.9, -72, 72, 0.03, 0.012); run(cables, 1.93, -70, 70, 0.028, 0.008); run(blue, 1.875, -72, 40, 0.026, 0.006);
    run(cables, 0.98, 80, 170, 0.03, 0.011); run(cables, 0.98, -170, -120, 0.03, 0.011);
    add(cabin, cables.mesh(mats.cable)); add(cabin, blue.mesh(mats.blue)); add(cabin, clamps.mesh(mats.trim));
    // 収納袋（白い布の袋を、壁に留めてある）
    const bags = new Builder(), straps = new Builder();
    const bag = (az, y, w, h, d) => {
      const m = wallFrame(az * D, y, d / 2 + 0.035);
      const g = new THREE.BoxGeometry(w, h, d, 3, 3, 2);
      const gp = g.attributes.position;        // 角を丸めて、ふくらんだ袋に見せる
      for (let i = 0; i < gp.count; i++) {
        const x = gp.getX(i) / (w / 2), yy = gp.getY(i) / (h / 2);
        const k = 1 - 0.16 * (x * x * yy * yy);
        gp.setXYZ(i, gp.getX(i) * k, gp.getY(i) * k, gp.getZ(i) * (1 + 0.25 * (1 - x * x) * (1 - yy * yy)));
      }
      g.computeVertexNormals();
      bags.add(g, m);
      for (const dx of [-w * 0.25, w * 0.25]) straps.add(new THREE.BoxGeometry(0.03, h + 0.05, d + 0.03), new THREE.Matrix4().multiplyMatrices(m, TRS(dx, 0, 0.01)));
    };
    bag(92, 1.3, 0.34, 0.3, 0.12); bag(128, 1.25, 0.44, 0.3, 0.16); bag(162, 1.35, 0.3, 0.34, 0.14); bag(-162, 1.3, 0.3, 0.3, 0.14); bag(-136, 1.55, 0.4, 0.26, 0.14);
    add(cabin, bags.mesh(mats.bag)); add(cabin, straps.mesh(mats.belt));
  }

  // ---- 計器盤: 表示装置 3 面（縁にキー）、スイッチ盤 7 枚、手すりの棒、並進用のハンドコントローラー ----
  const consoleG = new THREE.Group();
  consoleG.position.set(0, 1.52, -0.78);
  consoleG.quaternion.copy(LYING);
  cabin.add(consoleG);
  {
    const body = new THREE.Mesh(new THREE.BoxGeometry(CON.W + 0.03, CON.H + 0.03, 0.1), mats.trim);
    body.position.z = -0.052;
    add(consoleG, body);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(CON.W, CON.H), mats.panel);
    add(consoleG, face);
  }
  const screens = [];
  const screenMat = [];
  for (let s = 0; s < 3; s++) {
    const cv = document.createElement('canvas');
    cv.width = SW; cv.height = SCREEN_H;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.12, 1.12, 1.12) });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN_W, SCREEN_HT), mat);
    m.position.set(conX(CON.DUX[s] + CON.DUW / 2), conY(CON.DUY + CON.DUH / 2), 0.004);
    consoleG.add(m);
    screens.push({ cv, ctx: cv.getContext('2d'), tex });
    screenMat.push(mat);
  }
  {
    const dark = new Builder(), metal = new Builder(), keys = new Builder(), knob = new Builder(), white = new Builder(), grip = new Builder(), lamps = new Builder();
    const BW = 0.322, BH = 0.262, bz = 0.012;                // 表示装置の枠の外寸と、盤からの高さ
    for (let s = 0; s < 3; s++) {
      const x = conX(CON.DUX[s] + CON.DUW / 2), y = conY(CON.DUY + CON.DUH / 2);
      const mx = (BW - SCREEN_W) / 2, my = (BH - SCREEN_HT) / 2;
      dark.add(new THREE.BoxGeometry(BW, my, bz), TRS(x, y + (SCREEN_HT + my) / 2, bz / 2));
      dark.add(new THREE.BoxGeometry(BW, my, bz), TRS(x, y - (SCREEN_HT + my) / 2, bz / 2));
      dark.add(new THREE.BoxGeometry(mx, SCREEN_HT, bz), TRS(x - (SCREEN_W + mx) / 2, y, bz / 2));
      dark.add(new THREE.BoxGeometry(mx, SCREEN_HT, bz), TRS(x + (SCREEN_W + mx) / 2, y, bz / 2));
      // 縁のキー（上下に 10 個ずつ、左右に 7 個ずつ）
      for (let k = 0; k < 10; k++) for (const sy of [-1, 1]) keys.add(new THREE.BoxGeometry(0.017, 0.011, 0.005), TRS(x - SCREEN_W / 2 + 0.0135 + k * 0.027, y + sy * (SCREEN_HT / 2 + my / 2), bz + 0.0025));
      for (let k = 0; k < 7; k++) for (const sx of [-1, 1]) keys.add(new THREE.BoxGeometry(0.011, 0.017, 0.005), TRS(x + sx * (SCREEN_W / 2 + mx / 2), y - SCREEN_HT / 2 + 0.0145 + k * 0.029, bz + 0.0025));
      // 回して選ぶつまみ（枠の角）
      white.add(new THREE.CylinderGeometry(0.011, 0.012, 0.018, 14), TRS(x + BW / 2 - 0.004, y + BH / 2 - 0.004, bz + 0.004, Math.PI / 2, 0, 0));
    }
    // スイッチ（保護枠つきのトグル）
    const r = rng(229);
    for (const s of consoleSwitches()) {
      const x = conX(s.px), y = conY(s.py), up = r() < 0.6 ? 0.45 : -0.45;
      metal.add(new THREE.CylinderGeometry(0.0034, 0.0044, 0.022, 6), TRS(x, y + Math.sin(up) * 0.008, 0.012, Math.PI / 2 - up, 0, 0));
      metal.add(new THREE.CylinderGeometry(0.0062, 0.0062, 0.004, 10), TRS(x, y, 0.002, Math.PI / 2, 0, 0));
      for (const sx of [-1, 1]) metal.add(new THREE.BoxGeometry(0.003, 0.026, 0.016), TRS(x + sx * 0.0105, y, 0.008));
    }
    for (const [px, py] of CON_KNOBS) {
      const x = conX(px), y = conY(py);
      knob.add(new THREE.CylinderGeometry(0.015, 0.018, 0.02, 16), TRS(x, y, 0.01, Math.PI / 2, 0, 0));
      white.add(new THREE.BoxGeometry(0.003, 0.014, 0.003), TRS(x, y + 0.006, 0.0205));
    }
    // 表示灯（緑）
    for (const px of [652, 762, 1285, 1395]) lamps.add(new THREE.BoxGeometry(0.008, 0.005, 0.003), TRS(conX(px), conY(118), 0.002));
    // 手すりの棒（盤の、窓の側の縁に沿う長い白い棒）
    const hy = CON.H / 2 + 0.05;
    white.add(new THREE.CylinderGeometry(0.016, 0.016, 1.3, 14), TRS(0, hy, 0.02, 0, 0, Math.PI / 2));
    for (const x of [-0.56, 0, 0.56]) metal.add(...strut(new THREE.Vector3(x, hy, 0.02), new THREE.Vector3(x, CON.H / 2, -0.04), 0.01, 6));
    // 並進用のハンドコントローラー（盤の両端の受け金具に付く。T 字の握り）
    for (const sx of [-1, 1]) {
      const x = sx * (CON.W / 2 + 0.065);
      metal.add(new THREE.BoxGeometry(0.08, 0.11, 0.05), TRS(x, 0.02, -0.02));
      metal.add(new THREE.CylinderGeometry(0.01, 0.01, 0.05, 10), TRS(x, 0.02, 0.035, Math.PI / 2, 0, 0));
      grip.add(new THREE.CapsuleGeometry(0.014, 0.05, 4, 10), TRS(x, 0.02, 0.066, 0, 0, Math.PI / 2));
    }
    // 天井から吊る支柱と、盤の裏の箱
    const up = YC - 1.52;
    for (const sx of [-1, 1]) {
      metal.add(...strut(new THREE.Vector3(sx * 0.6, 0.12, -0.1), new THREE.Vector3(sx * 0.5, 0.1, -up), 0.018));
      metal.add(...strut(new THREE.Vector3(sx * 0.6, -0.14, -0.1), new THREE.Vector3(sx * 0.62, -0.1, -up), 0.018));
      metal.add(...strut(new THREE.Vector3(sx * 0.2, 0.0, -0.1), new THREE.Vector3(sx * 0.58, 0.0, -up), 0.014));
    }
    add(consoleG, dark.mesh(mats.black)); add(consoleG, metal.mesh(mats.metal)); add(consoleG, keys.mesh(mats.key));
    add(consoleG, knob.mesh(mats.dark)); add(consoleG, white.mesh(mats.white)); add(consoleG, grip.mesh(mats.grip));
    consoleG.add(lamps.mesh(mats.lamp));
  }

  // ---- 計器盤の裏から天井へ走る、黒いケーブル（白い札の筒つき）。実機の写真（art002e025756・art002e042105・
  //      KSC-20220803-PH-FMX01_0039）では、盤のまわりに黒いケーブルがたるんで走り、白い札が巻いてある。本数と経路は推定 ----
  {
    const black = new Builder(), tags = new Builder();
    const runs = [
      [[-0.62, 1.6, -0.86], [-0.7, 1.74, -0.7], [-0.6, 1.93, -0.55]],
      [[-0.4, 1.61, -0.66], [-0.46, 1.7, -0.5], [-0.42, 1.95, -0.42]],
      [[0.38, 1.61, -0.66], [0.5, 1.72, -0.56], [0.55, 1.94, -0.5]],
      [[0.64, 1.6, -0.88], [0.78, 1.7, -0.82], [0.75, 1.92, -0.7]],
      [[0.1, 1.62, -0.92], [0.18, 1.78, -0.98], [0.3, 1.95, -0.9]],
    ];
    for (const pts of runs) {
      const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)));
      black.add(new THREE.TubeGeometry(c, 20, 0.0075, 6));
      for (const t of [0.3, 0.72]) {
        const tg = c.getTangent(t);
        tags.add(new THREE.CylinderGeometry(0.0105, 0.0105, 0.035, 8), new THREE.Matrix4().compose(c.getPoint(t), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tg), new THREE.Vector3(1, 1, 1)));
      }
    }
    add(cabin, black.mesh(mats.belt)); add(cabin, tags.mesh(mats.white));
  }

  // ---- 座席 4 つ（乗組員は描かない） ----
  // 前列（頭が窓の側）: 船長（左 = +X）とパイロット（右）。後列は足の側で、一段低い
  const place = (obj, x, y, z) => { obj.position.set(x, y, z); obj.quaternion.copy(LYING); cabin.add(obj); return obj; };
  const cdrSeat = buildSeat(mats, { front: true, self: true, drop: EYE_Y - FLOOR });
  place(cdrSeat.group, SEAT_X, EYE_Y, EYE_Z);
  const pltSeat = buildSeat(mats, { front: true, drop: EYE_Y - FLOOR });
  place(pltSeat.group, -SEAT_X, EYE_Y, EYE_Z);
  const frontPans = [cdrSeat.footPan, pltSeat.footPan];
  for (const s of [-1, 1]) place(buildSeat(mats, { front: false, drop: 0.85 - FLOOR }).group, s * SEAT_X, 0.85, 0.2);
  group.traverse(o => { if (o.isMesh && o.material && o.material.isMeshStandardMaterial) { o.castShadow = true; o.receiveShadow = true; } });

  // ---- 光: 機内灯と、表示装置の光 ----
  const lampA = new THREE.PointLight(0xfff4e6, 0.25, 6, 2), lampB = new THREE.PointLight(0xfff4e6, 0.25, 6, 2), lampC = new THREE.PointLight(0xfff4e6, 0.25, 6, 2);
  lampA.position.set(Math.sin(-42 * D) * 1.3, 0.95, -Math.cos(42 * D) * 1.3);
  lampB.position.set(Math.sin(42 * D) * 1.3, 0.95, -Math.cos(42 * D) * 1.3);
  lampC.position.set(0, 1.7, 0.75);
  cabin.add(lampA, lampB, lampC);
  // 白い内壁どうしの照り返しの代わりの、ごく弱い全体の光（灯りの届かない面が真っ黒に沈まないように）
  const fill = new THREE.HemisphereLight(0xfff6ea, 0x8c9098, 0.07);
  cabin.add(fill);
  // 画面の光（写真では、消灯した機内の面が緑に照る）。濃い緑にすると、機内灯の下でも壁全体が緑がかるので、薄めの緑
  const screenGlow = new THREE.PointLight(0xc4efcf, 0.1, 2.5, 2);
  screenGlow.position.set(0, 1.3, -0.8);
  cabin.add(screenGlow);
  // 窓から入った太陽の光の照り返し（内壁に当たった光が、機内全体をほんのり明るくする）
  const bounce = new THREE.PointLight(0xfff2e0, 0, 7, 2);
  bounce.position.set(0, 1.2, -0.3);
  cabin.add(bounce);

  // 窓の外向きの法線（目の座標）。太陽がどの窓から差し込むかの判定に使う
  const windowOut = WINDOWS.map(w => wallNormal(w.az).negate().applyQuaternion(cabin.quaternion));
  let covered = false, sunAuto = null, sunSet = null, viewpoint = 'seat';
  const _d = new THREE.Vector3(), _qi = new THREE.Quaternion();
  const applyView = () => {
    cabin.position.copy(EYES[viewpoint]).applyQuaternion(cabin.quaternion).negate();
    for (const p of frontPans) p.visible = covered;      // 前列の足の板は、飛行中は外してある
  };
  applyView();

  let data = { met: NaN, phase: '', phaseId: '', altitude: 0, speed: 0, accelG: 0, earthDistance: 0, moonDistance: 0, pitch: 0, yaw: 0, roll: 0, thrust: 0 };
  let clock = 0, next = 0;
  let cabinLight = 1, cabinLightTarget = 1;
  const LED_ON = mats.led.color.clone();
  const DRAW = [drawFlight, drawMission, drawSystems];
  const redraw = (s, time) => { DRAW[s](screens[s].ctx, data, time); screens[s].tex.needsUpdate = true; };
  for (let s = 0; s < 3; s++) redraw(s, 0);

  return {
    group,
    noseAxis,
    /**
     * 目の位置を選ぶ。'seat' = 船長席に寝た位置（実機どおり。窓は計器盤の向こうに見える）、
     * 'window' = 同じ視線の上で、窓に顔を寄せた位置（飛行中に窓のそばへ行った時）。向き（−Z・+Y）は変わらない
     */
    setViewpoint(name) { if (EYES[name] && name !== viewpoint) { viewpoint = name; applyView(); } },
    /** true で、窓の外が LAS のフェアリングに覆われた状態にする（打ち上げから LAS 投棄まで） */
    setCovered(c) { covered = !!c; cover.visible = covered; glass.visible = !covered; applyView(); },
    /**
     * 計器に出す値を渡す（毎フレーム呼んでよい。画面の描き直しは update が 1 秒に数回だけ行う）。
     * 段階は phaseId（'pad'・'ascent'・'tli'・'flyby' など）で受けて、機内では英語で表示する
     */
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
      // 機内灯の明るさ（setCabinLight）へ、なめらかに寄せる。消灯しても、表示装置とスイッチ盤の表示灯は光ったまま
      // （見えない差まで寄ったら合わせる: 指数で寄せるだけだと、止めた絵がいつまでもわずかに変わる）
      cabinLight = Math.abs(cabinLightTarget - cabinLight) < 1e-4 ? cabinLightTarget : cabinLight + (cabinLightTarget - cabinLight) * Math.min(1, dt * 4);
      const flick = (1 + 0.015 * Math.sin(time * 37.0)) * cabinLight;
      lampA.intensity = lampB.intensity = (covered ? 0.4 : 0.25) * flick;
      lampC.intensity = (covered ? 0.5 : 0.36) * flick;
      fill.intensity = 0.07 * (0.12 + 0.88 * cabinLight);      // 消灯の時も、目が慣れた暗がりのぶんだけ残す
      mats.led.color.copy(LED_ON).multiplyScalar(0.02 + 0.98 * cabinLight);
      // スイッチ盤の札の灯り: 明るい機内では目立たず、消灯すると橙の札が浮かぶ（写真 art002e004439・art002e016186）
      mats.panel.emissiveIntensity = 0.25 + 0.75 * (1 - cabinLight);
      screenGlow.intensity = (0.1 + 0.01 * Math.sin(time * 2.3)) * (1 + 0.6 * (1 - cabinLight));
    },
    /**
     * 機内灯の明るさ（1 = 点灯、0 = 消灯）。消灯すると、窓の外の星や月、表示装置の光が引き立つ
     * （実際の飛行でも、観測の間は機内を暗くしている。docs/mission.md の写真 art002e014198・art002e016186）
     */
    setCabinLight(level) { cabinLightTarget = Math.max(0, Math.min(1, level)); },
  };
}
