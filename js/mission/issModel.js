// 国際宇宙ステーション（ISS）の外観の 3D モデル。
//
// Three.js の形状から手で組んである（外部のモデル・画像は使わない。模様は canvas に描く）。近景のシーン
// （js/render/engine.js の localScene、単位はメートル）に置く前提で、寸法は公表値に合わせてある。ロゴや文字は入れていない。
// 形は日時で切り替わる（setDate）。軌道のデータの始まり（2011-08-01）から後に足された・外された・移された要素
// （PMM・BEAM・IDA・PMA-3・ビショップ・ピアース・ナウカ・プリチャル・iROSA）を、取り付け日の表（DATES・ROSA）で出し入れする。
// 来訪している宇宙船（ソユーズ・プログレス・ドラゴンなど）は描いていない（日時ごとの実際の顔ぶれを持たないため。docs/iss.md）。
// 何を見て作ったか、どこが資料に基づき、どこが推定かは docs/iss.md。
//
// 座標（ISS の機体軸に合わせる）: +X = 進行方向（前）、+Y = 天頂（地球の反対）、+Z = 右舷（前を向いて右）。
// 原点は、中央のトラス（S0）の中心。与圧モジュールの列は、その下（地球の側）を前後に通る。

import * as THREE from '../../vendor/three/three.module.min.js';
import { rng, canvasTexture, mottle, Builder, TRS, strut, revolve } from './kit.js';
import { unixMsToSim } from '../sim/constants.js';

// ---------------------------------------------------------------------------
// 寸法 [m]
// ---------------------------------------------------------------------------
// NASA の公表値（docs/iss.md）: 端から端まで 109 m、トラスの長さ 94 m、縦に並んだ太陽電池パドル 2 枚で 73 m
const TRUSS_HALF = 47;            // トラスの半分の長さ
// 太陽電池を回す関節（SARJ）の位置。これより外側が、太陽を追って回る。S0（13.4 m）の半分と S1（13.7 m）で 20.4 m
// （DLR の表）。SARJ は、その外の S3 と S4 の間にある。S3 の長さは確かめていないので、写真の見た目から推定
const SARJ_Z = 25;
const WING_Z = [33.5, 48.5];      // 太陽電池パドルの取り付け位置（内側・外側）。外側の縁が 54.5 m → 端から端まで 109 m
const WING_LEN = 35;              // パドル 1 枚の長さ
const WING_ROOT = 1.5;            // トラスの中心から、パドルの根元まで（2 × (35 + 1.5) = 73 m）
const WING_W = 5.9;               // パドルの半分の幅（幕 2 枚と、間のマスト）
const AXIS_Y = -5.0;              // 与圧モジュールの列の中心の高さ（トラスの下）
// 与圧モジュールの前後の位置（X）。長さは各機関の公表値（出典と換算は docs/iss.md の「寸法」）。
// 列の全体（PMA-2 の前の端からズヴェズダの後ろの端まで）は 51 m（NASA のリファレンス）。モジュールどうしは
// すき間なく並べ、2 つの結合アダプター（PMA。長さを確かめていない）は、残りの 4.6 m を半分ずつにした（推定）
const X = {
  zvezda: [-36.96, -23.85],       // ズヴェズダ（43 ft = 13.11 m）
  zarya: [-23.85, -11.29],        // ザーリャ（41.2 ft = 12.56 m）
  pma1: [-11.29, -8.99],          // 結合アダプター PMA-1（推定 2.3 m）
  unity: [-8.99, -3.5],           // ユニティ（第 1 結合部、18 ft = 5.49 m）
  destiny: [-3.5, 5.03],          // デスティニー（米国実験棟、28 ft = 8.53 m）
  harmony: [5.03, 11.74],         // ハーモニー（第 2 結合部、22 ft = 6.71 m）
  pma2: [11.74, 14.04],           // 結合アダプター PMA-2（推定 2.3 m）。この先に、2016 年からドッキング口（IDA-2）が付く
};
// 結合部の、四方に口のある所: ユニティはまん中、ハーモニーは前の端の近く（きぼう・コロンバス・天頂の口が付く所）、
// トランクウィリティは外側の端の近く（キューポラ・PMM・BEAM が付く所）。端からの距離は写真からの推定
const HARMONY_X = X.harmony[1] - 1.8, UNITY_X = (X.unity[0] + X.unity[1]) / 2;
// 横向きのモジュールの、左右（Z）の範囲
const Z = {
  kibo: [-13.6, -2.4],            // きぼうの船内実験室（11.2 m。JAXA）
  columbus: [2.4, 9.29],          // コロンバス（22.6 ft = 6.89 m）
  node3: [-9.01, -2.3],           // トランクウィリティ（第 3 結合部、22 ft = 6.71 m）
};
const NODE3_Z = Z.node3[0] + 1.6;
/** きぼうの船内保管室が付く所（ハーモニーの軸から、左舷へ測った距離）。船内の天井の、ラック 5 台の先 */
const ELM_S = 9.4;

// ---------------------------------------------------------------------------
// 取り付け・取り外しの日（構成を日時で切り替える。出典は docs/iss.md の「構成の移り変わり」）
// ---------------------------------------------------------------------------
const day = (y, m, d) => unixMsToSim(Date.UTC(y, m - 1, d));
const DATES = {
  pmmUnity: day(2011, 3, 1),      // PMM（レオナルド）をユニティの地球の側に取り付け（AE・NASA の PMM のページ）
  pmmNode3: day(2015, 5, 27),     // PMM をトランクウィリティの前の口へ移す（NASA の PMM のページ）
  beam: day(2016, 4, 16),         // BEAM（AE）
  ida2: day(2016, 8, 19),         // IDA-2 を PMA-2 の先に取り付け（NASA は「2016 年の夏」。日は記憶による推定）
  pma3: day(2017, 3, 26),         // PMA-3 をトランクウィリティの外側の端から、ハーモニーの天頂へ移す（NASA のブログ）
  ida3: day(2019, 8, 21),         // IDA-3 を PMA-3 の先に取り付ける船外活動（NASA のブログ。予定の日）
  bishop: day(2020, 12, 19),      // ビショップ（AE）
  pirsOff: day(2021, 7, 26),      // ピアースを外す（NASA のピアースのページ。AE は 7 月 23 日と書く）
  nauka: day(2021, 7, 29),        // ナウカ（AE）
  prichal: day(2021, 11, 26),     // プリチャル（AE）
};
// iROSA（新しい太陽電池）。電力系統の名前 → 取り付けの日（AE。2 枚ずつの組の、書かれている順に日を当てた。
// どちらの名前がどちらの日かは書かれていないので推定）。系統とトラスの対応: S4 = 1A・3A、S6 = 1B・3B、P4 = 2A・4A、
// P6 = 2B・4B（AE の写真の説明で確かめたのは、2B = P6、4A = P4、1A = 右舷。ほかは記憶による推定）
const ROSA = {
  '2B': day(2021, 6, 16), '4B': day(2021, 6, 25), '3A': day(2022, 12, 3), '4A': day(2022, 12, 22),
  '1A': day(2023, 6, 9), '1B': day(2023, 6, 15), '2A': day(2026, 10, 29), '3B': day(2026, 11, 5),
};
/** 太陽電池パドルの系統の名前。[右舷か左舷][内側か外側][上か下]。上下のどちらがどちらかは推定 */
const CHANNEL = { 1: [['1A', '3A'], ['1B', '3B']], [-1]: [['2A', '4A'], ['2B', '4B']] };

