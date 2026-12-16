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

import * as THREE from '../../vendor/three/three.module.js';
import { rng, TRS, strut, revolve } from './kit.js';
import { outerMaterials } from './issOuterSurface.js';
import { OuterBuilder, block, equipment, fittings, lattice, mastFrame, radiator, rim, sheet, tube } from './issOuterParts.js';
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
/** 船内保管室の上下の端の、与圧モジュールの列の軸からの高さ（長さ 4.2 m。JAXA） */
const ELM_Y = [2.2, 6.4];
/** レオナルド（PMM）の前後の端の、ユニティの軸から前へ測った距離（長さ 21.7 ft = 6.61 m。2015-05-27 からトランクウィリティの前の口） */
const PMM_X = [2.3, 8.91];
/**
 * エアロック「クエスト」の右舷へ測った範囲（ユニティの軸から）。機器室（太い方、直径 4.0 m）と、その先のクルーロック
 * （船外への口のある細い方）。全体の長さ 5.5 m・直径 4.0 m は Wikipedia「Quest Joint Airlock」。2 つの長さの割合と、
 * クルーロックの太さ（直径 2.0 m）は写真からの推定
 */
const QUEST_Z = [2.3, 5.4], CREW_LOCK_Z = [5.4, 7.8];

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
  elmS: ELM_S, elm: ELM_Y, pmm: PMM_X, quest: QUEST_Z, crewLock: CREW_LOCK_Z,
};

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
function pod(b, axis, a0, a1, r, c1, c2, { end0 = 1.1, end1 = 1.1, cone = 0.7, tile = 4, cap0 = true, cap1 = true, holes = null } = {}) {
  const m = axisMatrix(axis, c1, c2), seg = holes ? 72 : 64;   // 寄って見ても、円の縁と円錐が角張って見えない数
  const start = b.p.length;
  if (cap0) b.add(revolve([[0, a0], [end0, a0]], { seg }), m);
  b.add(revolve([[end0, a0], [r, a0 + cone]], { seg, tile }), m);
  b.add(holedCylinder(r, a0 + cone, a1 - cone, seg, tile, holes), m);
  b.add(revolve([[r, a1 - cone], [end1, a1]], { seg, tile }), m);
  if (cap1) b.add(revolve([[end1, a1], [0, a1]], { seg }), m);
  // 結合部の奥と横の口の付け根で、まわりから届く光が遮られる分を焼き込む。
  const local = new THREE.Vector3(), inverse = m.clone().invert();
  b.paint(start, 0xffffff, (x, y, z) => {
    local.set(x, y, z).applyMatrix4(inverse);
    const d = Math.min(local.y - a0, a1 - local.y);
    let light = 0.51 + 0.49 * Math.min(1, Math.max(0, d / (cone + 0.4)));
    if (holes) for (const o of holes) {
      const dx = local.x - r * Math.cos(o.th), dz = local.z - r * Math.sin(o.th);
      const dist = Math.hypot(dx, dz, local.y - o.h);
      light *= 0.37 + 0.63 * Math.min(1, Math.max(0, (dist - 1.03) / 0.86));
    }
    return light;
  });
}
/**
 * 結合部の筒: 丸い胴（半径 R、軸の位置 aParent）の横に付くモジュールの端（aEnd、半径 r）から、胴の外板の中までを、暗い筒でつなぐ。
 * 胴は円筒なので、端の円の横の側では外板が遠く（半径 1.1 m の口で 約 0.3〜0.5 m）、筒が無いと、すき間から背景が見える
 */
function neck(b, axis, c1, c2, aEnd, aParent, R, r = 1.1) {
  const s = Math.sign(aEnd - aParent);
  const inner = aParent + s * (Math.sqrt(R * R - r * r) - 0.08), outer = aEnd + s * 0.02;
  b.add(revolve([[r, Math.min(inner, outer)], [r, Math.max(inner, outer)]], { seg: 48 }), axisMatrix(axis, c1, c2));
}
/**
 * 開いた口（端 a、外へ向く向き dir = ±1、半径 r）の中を、暗い内壁と、深さ depth の奥のふたで閉じる（結合アダプター・
 * ドッキング口の先。外板は表だけを描くので、口が開いたままだと、斜めから覗いた時に向こうの空が見える）
 */