/** キューポラ（地球を見下ろす窓）の中の、目の位置（モデルの座標） */
export const CUPOLA_EYE = new THREE.Vector3(UNITY_X, AXIS_Y - 2.9, NODE3_Z);   // 真下の丸い窓の面から 0.8 m 上（円筒の部分の下の端の高さ）
/** 与圧モジュールの配置（船内のモデル js/mission/issModules.js が、同じ寸法で中を作る） */
export const ISS_LAYOUT = {
  axisY: AXIS_Y, unity: X.unity, destiny: X.destiny, harmony: X.harmony, unityX: UNITY_X, harmonyX: HARMONY_X,
  node3: Z.node3, node3Z: NODE3_Z, kibo: Z.kibo, columbus: Z.columbus, cupolaEye: CUPOLA_EYE,
  elmS: ELM_S,
};

// ---------------------------------------------------------------------------
// 材質
// ---------------------------------------------------------------------------
function materials() {
  const std = o => new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, ...o });
  // 白い断熱材（多層断熱材の布）: かすかなむらと、継ぎ目
  const blanket = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(41);
    ctx.fillStyle = '#d8d7d1'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 160, q => [205 + q() * 40, 205 + q() * 40, 198 + q() * 40], 0.16, 10, 50);
    ctx.strokeStyle = 'rgba(70,70,66,0.35)'; ctx.lineWidth = 1;
    for (let k = 0; k <= 2; k++) {
      ctx.beginPath(); ctx.moveTo(k * w / 2 + 0.5, 0); ctx.lineTo(k * w / 2 + 0.5, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k * h / 2 + 0.5); ctx.lineTo(w, k * h / 2 + 0.5); ctx.stroke();
    }
  });
  // 金属の外板（デブリよけの板）: 縦横のパネルと留め具
  const panel = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(43);
    ctx.fillStyle = '#b9bbbd'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 140, q => [170 + q() * 50, 172 + q() * 50, 176 + q() * 50], 0.18, 8, 40);
    ctx.strokeStyle = 'rgba(40,42,46,0.5)'; ctx.lineWidth = 1.5;
    for (let k = 0; k <= 4; k++) { ctx.beginPath(); ctx.moveTo(k * w / 4, 0); ctx.lineTo(k * w / 4, h); ctx.stroke(); }
    for (let k = 0; k <= 2; k++) { ctx.beginPath(); ctx.moveTo(0, k * h / 2); ctx.lineTo(w, k * h / 2); ctx.stroke(); }
    ctx.fillStyle = 'rgba(30,30,34,0.5)';
    for (let x = 8; x < w; x += 16) for (let y = 6; y < h; y += h / 2) ctx.fillRect(x, y, 2, 2);
  });
  // 太陽電池パドル: 左半分 = 表（濃い青のセル）、右半分 = 裏（橙色の基板）
  const solar = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(47), half = w / 2;
    // 先に裏（全体に塗ってむらを付ける）、その上から表を塗る
    ctx.fillStyle = '#b4641c'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 60, q => [190 + q() * 40, 105 + q() * 30, 30 + q() * 20], 0.18, 8, 30);
    ctx.strokeStyle = 'rgba(70,32,6,0.55)'; ctx.lineWidth = 1;
    for (let x = half; x <= w; x += 8) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke(); }
    for (let y = 0; y <= h; y += 32) { ctx.beginPath(); ctx.moveTo(half, y + 0.5); ctx.lineTo(w, y + 0.5); ctx.stroke(); }
    ctx.fillStyle = '#0c1a3a'; ctx.fillRect(0, 0, half, h);
    for (let y = 0; y < h; y += 16) for (let x = 0; x < half; x += 16) {
      ctx.fillStyle = `rgba(${20 + r() * 25 | 0},${40 + r() * 35 | 0},${95 + r() * 50 | 0},0.55)`;
      ctx.fillRect(x + 1, y + 1, 14, 14);
    }
    ctx.strokeStyle = 'rgba(190,200,220,0.35)';
    for (let x = 0; x <= half; x += 16) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke(); }
    for (let y = 0; y <= h; y += 16) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(half, y + 0.5); ctx.stroke(); }
  });
  // 新しい太陽電池（iROSA）: 表 = 黒に近いセル、裏 = 白っぽい布
  const rosa = canvasTexture(256, 256, (ctx, w, h) => {
    const half = w / 2;
    ctx.fillStyle = '#07090f'; ctx.fillRect(0, 0, half, h);
    ctx.strokeStyle = 'rgba(120,130,150,0.4)'; ctx.lineWidth = 1;
    for (let x = 0; x <= half; x += 12) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke(); }
    for (let y = 0; y <= h; y += 24) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(half, y + 0.5); ctx.stroke(); }
    ctx.fillStyle = '#c9c8c2'; ctx.fillRect(half, 0, half, h);
    ctx.strokeStyle = 'rgba(80,80,76,0.4)';
    for (let y = 0; y <= h; y += 32) { ctx.beginPath(); ctx.moveTo(half, y + 0.5); ctx.lineTo(w, y + 0.5); ctx.stroke(); }
  });
  // ロシア側の太陽電池: 表 = 青、裏 = 淡い金色の格子
  const solarRu = canvasTexture(256, 256, (ctx, w, h) => {
    const half = w / 2;
    ctx.fillStyle = '#13295a'; ctx.fillRect(0, 0, half, h);
    ctx.strokeStyle = 'rgba(200,210,230,0.4)'; ctx.lineWidth = 1;
    for (let x = 0; x <= half; x += 16) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke(); }
    for (let y = 0; y <= h; y += 16) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(half, y + 0.5); ctx.stroke(); }
    ctx.fillStyle = '#b79a5a'; ctx.fillRect(half, 0, half, h);
    ctx.strokeStyle = 'rgba(90,70,30,0.5)';
    for (let x = half; x <= w; x += 16) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke(); }
    for (let y = 0; y <= h; y += 16) { ctx.beginPath(); ctx.moveTo(half, y + 0.5); ctx.lineTo(w, y + 0.5); ctx.stroke(); }
  });
  // 放熱板（ラジエーター）: 白い板に、細い区切り
  const radiator = canvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#e9e9e4'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(90,92,96,0.45)'; ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += 16) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, h); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(60,62,66,0.7)'; ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
  });
  return {
    white: std({ map: blanket, roughness: 0.85 }),
    // 影は、外板の両面で落とす。既定（裏の面だけ）だと、太陽の側の壁は影を落とさず、反対の側の壁が落とす。
    // 結合部の口（キューポラの上など）は反対の側の壁に開いているので、そこから太陽の光が中へ素通りしてしまう
    panel: std({ map: panel, color: 0xb8b8b8, roughness: 0.5, metalness: 0.3, shadowSide: THREE.DoubleSide }),
    russian: std({ map: blanket, color: 0xdad8d1, roughness: 0.8 }),   // ロシア側の断熱材は、米国側よりわずかに黄みのある白
    fabric: std({ color: 0xe8e6de, roughness: 0.95 }),            // 膨らませたモジュール（BEAM）の布
    truss: std({ color: 0x6e7176, roughness: 0.6, metalness: 0.3 }),
    box: std({ color: 0xcfcfca, roughness: 0.8 }),
    dark: std({ color: 0x15171b, roughness: 0.5, metalness: 0.3 }),
    glass: std({ color: 0x05070c, roughness: 0.08, metalness: 0.6 }),
    gold: std({ color: 0xb08a3a, roughness: 0.5, metalness: 0.25 }),
    // つやを強くすると、太陽の照り返しで全体が白く飛ぶ（セルの色が見えなくなる）ので、控えめに
    solar: std({ map: solar, roughness: 0.68, metalness: 0.05 }),
    rosa: std({ map: rosa, roughness: 0.7, metalness: 0.05 }),
    solarRu: std({ map: solarRu, roughness: 0.68, metalness: 0.05 }),
    radiator: std({ map: radiator, roughness: 0.7, side: THREE.DoubleSide }),
  };
}

// ---------------------------------------------------------------------------
// 形の道具
// ---------------------------------------------------------------------------
const H = Math.PI / 2;
/** 軸が X・Y・Z のどれかを向いた回転体を置く行列（回転体は Y 軸まわりに作る）。c1・c2 は、軸に垂直な 2 つの座標 */
function axisMatrix(axis, c1, c2) {
  if (axis === 'x') return TRS(0, c1, c2, 0, 0, -H);          // 高さ → X。c1 = y、c2 = z
  if (axis === 'z') return TRS(c1, c2, 0, H, 0, 0);           // 高さ → Z。c1 = x、c2 = y
  return TRS(c1, 0, c2);                                       // 高さ → Y。c1 = x、c2 = z
}
/** 両端がすぼまった円筒（与圧モジュール）。a0 < a1 は軸に沿った範囲、r は半径、end は端の半径、cone はすぼまりの長さ */
//   cap0・cap1: 端のふた。隣のモジュールとつながる端は、ふたを付けない（船内から見た時に、ハッチの向こうをふさぐ。
//               外からは、結合部の輪に隠れて見えない）
//   holes:      胴の横の口（結合部の、横向きに付くモジュールへの口）。[{ h: 軸に沿った位置, th: 向き [rad] }]。
//               向きは、軸が X のモジュールでは 0 = 地球の側、π/2 = 右舷、π = 天頂、3π/2 = 左舷。
//               軸が Z のモジュールでは 0 = 前、π/2 = 地球の側、π = 後ろ、3π/2 = 天頂
function pod(b, axis, a0, a1, r, c1, c2, { end0 = 1.1, end1 = 1.1, cone = 0.7, tile = 2.4, cap0 = true, cap1 = true, holes = null } = {}) {
  const m = axisMatrix(axis, c1, c2), seg = holes ? 56 : 28;
  if (cap0) b.add(revolve([[0, a0], [end0, a0]], { seg }), m);
  if (!holes) b.add(revolve([[end0, a0], [r, a0 + cone], [r, a1 - cone], [end1, a1]], { seg, tile }), m);
  else {
    b.add(revolve([[end0, a0], [r, a0 + cone]], { seg, tile }), m);
    b.add(holedCylinder(r, a0 + cone, a1 - cone, seg, tile, holes), m);
    b.add(revolve([[r, a1 - cone], [end1, a1]], { seg, tile }), m);
  }
  if (cap1) b.add(revolve([[end1, a1], [0, a1]], { seg }), m);
}
/** 口の半径 [m]。ハッチの通り道（角までの距離 約 0.8 m）より大きく、付いているモジュールの端（半径 1.1 m）より小さい */
const HOLE_R = 0.93;
/** 横に口の開いた円筒（軸は Y）。細かい格子で作り、口の中に入る面を抜く（縁のぎざぎざは、内外とも隠れる） */
function holedCylinder(r, y0, y1, seg, tile, holes) {
  const rows = Math.max(1, Math.ceil((y1 - y0) / 0.12)), uRep = Math.max(1, Math.round(r * 2 * Math.PI / tile));
  const pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= rows; i++) {
    const y = y0 + (y1 - y0) * i / rows;
    for (let j = 0; j <= seg; j++) {
      const th = 2 * Math.PI * j / seg, c = Math.cos(th), s = Math.sin(th);
      pos.push(r * c, y, r * s); nor.push(c, 0, s); uv.push(j / seg * uRep, (y - y0) / tile);
    }
  }
  for (let i = 0; i < rows; i++) {
    const y = y0 + (y1 - y0) * (i + 0.5) / rows;
    for (let j = 0; j < seg; j++) {
      const th = 2 * Math.PI * (j + 0.5) / seg;
      const inHole = holes.some(o => {
        const d = Math.atan2(Math.sin(th - o.th), Math.cos(th - o.th));
        return Math.abs(d) < Math.PI / 2 && Math.hypot(y - o.h, r * Math.sin(d)) < HOLE_R;
      });
      if (inHole) continue;
      const a = i * (seg + 1) + j, b2 = a + 1, c = a + seg + 1, d = c + 1;
      idx.push(a, c, b2, b2, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
/** モジュールのまわりの輪（結合部のフランジ・補強の帯） */
function band(b, axis, a, r, c1, c2, t = 0.07) {
  const g = new THREE.TorusGeometry(r, t, 6, 28);
  if (axis === 'x') b.add(g, TRS(a, c1, c2, 0, H, 0));
  else if (axis === 'z') b.add(g, TRS(c1, c2, a));
  else b.add(g, TRS(c1, a, c2, H, 0, 0));
}
const box = (b, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) => b.add(new THREE.BoxGeometry(sx, sy, sz), TRS(x, y, z, rx, ry, rz));
const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** 表（+X の面。模様の左半分）と裏（−X の面。右半分）のある、薄い板。y0〜y1（長さ）× z0〜z1（幅）。tile は模様 1 枚の長さ */
function sheet(b, y0, y1, z0, z1, tile, x = 0) {
  const g = new THREE.BufferGeometry(), v0 = y0 / tile, v1 = y1 / tile, t = 0.01;
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    x + t, y0, z0, x + t, y0, z1, x + t, y1, z1, x + t, y1, z0,
    x - t, y0, z0, x - t, y0, z1, x - t, y1, z1, x - t, y1, z0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, v0, 0.5, v0, 0.5, v1, 0, v1, 0.5, v0, 1, v0, 1, v1, 0.5, v1], 2));
  g.setIndex([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7]);
  b.add(g);
}
/** Z 軸に沿った格子のトラス（4 本の縦通材と、区画ごとの枠・筋交い）。hx・hy は半分の幅と高さ */
function lattice(b, z0, z1, hx, hy, bay = 2.8, r = 0.07) {
  const s = Math.sign(z1 - z0) || 1, n = Math.max(1, Math.round(Math.abs(z1 - z0) / bay)), dz = (z1 - z0) / n;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) b.add(...strut(V(sx * hx, sy * hy, z0), V(sx * hx, sy * hy, z1), r * 1.3, 6));
  for (let k = 0; k <= n; k++) {
    const z = z0 + k * dz;
    b.add(...strut(V(-hx, -hy, z), V(hx, -hy, z), r, 5)); b.add(...strut(V(-hx, hy, z), V(hx, hy, z), r, 5));
    b.add(...strut(V(-hx, -hy, z), V(-hx, hy, z), r, 5)); b.add(...strut(V(hx, -hy, z), V(hx, hy, z), r, 5));
    if (k === n) break;
    const f = k % 2 ? 1 : -1, zn = z + dz;
    b.add(...strut(V(-hx, -f * hy, z), V(-hx, f * hy, zn), r, 5)); b.add(...strut(V(hx, f * hy, z), V(hx, -f * hy, zn), r, 5));
    b.add(...strut(V(-f * hx, hy, z), V(f * hx, hy, zn), r, 5)); b.add(...strut(V(f * hx, -hy, z), V(-f * hx, -hy, zn), r, 5));
  }
  return s;
}