function hatch(b, axis, a, dir, r, c1, c2, depth = 0.3) {
  const m = axisMatrix(axis, c1, c2), d = a - dir * depth, start = b.p.length;
  // 内壁は内向き（軸に沿って、外へ向かう順に並べると外向きになるので、その逆）、ふたは口の外へ向ける
  b.add(revolve(dir > 0 ? [[r, a], [r, d]] : [[r, d], [r, a]], { seg: 48 }), m);
  b.add(revolve(dir > 0 ? [[r, d], [0, d]] : [[0, d], [r, d]], { seg: 48 }), m);
  b.paint(start, 0x26292d);
}
/** 口の半径 [m]。ハッチの通り道（角までの距離 約 0.8 m）より大きく、付いているモジュールの端（半径 1.1 m）より小さい */
const HOLE_R = 0.93;
/** 横に口の開いた円筒（軸は Y）。細かい格子で作り、口の中に入る面を抜く（縁のぎざぎざは、内外とも隠れる） */
function holedCylinder(r, y0, y1, seg, tile, holes) {
  const rows = Math.max(1, Math.ceil((y1 - y0) / (holes ? 0.12 : 0.85))), uRep = Math.max(1, Math.round(r * 2 * Math.PI / tile));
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
      const inHole = holes?.some(o => {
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
  const g = new THREE.TorusGeometry(r, t, 4, 64);
  if (axis === 'x') b.add(g, TRS(a, c1, c2, 0, H, 0));
  else if (axis === 'z') b.add(g, TRS(c1, c2, a));
  else b.add(g, TRS(c1, a, c2, H, 0, 0));
}
const box = (b, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) => b.add(new THREE.BoxGeometry(sx, sy, sz), TRS(x, y, z, rx, ry, rz));
const V = (x, y, z) => new THREE.Vector3(x, y, z);
// ---------------------------------------------------------------------------
// 組み立て
// ---------------------------------------------------------------------------
/**
 * ISS の全体を作る。
 * @returns {{
 *   group: THREE.Group, radius: number, focus: THREE.Vector3,
 *   cupola: { eye: THREE.Vector3, nadir: THREE.Vector3, forward: THREE.Vector3 },
 *   setSunDirection(dir: THREE.Vector3): void, setDate(t: number, inside?: boolean): void, update(dt: number, time: number): void,
 * }}
 *   group の座標は、+X = 進行方向、+Y = 天頂、+Z = 右舷（原点は中央のトラス）。
 *   radius は全体が収まる半径 [m]（影の範囲・カメラの距離の目安）、focus は全体の中心。
 *   cupola は、キューポラの中の目の位置と、地球の向き・進行方向（どれも group の座標）。
 *   setSunDirection に、group の座標での太陽の向き（単位ベクトル）を渡すと、太陽電池パドルが太陽を向く。
 *   setDate に、シミュレーションの時刻 [s] を渡すと、その日時の構成（取り付け済みの要素）に切り替わる。
 */
export function createIss() {
  const M = outerMaterials();
  const group = new THREE.Group();
  // 材質ごとの部品の入れ物。いつもある部品は base に、日時で出し入れする部品は part(…) に入れる
  const kinds = { W: M.white, P: M.panel, RU: M.russian, T: M.truss, BX: M.box, DK: M.dark, GD: M.gold, GL: M.glass,
    FB: M.fabric, RAD: M.radiator, SRU: M.solarRu, D: M.detail, PL: M.plain, ARM: M.arm };
  const newSet = () => Object.fromEntries(Object.keys(kinds).map(k => [k, new OuterBuilder()]));
  const base = newSet();
  const { W, P, RU, T, BX, DK, GD, GL, D, PL, RAD } = base;
  /** 日時で出し入れする部品。[from, to) の間だけ見える */
  const parts = [];
  // outside: 外から見る時だけ出すもの（船内の通り道を塞ぐ、口のふたなど）
  const part = (from, to = Infinity, { outside = false } = {}) => { const s = newSet(); parts.push({ s, from, to, outside }); return s; };
  const Y0 = AXIS_Y;

  // ---- 米国側の与圧モジュール（前後の列）----
  // （隣とつながる端はふたを付けず、横に付くモジュールへの口を開ける。船内から、ハッチの向こうが見えるように）
  const PORT = 1.5 * Math.PI, STBD = 0.5 * Math.PI;
  // 前後に並ぶモジュールどうしの継ぎ目は、端の円錐を浅く（端の半径 JOINT_R）して、細い溝でつなぐ（写真 iss060e007002 では、
  // 隣り合うモジュールは浅い円錐の肩で突き合わさる。前は半径 1.1 m までくびれていて、深い溝の向こうに背景が透けて見えた）。
  // 結合アダプター（PMA）と、横に付くモジュールの口は、前のまま 1.1 m
  const JOINT_R = 1.6;
  pod(P, 'x', ...X.destiny, 2.135, Y0, 0, { cap0: false, cap1: false, end0: JOINT_R, end1: JOINT_R });     // デスティニー（直径 14 ft = 4.27 m）
  pod(P, 'x', ...X.harmony, 2.135, Y0, 0, { tile: 3.55, cap0: false, end0: JOINT_R, holes: [{ h: HARMONY_X, th: PORT }, { h: HARMONY_X, th: STBD }] });   // ハーモニー（14 ft）
  pod(P, 'x', ...X.unity, 2.135, Y0, 0, { tile: 4.45, cone: 0.6, cap1: false, end1: JOINT_R, holes: [{ h: UNITY_X, th: PORT }, { h: UNITY_X, th: STBD }] });   // ユニティ（14 ft）
  for (const x of [X.unity[0], X.harmony[1]]) band(DK, 'x', x, 1.12, Y0, 0, 0.1);
  for (const x of X.destiny) band(DK, 'x', x, JOINT_R + 0.01, Y0, 0, 0.07);
  for (const x of [-1.2, 2.7]) band(T, 'x', x, 2.15, Y0, 0, 0.04);
  const along = axisMatrix('x', Y0, 0), diagonal = [0.79, 2.36, 3.93, 5.50];
  // 床の窓、四方の口、きぼうの端の窓とキューポラのまわりには張り出さない。
  fittings(D, along, -2.76, 4.29, 2.135, diagonal);
  fittings(D, along, 5.8, 8.43, 2.135, diagonal);
  fittings(D, along, -8.24, -4.25, 2.135, diagonal);
  for (const [lo, hi] of [X.destiny, X.harmony, X.unity]) {
    const inset = lo === X.unity[0] ? 0.6 : 0.7;
    for (const x of [lo + inset, hi - inset]) rim(D, along, x, 2.135);
  }
  // 結合アダプター（PMA）: 白っぽい断熱材に覆われた円錐で、モジュールに付く側に黒い輪（結合の機構）が見える
  // （写真 s130e008517・iss022e066406。布の絵は m の単位で貼る）
  W.add(revolve([[1.0, X.pma1[0]], [0.75, X.pma1[0] + 0.5], [1.1, X.pma1[1] - 0.15]], { seg: 48, tile: 1 }), axisMatrix('x', Y0, 0));
  band(DK, 'x', X.pma1[1] - 0.08, 1.1, Y0, 0, 0.08);
  W.add(revolve([[1.1, X.pma2[0] + 0.15], [0.75, X.pma2[1] - 0.5], [0.85, X.pma2[1]]], { seg: 48, tile: 1 }), axisMatrix('x', Y0 + 0.2, 0));
  band(DK, 'x', X.pma2[0] + 0.08, 1.1, Y0 + 0.2, 0, 0.08);
  band(T, 'x', X.pma2[1], 0.85, Y0 + 0.2, 0, 0.08);
  hatch(DK, 'x', X.pma2[1], 1, 0.84, Y0 + 0.2, 0);          // 先端の口（IDA-2 が付く前は、ここが外から見える）
  // 国際ドッキングアダプター（IDA。商業乗員輸送機が着く口）: 白い短い筒と、先の灰色の輪（大きさは推定: 長さ 1.1 m、直径 1.6 m）
  const ida = (S, axis, a0, dir, c1, c2) => {
    const a1 = a0 + dir * 1.1, m = axisMatrix(axis, c1, c2), lo = Math.min(a0, a1), hi = Math.max(a0, a1);
    const rr = dir > 0 ? [[0.85, lo], [0.8, lo + 0.25], [0.8, hi - 0.25], [0.7, hi]] : [[0.7, lo], [0.8, lo + 0.25], [0.8, hi - 0.25], [0.85, hi]];
    S.W.add(revolve(rr, { seg: 48 }), m);
    // IDA の黒い縁は、輪と同じ材質にまとめる。
    const start = S.T.p.length;
    S.T.add(revolve(dir > 0 ? [[0.7, hi], [0.5, hi]] : [[0.5, lo], [0.7, lo]], { seg: 48 }), m);
    S.T.paint(start, 0x202328);
    // 口の中: 暗い内壁と、少し奥のドッキング機構のふた（外板は表だけを描くので、無いと、斜めから覗いた時に向こうの空が見える）
    hatch(S.T, axis, dir > 0 ? hi : lo, dir, 0.5, c1, c2);
    band(S.T, axis, a0 + dir * 0.85, 0.82, c1, c2, 0.06);
    band(S.T, axis, a1, 0.72, c1, c2, 0.05);
    // 手前の小さな箱（機器）と、ドッキングの目印の棒
    for (const k of [0, 1, 2, 3]) {
      const th = k * Math.PI / 2 + Math.PI / 4, u = Math.cos(th) * 0.86, v = Math.sin(th) * 0.86, h = a0 + dir * 0.5;
      if (axis === 'x') box(S.W, h, c1 + u, c2 + v, 0.5, 0.18, 0.18);
      else box(S.W, c1 + u, h, c2 + v, 0.18, 0.5, 0.18);
    }
  };
  { const S = part(DATES.ida2); ida(S, 'x', X.pma2[1], 1, Y0 + 0.2, 0); }
  // PMA-3: 2017-03-26 まではトランクウィリティの外側の端、その後はハーモニーの天頂。その先に、2019 年から IDA-3
  {
    const S = part(DATES.pma3);
    S.W.add(revolve([[1.1, Y0 + 2.35], [0.75, Y0 + 4.0], [0.85, Y0 + 4.5]], { seg: 48, tile: 1 }), axisMatrix('y', HARMONY_X, 0));
    band(S.DK, 'y', Y0 + 2.28, 1.1, HARMONY_X, 0, 0.08);
    neck(S.DK, 'y', HARMONY_X, 0, Y0 + 2.35, Y0, 2.135);
    band(S.T, 'y', Y0 + 4.5, 0.85, HARMONY_X, 0, 0.08);
    hatch(S.DK, 'y', Y0 + 4.5, 1, 0.84, HARMONY_X, 0);
    ida(part(DATES.ida3), 'y', Y0 + 4.5, 1, HARMONY_X, 0);
    const O = part(-Infinity, DATES.pma3);
    O.W.add(revolve([[0.85, Z.node3[0] - 2.3], [0.75, Z.node3[0] - 1.8], [1.1, Z.node3[0] - 0.15]], { seg: 48, tile: 1 }), axisMatrix('z', UNITY_X, Y0));
    band(O.DK, 'z', Z.node3[0] - 0.08, 1.1, UNITY_X, Y0, 0.08);
    band(O.T, 'z', Z.node3[0] - 2.3, 0.85, UNITY_X, Y0, 0.08);
    hatch(O.DK, 'z', Z.node3[0] - 2.3, -1, 0.84, UNITY_X, Y0);
  }

  // ---- 日本の実験棟「きぼう」（ハーモニーの左舷）----
  // 船内実験室（長さ 11.2 m、外径 4.4 m。JAXA）。天頂の側に、船内保管室への口
  pod(P, 'z', ...Z.kibo, 2.2, HARMONY_X, Y0, { tile: 3.55, cone: 0.6, cap1: false, holes: [{ h: -ELM_S, th: 3 * H }] });
  band(DK, 'z', -2.4, 1.12, HARMONY_X, Y0, 0.1);
  neck(DK, 'z', HARMONY_X, Y0, Z.kibo[1], 0, 2.135);
  pod(P, 'y', Y0 + ELM_Y[0], Y0 + ELM_Y[1], 2.2, HARMONY_X, -ELM_S, { cone: 0.5, cap0: false });    // 船内保管室（天頂の側。長さ 4.2 m、外径 4.4 m。JAXA）
  band(DK, 'y', Y0 + ELM_Y[0] + 0.05, 1.12, HARMONY_X, -ELM_S, 0.1);
  neck(DK, 'y', HARMONY_X, -ELM_S, Y0 + ELM_Y[0], Y0, 2.2);
  // 船外実験プラットフォーム（幅 5.0 m・長さ 5.2 m。JAXA）と、その上の実験装置の箱
  box(P, HARMONY_X + 0.4, Y0 - 0.3, -16.5, 5.0, 1.0, 5.2);
  box(T, HARMONY_X + 0.4, Y0 - 0.3, -13.75, 1.4, 1.4, 0.5);
  const across = axisMatrix('z', HARMONY_X, Y0);
  fittings(D, across, -12.93, -3.1, 2.2, [0.55, 2.44, 3.57, 5.83]);
  fittings(D, across, 3.36, 8.27, 2.24, diagonal);
  fittings(D, axisMatrix('y', HARMONY_X, -ELM_S), Y0 + 2.77, Y0 + 5.83, 2.2, diagonal);
  for (const z of [-13, -3]) rim(D, across, z, 2.2);
  for (const z of [3.3, 8.39]) rim(D, across, z, 2.24);
  for (const s of [-1, 1]) {
    block(D, 0x858d96, TRS(HARMONY_X + 0.4 + s * 2.49, Y0 - 0.3, -16.5), 0.12, 0.23, 5.16);
  }
  // 実験装置の取り付け場所は 12 か所（JAXA）。装置の標準の大きさは 0.8 × 1.0 × 1.85 m（JAXA）。写真（JAXA の
  // 2016-02 の構成図）では、装置は板の上ではなく、縁から外へ長い向きを横にして張り出す。並びは JAXA の利用ハンドブック
  // （JFE_HDBK、Fig 2.2.1-1。上から見た図の番号の位置を読んだ）: 長い 2 辺に 4 か所ずつ（進行方向の側が #1・3・5・7、
  // 後ろの側が #2・4・6・8。#1・#2 が船内実験室の側）、先の端に 2 か所（#9・#10）、上の面に 2 か所（#11 は中ほどの
  // やや進行方向の側、#12 は先の端寄りのやや後ろの側。#12 は入れ替えの時の仮置き場）。#7 は通信のアンテナ、#10 は
  // HTV の船外パレットの置き場。どの口に何が載っているか（空けた口）は推定。
  // 取り付け口（EFU）は、上の面の縁に丸い金具として置く。写真の装置は白いものが多いので、金色の断熱材は 1 つだけ。
  {
    const r = rng(7), cx = HARMONY_X + 0.4, cy = Y0 - 0.3, top = cy + 0.5;
    const efu = (x, z) => W.add(new THREE.CylinderGeometry(0.3, 0.33, 0.1, 24), TRS(x, top + 0.05, z));
    const payload = (i, m) => equipment(i === 5 ? GD : BX, D, m, 0.8, 1.85, 1.0, r() < 0.5 ? 0xffffff : 0xe8e4da);
    let i = 0;
    for (const s of [-1, 1]) {
      for (const [k, z] of [-14.65, -15.95, -17.25, -18.55].entries()) {
        efu(cx + s * 2.15, z);
        if (s > 0 && k === 1) continue;   // 空いた口
        const x = cx + s * (2.5 + 0.08 + 0.925);
        payload(i++, TRS(x, cy + 0.12, z, 0, 0, -s * H));
        block(D, 0x727982, TRS(cx + s * 2.54, cy + 0.12, z), 0.1, 0.62, 0.62);
      }
    }
    for (const sx of [-1.25, 1.25]) {
      efu(cx + sx, -18.75);
      payload(i++, TRS(cx + sx, cy + 0.12, -16.5 - 2.6 - 0.08 - 0.925, -H));
      block(D, 0x727982, TRS(cx + sx, cy + 0.12, -19.14), 0.62, 0.62, 0.1);
    }
    // 板の縁の枠（上下の 4 辺ずつ）と、空いた口・先の端の面の、取り付けの金具と配線の箱（写真では、白い外板の
    // 側面に枠と機器が見える。形は推定）
    for (const y of [cy - 0.5, cy + 0.5]) {
      for (const s of [-1, 1]) {
        block(D, 0x9aa1a8, TRS(cx + s * 2.5, y, -16.5), 0.08, 0.08, 5.28);
        block(D, 0x9aa1a8, TRS(cx, y, -16.5 + s * 2.6), 5.08, 0.08, 0.08);
      }
    }
    block(D, 0x5d636b, TRS(cx + 2.53, cy + 0.12, -15.95), 0.06, 0.5, 0.5);
    W.add(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 20), TRS(cx + 2.58, cy + 0.12, -15.95, 0, 0, H));
    for (const x of [0, 0.42]) block(D, 0x6b7179, TRS(cx + x, cy - 0.15, -19.13), 0.32, 0.36, 0.06);
    // 上の面: 2 か所の口（#11 に低い機器の箱を載せ、仮置き場の #12 は空ける）と、低い機器の箱、暗い色の点検の板
    // （左右の窓からの視線を空けるため、低く抑える）。口の位置はハンドブックの図の番号の位置から割り出した
    efu(cx + 0.83, -17.17);
    efu(cx - 0.57, -18.47);
    equipment(BX, D, TRS(cx + 0.83, top + 0.3, -17.17), 0.7, 0.5, 0.9);
    equipment(BX, D, TRS(cx + 0.8, top + 0.2, -15.3), 0.9, 0.3, 0.6);
    for (const [x, z, w, d] of [[cx + 1.3, -16.3, 1.2, 0.8], [cx - 0.6, -16.5, 0.9, 0.7], [cx + 1.2, -14.4, 1.0, 0.5]]) {
      block(D, 0x6b7179, TRS(x, top + 0.012, z), w, 0.025, d);
    }
  }
  // 「きぼう」のロボットアーム（親アーム 約 10 m。JAXA）: 船内実験室の外側の端の円錐の上に根元の台を置き、肩 → 肘 →
  // 手首と 2 本の腕でプラットフォームの上へ伸ばし、先の手を下へ向ける。カナダアーム 2 と同じ材質と関節の球。
  // 畳んだ時の姿勢と、腕・関節の太さは推定。手は、プラットフォームの端より内側の、装置の箱の列の間に下ろす
  {
    const hx = HARMONY_X, sh = V(hx + 0.8, Y0 + 1.9, -13.15), el = V(hx + 2.6, Y0 + 2.9, -16.6), wr = V(hx + 1.25, Y0 + 1.5, -18.6);
    W.add(new THREE.CylinderGeometry(0.3, 0.36, 0.7, 20), TRS(hx + 0.8, Y0 + 1.5, -13.15));
    for (const [a, b] of [[sh, el], [el, wr]]) base.ARM.add(...strut(a, b, 0.15, 12));
    for (const p of [sh, el, wr]) T.add(new THREE.SphereGeometry(0.21, 14, 10), TRS(p.x, p.y, p.z));
    W.add(new THREE.CylinderGeometry(0.17, 0.17, 0.6, 16), TRS(wr.x, wr.y - 0.42, wr.z));
    block(D, 0x6e757c, TRS(wr.x, wr.y - 0.76, wr.z), 0.3, 0.1, 0.3);
  }

  // ---- 欧州の実験棟「コロンバス」（ハーモニーの右舷。長さ 22.6 ft = 6.89 m、直径 14.7 ft = 4.48 m）----
  // 外側の端は、扇形のパネルを並べた浅い円錐とドーム（写真 iss057e055409。ドームの高さは推定）
  pod(P, 'z', ...Z.columbus, 2.24, HARMONY_X, Y0, { tile: 4.5, cone: 0.9, end1: 1.5, cap0: false, cap1: false });
  P.add(revolve([[1.5, Z.columbus[1]], [1.1, Z.columbus[1] + 0.14], [0.55, Z.columbus[1] + 0.22], [0, Z.columbus[1] + 0.24]], { seg: 64, tile: 4.5 }), axisMatrix('z', HARMONY_X, Y0));
  band(DK, 'z', 2.4, 1.12, HARMONY_X, Y0, 0.1);
  neck(DK, 'z', HARMONY_X, Y0, Z.columbus[0], 0, 2.135);
  // 外部の実験装置の置き場（天頂の側に 2 つ）: 端の円錐に載せた台から、端の外へ張り出す。台の前は、端の面から
  // 斜めの支えで受ける（写真 iss057e055409 の形に寄せた。台と支えの寸法は推定）
  const cEnd = Z.columbus[1];
  for (const sx of [-1, 1]) {
    const x = HARMONY_X + sx * 1.1;
    block(T, 0xc9ccce, TRS(x, Y0 + 1.3, cEnd + 0.15), 0.9, 0.1, 1.5);
    equipment(BX, D, TRS(x, Y0 + 2.05, cEnd + 0.25), 1.1, 1.4, 1.3);
    for (const dx of [-0.35, 0.35]) tube(D, V(x + dx, Y0 + 1.25, cEnd + 0.8), V(x + dx * 0.8, Y0 + 0.55, cEnd + 0.02), 0.04);
  }
  equipment(BX, D, TRS(HARMONY_X, Y0 - 2.5, 8.2, Math.PI), 1.4, 1.2, 1.6);

  // ---- トランクウィリティ（ユニティの左舷。22 ft = 6.71 m、直径 14 ft）と、そこに付くもの ----
  // 地球の側の口 = キューポラ、前の口 = レオナルド（船内から、ハッチの先が見えるように胴を抜く）
  pod(P, 'z', ...Z.node3, 2.135, UNITY_X, Y0, { cone: 0.6, cap1: false, holes: [{ h: NODE3_Z, th: 0.5 * Math.PI }, { h: NODE3_Z, th: 0 }] });
  band(DK, 'z', -2.3, 1.12, UNITY_X, Y0, 0.1);
  neck(DK, 'z', UNITY_X, Y0, Z.node3[1], 0, 2.135);
  // 民間のエアロック「ビショップ」（トランクウィリティの外側の端。釣り鐘の形。2020-12 から）。大きさは写真からの推定
  {
    const S = part(DATES.bishop), e = Z.node3[0];
    S.W.add(revolve([[0, e - 1.9], [0.75, e - 1.85], [1.0, e - 1.4], [1.03, e]], { seg: 48, smooth: true }), axisMatrix('z', UNITY_X, Y0));
  }
  // 多目的補給モジュール「レオナルド」（PMM。長さ 21.7 ft = 6.61 m、外径 14.76 ft = 4.50 m）:
  // 2011-03-01 からユニティの地球の側、2015-05-27 からトランクウィリティの前の口
  // （トランクウィリティの側の端は、ふたを付けない。移す前は、前の口を、結合機構の輪とふたで閉じる）
  {
    const S = part(DATES.pmmNode3);
    pod(S.P, 'x', UNITY_X + PMM_X[0], UNITY_X + PMM_X[1], 2.25, Y0, NODE3_Z, { cone: 0.9, cap0: false });
    band(S.DK, 'x', UNITY_X + PMM_X[0] + 0.05, 1.12, Y0, NODE3_Z, 0.1);
    // 結合部の筒: トランクウィリティの丸い外板（口の縁で 1.82 m）の中から、PMM の端（2.3 m）まで（無いと、すき間から背景が見える）
    S.DK.add(revolve([[1.1, UNITY_X + 1.75], [1.1, UNITY_X + PMM_X[0] + 0.02]], { seg: 48 }), axisMatrix('x', Y0, NODE3_Z));
    part(-Infinity, DATES.pmmNode3, { outside: true }).DK.add(new THREE.CylinderGeometry(HOLE_R + 0.08, HOLE_R + 0.08, 0.45, 48), TRS(UNITY_X + 2.13, Y0, NODE3_Z, 0, 0, -H));
  }
  {
    const S = part(DATES.pmmUnity, DATES.pmmNode3);
    pod(S.P, 'y', Y0 - 8.91, Y0 - 2.3, 2.25, UNITY_X, 0, { cone: 0.9 });
    neck(S.DK, 'y', UNITY_X, 0, Y0 - 2.3, Y0, 2.135);
  }
  // 膨らませたモジュール BEAM（後ろの口。白い布。長さ 13.2 ft = 4.02 m、直径 10.6 ft = 3.23 m。2016-04-16 から）
  {
    const S = part(DATES.beam), a = UNITY_X - 6.42;
    S.FB.add(revolve([[0.9, a], [1.55, a + 0.5], [1.615, a + 1.4], [1.6, a + 3.0], [1.0, a + 4.02]], { seg: 48, smooth: true }), axisMatrix('x', Y0, NODE3_Z));
    S.FB.add(revolve([[0, a], [0.9, a]], { seg: 48 }), axisMatrix('x', Y0, NODE3_Z));
    neck(S.DK, 'x', Y0, NODE3_Z, a + 4.02, UNITY_X, 2.135, 1.0);
    // 布の継ぎ目（周の帯）
    for (const d of [1.0, 2.0, 3.0]) band(S.FB, 'x', a + d, 1.6, Y0, NODE3_Z, 0.025);
  }
  // キューポラ（地球の側。6 枚の台形の窓と、真下の丸い窓）。高さは、トランクウィリティの外壁から真下の窓まで 1.5 m
  // （ESA の諸元。円筒の部分 0.75 m ＋ 窓の並ぶ六角錐台 0.75 m。円筒と錐台の割合は写真からの推定）
  {
    const cx = UNITY_X, cz = NODE3_Z, yTop = Y0 - 2.2, yMid = yTop - 0.75, yBot = yMid - 0.75;
    // 円筒の部分は、トランクウィリティの丸い外壁の中まで伸ばす（外壁は軸に沿って見ると円なので、円筒の横の側（±X）では
    // 外壁が 0.66 m 高い。円筒を yTop で切ると、そこにすき間が開いて、キューポラが外壁から浮いて見えた）。
    // 外壁との境目は、まわりから届く光が遮られるぶん暗くする
    {
      const start = P.p.length, hullR = 2.135;
      P.add(revolve([[1.2, yMid], [1.48, yMid + 0.1], [1.48, yTop - 0.3], [1.48, yTop], [1.48, Y0 - 1.45]], { seg: 64 }), axisMatrix('y', cx, cz));
      P.paint(start, 0xffffff, (x, y) => {
        const dx = Math.min(hullR, Math.abs(x - cx)), hull = Y0 - Math.sqrt(hullR * hullR - dx * dx);
        return 0.5 + 0.5 * Math.min(1, Math.max(0, (hull - y) / 0.45));
      });
    }
    // 枠は白い断熱材で覆う（写真 iss028e016246）。布の絵は m の単位で貼る。角は、縫い合わせて丸くふくらんだ形
    const frame = new THREE.CylinderGeometry(1.42, 0.78, 0.75, 6, 1, true).toNonIndexed();
    frame.computeVertexNormals();
    for (let i = 0, uv = frame.attributes.uv, q = frame.attributes.position; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6.6, q.getY(i));
    W.add(frame, TRS(cx, (yMid + yBot) / 2, cz));
    const blanket = (pts, r, n = 8) => {
      const path = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'catmullrom', 0.1);
      const g = new THREE.TubeGeometry(path, n, r, 8);
      for (let i = 0, uv = g.attributes.uv; i < uv.count; i++) uv.setXY(i, uv.getX(i) * path.getLength(), uv.getY(i) * 2 * Math.PI * r);
      W.add(g);
    };
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3, at = (R, y) => [cx + R * Math.sin(a), y, cz + R * Math.cos(a)];
      blanket([at(1.40, yMid), at(1.09, (yMid + yBot) / 2), at(0.76, yBot)], 0.045);
    }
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
      // 枠の面から外へ d だけ浮かせた四角の面（同じ面に重ねると、ちらつく）
      const sheet = (quads, d) => {
        const g = new THREE.BufferGeometry(), n = quads.length / 4;
        g.setAttribute('position', new THREE.Float32BufferAttribute(quads.flatMap(v => [v[0] + Math.sin(am) * d, v[1], v[2] + Math.cos(am) * d]), 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [0, 0, 1, 0, 1, 1, 0, 1]).flat(), 2));
        g.setIndex(Array.from({ length: n }, (_, i) => [0, 2, 1, 0, 3, 2].map(v => v + 4 * i)).flat());
        g.computeVertexNormals();
        return g;
      };
      GL.add(sheet(q, 0.035));          // 金属の枠の内側の縁とそろえる（間があくと、下の白い布が細く見える）
      // 窓の縁の金属の枠: ガラスのまわりの面と、断熱材まで落ちる外側の縁
      const mid = [0, 1, 2].map(i => q.reduce((s, v) => s + v[i], 0) / 4);
      const outer = q.map(v => v.map((c, i) => mid[i] + (c - mid[i]) * 1.13));
      const start = T.p.length;
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        T.add(sheet([outer[i], outer[j], q[j], q[i]], 0.035));
        const lip = outer.map(v => [v[0] - Math.sin(am) * 0.045, v[1], v[2] - Math.cos(am) * 0.045]);
        T.add(sheet([lip[i], lip[j], outer[j], outer[i]], 0.035));
      }
      T.paint(start, 0x8f9499);
    }
    GL.add(new THREE.CircleGeometry(0.42, 36), TRS(cx, yBot - 0.048, cz, H, 0, 0));
    {
      // 真下の窓のまわり: 断熱材の面と、金属の輪
      const ring = new THREE.RingGeometry(0.42, 0.78, 24);
      for (let i = 0, uv = ring.attributes.uv, q = ring.attributes.position; i < uv.count; i++) uv.setXY(i, q.getX(i), q.getY(i));
      W.add(ring, TRS(cx, yBot - 0.01, cz, H, 0, 0));
      // 六角の枠の下端（辺の中央で半径 0.675）と丸い輪の間を、上の側からもふさぐ
      W.add(new THREE.RingGeometry(0.66, 0.78, 36), TRS(cx, yBot - 0.002, cz, -H, 0, 0));
      W.add(new THREE.TorusGeometry(0.76, 0.04, 6, 36), TRS(cx, yBot, cz, H, 0, 0));
      const start = T.p.length;
      T.add(new THREE.CylinderGeometry(0.5, 0.5, 0.04, 36, 1, true), TRS(cx, yBot - 0.03, cz));
      T.add(new THREE.RingGeometry(0.41, 0.5, 36), TRS(cx, yBot - 0.05, cz, H, 0, 0));
      T.paint(start, 0x8f9499);
    }
    // よろい戸（窓を微小な破片から守る戸）を、開いた状態で。写真（iss028e016246。船外活動から見上げたキューポラ）に寄せた:
    // 台形の窓の戸は、窓の上の縁（円筒の側）を蝶番にして外へ跳ね上げ、花びらのように斜め上・外向きに開く。
    // 開いた戸の、窓に向いていた面は黒に近い紺。真下の丸い窓の戸は、丸い板（明るい灰色）で、縁の 1 か所を蝶番にして、
    // 横へ垂れ下がるように開く。戸の大きさ・開く角度・丸い戸の蝶番の向きは、写真の見た目からの推定
    {
      const up = new THREE.Vector3(0, 1, 0);
      // 多角形（反時計回り）の角を、半径 r の弧（1 つの角を 5 点）に置き換える
      const roundCorners = (pts, r) => pts.flatMap((p, i) => {
        const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length];
        const u = [a[0] - p[0], a[1] - p[1]], w = [b[0] - p[0], b[1] - p[1]];
        const lu = Math.hypot(...u), lw = Math.hypot(...w);
        const p0 = [p[0] + u[0] / lu * r, p[1] + u[1] / lu * r], p1 = [p[0] + w[0] / lw * r, p[1] + w[1] / lw * r];
        // 2 次のベジエ（角の点を制御点に）で弧に近づける
        return [0, 0.25, 0.5, 0.75, 1].map(t => [0, 1].map(k => (1 - t) * (1 - t) * p0[k] + 2 * t * (1 - t) * p[k] + t * t * p1[k]));
      });
      const shutter = (pts, o, ex, ey, ez) => {
        // 厚み 3 cm の板（縁は明るい灰色の金属）: 窓に向いていた面（ez の側）は、縁を残して黒に近い紺の板、
        // 裏は白い断熱材。形は、蝶番を y = 0 にした 2 次元の輪郭
        const shape = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
        PL.add(new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: false }), new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(o.clone().addScaledVector(ez, -0.03)));
        const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
        const inset = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0] * 0.86, cy + (p[1] - cy) * 0.84)));
        DK.add(new THREE.ShapeGeometry(inset), new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(o.clone().addScaledVector(ez, 0.002)));
        W.add(new THREE.ShapeGeometry(shape), new THREE.Matrix4().makeBasis(ex.clone().negate(), ey, ez.clone().negate()).setPosition(o.clone().addScaledVector(ez, -0.031)));
      };
      for (let k = 0; k < 6; k++) {
        const am = (k + 0.5) * Math.PI / 3, nr = new THREE.Vector3(Math.sin(am), 0, Math.cos(am));
        // 蝶番: 窓の上の縁の近く（錐台の上の端）の枠から、2 本の腕で円筒の外（半径 1.48 m）まで出した所。写真の戸は、
        // 円筒の横に沿って斜めに高く立つ（腕の長さと角度は推定）。腕が無いと、跳ね上げた戸が円筒の裾に当たる
        const yh = yMid - 0.04, Rf = (0.78 + 0.64 * (yh - yBot) / 0.75) * Math.cos(Math.PI / 6) + 0.05;
        const foot = new THREE.Vector3(cx, yh, cz).addScaledVector(nr, Rf);
        const o = new THREE.Vector3(cx, yMid + 0.02, cz).addScaledVector(nr, 1.6);
        // 開いた戸の、水平からの跳ね上げの角度 [rad]（写真の見た目から 約 55°）
        const phi = 0.96;
        const ey = nr.clone().multiplyScalar(Math.cos(phi)).addScaledVector(up, Math.sin(phi));          // 蝶番から自由な縁へ
        const ez = nr.clone().multiplyScalar(Math.sin(phi)).addScaledVector(up, -Math.cos(phi));         // 窓に向いていた面（外・下向き）
        const ex = new THREE.Vector3().crossVectors(ey, ez);
        // 蝶番の側が少し広い台形で、角は丸い（写真の戸は、角の丸い四角に近い）
        shutter(roundCorners([[-0.48, 0], [0.48, 0], [0.38, 0.72], [-0.38, 0.72]], 0.09), o, ex, ey, ez);
        // 蝶番の腕（戸の両わきの蝶番から、窓の上の枠へ）
        for (const s of [-0.42, 0.42]) {
          T.add(...strut(foot.clone().addScaledVector(ex, s), o.clone().addScaledVector(ex, s), 0.025, 6));
          box(T, ...o.clone().addScaledVector(ex, s).toArray(), 0.06, 0.06, 0.06);
        }
      }
      // 真下の丸い窓の戸: 縁の 1 か所（後ろ = −X の側。推定）を蝶番に、ほぼ真下へ垂れるように開く（窓の面から 100°）
      {
        const dir = new THREE.Vector3(-1, 0, 0), t = new THREE.Vector3(0, 0, 1), beta = 0.17;
        const hinge = new THREE.Vector3(cx, yBot - 0.04, cz).addScaledVector(dir, 0.62);
        const e = up.clone().multiplyScalar(-Math.cos(beta)).addScaledVector(dir, Math.sin(beta));       // 蝶番から、戸の中心へ
        const n = new THREE.Vector3().crossVectors(t, e);
        const c = hinge.clone().addScaledVector(e, 0.47);
        PL.add(new THREE.CylinderGeometry(0.47, 0.47, 0.06, 28), new THREE.Matrix4().makeBasis(t, n, e.clone().negate()).setPosition(c));
        box(T, ...hinge.toArray(), 0.08, 0.08, 0.3);
      }
    }
  }

  // ---- エアロック「クエスト」（ユニティの右舷。5.5 m）と、高圧ガスのタンク ----
  // （ユニティの側の端と、機器室とクルーロックの間はふたを付けない。船内から、口の向こうが見えるように）
  pod(P, 'z', QUEST_Z[0], QUEST_Z[1], 2.0, UNITY_X, Y0, { cone: 0.5, end1: 1.0, cap0: false, cap1: false });
  band(DK, 'z', QUEST_Z[0], 1.12, UNITY_X, Y0, 0.1);
  // 結合部の筒: ユニティの丸い外板（口の縁で 約 1.83 m）の中から、クエストの端（2.3 m）まで（無いと、すき間から背景が見える）
  DK.add(revolve([[1.1, 1.75], [1.1, QUEST_Z[0] + 0.02]], { seg: 48 }), axisMatrix('z', UNITY_X, Y0));
  pod(P, 'z', CREW_LOCK_Z[0], CREW_LOCK_Z[1], 1.0, UNITY_X, Y0, { cone: 0.3, end0: 1.0, end1: 0.6, cap0: false });
  for (const [dx, dy] of [[1.3, 1.3], [-1.3, 1.3], [1.3, -1.3], [-1.3, -1.3]]) W.add(new THREE.SphereGeometry(0.55, 14, 10), TRS(UNITY_X + dx, Y0 + dy, 6.3));

  // ---- Z1 トラス（ユニティの天頂）と、通信アンテナ ----
  box(T, UNITY_X, Y0 + 2.16, 0, 1.76, 0.42, 1.76);
  equipment(BX, D, TRS(UNITY_X, Y0 + 3.6, 0), 3.2, 2.6, 3.4);
  for (const s of [-1, 1]) {
    const z = s * 1.73;
    for (const dx of [-1.54, 1.54]) tube(D, V(UNITY_X + dx, -2.7, z), V(UNITY_X + dx, -0.1, z), 0.095);
    tube(D, V(UNITY_X - 1.54, -2.65, z), V(UNITY_X + 1.54, -0.15, z), 0.08);
    equipment(BX, D, TRS(UNITY_X - 0.5, 0.18, s * 1.02), 1.35, 0.59, 0.8);
  }
  T.add(...strut(V(UNITY_X - 1.0, Y0 + 4.9, 0), V(UNITY_X - 1.4, Y0 + 7.2, 0.6), 0.08, 6));
  W.add(new THREE.SphereGeometry(0.9, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), TRS(UNITY_X - 1.4, Y0 + 7.2, 0.6, -0.5, 0, 0.4));

  // ---- ロシア側 ----
  // ザーリャ（41.2 ft = 12.56 m、直径 13.5 ft = 4.11 m）: 前の端（結合部の側）がやや細い
  RU.add(revolve([[0, X.zarya[0]], [1.3, X.zarya[0]]], { seg: 48 }), axisMatrix('x', Y0, 0));
  RU.add(revolve([[1.3, X.zarya[0]], [2.055, X.zarya[0] + 0.8], [2.055, X.zarya[1] - 3.2], [1.45, X.zarya[1] - 2.4], [1.45, X.zarya[1] - 0.4], [1.1, X.zarya[1]]], { seg: 48, tile: 2.4 }), axisMatrix('x', Y0, 0));
  for (const d of [1.8, 4.3, 6.8]) band(T, 'x', X.zarya[0] + d, 2.075, Y0, 0, 0.04);
  // ズヴェズダ（43 ft = 13.11 m、直径 13.5 ft）: 後ろから、ドッキング口 → 太い区画 → 細い区画 → 球形の結合部
  // （区画の長さの割合は、天頂の側から撮った写真の見た目からの推定）
  const zv = X.zvezda[0], ZV_NODE = X.zvezda[1] - 1.1;
  RU.add(revolve([[0, zv], [0.65, zv]], { seg: 48 }), axisMatrix('x', Y0, 0));
  RU.add(revolve([[0.65, zv], [0.65, zv + 0.45], [2.07, zv + 1.0], [2.07, zv + 7.0], [1.45, zv + 7.6], [1.45, zv + 11.1], [0.9, zv + 11.5]], { seg: 48, tile: 2.4 }), axisMatrix('x', Y0, 0));
  band(DK, 'x', zv + 0.2, 0.68, Y0, 0, 0.07);
  RU.add(new THREE.SphereGeometry(1.1, 32, 20), TRS(ZV_NODE, Y0, 0));
  // 細い区画の端は、球形の結合部へ絞って閉じる（開いたままだと、すき間から空が透ける）。球とザーリャの前の口は、
  // 短い首とドッキングの輪でつなぐ（首の太さは推定）
  RU.add(revolve([[0.75, ZV_NODE + 0.8], [0.75, X.zarya[0]]], { seg: 48 }), axisMatrix('x', Y0, 0));
  band(DK, 'x', X.zarya[0] - 0.12, 0.8, Y0, 0, 0.07);
  for (const d of [2.5, 4.4, 6.3]) band(T, 'x', zv + d, 2.09, Y0, 0, 0.04);
  fittings(D, along, zv + 1.1, zv + 6.9, 2.07, diagonal, true);
  fittings(D, along, zv + 7.67, zv + 11, 1.45, [0.53, 2.53, 3.76, 5.78], true);
  fittings(D, along, X.zarya[0] + 0.9, X.zarya[1] - 3.28, 2.055, diagonal, true);
  for (const x of [zv + 1, zv + 7, X.zarya[0] + 0.8, X.zarya[1] - 3.2]) rim(D, along, x, 2.064, 0x919399);
  // 後端のアンテナ。支柱と斜材の先に浅い皿と受けを置く（個数・形・向きは推定）。
  for (const s of [-1, 1]) {
    const pole = V(zv + 1.45, Y0 + 1.84, s * 2.03);
    tube(D, V(zv + 1.48, Y0 + 1.28, s * 1.47), pole, 0.067);
    tube(D, V(zv + 2.27, Y0 + 1.4, s * 1.45), pole, 0.044);
    const m = TRS(pole.x, pole.y, pole.z, s * 0.65, 0, 0.86);
    for (const flip of [true, false]) D.add(revolve([[0, 0], [0.23, 0.05], [0.43, 0.18]], { seg: 16, flip }), m);
    tube(D, pole, V(0, 0.39, 0).applyMatrix4(m), 0.036, 0x62676b);
    block(D, 0x81878b, m.multiply(TRS(0, 0.39, 0)), 0.12, 0.14, 0.12);
  }
  // ラスヴェット（ザーリャの地球の側。長さ 19.7 ft = 6.0 m、直径 7.7 ft = 2.35 m）
  pod(RU, 'y', Y0 - 7.4, Y0 - 1.4, 1.175, X.zarya[1] - 1.4, 0, { tile: 2.4, cone: 0.5, end0: 0.7, end1: 0.8 });
  // ポイスク（ズヴェズダの天頂。長さ 16 ft = 4.88 m、直径 8.4 ft = 2.56 m）
  pod(RU, 'y', Y0 + 1.0, Y0 + 5.88, 1.28, ZV_NODE, 0, { tile: 2.4, cone: 0.5, end0: 0.8, end1: 0.7 });
  band(DK, 'y', Y0 + 5.88, 0.7, ZV_NODE, 0, 0.07);
  fittings(D, axisMatrix('y', ZV_NODE, 0), Y0 + 1.54, Y0 + 5.33, 1.28, [0.85, 3.99], true);
  fittings(D, axisMatrix('y', X.zarya[1] - 1.4, 0), Y0 - 6.84, Y0 - 2, 1.175, [1.35, 4.49], true);
  // ピアース（ズヴェズダの地球の側。2021-07-26 まで。長さ 16 ft、直径 8.4 ft）。先に、宇宙船の着く口
  {
    const S = part(-Infinity, DATES.pirsOff);
    pod(S.RU, 'y', Y0 - 5.88, Y0 - 1.0, 1.28, ZV_NODE, 0, { tile: 2.4, cone: 0.5, end0: 0.7, end1: 0.8 });
    band(S.DK, 'y', Y0 - 5.88, 0.7, ZV_NODE, 0, 0.07);
  }
  // ロシア側の太陽電池（向きは固定）
  const ruWing = (S, x, y, len, w, tilt, root = 2.2) => {
    for (const s of [-1, 1]) {
      const g = new OuterBuilder();
      sheet(g, root, root + len, -w / 2, w / 2, 20, 0.024);
      // 板の長さ方向（板の Y）を ±Z へ向け、長軸まわりに tilt だけ傾ける（左右の板の面が同じ向きになるよう、符号をそろえる）
      const m = TRS(x, y, 0, s * H, 0, 0).multiply(TRS(0, 0, 0, 0, s * tilt, 0));
      S.SRU.add(g.build(), m);
      for (let i = 0; i <= 5; i++) block(S.D, 0xb4b6b6, m.clone().multiply(TRS(0, root + 0.05 + (len - 0.1) * i / 5, 0)), 0.13, 0.1, w);
      for (const edge of [-1, 1]) block(S.D, 0x999ea2, m.clone().multiply(TRS(0, root + len / 2, edge * w / 2)), 0.105, len, 0.08);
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
    S.RU.add(revolve([[0.8, Y0 - 14.2], [2.05, Y0 - 13.4], [2.05, Y0 - 7.4], [1.45, Y0 - 6.6], [1.45, Y0 - 2.2], [1.0, Y0 - 1.1]], { seg: 48, tile: 2.4 }), axisMatrix('y', NX, 0));
    for (const d of [8.6, 10.6, 12.4]) band(S.T, 'y', Y0 - d, 2.07, NX, 0, 0.04);
    const down = axisMatrix('y', NX, 0);
    fittings(S.D, down, Y0 - 13.35, Y0 - 7.48, 2.05, diagonal, true);
    fittings(S.D, down, Y0 - 6.55, Y0 - 2.28, 1.45, [1.23, 4.37], true);
    // ナウカの実験用エアロックと、欧州のロボットアーム（ERA）
    pod(S.RU, 'x', NX + 1.4, NX + 3.3, 0.6, Y0 - 12.4, 0, { tile: 2.4, cone: 0.2, end0: 0.5, end1: 0.5 });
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
    const edge = SARJ_Z - 0.6, bays = 18, dz = 2 * edge / bays;
    lattice(T, D, -edge, edge, 2.35, 2.2, bays, 0.105);
    // 格子の内側に保温材で覆った区画と機器の列を置く。奥は暗く、桁のすぐ下には配管が通るだけの間を取る。
    const r = rng(19);
    for (let i = 0; i < bays; i++) {
      const z = -edge + (i + 0.5) * dz, w = 2.55 + 0.32 * r();
      const start = W.p.length;
      box(W, 0, 0, z, w, 2.72, dz - 0.12);
      W.paint(start, i % 3 ? 0x777e86 : 0x989b9f);
      for (const s of [-1, 1]) {
        const x = s * (w / 2 + 0.23), height = 1.42 + r() * 0.82;
        const shell = (i + s) % 4 ? BX : W;
        equipment(shell, D, TRS(x, 0.19, z, 0, 0, -s * H), height, 0.5, dz - 0.45, i % 4 ? 0xd6d9db : 0xacb0b5);
        if ((i + s) % 3) block(W, 0xcaced0, TRS(0.31 * s, 1.59 * s, z), 2.3, 0.52, dz - 0.25);
      }
    }
    for (const s of [-1, 1]) {
      for (const y of [-1.65, -1.39, 1.67]) {
        tube(D, V(1.94 * s, y, -edge), V(1.94 * s, y, edge), 0.104, y < -1.5 ? 0x71777d : 0xd4d6d4, 6);
      }
      for (const y of [-1.86, 1.86]) tube(D, V(s, y, -edge), V(s, y, edge), 0.102, 0x92989a);
      for (let i = 0; i <= bays; i++) {
        const z = -edge + i * dz;
        block(D, 0x7f868a, TRS(1.94 * s, -1.52, z), 0.28, 0.56, 0.14);
      }
      // 固定側の桁の端から SARJ の輪へ
      for (const x of [-1.84, 1.84]) for (const y of [-1.84, 1.84]) {
        tube(T, V(x, Math.sign(y) * 2.2, s * edge), V(x, y, s * SARJ_Z), 0.17, 0xffffff, 6);
      }
    }
    // デスティニーの上へ載せる支柱。外板の円弧に沿わせ、下端の断面まで板に収める。
    const foot = Y0 + Math.sqrt(Math.max(0, 2.135 ** 2 - (dz * 0.5) ** 2)) - 0.13;
    for (const sx of [-1.6, 1.6]) for (const sz of [-dz, dz]) T.add(...strut(V(sx, -2.2, sz), V(sx * 0.9 + 0.75, foot, sz * 0.5), 0.09, 6));
    // 移動式の台車と、ロボットアーム「カナダアーム 2」（17 m）
    equipment(BX, D, TRS(2.9, 0.2, 3.5, 0, 0, -H), 2.6, 1.2, 4.2);
    for (const y of [-1.04, 1.39]) block(D, 0xadb3b7, TRS(2.47, y, 0), 0.16, 0.16, 37.5);
    const arm = [V(3.6, 0.6, 3.5), V(7.4, 4.2, 4.6), V(12.6, 0.8, 6.8), V(13.4, -1.2, 7.4)];
    for (let i = 0; i < arm.length - 1; i++) base.ARM.add(...strut(arm[i], arm[i + 1], 0.18, 10));
    for (const p of arm) T.add(new THREE.SphereGeometry(0.26, 10, 8), TRS(p.x, p.y, p.z));
    // 船外の物資置き場・実験装置の台（ELC・ESP。S3・P3 の上下に張り出した台。ESP-3 が P3 にあるのは AE。
    // ほかの台の数と位置は、写真の見た目からの推定）。台の大きさは ESP-3 の 13 × 7 ft（AE）に寄せた
    {
      const r2 = rng(23);
      for (const [z, y] of [[-22.6, 3.3], [-22.6, -3.3], [23.4, 3.3], [22.6, -3.3]]) {
        box(T, 0.2, y, z, 4.0, 0.25, 2.2);
        for (const x of [-1.42, 1.48]) for (const side of [-1, 1]) {
          tube(T, V(x, y, z + side * 0.88), V(x, Math.sign(y) * 2.16, z + side * 1.18), 0.098, 0xffffff);
        }
        for (let i = 0; i < 6; i++) {
          const h = 0.6 + r2() * 0.8;
          const m = TRS(-1.3 + (i % 3) * 1.3, y + Math.sign(y) * (0.12 + h / 2), z - 0.5 + Math.floor(i / 3), y < 0 ? Math.PI : 0);
          equipment(i === 2 ? GD : BX, D, m, 1.1, h, 0.9);
        }
      }
      // アルファ磁気分光器（AMS-02。S3 の天頂の側、内寄り。2011-05 から）: 大きな枠と、円筒の磁石の部分。大きさは写真からの推定
      const ax = 0.2, ay = 4.6, az = 20.9;
      box(T, ax, 3.0, az, 3.0, 0.3, 2.6);
      W.add(new THREE.CylinderGeometry(1.25, 1.25, 1.6, 24, 1, false), TRS(ax, ay, az));
      for (const y of [3.48, 5.57]) T.add(new THREE.CylinderGeometry(0.96, 0.96, y < ay ? 0.71 : 0.41, 20, 1, true), TRS(ax, y, az));
      for (const [dx, dz] of [[-1.4, -1.1], [1.4, -1.1], [-1.4, 1.1], [1.4, 1.1]]) T.add(...strut(V(ax + dx, 3.1, az + dz), V(ax + dx, 6.0, az + dz), 0.08, 6));
      equipment(BX, D, TRS(ax, 6, az), 3.2, 0.5, 2.6);
      equipment(GD, D, TRS(ax + 1.75, ay, az, 0, 0, -H), 1.8, 0.4, 2);
      for (const h of [3.84, 5.36]) rim(D, axisMatrix('y', ax, az), h, 1.25, 0x7a8086);
      for (const s of [-1, 1]) {
        equipment(BX, D, TRS(ax - 1.35, ay, az + 0.55 * s, 0, 0, H), 1.56, 0.52, 0.93);
        for (const dx of [-1.4, 1.4]) {
          tube(T, V(ax + dx, 2.12, az + s), V(ax + dx, 3.02, az + s), 0.12, 0xffffff);
          tube(D, V(ax + dx, 3.13, az + s * 1.1), V(ax + dx, 5.8, az - s * 1.1), 0.056);
        }
      }
    }
  }
  // ---- 放熱板（S1・P1 の上。3 枚ずつ、後ろ斜め上へ伸びる。長さ 約 23 m）----
  for (const s of [-1, 1]) {
    const tilt = 0.42, zc = s * 13.5;
    for (let k = -1; k <= 1; k++) {
      radiator(RAD, D, TRS(-2, 2.3, zc + k * 3.9, 0, 0, -tilt), 23, 8);
    }
    box(T, -1.6, 2.4, zc, 1.6, 1.2, 11.6);
    tube(D, V(-1.6, 3.05, zc - 5.78), V(-1.6, 3.05, zc + 5.78), 0.136, 0xd9dad5, 6);
  }

  // ---- 太陽を追って回る部分（SARJ より外側）----
  const rotors = [], wings = [], rosas = [];
  // 8 枚とも同じ形状を共用し、向きと表示だけを個別に変える。
  const sb = new OuterBuilder(), mast = new OuterBuilder(), rb = new OuterBuilder(), rf = new OuterBuilder();
  const lo = WING_ROOT + 0.6, end = WING_ROOT + WING_LEN;
  sheet(sb, lo, end, -WING_W, -0.55, 64, 0.034);
  sheet(sb, lo, end, 0.55, WING_W, 64, 0.034);
  mastFrame(mast, WING_ROOT, end, WING_W);
  sheet(rb, 0, 18.3, -3, 3, 24, 0.019);
  for (const z of [-3, 3]) {
    tube(rf, V(0, 0, z), V(0, 18.3, z), 0.09, 0x92969a, 6);
    tube(rf, V(-0.77, -0.64, 0), V(0, 0, z), 0.082);
  }
  block(rf, 0xbdbebd, TRS(0, 0, 0), 0.34, 0.31, 6.17);
  block(rf, 0x93989b, TRS(0, 18.23, 0), 0.16, 0.14, 6.12);
  const panelMesh = sb.mesh(M.solar), mastMesh = mast.mesh(M.detail);
  const rollMesh = rb.mesh(M.rosa), rimMesh = rf.mesh(M.detail);
  // 右舷（s = +1）と左舷（s = −1）を、同じ作りで 1 つずつ
  const buildSide = s => {
    const rotor = new THREE.Group();
    rotor.position.set(0, 0, s * SARJ_Z);
    const fr = new OuterBuilder(), bxs = new OuterBuilder(), gear = new OuterBuilder(), rad = new OuterBuilder(), trim = new OuterBuilder();
    lattice(fr, trim, 0.4 * s, (TRUSS_HALF - SARJ_Z) * s, 2, 1.9, 8, 0.086);
    gear.add(new THREE.TorusGeometry(2.6, 0.22, 8, 40), TRS(0, 0, 0.1 * s));
    for (const x of [-2, 2]) for (const y of [-1.9, 1.9]) {
      tube(fr, V(x, y, 0.42 * s), V(x * 0.94, y * 0.94, 0.1 * s), 0.14, 0xffffff, 6);
    }
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4;
      block(trim, 0x999ea3, TRS(2.61 * Math.cos(a), 2.61 * Math.sin(a), 0.1 * s, 0, 0, a), 0.47, 0.36, 0.54);
    }
    for (const wz of WING_Z) {
      const z = (wz - SARJ_Z) * s;
      // 電池と電力の機器。上下の列の間に暗い架台をのぞかせる。
      block(fr, 0x8f979d, TRS(0, 0, z), 3.43, 3.22, 4.23);
      for (const side of [-1, 1]) for (const d of [-1, 1]) {
        equipment(bxs, trim, TRS(0, side * 0.87, z + d * 1.12, side < 0 ? Math.PI : 0), 3.6, 1.66, 2.16);
      }
      // 太陽電池の放熱板（パドルと直角に伸びる）
      radiator(rad, trim, TRS(-2, 0, z + 3.3 * s), 13, 6);
      block(fr, 0xcacfd2, TRS(-1.86, 0, z + 2.72 * s), 0.56, 0.57, 2.2);
    }
    for (const [b, m] of [[fr, M.truss], [bxs, M.box], [gear, M.gold], [rad, M.radiator], [trim, M.detail]]) rotor.add(b.mesh(m));
    // パドル（各取り付け位置に、上下へ 1 枚ずつ）
    WING_Z.forEach((wz, idx) => {
      for (const dir of [1, -1]) {
        const root = new THREE.Group();
        root.position.set(0, 0, (wz - SARJ_Z) * s);
        if (dir < 0) root.rotation.x = Math.PI;
        const blanket = new THREE.Group();
        root.add(blanket);
        blanket.add(panelMesh.clone(), mastMesh.clone());
        {
          // iROSA（18.3 m × 6 m）: 古いパドルの根元の手前に、少し傾けて重ねてある。取り付けの日は系統ごと（ROSA）
          const holder = new THREE.Group();
          holder.position.set(0.9, WING_ROOT + 1.4, 0);
          holder.rotation.z = -0.17;
          holder.add(rollMesh.clone(), rimMesh.clone());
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
  const timed = parts.map(({ s, from, to, outside }) => {
    const g = new THREE.Group();
    flush(s, g);
    group.add(g);
    return { obj: g, from, to, outside };
  });
  for (const r of rosas) timed.push({ obj: r.obj, from: r.from, to: Infinity });
  // 細い手すり、配管、マストや留め具は影を受けるだけにして、影の地図に描かない。
  group.traverse(o => { if (o.isMesh) { o.castShadow = o.material !== M.detail; o.receiveShadow = true; } });

  /**
   * 構成を、シミュレーションの時刻 t [s] の時のものにする（取り付け日の表 DATES・ROSA による）。
   * 毎フレーム呼んでよい（20 個ほどの見える・見えないを切り替えるだけ）。
   */
  // 軌道のデータの始まり（2011-08-01）より前は、その日の構成のままにする（それより前の組み立ての途中の形は持っていない）
  const FIRST_DAY = day(2011, 8, 1);
  // inside: 船内から見ている時（船内は、いまの構成で作ってあるので、外から見る時だけのものを隠す）
  function setDate(t, inside = false) {
    if (!Number.isFinite(t)) return;
    const u = Math.max(t, FIRST_DAY);
    for (const e of timed) e.obj.visible = u >= e.from && u < e.to && !(inside && e.outside);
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