// ---------------------------------------------------------------------------
// 組み立て
// ---------------------------------------------------------------------------
/**
 * ISS の全体を作る。
 * @returns {{
 *   group: THREE.Group, radius: number, focus: THREE.Vector3,
 *   cupola: { eye: THREE.Vector3, nadir: THREE.Vector3, forward: THREE.Vector3 },
 *   setSunDirection(dir: THREE.Vector3): void, setDate(t: number): void, update(dt: number, time: number): void,
 * }}
 *   group の座標は、+X = 進行方向、+Y = 天頂、+Z = 右舷（原点は中央のトラス）。
 *   radius は全体が収まる半径 [m]（影の範囲・カメラの距離の目安）、focus は全体の中心。
 *   cupola は、キューポラの中の目の位置と、地球の向き・進行方向（どれも group の座標）。
 *   setSunDirection に、group の座標での太陽の向き（単位ベクトル）を渡すと、太陽電池パドルが太陽を向く。
 *   setDate に、シミュレーションの時刻 [s] を渡すと、その日時の構成（取り付け済みの要素）に切り替わる。
 */
export function createIss() {
  const M = materials();
  const group = new THREE.Group();
  // 材質ごとの部品の入れ物。いつもある部品は base に、日時で出し入れする部品は part(…) に入れる
  const kinds = { W: M.white, P: M.panel, RU: M.russian, T: M.truss, BX: M.box, DK: M.dark, GD: M.gold, GL: M.glass,
    FB: M.fabric, RAD: M.radiator, SRU: M.solarRu };
  const newSet = () => Object.fromEntries(Object.keys(kinds).map(k => [k, new Builder()]));
  const base = newSet();
  const { W, P, RU, T, BX, DK, GD, GL, FB, RAD, SRU } = base;
  /** 日時で出し入れする部品。[from, to) の間だけ見える */
  const parts = [];
  const part = (from, to = Infinity) => { const s = newSet(); parts.push({ s, from, to }); return s; };
  const Y0 = AXIS_Y;

  // ---- 米国側の与圧モジュール（前後の列）----
  // （隣とつながる端はふたを付けず、横に付くモジュールへの口を開ける。船内から、ハッチの向こうが見えるように）
  const PORT = 1.5 * Math.PI, STBD = 0.5 * Math.PI;
  pod(P, 'x', ...X.destiny, 2.135, Y0, 0, { cap0: false, cap1: false });     // デスティニー（直径 14 ft = 4.27 m）
  pod(P, 'x', ...X.harmony, 2.135, Y0, 0, { cap0: false, holes: [{ h: HARMONY_X, th: PORT }, { h: HARMONY_X, th: STBD }] });   // ハーモニー（14 ft）
  pod(P, 'x', ...X.unity, 2.135, Y0, 0, { cone: 0.6, cap1: false, holes: [{ h: UNITY_X, th: PORT }] });                       // ユニティ（14 ft）
  for (const x of [X.destiny[0], X.destiny[1], X.harmony[0], X.harmony[1], X.unity[0], X.unity[1]]) band(DK, 'x', x, 1.12, Y0, 0, 0.1);
  for (const x of [-1.2, 2.7]) band(T, 'x', x, 2.15, Y0, 0, 0.04);
  // 結合アダプター（PMA。黒い円錐）
  DK.add(revolve([[1.0, X.pma1[0]], [0.75, X.pma1[0] + 0.5], [1.1, X.pma1[1]]], { seg: 20 }), axisMatrix('x', Y0, 0));
  DK.add(revolve([[1.1, X.pma2[0]], [0.75, X.pma2[1] - 0.5], [0.85, X.pma2[1]]], { seg: 20 }), axisMatrix('x', Y0 + 0.2, 0));
  band(T, 'x', X.pma2[1], 0.85, Y0 + 0.2, 0, 0.08);
  // 国際ドッキングアダプター（IDA。商業乗員輸送機が着く口）: 白い短い筒と、先の灰色の輪（大きさは推定: 長さ 1.1 m、直径 1.6 m）
  const ida = (S, axis, a0, dir, c1, c2) => {
    const a1 = a0 + dir * 1.1, m = axisMatrix(axis, c1, c2), lo = Math.min(a0, a1), hi = Math.max(a0, a1);
    const rr = dir > 0 ? [[0.85, lo], [0.8, lo + 0.25], [0.8, hi - 0.25], [0.7, hi]] : [[0.7, lo], [0.8, lo + 0.25], [0.8, hi - 0.25], [0.85, hi]];
    S.W.add(revolve(rr, { seg: 24 }), m);
    S.DK.add(revolve(dir > 0 ? [[0.7, hi], [0.5, hi]] : [[0.5, lo], [0.7, lo]], { seg: 24 }), m);
    band(S.T, axis, a0 + dir * 0.85, 0.82, c1, c2, 0.06);
    band(S.T, axis, a1, 0.72, c1, c2, 0.05);
    // 手前の小さな箱（機器）と、ドッキングの目印の棒
    for (const k of [0, 1, 2, 3]) {
      const th = k * Math.PI / 2 + Math.PI / 4, u = Math.cos(th) * 0.86, v = Math.sin(th) * 0.86, h = a0 + dir * 0.5;
      if (axis === 'x') box(S.BX, h, c1 + u, c2 + v, 0.5, 0.18, 0.18);
      else box(S.BX, c1 + u, h, c2 + v, 0.18, 0.5, 0.18);
    }
  };
  { const S = part(DATES.ida2); ida(S, 'x', X.pma2[1], 1, Y0 + 0.2, 0); }
  // PMA-3: 2017-03-26 まではトランクウィリティの外側の端、その後はハーモニーの天頂。その先に、2019 年から IDA-3
  {
    const S = part(DATES.pma3);
    S.DK.add(revolve([[1.1, Y0 + 2.2], [0.75, Y0 + 4.0], [0.85, Y0 + 4.5]], { seg: 20 }), axisMatrix('y', HARMONY_X, 0));
    band(S.T, 'y', Y0 + 4.5, 0.85, HARMONY_X, 0, 0.08);
    ida(part(DATES.ida3), 'y', Y0 + 4.5, 1, HARMONY_X, 0);
    const O = part(-Infinity, DATES.pma3);
    O.DK.add(revolve([[0.85, Z.node3[0] - 2.3], [0.75, Z.node3[0] - 1.8], [1.1, Z.node3[0]]], { seg: 20 }), axisMatrix('z', UNITY_X, Y0));
    band(O.T, 'z', Z.node3[0] - 2.3, 0.85, UNITY_X, Y0, 0.08);
  }

  // ---- 日本の実験棟「きぼう」（ハーモニーの左舷）----
  pod(P, 'z', ...Z.kibo, 2.2, HARMONY_X, Y0, { cone: 0.6, cap1: false });    // 船内実験室（長さ 11.2 m、外径 4.4 m。JAXA）
  band(DK, 'z', -2.4, 1.12, HARMONY_X, Y0, 0.1);
  pod(P, 'y', Y0 + 2.2, Y0 + 6.4, 2.2, HARMONY_X, -ELM_S, { cone: 0.5 });    // 船内保管室（天頂の側。長さ 4.2 m、外径 4.4 m。JAXA）
  // 船外実験プラットフォーム（幅 5.0 m・長さ 5.2 m。JAXA）と、その上の実験装置の箱
  box(BX, HARMONY_X + 0.4, Y0 - 0.3, -16.5, 5.0, 1.0, 5.2);
  box(T, HARMONY_X + 0.4, Y0 - 0.3, -13.75, 1.4, 1.4, 0.5);
  {
    const r = rng(7);
    for (let i = 0; i < 9; i++) {
      const bx = HARMONY_X - 1.6 + (i % 3) * 1.9, bz = -14.8 - Math.floor(i / 3) * 1.7, up = i % 2 ? 1 : -1;
      box(i % 4 === 0 ? GD : BX, bx, Y0 - 0.3 + up * (0.9 + r() * 0.3), bz, 1.3, 0.9 + r() * 0.5, 1.2);
    }
  }
  // 「きぼう」のロボットアーム（10 m）
  T.add(...strut(V(HARMONY_X + 1.9, Y0 + 1.2, -13.2), V(HARMONY_X + 2.6, Y0 + 2.4, -16.5), 0.11, 8));
  T.add(...strut(V(HARMONY_X + 2.6, Y0 + 2.4, -16.5), V(HARMONY_X + 1.2, Y0 + 1.3, -19.6), 0.1, 8));

  // ---- 欧州の実験棟「コロンバス」（ハーモニーの右舷。長さ 22.6 ft = 6.89 m、直径 14.7 ft = 4.48 m）----
  pod(P, 'z', ...Z.columbus, 2.24, HARMONY_X, Y0, { cone: 0.9, end1: 1.5, cap0: false });
  band(DK, 'z', 2.4, 1.12, HARMONY_X, Y0, 0.1);
  for (const sx of [-1, 1]) box(BX, HARMONY_X + sx * 1.1, Y0 + 1.6, 10.1, 1.1, 1.5, 1.3);   // 船外の実験装置
  box(BX, HARMONY_X, Y0 - 2.5, 8.2, 1.4, 1.2, 1.6);

  // ---- トランクウィリティ（ユニティの左舷。22 ft = 6.71 m、直径 14 ft）と、そこに付くもの ----
  pod(P, 'z', ...Z.node3, 2.135, UNITY_X, Y0, { cone: 0.6, cap1: false, holes: [{ h: NODE3_Z, th: 0.5 * Math.PI }] });   // 地球の側の口 = キューポラ
  band(DK, 'z', -2.3, 1.12, UNITY_X, Y0, 0.1);
  // 民間のエアロック「ビショップ」（トランクウィリティの外側の端。釣り鐘の形。2020-12 から）。大きさは写真からの推定
  {
    const S = part(DATES.bishop), e = Z.node3[0];
    S.W.add(revolve([[0, e - 1.9], [0.75, e - 1.85], [1.0, e - 1.4], [1.03, e]], { seg: 24, smooth: true }), axisMatrix('z', UNITY_X, Y0));
  }
  // 多目的補給モジュール「レオナルド」（PMM。長さ 21.7 ft = 6.61 m、外径 14.76 ft = 4.50 m）:
  // 2011-03-01 からユニティの地球の側、2015-05-27 からトランクウィリティの前の口
  pod(part(DATES.pmmNode3).P, 'x', UNITY_X + 2.3, UNITY_X + 8.91, 2.25, Y0, NODE3_Z, { cone: 0.9 });
  pod(part(DATES.pmmUnity, DATES.pmmNode3).P, 'y', Y0 - 8.91, Y0 - 2.3, 2.25, UNITY_X, 0, { cone: 0.9 });
  // 膨らませたモジュール BEAM（後ろの口。白い布。長さ 13.2 ft = 4.02 m、直径 10.6 ft = 3.23 m。2016-04-16 から）
  {
    const S = part(DATES.beam), a = UNITY_X - 6.42;
    S.FB.add(revolve([[0.9, a], [1.55, a + 0.5], [1.615, a + 1.4], [1.6, a + 3.0], [1.0, a + 4.02]], { seg: 28, smooth: true }), axisMatrix('x', Y0, NODE3_Z));
    S.FB.add(revolve([[0, a], [0.9, a]], { seg: 28 }), axisMatrix('x', Y0, NODE3_Z));
    // 布の継ぎ目（周の帯）
    for (const d of [1.0, 2.0, 3.0]) band(S.FB, 'x', a + d, 1.6, Y0, NODE3_Z, 0.025);
  }
  // キューポラ（地球の側。6 枚の台形の窓と、真下の丸い窓）。高さは、トランクウィリティの外壁から真下の窓まで 1.5 m
  // （ESA の諸元。円筒の部分 0.75 m ＋ 窓の並ぶ六角錐台 0.75 m。円筒と錐台の割合は写真からの推定）
  {
    const cx = UNITY_X, cz = NODE3_Z, yTop = Y0 - 2.2, yMid = yTop - 0.75, yBot = yMid - 0.75;
    P.add(revolve([[1.2, yMid], [1.48, yMid + 0.1], [1.48, yTop]], { seg: 24 }), axisMatrix('y', cx, cz));
    const frame = new THREE.CylinderGeometry(1.42, 0.78, 0.75, 6, 1, true).toNonIndexed();
    frame.computeVertexNormals();
    T.add(frame, TRS(cx, (yMid + yBot) / 2, cz));
    // 台形の窓（6 枚）。枠の面から少し浮かせた、暗いガラス
    for (let k = 0; k < 6; k++) {
      const a0 = k * Math.PI / 3, a1 = a0 + Math.PI / 3, am = (a0 + a1) / 2;
      // 六角錐台の面は、角どうしを結ぶ平らな面。角度 a・高さ y での、面の上の点（軸からの距離は、面の真ん中で cos 30° 倍）
      const p = (a, y) => {
        const R = 0.78 + (1.42 - 0.78) * (y - yBot) / 0.75, r = R * Math.cos(Math.PI / 6) / Math.cos(a - am);
        return [cx + r * Math.sin(a), y, cz + r * Math.cos(a)];
      };
      const inset = 0.2;
      const q = [p(a0 + inset * 0.7, yMid - 0.1), p(a1 - inset * 0.7, yMid - 0.1), p(a1 - inset, yBot + 0.1), p(a0 + inset, yBot + 0.1)];
      // 枠の面から外へ 2 cm 浮かせる（同じ面に重ねると、ちらつく）
      const out = [Math.sin(am) * 0.02, 0, Math.cos(am) * 0.02];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(q.flatMap(v => [v[0] + out[0], v[1], v[2] + out[2]]), 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      g.setIndex([0, 2, 1, 0, 3, 2]);
      g.computeVertexNormals();
      GL.add(g);
    }
    GL.add(new THREE.CircleGeometry(0.42, 24), TRS(cx, yBot - 0.02, cz, H, 0, 0));
    T.add(new THREE.RingGeometry(0.42, 0.78, 24), TRS(cx, yBot - 0.01, cz, H, 0, 0));
    // よろい戸（窓を微小な破片から守る戸）を、開いた状態で。写真（iss028e016246。船外活動から見上げたキューポラ）に寄せた:
    // 台形の窓の戸は、窓の上の縁（円筒の側）を蝶番にして外へ跳ね上げ、花びらのように斜め上・外向きに開く。
    // 開いた戸の、窓に向いていた面は黒に近い紺。真下の丸い窓の戸は、丸い板（明るい灰色）で、縁の 1 か所を蝶番にして、
    // 横へ垂れ下がるように開く。戸の大きさ・開く角度・丸い戸の蝶番の向きは、写真の見た目からの推定
    {
      const up = new THREE.Vector3(0, 1, 0);
      const shutter = (pts, o, ex, ey, ez) => {
        // 厚み 3 cm の板（縁は明るい灰色の金属）: 窓に向いていた面（ez の側）は、縁を残して黒に近い紺の板、
        // 裏は白い断熱材。形は、蝶番を y = 0 にした 2 次元の輪郭
        const shape = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
        BX.add(new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: false }), new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(o.clone().addScaledVector(ez, -0.03)));
        const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
        const inset = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0] * 0.86, cy + (p[1] - cy) * 0.84)));
        DK.add(new THREE.ShapeGeometry(inset), new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(o.clone().addScaledVector(ez, 0.002)));
        W.add(new THREE.ShapeGeometry(shape), new THREE.Matrix4().makeBasis(ex.clone().negate(), ey, ez.clone().negate()).setPosition(o.clone().addScaledVector(ez, -0.031)));
      };
      for (let k = 0; k < 6; k++) {
        const am = (k + 0.5) * Math.PI / 3, nr = new THREE.Vector3(Math.sin(am), 0, Math.cos(am));
        // 蝶番: 窓の上の縁より少し上（錐台の上の端の近く）、枠の面の外
        const yh = yMid - 0.04, Rh = (0.78 + 0.64 * (yh - yBot) / 0.75) * Math.cos(Math.PI / 6) + 0.05;
        const o = new THREE.Vector3(cx, yh, cz).addScaledVector(nr, Rh);
        // 開いた戸の、水平からの跳ね上げの角度 [rad]（これより大きいと、円筒の部分の裾の広がりに戸が当たる）
        const phi = 0.3;
        const ey = nr.clone().multiplyScalar(Math.cos(phi)).addScaledVector(up, Math.sin(phi));          // 蝶番から自由な縁へ
        const ez = nr.clone().multiplyScalar(Math.sin(phi)).addScaledVector(up, -Math.cos(phi));         // 窓に向いていた面（外・下向き）
        const ex = new THREE.Vector3().crossVectors(ey, ez);
        // 台形（蝶番の側が広い）。角を少し落とす
        shutter([[-0.5, 0], [0.5, 0], [0.33, 0.72], [-0.33, 0.72]], o, ex, ey, ez);
        // 蝶番の腕（戸の両わきから、枠へ）
        for (const s of [-0.42, 0.42]) box(T, ...o.clone().addScaledVector(ex, s).addScaledVector(nr, -0.03).toArray(), 0.05, 0.05, 0.05);
      }
      // 真下の丸い窓の戸: 縁の 1 か所（後ろ = −X の側。推定）を蝶番に、ほぼ真下へ垂れるように開く（窓の面から 100°）
      {
        const dir = new THREE.Vector3(-1, 0, 0), t = new THREE.Vector3(0, 0, 1), beta = 0.17;
        const hinge = new THREE.Vector3(cx, yBot - 0.04, cz).addScaledVector(dir, 0.62);
        const e = up.clone().multiplyScalar(-Math.cos(beta)).addScaledVector(dir, Math.sin(beta));       // 蝶番から、戸の中心へ
        const n = new THREE.Vector3().crossVectors(t, e);
        const c = hinge.clone().addScaledVector(e, 0.47);
        BX.add(new THREE.CylinderGeometry(0.47, 0.47, 0.06, 28), new THREE.Matrix4().makeBasis(t, n, e.clone().negate()).setPosition(c));
        box(T, ...hinge.toArray(), 0.08, 0.08, 0.3);
      }
    }
  }

  // ---- エアロック「クエスト」（ユニティの右舷。5.5 m）と、高圧ガスのタンク ----
  pod(P, 'z', 2.3, 5.4, 2.0, UNITY_X, Y0, { cone: 0.5, end1: 1.0 });
  pod(P, 'z', 5.4, 7.8, 1.0, UNITY_X, Y0, { cone: 0.3, end0: 1.0, end1: 0.6 });
  for (const [dx, dy] of [[1.3, 1.3], [-1.3, 1.3], [1.3, -1.3], [-1.3, -1.3]]) W.add(new THREE.SphereGeometry(0.55, 14, 10), TRS(UNITY_X + dx, Y0 + dy, 6.3));

  // ---- Z1 トラス（ユニティの天頂）と、通信アンテナ ----
  box(BX, UNITY_X, Y0 + 3.6, 0, 3.2, 2.6, 3.4);
  T.add(...strut(V(UNITY_X - 1.0, Y0 + 4.9, 0), V(UNITY_X - 1.4, Y0 + 7.2, 0.6), 0.08, 6));
  W.add(new THREE.SphereGeometry(0.9, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), TRS(UNITY_X - 1.4, Y0 + 7.2, 0.6, -0.5, 0, 0.4));

  // ---- ロシア側 ----
  // ザーリャ（41.2 ft = 12.56 m、直径 13.5 ft = 4.11 m）: 前の端（結合部の側）がやや細い
  RU.add(revolve([[0, X.zarya[0]], [1.3, X.zarya[0]]], { seg: 24 }), axisMatrix('x', Y0, 0));
  RU.add(revolve([[1.3, X.zarya[0]], [2.055, X.zarya[0] + 0.8], [2.055, X.zarya[1] - 3.2], [1.45, X.zarya[1] - 2.4], [1.45, X.zarya[1] - 0.4], [1.1, X.zarya[1]]], { seg: 24, tile: 2.4 }), axisMatrix('x', Y0, 0));
  for (const d of [1.8, 4.3, 6.8]) band(T, 'x', X.zarya[0] + d, 2.075, Y0, 0, 0.04);
  // ズヴェズダ（43 ft = 13.11 m、直径 13.5 ft）: 後ろから、ドッキング口 → 太い区画 → 細い区画 → 球形の結合部
  // （区画の長さの割合は、天頂の側から撮った写真の見た目からの推定）
  const zv = X.zvezda[0], ZV_NODE = X.zvezda[1] - 1.1;
  RU.add(revolve([[0, zv], [0.65, zv]], { seg: 24 }), axisMatrix('x', Y0, 0));
  RU.add(revolve([[0.65, zv], [0.65, zv + 0.45], [2.07, zv + 1.0], [2.07, zv + 7.0], [1.45, zv + 7.6], [1.45, zv + 11.1]], { seg: 24, tile: 2.4 }), axisMatrix('x', Y0, 0));
  band(DK, 'x', zv + 0.2, 0.68, Y0, 0, 0.07);
  RU.add(new THREE.SphereGeometry(1.1, 20, 14), TRS(ZV_NODE, Y0, 0));
  for (const d of [2.5, 4.4, 6.3]) band(T, 'x', zv + d, 2.09, Y0, 0, 0.04);
  // ラスヴェット（ザーリャの地球の側。長さ 19.7 ft = 6.0 m、直径 7.7 ft = 2.35 m）
  pod(RU, 'y', Y0 - 7.4, Y0 - 1.4, 1.175, X.zarya[1] - 1.4, 0, { cone: 0.5, end0: 0.7, end1: 0.8 });
  // ポイスク（ズヴェズダの天頂。長さ 16 ft = 4.88 m、直径 8.4 ft = 2.56 m）
  pod(RU, 'y', Y0 + 1.0, Y0 + 5.88, 1.28, ZV_NODE, 0, { cone: 0.5, end0: 0.8, end1: 0.7 });
  band(DK, 'y', Y0 + 5.88, 0.7, ZV_NODE, 0, 0.07);
  // ピアース（ズヴェズダの地球の側。2021-07-26 まで。長さ 16 ft、直径 8.4 ft）。先に、宇宙船の着く口
  {
    const S = part(-Infinity, DATES.pirsOff);
    pod(S.RU, 'y', Y0 - 5.88, Y0 - 1.0, 1.28, ZV_NODE, 0, { cone: 0.5, end0: 0.7, end1: 0.8 });
    band(S.DK, 'y', Y0 - 5.88, 0.7, ZV_NODE, 0, 0.07);
  }
  // ロシア側の太陽電池（向きは固定）
  const ruWing = (S, x, y, len, w, tilt, root = 2.2) => {
    for (const s of [-1, 1]) {
      const g = new Builder();
      sheet(g, root, root + len, -w / 2, w / 2, 3.2);
      // 板の長さ方向（板の Y）を ±Z へ向け、長軸まわりに tilt だけ傾ける（左右の板の面が同じ向きになるよう、符号をそろえる）
      S.SRU.add(g.build(), TRS(x, y, 0, s * H, 0, 0).multiply(TRS(0, 0, 0, 0, s * tilt, 0)));
      S.T.add(...strut(V(x, y, s * 1.2), V(x, y, s * (root + 0.2)), 0.07, 6));
    }
  };
  // ズヴェズダ: 端から端まで 97.5 ft = 29.7 m（NASA）。細い区画に付く（写真）
  // 実物は太陽を追って長軸まわりに回る。ここでは、天頂と地球の側の両方から面が見える角度に固定した
  // （天頂の側からの写真では裏、地球の側の斜め後ろからの写真では表が見えている）
  ruWing(base, zv + 9.4, Y0, 12.6, 3.2, 1.3);
  // ザーリャ: 後ろの端の近くに、広げた状態（2021-11 の天頂の側からの写真）。長さと幅は写真からの推定
  ruWing(base, X.zarya[0] + 1.6, Y0, 10.0, 3.3, 1.3);
  // ナウカ（ズヴェズダの地球の側。43 ft = 13.1 m。2021-07-29 から）と、その先の結合部プリチャル（直径 約 3.3 m。2021-11-26 から）
  {
    const S = part(DATES.nauka), NX = ZV_NODE;
    S.RU.add(revolve([[0.8, Y0 - 14.2], [2.05, Y0 - 13.4], [2.05, Y0 - 7.4], [1.45, Y0 - 6.6], [1.45, Y0 - 2.2], [1.0, Y0 - 1.1]], { seg: 24, tile: 2.4 }), axisMatrix('y', NX, 0));
    for (const d of [8.6, 10.6, 12.4]) band(S.T, 'y', Y0 - d, 2.07, NX, 0, 0.04);
    // ナウカの実験用エアロックと、欧州のロボットアーム（ERA）
    pod(S.RU, 'x', NX + 1.4, NX + 3.3, 0.6, Y0 - 12.4, 0, { cone: 0.2, end0: 0.5, end1: 0.5 });
    S.T.add(...strut(V(NX - 1.6, Y0 - 5.0, 1.2), V(NX - 2.6, Y0 - 10.2, 1.6), 0.1, 8));
    S.T.add(...strut(V(NX - 2.6, Y0 - 10.2, 1.6), V(NX - 1.7, Y0 - 14.6, 1.3), 0.1, 8));
    ruWing(S, NX, Y0 - 9.2, 9.5, 2.4, 1.2, 2.4);
    const PR = part(DATES.prichal);
    PR.RU.add(new THREE.SphereGeometry(1.65, 24, 16), TRS(NX, Y0 - 15.6, 0));
    // 6 つの口のうち、見える 5 つ（ナウカの側を除く）の輪
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]]) {
      const c = V(NX + dx * 1.62, Y0 - 15.6 + dy * 1.62, dz * 1.62);
      const g = new THREE.CylinderGeometry(0.62, 0.66, 0.3, 20, 1, false);
      const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), V(dx, dy, dz));
      PR.DK.add(g, new THREE.Matrix4().compose(c, q, V(1, 1, 1)));
    }
  }

  // ---- 中央のトラス（S0・S1・P1。外板と機器の箱で覆われている）----
  {
    const hull = new THREE.CylinderGeometry(2.45, 2.45, SARJ_Z * 2 - 1.2, 6, 1, false).toNonIndexed();
    hull.computeVertexNormals();
    T.add(hull, TRS(0, 0, 0, H, 0, 0));
    lattice(T, -SARJ_Z + 0.6, SARJ_Z - 0.6, 2.35, 2.2, 2.75, 0.09);
    const r = rng(19);
    for (let i = 0; i < 34; i++) {
      const z = -SARJ_Z + 1.5 + r() * (SARJ_Z * 2 - 3), a = Math.floor(r() * 6) * Math.PI / 3 + Math.PI / 6;
      const sx = 0.9 + r() * 1.3, sy = 0.5 + r() * 0.6, sz = 0.9 + r() * 1.6;
      BX.add(new THREE.BoxGeometry(sx, sy, sz), TRS(Math.cos(a) * 2.35, Math.sin(a) * 2.35, z, 0, 0, a - H));
    }
    // デスティニーの上へ載せる支柱
    for (const sx of [-1.6, 1.6]) for (const sz of [-3, 3]) T.add(...strut(V(sx, -2.0, sz), V(sx * 0.9 + 0.75, Y0 + 2.0, sz * 0.5), 0.09, 6));
    // 移動式の台車と、ロボットアーム「カナダアーム 2」（17 m）
    box(BX, 2.9, 0.2, 3.5, 1.2, 2.6, 4.2);
    const arm = [V(3.6, 0.6, 3.5), V(7.4, 4.2, 4.6), V(12.6, 0.8, 6.8), V(13.4, -1.2, 7.4)];
    for (let i = 0; i < arm.length - 1; i++) W.add(...strut(arm[i], arm[i + 1], 0.18, 10));
    for (const p of arm) T.add(new THREE.SphereGeometry(0.26, 10, 8), TRS(p.x, p.y, p.z));
    // 船外の物資置き場・実験装置の台（ELC・ESP。S3・P3 の上下に張り出した台。ESP-3 が P3 にあるのは AE。
    // ほかの台の数と位置は、写真の見た目からの推定）。台の大きさは ESP-3 の 13 × 7 ft（AE）に寄せた
    {
      const r2 = rng(23);
      for (const [z, y] of [[-22.6, 3.3], [-22.6, -3.3], [23.4, 3.3], [22.6, -3.3]]) {
        box(T, 0.2, y, z, 4.0, 0.25, 2.2);
        for (let i = 0; i < 6; i++) {
          const h = 0.6 + r2() * 0.8;
          box(i === 2 ? GD : BX, -1.3 + (i % 3) * 1.3, y + Math.sign(y) * (0.12 + h / 2), z - 0.5 + Math.floor(i / 3) * 1.0, 1.1, h, 0.9);
        }
      }
      // アルファ磁気分光器（AMS-02。S3 の天頂の側、内寄り。2011-05 から）: 大きな枠と、円筒の磁石の部分。大きさは写真からの推定
      const ax = 0.2, ay = 4.6, az = 20.9;
      box(T, ax, 3.0, az, 3.0, 0.3, 2.6);
      W.add(new THREE.CylinderGeometry(1.25, 1.25, 1.6, 24, 1, false), TRS(ax, ay, az));
      for (const [dx, dz] of [[-1.4, -1.1], [1.4, -1.1], [-1.4, 1.1], [1.4, 1.1]]) T.add(...strut(V(ax + dx, 3.1, az + dz), V(ax + dx, 6.0, az + dz), 0.08, 6));
      box(BX, ax, 6.0, az, 3.2, 0.5, 2.6);
      box(GD, ax + 1.75, 4.6, az, 0.4, 1.8, 2.0);
    }
  }
  // ---- 放熱板（S1・P1 の上。3 枚ずつ、後ろ斜め上へ伸びる。長さ 約 23 m）----
  for (const s of [-1, 1]) {
    const tilt = 0.42, zc = s * 13.5;
    for (let k = -1; k <= 1; k++) {
      const g = new THREE.PlaneGeometry(23, 3.3, 8, 1);
      // 板を水平に寝かせて（法線が Y）、後ろへ伸ばし、根元を軸に持ち上げる
      const m = TRS(-2.0, 2.3, zc + k * 3.9, 0, 0, -tilt).multiply(TRS(-11.5, 0, 0, -H, 0, 0));
      RAD.add(g, m);
    }
    box(T, -1.6, 2.4, zc, 1.6, 1.2, 11.6);
  }

  // ---- 太陽を追って回る部分（SARJ より外側）----
  const rotors = [], wings = [], rosas = [];
  // 右舷（s = +1）と左舷（s = −1）を、同じ作りで 1 つずつ
  const buildSide = s => {
    const rotor = new THREE.Group();
    rotor.position.set(0, 0, s * SARJ_Z);
    const fr = new Builder(), bxs = new Builder(), gear = new Builder(), rad = new Builder();
    lattice(fr, 0.4 * s, (TRUSS_HALF - SARJ_Z) * s, 2.0, 1.9, 2.8, 0.08);
    gear.add(new THREE.TorusGeometry(2.6, 0.22, 8, 40), TRS(0, 0, 0.1 * s));
    for (const wz of WING_Z) {
      const z = (wz - SARJ_Z) * s;
      box(bxs, 0, 0, z, 3.6, 3.4, 4.4);                                           // 電池と電力の機器
      // 太陽電池の放熱板（1 枚。パドルと直角に伸びる）
      rad.add(new THREE.PlaneGeometry(13, 3.3, 6, 1), TRS(-8.5, 0, z + 3.3 * s, 0, 0, 0).multiply(TRS(0, 0, 0, -H, 0, 0)));
    }
    for (const [b, m] of [[fr, M.truss], [bxs, M.box], [gear, M.gold], [rad, M.radiator]]) rotor.add(b.mesh(m));
    // パドル（各取り付け位置に、上下へ 1 枚ずつ）
    WING_Z.forEach((wz, idx) => {
      for (const dir of [1, -1]) {
        const root = new THREE.Group();
        root.position.set(0, 0, (wz - SARJ_Z) * s);
        if (dir < 0) root.rotation.x = Math.PI;
        const blanket = new THREE.Group();
        root.add(blanket);
        const sb = new Builder(), mast = new Builder();
        sheet(sb, WING_ROOT + 0.6, WING_ROOT + WING_LEN, -WING_W, -0.55, 2.3);
        sheet(sb, WING_ROOT + 0.6, WING_ROOT + WING_LEN, 0.55, WING_W, 2.3);
        // 伸ばしたマスト（細い格子の柱）と、根元の箱、先端の横棒
        mast.add(...strut(V(0, 0.3, 0), V(0, WING_ROOT + WING_LEN, 0), 0.16, 8));
        box(mast, 0, WING_ROOT, 0, 0.9, 1.2, 1.0);
        mast.add(...strut(V(0, WING_ROOT + WING_LEN, -WING_W), V(0, WING_ROOT + WING_LEN, WING_W), 0.07, 6));
        mast.add(...strut(V(0, WING_ROOT + 0.6, -WING_W), V(0, WING_ROOT + 0.6, WING_W), 0.09, 6));
        blanket.add(sb.mesh(M.solar), mast.mesh(M.truss));
        {
          // iROSA（18.3 m × 6 m）: 古いパドルの根元の手前に、少し傾けて重ねてある。取り付けの日は系統ごと（ROSA）
          const rb = new Builder(), rf = new Builder();
          sheet(rb, 0, 18.3, -3, 3, 2.4);
          for (const z of [-3, 3]) rf.add(...strut(V(0, 0, z), V(0, 18.3, z), 0.09, 6));
          rf.add(...strut(V(0, 0, -3), V(0, 0, 3), 0.16, 8));
          const holder = new THREE.Group();
          holder.position.set(0.9, WING_ROOT + 1.4, 0);
          holder.rotation.z = -0.17;
          holder.add(rb.mesh(M.rosa), rf.mesh(M.truss));
          blanket.add(holder);
          rosas.push({ obj: holder, from: ROSA[CHANNEL[s][idx][dir > 0 ? 0 : 1]] });
        }
        rotor.add(root);
        wings.push({ blanket, dir });
      }
    });
    group.add(rotor);
    rotors.push(rotor);
  };
  buildSide(1); buildSide(-1);

  // 部品の入れ物を、材質ごとの 1 つのメッシュにする（空のものは作らない）
  const flush = (set, parent) => {
    for (const k of Object.keys(kinds)) if (set[k].p.length) parent.add(set[k].mesh(kinds[k]));
  };
  flush(base, group);
  const timed = parts.map(({ s, from, to }) => {
    const g = new THREE.Group();
    flush(s, g);
    group.add(g);
    return { obj: g, from, to };
  });
  for (const r of rosas) timed.push({ obj: r.obj, from: r.from, to: Infinity });
  // 影: 不透明な部品は、影を落とし、影を受ける
  group.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

  /**
   * 構成を、シミュレーションの時刻 t [s] の時のものにする（取り付け日の表 DATES・ROSA による）。
   * 毎フレーム呼んでよい（20 個ほどの見える・見えないを切り替えるだけ）。
   */
  // 軌道のデータの始まり（2011-08-01）より前は、その日の構成のままにする（それより前の組み立ての途中の形は持っていない）
  const FIRST_DAY = day(2011, 8, 1);
  function setDate(t) {
    if (!Number.isFinite(t)) return;
    const u = Math.max(t, FIRST_DAY);
    for (const e of timed) e.obj.visible = u >= e.from && u < e.to;
  }
  // 呼ばれるまでは、いちばん新しい構成（すべて取り付けた後）
  setDate(day(2100, 1, 1));

  const _s = new THREE.Vector3();
  let alpha = 0, beta = 0;
  /** 太陽電池パドルを太陽へ向ける。dir は group の座標での太陽の向き（単位ベクトル） */
  function setSunDirection(dir) {
    _s.copy(dir).normalize();
    // 回す軸は 2 つ: トラスの軸まわり（SARJ。alpha）と、パドルの長軸まわり（beta）。
    // パドルの長軸を「トラスの軸と太陽の向きの両方に直角」にすれば、あとは長軸まわりに回すだけで、面が太陽を向く
    const w = Math.hypot(_s.x, _s.y);
    if (w > 1e-3) alpha = Math.atan2(_s.y, _s.x);
    beta = Math.atan2(-_s.z, w);
    for (const r of rotors) r.rotation.z = alpha;
    for (const wg of wings) wg.blanket.rotation.y = wg.dir * beta;
  }
  setSunDirection(new THREE.Vector3(0.3, 0.9, 0.25));

  return {
    group,
    radius: 58,
    focus: new THREE.Vector3(-6, -3, 0),
    cupola: { eye: CUPOLA_EYE.clone(), nadir: new THREE.Vector3(0, -1, 0), forward: new THREE.Vector3(1, 0, 0) },
    setSunDirection,
    setDate,
    /** 毎フレーム呼ぶ（いまは動くものが無い。形をそろえるために置いてある） */
    update() {},
  };
}
