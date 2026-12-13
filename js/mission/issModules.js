// ISS の船内: 米国側の結合部と実験棟の中（トランクウィリティ・ユニティ・デスティニー・ハーモニー・きぼう・コロンバス）。
//
// Three.js の形状から手で組んである（外部のモデル・画像は使わない。模様は canvas に描く）。形は外観のモデル
// （js/mission/issModel.js）の寸法に合わせてあり、同じ座標（+X = 進行方向、+Y = 天頂、+Z = 右舷、原点は中央のトラス）で作る。
// キューポラの中は js/mission/issInterior.js（太陽の光が入るので、近景のシーンに置く）。ここで作るものは、船内のシーン
// （js/render/engine.js の innerScene）に置き、自分の灯りだけで照らす。
//
// どのモジュールも、ラックの正面が四方を囲む四角い通路で、四隅に「スタンドオフ」（配管と照明が通る斜めの面）がある。
// 結合部（ノード）は、その一部が、四方へ口の開いた区画になっている。口の向こうは、隣のモジュールへ続くか、閉じたハッチ。
// 実物の雑然さ（ラックの前のケーブルの輪・貼り紙・留めた袋・ノートパソコン）は、NASA の写真（iss042e136109・iss042e136094）に
// 寄せて、決まった乱数で置く。デスティニーには、ロボットアームの操作卓と自転車こぎの運動器具（CEVIS）がある。乗組員は描かない。
// 資料に基づく所と、推定・簡略化した所の線引きは docs/iss.md。

import * as THREE from '../../vendor/three/three.module.min.js';
import { rng, canvasTexture, mottle, Builder, strut } from './kit.js';
import { ISS_LAYOUT as L } from './issModel.js';

// ---------------------------------------------------------------------------
// 寸法 [m]
// ---------------------------------------------------------------------------
const HW = 1.05;                  // 通路の半分の幅（軸から、ラックの正面まで）
const CH = 0.27;                  // 四隅のスタンドオフの、斜めの面の大きさ（角から切り落とす長さ）
const BAY = 1.05;                 // ラック 1 台の幅（モジュールの軸に沿った長さ）
const HATCH = 0.635;              // ハッチの開口の半分の幅（開口は 約 1.27 m 角で、角が丸い）
const HATCH_R = 0.24;             // 開口の角の丸み
const END = 0.45;                 // モジュールの外形の端から、通路の端の壁まで
const Y0 = L.axisY;

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/**
 * モジュールの向きの枠: o = 軸の上の基準の点、u = 軸の向き、w = 天頂、v = u × w（通路の断面の横の向き）。
 * at(s, a, b) は、軸に沿って s、横へ a、上へ b の点
 */
function frame(o, u) {
  const w = V(0, 1, 0), v = new THREE.Vector3().crossVectors(u, w);
  return { o, u, v, w, at: (s, a, b) => V(o.x + u.x * s + v.x * a + w.x * b, o.y + u.y * s + v.y * a + w.y * b, o.z + u.z * s + v.z * a + w.z * b) };
}

// 通路の断面（八角形）の頂点。面の番号: 0 = 床（地球の側）、2 = 横（+v）、4 = 天井、6 = 横（−v）。奇数はスタンドオフ
const C = HW - CH;
const OCT = [[-C, -HW], [C, -HW], [HW, -C], [HW, C], [C, HW], [-C, HW], [-HW, C], [-HW, -C]];
const FACE = { deck: 0, plus: 2, overhead: 4, minus: 6 };

// ---------------------------------------------------------------------------
// 模様（canvas）
// ---------------------------------------------------------------------------
const RACK_KINDS = 7;
/** ラックの正面（1 台 = 幅 1.05 m × 高さ 約 1.6 m）を、種類ごとに横に並べた 1 枚の絵 */
function rackAtlas() {
  const W = 256, H = 512;
  return canvasTexture(W * RACK_KINDS, H, ctx => {
    for (let k = 0; k < RACK_KINDS; k++) {
      const r = rng(900 + k * 17), x0 = k * W;
      ctx.save();
      ctx.translate(x0, 0);
      ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
      // 地の色（白に近い灰色〜生成り）と、かすかなむら
      const base = [[210, 209, 202], [200, 202, 203], [212, 208, 196], [196, 198, 201], [208, 208, 203], [204, 202, 193], [206, 204, 196]][k];
      ctx.fillStyle = `rgb(${base})`; ctx.fillRect(0, 0, W, H);
      mottle(ctx, W, H, r, 50, q => [base[0] - 26 + q() * 30, base[1] - 26 + q() * 30, base[2] - 26 + q() * 30], 0.2, 20, 90);
      const line = (a, b, c, d, style = 'rgba(40,42,48,0.55)', w = 1.5) => { ctx.strokeStyle = style; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke(); };
      const panel = (x, y, w, h, fill = null) => {
        if (fill) { ctx.fillStyle = fill; ctx.fillRect(x, y, w, h); }
        ctx.strokeStyle = 'rgba(30,32,38,0.55)'; ctx.lineWidth = 1.5; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(x + 2.5, y + 2.5, w - 5, h - 5);
      };
      const handle = (x, y, w) => { ctx.fillStyle = 'rgba(70,74,84,0.9)'; ctx.fillRect(x, y, w, 4); ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.fillRect(x, y, w, 1); };
      const screws = (x, y, w, h) => { ctx.fillStyle = 'rgba(40,42,48,0.6)'; for (const [a, b] of [[x + 5, y + 5], [x + w - 7, y + 5], [x + 5, y + h - 7], [x + w - 7, y + h - 7]]) ctx.fillRect(a, b, 2, 2); };
      const m = 16;      // 左右の柱（取り付け用のレール）の幅
      if (k === 0) {
        // 収納の引き出しが並んだラック（2 列 × 4 段の大きな引き出しと、下に小さな引き出し 2 段）
        for (let row = 0; row < 4; row++) for (let col = 0; col < 2; col++) {
          const x = m + col * (W - 2 * m) / 2, y = 14 + row * 100, w = (W - 2 * m) / 2, h = 96;
          panel(x + 2, y, w - 4, h); handle(x + w / 2 - 22, y + h - 16, 44); screws(x + 2, y, w - 4, h);
          ctx.fillStyle = 'rgba(245,245,240,0.9)'; ctx.fillRect(x + 12, y + 12, 38, 14);       // 札（文字は入れない）
        }
        for (let row = 0; row < 2; row++) { panel(m + 2, 418 + row * 42, W - 2 * m - 4, 38); handle(W / 2 - 30, 418 + row * 42 + 24, 60); }
      } else if (k === 1) {
        // 機器のラック: 大きな点検の扉と、通気の細いすき間、小さな表示窓
        panel(m + 2, 14, W - 2 * m - 4, 190); screws(m + 2, 14, W - 2 * m - 4, 190);
        for (let i = 0; i < 9; i++) line(m + 30, 40 + i * 9, W - m - 30, 40 + i * 9, 'rgba(30,32,38,0.5)', 2);
        panel(m + 2, 210, (W - 2 * m) / 2 - 4, 130); panel(W / 2 + 2, 210, (W - 2 * m) / 2 - 4, 130);
        ctx.fillStyle = '#10151c'; ctx.fillRect(m + 20, 232, 70, 44);
        ctx.fillStyle = 'rgba(120,200,150,0.9)'; for (let i = 0; i < 4; i++) ctx.fillRect(W / 2 + 22 + i * 14, 236, 5, 5);
        panel(m + 2, 346, W - 2 * m - 4, 152); handle(W / 2 - 26, 480, 52); screws(m + 2, 346, W - 2 * m - 4, 152);
      } else if (k === 2) {
        // 布の覆い（収納）: 縫い目と、荷物を押さえるゴムひも
        ctx.fillStyle = 'rgba(232,228,214,0.9)'; ctx.fillRect(m, 8, W - 2 * m, H - 16);
        mottle(ctx, W, H, r, 40, q => [200 + q() * 30, 196 + q() * 30, 180 + q() * 30], 0.25, 24, 80);
        for (let i = 1; i < 4; i++) line(m, 8 + i * (H - 16) / 4, W - m, 8 + i * (H - 16) / 4, 'rgba(90,86,74,0.5)', 1);
        line(W / 2, 8, W / 2, H - 8, 'rgba(90,86,74,0.5)', 1);
        for (let i = 0; i < 4; i++) { const y = 60 + i * 124; line(m + 6, y, W - m - 6, y + 14, 'rgba(46,78,140,0.85)', 3); line(m + 6, y + 40, W - m - 6, y + 26, 'rgba(46,78,140,0.85)', 3); }
      } else if (k === 3) {
        // 実験のラック: 上に実験装置の箱が 2 段、下に引き出し。装置の面は暗く、表示灯が点く
        for (let row = 0; row < 2; row++) for (let col = 0; col < 2; col++) {
          const x = m + col * (W - 2 * m) / 2 + 2, y = 14 + row * 150, w = (W - 2 * m) / 2 - 4, h = 144;
          const dark = (row + col) % 2 === 0;
          panel(x, y, w, h, dark ? '#2a2e36' : null); screws(x, y, w, h);
          if (dark) { ctx.fillStyle = 'rgba(90,220,140,0.95)'; ctx.fillRect(x + 14, y + 16, 5, 5); ctx.fillStyle = 'rgba(240,190,70,0.95)'; ctx.fillRect(x + 26, y + 16, 5, 5); ctx.fillStyle = '#0c1118'; ctx.fillRect(x + 14, y + 40, w - 28, 50); }
          else handle(x + w / 2 - 20, y + h - 18, 40);
        }
        for (let row = 0; row < 3; row++) { panel(m + 2, 318 + row * 60, W - 2 * m - 4, 56); handle(W / 2 - 34, 318 + row * 60 + 38, 68); }
      } else if (k === 4) {
        // 平らな覆いの板（空きの場所・配管の点検口）
        panel(m + 2, 14, W - 2 * m - 4, 240); screws(m + 2, 14, W - 2 * m - 4, 240);
        panel(m + 2, 260, W - 2 * m - 4, 238); screws(m + 2, 260, W - 2 * m - 4, 238);
        ctx.fillStyle = 'rgba(60,64,72,0.8)'; ctx.beginPath(); ctx.arc(W - m - 34, 290, 9, 0, 7); ctx.fill();
      } else if (k === 6) {
        // 茶色の布の覆い（写真 iss030e032829・iss039e014696 の、デスティニーのラックの前の覆い）: 白い縁取りと、留める帯
        for (let row = 0; row < 2; row++) {
          const y = 14 + row * 246, h = 236;
          ctx.fillStyle = '#f0eee6'; ctx.fillRect(m + 4, y, W - 2 * m - 8, h);
          ctx.fillStyle = '#8a5a33'; ctx.fillRect(m + 14, y + 10, W - 2 * m - 28, h - 20);
          mottle(ctx, W, H, r, 30, q => [120 + q() * 30, 78 + q() * 20, 44 + q() * 16], 0.25, 10, 40);
          ctx.fillStyle = 'rgba(240,238,230,0.95)';
          ctx.fillRect(m + 14, y + h * 0.48, W - 2 * m - 28, 7);
          for (const x of [m + 40, W - m - 48]) ctx.fillRect(x, y, 8, h);
        }
      } else {
        // 収納の袋を並べた面（白い布の袋を、帯で留めてある）
        for (let row = 0; row < 3; row++) for (let col = 0; col < 2; col++) {
          const x = m + 6 + col * (W - 2 * m - 6) / 2, y = 16 + row * 164, w = (W - 2 * m - 18) / 2, h = 152;
          ctx.fillStyle = `rgb(${226 + (r() * 14 | 0)},${224 + (r() * 12 | 0)},${214 + (r() * 12 | 0)})`;
          ctx.beginPath(); ctx.roundRect(x, y, w, h, 10); ctx.fill();
          ctx.strokeStyle = 'rgba(80,78,70,0.55)'; ctx.lineWidth = 1.5; ctx.stroke();
          line(x + 8, y + h * 0.3, x + w - 8, y + h * 0.3, 'rgba(100,98,90,0.6)', 1);
          ctx.fillStyle = 'rgba(46,78,140,0.8)'; ctx.fillRect(x + w / 2 - 4, y, 8, h);
        }
      }
      // 貼ってある札（写真では、ラックの場所の名前・中身の札・バーコード・注意の縞が、あちこちに貼ってある。文字は入れず、線で表す）
      for (let i = 0, n = 3 + (r() * 3 | 0); i < n; i++) {
        const w = 26 + r() * 40, h = 12 + r() * 16, x = m + 6 + r() * (W - 2 * m - 12 - w), y = 10 + r() * (H - 20 - h), kind = r();
        if (kind < 0.55) {
          ctx.fillStyle = 'rgba(246,245,238,0.96)'; ctx.fillRect(x, y, w, h);
          ctx.fillStyle = 'rgba(30,32,36,0.7)';
          for (let l = 0; l < Math.floor(h / 6); l++) ctx.fillRect(x + 3, y + 3 + l * 6, (w - 6) * (0.4 + r() * 0.6), 1.6);
        } else if (kind < 0.75) {
          ctx.fillStyle = 'rgba(250,250,246,0.95)'; ctx.fillRect(x, y, w, 14);
          ctx.fillStyle = 'rgba(20,20,22,0.85)';
          for (let bx = x + 3; bx < x + w - 3; bx += 1 + (r() * 3 | 0)) ctx.fillRect(bx, y + 2, r() < 0.5 ? 1 : 2, 9);
        } else if (kind < 0.88) {
          ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, 10); ctx.clip();
          ctx.fillStyle = '#e8b520'; ctx.fillRect(x, y, w, 10);
          ctx.fillStyle = '#1a1a1a'; for (let sx = x - 10; sx < x + w; sx += 10) { ctx.beginPath(); ctx.moveTo(sx, y + 10); ctx.lineTo(sx + 5, y); ctx.lineTo(sx + 10, y); ctx.lineTo(sx + 5, y + 10); ctx.fill(); }
          ctx.restore();
        } else {
          ctx.fillStyle = 'rgba(176,40,36,0.9)'; ctx.fillRect(x, y, w * 0.6, 9);
          ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fillRect(x + 3, y + 3, w * 0.6 - 6, 1.5);
        }
      }
      // 左右の柱（穴の並んだ取り付け用のレール）と、縁の陰
      for (const x of [0, W - m]) {
        ctx.fillStyle = 'rgba(150,152,156,0.95)'; ctx.fillRect(x, 0, m, H);
        ctx.fillStyle = 'rgba(40,42,48,0.7)'; for (let y = 8; y < H; y += 16) ctx.fillRect(x + m / 2 - 1.5, y, 3, 6);
      }
      const g = ctx.createLinearGradient(0, 0, W, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.28)'); g.addColorStop(0.06, 'rgba(0,0,0,0)'); g.addColorStop(0.94, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.28)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const g2 = ctx.createLinearGradient(0, 0, 0, H);
      g2.addColorStop(0, 'rgba(0,0,0,0.22)'); g2.addColorStop(0.05, 'rgba(0,0,0,0)'); g2.addColorStop(0.95, 'rgba(0,0,0,0)'); g2.addColorStop(1, 'rgba(0,0,0,0.22)');
      ctx.fillStyle = g2; ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }, { repeat: false });
}
/** 白い布の覆い（端の壁・結合部の壁）: 縫い目の格子と、かすかなむら */
function fabricTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(77);
    ctx.fillStyle = '#d3d1c8'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 120, q => [192 + q() * 44, 190 + q() * 42, 180 + q() * 40], 0.22, 12, 64);
    // 覆いの板 1 枚ぶんの縫い目（角の丸い四角）と、四隅の面ファスナーの小片
    ctx.strokeStyle = 'rgba(84,80,68,0.5)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(5, 5, w - 10, h - 10, 14); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(8, 8, w - 16, h - 16, 12); ctx.stroke();
    ctx.fillStyle = 'rgba(70,72,78,0.4)';
    for (const [x, y] of [[16, 16], [w - 28, h - 26]]) ctx.fillRect(x, y, 12, 9);
    ctx.fillStyle = 'rgba(240,238,228,0.6)'; ctx.fillRect(w * 0.2, h * 0.55, 36, 12);
  });
}
/** ハッチの扉（閉じた状態）: 角の丸い四角の板。まん中に小さな窓、その下に開閉のハンドル、まわりに留め金 */
function hatchTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(5);
    ctx.fillStyle = '#cfcdc4'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 40, q => [190 + q() * 40, 188 + q() * 40, 178 + q() * 40], 0.2, 16, 60);
    ctx.strokeStyle = 'rgba(50,52,58,0.6)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.roundRect(16, 16, w - 32, h - 32, 40); ctx.stroke();
    ctx.beginPath(); ctx.roundRect(40, 40, w - 80, h - 80, 28); ctx.stroke();
    ctx.fillStyle = '#0a0d12'; ctx.beginPath(); ctx.arc(w / 2, h / 2 - 22, 17, 0, 7); ctx.fill();
    ctx.strokeStyle = 'rgba(90,94,102,0.9)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(w / 2, h / 2 - 22, 20, 0, 7); ctx.stroke();
    ctx.strokeStyle = 'rgba(60,64,72,0.95)'; ctx.lineWidth = 7; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(w / 2, h / 2 + 34); ctx.lineTo(w / 2 + 34, h / 2 + 56); ctx.stroke();
    ctx.fillStyle = 'rgba(60,64,72,0.95)'; ctx.beginPath(); ctx.arc(w / 2, h / 2 + 34, 9, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(70,74,82,0.85)';
    for (let k = 0; k < 4; k++) for (const t of [0.3, 0.7]) {
      const p = [[t * w, 26], [w - 26, t * h], [t * w, h - 26], [26, t * h]][k];
      ctx.fillRect(p[0] - 7, p[1] - 5, 14, 10);
    }
  }, { repeat: false });
}
const PAPER_KINDS = 4;
/** 貼り紙（作業の手順書・確認表・黄色の札・付箋）を横に並べた絵。文字は入れず、灰色の線で表す */
function paperAtlas() {
  const W = 128, H = 160;
  return canvasTexture(W * PAPER_KINDS, H, ctx => {
    for (let k = 0; k < PAPER_KINDS; k++) {
      const r = rng(300 + k), x0 = k * W;
      ctx.fillStyle = ['#f3f1e8', '#eef0ee', '#f2d64a', '#f6efa8'][k]; ctx.fillRect(x0, 0, W, H);
      ctx.fillStyle = 'rgba(40,40,44,0.75)';
      if (k < 2) {
        ctx.fillRect(x0 + 10, 10, W * 0.55, 5);                                      // 見出し
        for (let y = 26; y < H - 10; y += 7) if (r() > 0.12) ctx.fillRect(x0 + 10 + (r() < 0.2 ? 8 : 0), y, (W - 22) * (0.35 + r() * 0.65), 2);
        if (k === 1) for (let y = 30; y < H - 20; y += 14) { ctx.strokeStyle = 'rgba(40,40,44,0.6)'; ctx.strokeRect(x0 + W - 22, y, 8, 8); }
      } else {
        for (let y = 18; y < H * 0.7; y += 12) ctx.fillRect(x0 + 12, y, (W - 24) * (0.4 + r() * 0.6), 3);
      }
      ctx.fillStyle = 'rgba(210,212,208,0.55)'; ctx.fillRect(x0 + W * 0.35, 0, W * 0.3, 8);     // 留めてあるテープ
    }
  }, { repeat: false });
}
export const SCREEN_KINDS = 4;
/** 画面に映っているもの（操作の画面・表・外のカメラの映像・地図）を横に並べた絵。自ら光る（emissiveMap）。文字は入れない。キューポラの中（issInterior.js）も使う */
export function screenAtlas() {
  const W = 128, H = 96;
  return canvasTexture(W * SCREEN_KINDS, H, ctx => {
    for (let k = 0; k < SCREEN_KINDS; k++) {
      const r = rng(500 + k), x0 = k * W;
      ctx.save(); ctx.translate(x0, 0); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
      if (k === 0) {
        // 操作の画面: 明るい灰色の地に、窓と表と押しボタン
        ctx.fillStyle = '#c9cfd6'; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#2b4f86'; ctx.fillRect(0, 0, W, 8);
        for (let i = 0; i < 9; i++) { ctx.fillStyle = r() < 0.2 ? '#3c8a52' : '#e9ecef'; ctx.fillRect(6 + (i % 3) * 40, 14 + (i / 3 | 0) * 16, 34, 11); }
        ctx.fillStyle = '#5a6470'; for (let y = 64; y < H - 4; y += 5) ctx.fillRect(6, y, 40 + r() * 70, 1.5);
      } else if (k === 1) {
        // 表: 濃い青の地に、行の並び
        ctx.fillStyle = '#0f1d33'; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#7fa6d6'; for (let y = 6; y < H - 4; y += 6) ctx.fillRect(6, y, 20 + r() * 90, 2);
        ctx.fillStyle = '#d9c45a'; ctx.fillRect(W - 30, 10, 22, 8);
      } else if (k === 2) {
        // 外のカメラの映像（ロボットアームと機体の白い面。緑がかった灰色）
        const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#0a0d10'); g.addColorStop(1, '#3d4a48'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#b9c2bd'; ctx.beginPath(); ctx.moveTo(10, H); ctx.lineTo(60, 40); ctx.lineTo(74, 46); ctx.lineTo(30, H); ctx.fill();
        ctx.fillStyle = '#8f9a96'; ctx.fillRect(56, 30, 26, 18);
        ctx.strokeStyle = 'rgba(220,240,220,0.8)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(W / 2 - 10, H / 2); ctx.lineTo(W / 2 + 10, H / 2); ctx.moveTo(W / 2, H / 2 - 10); ctx.lineTo(W / 2, H / 2 + 10); ctx.stroke();
      } else {
        // 地図（ISS の位置の表示: 濃い地に大陸の形のむらと、軌道の波線）
        ctx.fillStyle = '#10243a'; ctx.fillRect(0, 0, W, H);
        mottle(ctx, W, H, r, 14, q => [70 + q() * 30, 110 + q() * 30, 70 + q() * 20], 0.8, 6, 16);
        ctx.strokeStyle = '#f0d050'; ctx.lineWidth = 1.5; ctx.beginPath();
        for (let x = 0; x <= W; x += 2) { const y = H / 2 - Math.sin(x / W * 2 * Math.PI + 1) * H * 0.3; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke();
      }
      ctx.restore();
    }
  }, { repeat: false });
}
/** 操作盤（ロボットアームの操作卓の、押しボタンの並んだ面）: 黒い地に灰色のボタン、赤と白の縞 */
export function buttonPanelTexture() {
  return canvasTexture(256, 128, (ctx, w, h) => {
    const r = rng(41);
    ctx.fillStyle = '#16181c'; ctx.fillRect(0, 0, w, h);
    for (let row = 0; row < 4; row++) for (let col = 0; col < 9; col++) {
      if (row === 3 && col > 5) continue;
      const x = 12 + col * 26, y = 12 + row * 24;
      ctx.fillStyle = '#9aa0a8'; ctx.fillRect(x, y, 16, 12);
      ctx.fillStyle = r() < 0.15 ? '#7fe08a' : '#2a2d33'; ctx.fillRect(x + 3, y + 2, 10, 3);
    }
    ctx.save(); ctx.beginPath(); ctx.rect(170, 92, 76, 22); ctx.clip();
    for (let x = 150; x < 260; x += 12) { ctx.fillStyle = '#c8302a'; ctx.beginPath(); ctx.moveTo(x, 114); ctx.lineTo(x + 6, 92); ctx.lineTo(x + 12, 92); ctx.lineTo(x + 6, 114); ctx.fill(); }
    ctx.restore();
    ctx.strokeStyle = '#3a3d44'; ctx.lineWidth = 3; ctx.strokeRect(2, 2, w - 4, h - 4);
  }, { repeat: false });
}

// ---------------------------------------------------------------------------
// 形の道具
// ---------------------------------------------------------------------------
/** 4 点の板（p0 → p1 → p2 → p3 の順に一周）。uv は 4 点ぶん（省くと 0〜1） */
function quad(b, p0, p1, p2, p3, uv = [0, 0, 1, 0, 1, 1, 0, 1]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  b.add(g);
}
/** 角の丸い四角の輪郭（中心が原点、半分の幅 h、角の丸み r）の点の並び */
function roundedSquare(h, r, n = 5) {
  const out = [];
  for (let c = 0; c < 4; c++) {
    const cx = [1, -1, -1, 1][c] * (h - r), cy = [1, 1, -1, -1][c] * (h - r);
    for (let i = 0; i <= n; i++) { const a = c * Math.PI / 2 + i / n * Math.PI / 2; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  }
  return out;
}
const HATCH_PTS = roundedSquare(HATCH, HATCH_R);
/** 平面の上の形（2 次元の点の並び。穴つき）を、origin・ex・ey の面へ置く */
function plate(b, origin, ex, ey, outline, hole = null, uvScale = 1) {
  const shape = new THREE.Shape(outline.map(p => new THREE.Vector2(p[0], p[1])));
  if (hole) shape.holes.push(new THREE.Path(hole.map(p => new THREE.Vector2(p[0], p[1]))));
  const g = new THREE.ShapeGeometry(shape);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uvScale, uv.getY(i) * uvScale);
  const ez = new THREE.Vector3().crossVectors(ex, ey);
  b.add(g, new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(origin));
}
/** 2 つの輪郭（同じ点の数）の間を、帯でつなぐ（筒の壁） */
function loft(b, ringA, ringB) {
  const n = ringA.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    quad(b, ringA[i], ringA[j], ringB[j], ringB[i], [i / n * 4, 0, (i + 1) / n * 4, 0, (i + 1) / n * 4, 1, i / n * 4, 1]);
  }
}
const box = (b, p, sx, sy, sz, q = null) => {
  const m = new THREE.Matrix4().compose(p, q ?? new THREE.Quaternion(), V(1, 1, 1));
  b.add(new THREE.BoxGeometry(sx, sy, sz), m);
};

// ---------------------------------------------------------------------------
// 組み立て
// ---------------------------------------------------------------------------
/**
 * 船内を作る。
 * @returns {{
 *   group: THREE.Group,
 *   rails: {a: THREE.Vector3, b: THREE.Vector3}[],
 *   places: {id: string, name: string, eye: THREE.Vector3, az: number, tilt: number}[],
 *   update(dt: number, time: number, o?: {daySide?: number}): void,
 * }}
 *   group は、外観のモデルと同じ座標（同じ位置・向きに置く）。
 *   rails は、目が動ける道筋（モジュールの軸と、ハッチをくぐる線）。端の点を共有する線分どうしがつながっている。
 *   places は、移動先の一覧（目の位置と、着いた時の向き。az は進行方向から右舷の側へ、tilt は真下からの傾き [rad]）。
 */
export function createStationInterior() {
  const group = new THREE.Group();
  const std = o => new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide, ...o });
  const M = {
    rack: std({ map: rackAtlas() }),
    fabric: std({ map: fabricTexture() }),
    standoff: std({ color: 0xb9bcc0, roughness: 0.7 }),
    // ハッチの枠: 写真では、白っぽい金属の縁（金属らしさを強くすると、映り込む周りが無いので暗く沈む）
    frame: std({ color: 0xb4b8be, roughness: 0.45, metalness: 0.25 }),
    dark: std({ color: 0x191b20, roughness: 0.6 }),
    hatch: std({ map: hatchTexture(), roughness: 0.6, metalness: 0.2 }),
    // 手すり・縁の帯: 写真の青いアルマイトの色（iss039e014696・iss038e013587）
    rail: std({ color: 0x2c6fbe, roughness: 0.45 }),
    lamp: new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff4e0, emissiveIntensity: 1.7 }),
    screen: new THREE.MeshStandardMaterial({ color: 0x06080c, emissive: 0x6f9fd8, emissiveIntensity: 0.5, roughness: 0.3 }),
    display: new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: screenAtlas(), emissiveIntensity: 0.75, roughness: 0.25, side: THREE.DoubleSide }),
    buttons: std({ map: buttonPanelTexture(), roughness: 0.6 }),
    paper: std({ map: paperAtlas(), roughness: 0.9 }),
    black: std({ color: 0x0c0d10, roughness: 0.5 }),
    bag: std({ color: 0xe6e3d6, roughness: 0.95 }),
    cable: std({ color: 0xe2e1da, roughness: 0.7 }),
    seal: std({ color: 0x8a3a2c, roughness: 0.6 }),
    metal: std({ color: 0x9a9ea6, roughness: 0.4, metalness: 0.6 }),
    gray: std({ color: 0x6d7178, roughness: 0.5, metalness: 0.3 }),
    red: std({ color: 0x9c2f2a, roughness: 0.6 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x8fb4d8, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.06, depthWrite: false }),
  };
  const B = Object.fromEntries(Object.keys(M).map(k => [k, new Builder()]));
  const rails = [], lamps = [];
  const rand = rng(2026);

  // ---- 部品 ----
  /** 通路の壁（八角形の筒）を s0〜s1 に張る。faces は面ごとの中身: 'rack'（既定）・'fabric'・null（張らない。口の区画が自分で張る） */
  function aisle(F, s0, s1, { racks = null, faces = {}, lights = true, handrails = true, cables = true, bags = true, mess = true } = {}) {
    const len = s1 - s0, n = racks ? Math.max(1, Math.round(len / BAY)) : 1, ds = len / n;
    for (let f = 0; f < 8; f++) {
      const [a0, b0] = OCT[f], [a1, b1] = OCT[(f + 1) % 8];
      if (f % 2 === 1) {
        quad(B.standoff, F.at(s0, a0, b0), F.at(s1, a0, b0), F.at(s1, a1, b1), F.at(s0, a1, b1));
        continue;
      }
      const name = Object.keys(FACE).find(k => FACE[k] === f), kind = name in faces ? faces[name] : (racks ? 'rack' : 'fabric');
      if (kind === null) continue;
      if (kind === 'rack') {
        for (let k = 0; k < n; k++) {
          const t = racks?.[name]?.[k] ?? Math.floor(rand() * RACK_KINDS), u0 = t / RACK_KINDS, u1 = (t + 1) / RACK_KINDS;
          if (t < 0) continue;        // その場所は、呼ぶ側が別のもので埋める
          quad(B.rack, F.at(s0 + k * ds, a0, b0), F.at(s0 + (k + 1) * ds, a0, b0), F.at(s0 + (k + 1) * ds, a1, b1), F.at(s0 + k * ds, a1, b1), [u0, 0, u1, 0, u1, 1, u0, 1]);
        }
      } else {
        quad(B.fabric, F.at(s0, a0, b0), F.at(s1, a0, b0), F.at(s1, a1, b1), F.at(s0, a1, b1), [0, 0, len / 1.2, 0, len / 1.2, 1.6, 0, 1.6]);
      }
    }
    // 天井の側の 2 つのスタンドオフに、照明（細長い灯り）。床の側の 2 つに、青い手すり
    const mid = (f, k) => { const [a0, b0] = OCT[f], [a1, b1] = OCT[(f + 1) % 8]; return [(a0 + a1) / 2 * k, (b0 + b1) / 2 * k]; };
    const count = Math.max(1, Math.round(len / (2 * BAY)));
    for (let i = 0; i < count; i++) {
      const s = s0 + (i + 0.5) * len / count;
      if (lights && len > 0.9) for (const f of [3, 5]) {
        const [a, b] = mid(f, 0.985);
        // 灯りの板を、スタンドオフの斜めの面に寝かせる（枠の向きは u・w・v の順で右手系。軸のまわりに 45° 傾ける）
        const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, F.w, F.v)).multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), f === 3 ? Math.PI / 4 : -Math.PI / 4));
        box(B.lamp, F.at(s, a, b), Math.min(0.62, len * 0.5), 0.025, 0.13, q);
        lamps.push(F.at(s, a * 0.9, b * 0.9));
      }
      if (handrails && len > 0.9) for (const f of [1, 7]) {
        const [a, b] = mid(f, 0.955), h = Math.min(0.28, len * 0.25);
        B.rail.add(...strut(F.at(s - h, a, b), F.at(s + h, a, b), 0.014, 6));
        for (const e of [-h, h]) { const [a2, b2] = mid(f, 1.0); B.rail.add(...strut(F.at(s + e, a, b), F.at(s + e, a2, b2), 0.012, 5)); }
      }
    }
    // 配線の束: 天井の側のスタンドオフの縁に沿って、留め具の間でたるみながら走る
    if (cables && len > 1.2) for (const f of [4, 5]) {
      const [a, b] = OCT[f], n2 = Math.max(2, Math.round(len / 0.55));
      let prev = F.at(s0, a * 0.975, b * 0.975);
      for (let i = 1; i <= n2; i++) {
        const k = 0.975 - (i % 2 ? 0.03 + rand() * 0.02 : 0);
        const p = F.at(s0 + len * i / n2, a * k, b * k);
        B.dark.add(...strut(prev, p, 0.011, 5));
        prev = p;
      }
    }
    // 面の雑然さ（呼ぶ側が別のもので埋める場所 = 番号が負、と、張らない面は除く。布の壁の短い区画にも置く）
    if (mess && (racks || len >= 0.6)) clutter(F, s0, s1, racks ? n : Math.max(1, Math.round(len / BAY)), (f, k) => {
      const name = Object.keys(FACE).find(q => FACE[q] === f);
      return (name in faces && faces[name] === null) || (racks?.[name]?.[k] ?? 0) < 0;
    });
    // 天井の側の配線の束（写真では、白いケーブルが束になって、天井の角の留め具の間にたるんでいる）
    if (cables && racks && len > 1.2) for (const f of [3, 5]) {
      const [a, b] = OCT[f], n3 = Math.max(2, Math.round(len / 0.7));
      for (let i = 0; i < n3; i++) {
        const sa = s0 + len * i / n3, sb = s0 + len * (i + 1) / n3, k0 = 0.93;
        const p0 = F.at(sa, a * k0, b * k0), p1 = F.at(sb, a * k0, b * k0);
        for (let j = 0; j < 3; j++) cable(B.cable, p0.clone().addScaledVector(F.w, -j * 0.012), p1.clone().addScaledVector(F.w, -j * 0.012), F.at(0, -a, -b).sub(F.o).normalize().multiplyScalar(0.04 + 0.03 * j + rand() * 0.04), 0.006, 6);
      }
    }
    // 端の区画（ラックの無い所）には、留めてある収納の袋
    if (bags && !racks && len >= 0.5) {
      const f = [0, 2, 4, 6][Math.floor(rand() * 4)];
      bag(F, s0 + len / 2, f, [Math.min(0.5, len * 0.8), 0.4 + rand() * 0.15, 0.2 + rand() * 0.1], (rand() - 0.5) * 0.6);
    }
  }
  /** 通路の端の壁（軸に垂直）。hatch: 'open'（口だけ）・'closed'（閉じた扉）・null（口なし）。dir: 通路のある側（+1 = 軸の向き） */
  function bulkhead(F, s, hatch, dir) {
    const o = F.at(s, 0, 0);
    plate(B.fabric, o, F.v, F.w, OCT, hatch ? HATCH_PTS : null, 0.9);
    if (!hatch) return;
    hatchFrame(o, F.v, F.w, hatch === 'closed', true);
    // 口の両わきの手すり（くぐる時につかむ）
    for (const a of [-(HATCH + 0.2), HATCH + 0.2]) {
      const p0 = F.at(s + dir * 0.06, a, -0.3), p1 = F.at(s + dir * 0.06, a, 0.3);
      B.rail.add(...strut(p0, p1, 0.014, 6));
      for (const p of [p0, p1]) B.rail.add(...strut(p, p.clone().addScaledVector(F.u, -dir * 0.06), 0.012, 5));
    }
  }
  /** ハッチの枠（口のまわりの金属の縁）。closed なら、扉でふさぐ */
  function hatchFrame(o, ex, ey, closed, blue = false) {
    const ez = new THREE.Vector3().crossVectors(ex, ey);
    const outer = roundedSquare(HATCH + 0.09, HATCH_R + 0.05);
    for (const d of [-0.012, 0.012]) plate(B.frame, o.clone().addScaledVector(ez, d), ex, ey, outer, HATCH_PTS);
    // 写真の口のまわり: 内側の縁に赤茶の封じの線。モジュールの端の壁の口（blue）は、外側に青い縁取りの帯
    // （デスティニーの前の端の写真 iss039e014696・iss030e032829 で見えるもの。結合部の横の口では確かめていないので付けない）
    const seal = roundedSquare(HATCH + 0.018, HATCH_R + 0.01), blueIn = roundedSquare(HATCH + 0.095, HATCH_R + 0.05), blueOut = roundedSquare(HATCH + 0.12, HATCH_R + 0.065);
    for (const d of [-0.02, 0.02]) {
      plate(B.seal, o.clone().addScaledVector(ez, d), ex, ey, seal, HATCH_PTS);
      if (blue) plate(B.rail, o.clone().addScaledVector(ez, d * 0.6), ex, ey, blueOut, blueIn);
    }
    if (closed) {
      const g = new THREE.ShapeGeometry(new THREE.Shape(HATCH_PTS.map(p => new THREE.Vector2(p[0], p[1]))));
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / (2 * HATCH) + 0.5, uv.getY(i) / (2 * HATCH) + 0.5);
      B.hatch.add(g, new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(o));
    }
  }
  /** ハッチの口どうしをつなぐ通り道（角の丸い四角の筒）。p0・p1 は両端の口の中心、ex・ey は口の面の向き */
  function tunnel(p0, p1, ex, ey) {
    const ring = p => HATCH_PTS.map(q => p.clone().addScaledVector(ex, q[0]).addScaledVector(ey, q[1]));
    loft(B.fabric, ring(p0), ring(p1));
    // 結合の輪（通り道のまん中の、金属の帯）
    const mid = p0.clone().lerp(p1, 0.5), dir = p1.clone().sub(p0).normalize();
    const inner = roundedSquare(HATCH - 0.02, HATCH_R), a = mid.clone().addScaledVector(dir, -0.09), c = mid.clone().addScaledVector(dir, 0.09);
    const r2 = p => inner.map(q => p.clone().addScaledVector(ex, q[0]).addScaledVector(ey, q[1]));
    loft(B.frame, r2(a), r2(c));
  }
  /**
   * 四方に口のある区画（結合部）。ports は面ごとの中身: 'open'（隣へ続く口）・'closed'（閉じたハッチ）・'wall'（布の壁）。
   * 戻り値は、面ごとの口の中心（通り道をつなぐのに使う）
   */
  function portBay(F, s0, s1, ports) {
    const centers = {};
    for (const name of Object.keys(FACE)) centers[name] = facePanel(F, s0, s1, name, ports[name] ?? 'wall');
    aisle(F, s0, s1, { faces: { deck: null, plus: null, overhead: null, minus: null }, handrails: false, bags: false, mess: false });
    // 口の無い面（布の壁）には、ほかの面と同じ雑然さ
    clutter(F, s0, s1, 1, f => (ports[Object.keys(FACE).find(q => FACE[q] === f)] ?? 'wall') !== 'wall');
    return centers;
  }
  /** 通路の 1 つの面（s0〜s1）を、布の壁で張る。kind: 'open'（ハッチの口）・'closed'（閉じたハッチ）・'wall' */
  function facePanel(F, s0, s1, name, kind) {
    const f = FACE[name], [a0, b0] = OCT[f], [a1, b1] = OCT[(f + 1) % 8], hl = (s1 - s0) / 2;
    // 面の中心と、面の中の 2 つの向き（ex = 軸の向き、ey = 断面の辺の向き）
    const o = F.at((s0 + s1) / 2, (a0 + a1) / 2, (b0 + b1) / 2);
    const ey = F.at(0, a1, b1).sub(F.at(0, a0, b0)).normalize();
    plate(B.fabric, o, F.u, ey, [[-hl, -C], [hl, -C], [hl, C], [-hl, C]], kind === 'wall' ? null : HATCH_PTS, 0.9);
    if (kind !== 'wall') hatchFrame(o, F.u, ey, kind === 'closed');
    return { o, ex: F.u.clone(), ey };
  }
  const rail = (a, b) => rails.push({ a, b });
  /** 収納の袋（白い布の箱）を、通路の面に留めた形で置く */
  function bag(F, s, face, size = [0.5, 0.42, 0.26], shift = 0) {
    const [a0, b0] = OCT[face], [a1, b1] = OCT[(face + 1) % 8];
    const ma = (a0 + a1) / 2, mb = (b0 + b1) / 2, n = Math.hypot(ma, mb), k = (n - size[2] / 2) / n;
    const ey = F.at(0, a1, b1).sub(F.at(0, a0, b0)).normalize(), ez = new THREE.Vector3().crossVectors(F.u, ey);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, ey, ez));
    box(B.bag, F.at(s, ma * k, mb * k).addScaledVector(ey, shift), size[0], size[1], size[2], q);
    box(B.rail, F.at(s, ma * (k - size[2] / 2 / n - 0.004), mb * (k - size[2] / 2 / n - 0.004)).addScaledVector(ey, shift), 0.04, size[1] + 0.02, 0.006, q);
  }
  /** ノートパソコン（腕で通路へ突き出した、開いた画面）を、通路の面の前に置く */
  function laptop(F, s, face, shift = 0) {
    const [a0, b0] = OCT[face], [a1, b1] = OCT[(face + 1) % 8];
    const ma = (a0 + a1) / 2, mb = (b0 + b1) / 2, n = Math.hypot(ma, mb), k = (n - 0.2) / n;
    const ey = F.at(0, a1, b1).sub(F.at(0, a0, b0)).normalize(), ez = new THREE.Vector3().crossVectors(F.u, ey);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, ey, ez));
    const p = F.at(s, ma * k, mb * k).addScaledVector(ey, shift);
    box(B.black, p, 0.36, 0.25, 0.016, q);
    // 画面は、通路の側（軸に近い側）の面に貼る
    const inn = ez.clone().multiplyScalar(ez.dot(F.at(s, 0, 0).sub(p)) > 0 ? 1 : -1);
    screenQuad(p.clone().addScaledVector(inn, 0.0095), F.u, ey, 0.32, 0.2, Math.floor(rand() * SCREEN_KINDS));
    box(B.black, p.clone().addScaledVector(ey, -0.13).addScaledVector(inn, 0.11), 0.36, 0.016, 0.24, q);
    B.metal.add(...strut(p.clone().addScaledVector(inn, -0.01), F.at(s, ma, mb).addScaledVector(ey, shift), 0.012, 6));
  }
  /** 画面（自ら光る板）。c = 中心、ex・ey = 面の中の向き、kind = 絵の種類 */
  function screenQuad(c, ex, ey, w, h, kind) {
    const u0 = kind / SCREEN_KINDS, u1 = (kind + 1) / SCREEN_KINDS;
    const P = (a, b) => c.clone().addScaledVector(ex, a * w / 2).addScaledVector(ey, b * h / 2);
    quad(B.display, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [u0, 0, u1, 0, u1, 1, u0, 1]);
  }
  /**
   * 通路の偶数の面（0 = 床・2 = 横（+v）・4 = 天井・6 = 横（−v））の上の点。s = 軸に沿った位置、t = 面の中の横の位置（−1〜1。
   * 面の 2 つの角）、h = 面から通路の側へ浮かせる量
   */
  function onFace(F, s, f, t, h = 0) {
    const [a0, b0] = OCT[f], [a1, b1] = OCT[(f + 1) % 8], ma = (a0 + a1) / 2, mb = (b0 + b1) / 2, n = Math.hypot(ma, mb);
    return F.at(s, ma + (a1 - a0) / 2 * t - ma / n * h, mb + (b1 - b0) / 2 * t - mb / n * h);
  }
  /** 面の向き: ex = 軸、ey = 面の中の横、ez = 通路の側（面から軸へ向かう向き）。ex・ey・ez は右手系 */
  function faceBasis(F, f) {
    const [a0, b0] = OCT[f], [a1, b1] = OCT[(f + 1) % 8], ma = (a0 + a1) / 2, mb = (b0 + b1) / 2;
    const ez = F.at(0, -ma, -mb).sub(F.o).normalize(), ex = F.u.clone(), ey = new THREE.Vector3().crossVectors(ez, ex);
    return { ex, ey, ez };
  }
  /** 貼り紙（テープで留めた紙・札）を、面の上に、少し傾けて貼る */
  function paper(F, s, f, t, w, h, rot, kind) {
    const { ex, ey } = faceBasis(F, f), c = onFace(F, s, f, t, 0.004);
    const cx = ex.clone().multiplyScalar(Math.cos(rot)).addScaledVector(ey, Math.sin(rot)), cy = ey.clone().multiplyScalar(Math.cos(rot)).addScaledVector(ex, -Math.sin(rot));
    const P = (a, b) => c.clone().addScaledVector(cx, a * w / 2).addScaledVector(cy, b * h / 2);
    const u0 = kind / PAPER_KINDS, u1 = (kind + 1) / PAPER_KINDS;
    quad(B.paper, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [u0, 0, u1, 0, u1, 1, u0, 1]);
  }
  /** たるんだケーブル: p0 から p1 へ、bulge（ベクトル）の向きにふくらんだ弧を、細い棒をつないで描く */
  function cable(b, p0, p1, bulge, r = 0.006, n = 8) {
    let prev = p0;
    for (let i = 1; i <= n; i++) {
      const t = i / n, p = p0.clone().lerp(p1, t).addScaledVector(bulge, Math.sin(Math.PI * t));
      b.add(...strut(prev, p, r, 5));
      prev = p;
    }
  }
  /**
   * 雑然さ（写真 iss042e136109・iss042e136094 の、ラックの前の様子）: ラックの面ごとに、決まった乱数で、
   * 貼り紙、スタンドオフから出てラックの正面へつながるケーブルの輪、留めた袋を置く
   */
  function clutter(F, s0, s1, n, skip) {
    const ds = (s1 - s0) / n;
    for (let k = 0; k < n; k++) for (const f of [0, 2, 4, 6]) {
      if (skip(f, k)) continue;
      const s = s0 + (k + 0.5) * ds, { ez } = faceBasis(F, f);
      for (let i = 0, m = rand() < 0.7 ? 1 + (rand() * 3 | 0) : 0; i < m; i++) {
        const kind = Math.floor(rand() * PAPER_KINDS), big = kind < 2;
        paper(F, s + (rand() - 0.5) * ds * 0.7, f, (rand() - 0.5) * 1.3, big ? 0.15 : 0.08, big ? 0.2 : 0.08, (rand() - 0.5) * 0.25, kind);
      }
      if (rand() < 0.6) {
        const side = rand() < 0.5 ? -1 : 1, mat = rand() < 0.7 ? B.cable : rand() < 0.5 ? B.dark : B.rail;
        const p0 = onFace(F, s + (rand() - 0.5) * ds * 0.6, f, side * 0.99, 0.01);
        const p1 = onFace(F, s + (rand() - 0.5) * ds * 0.6, f, side * (0.1 + rand() * 0.6), 0.03);
        cable(mat, p0, p1, ez.clone().multiplyScalar(0.06 + rand() * 0.14).addScaledVector(F.u, (rand() - 0.5) * 0.2), 0.005 + rand() * 0.004);
        if (rand() < 0.4) cable(B.cable, p0, onFace(F, s + (rand() - 0.5) * ds * 0.6, f, side * (0.2 + rand() * 0.6), 0.03), ez.clone().multiplyScalar(0.05 + rand() * 0.1), 0.004);
      }
      if (rand() < 0.1) bag(F, s + (rand() - 0.5) * ds * 0.4, f, [0.42 + rand() * 0.15, 0.3 + rand() * 0.12, 0.2 + rand() * 0.08], (rand() - 0.5) * 0.5);
    }
  }

  // ---- 前後の列: ユニティ → デスティニー → ハーモニー（軸は +X）----
  const FX = frame(V(0, Y0, 0), V(1, 0, 0));
  const ux = L.unityX, hx = L.harmonyX;
  // ユニティ（第 1 結合部）: 後ろは結合アダプター（ロシア側へ。ここでは閉じたハッチ）、まん中が四方の口、前にラック 1 列
  {
    const s0 = L.unity[0] + END, s1 = L.unity[1] - END;
    bulkhead(FX, s0, 'closed', 1);
    aisle(FX, s0, ux - 0.8, { faces: { deck: 'fabric', plus: 'fabric', overhead: 'fabric', minus: 'fabric' } });
    const c = portBay(FX, ux - 0.8, ux + 0.8, { minus: 'open', plus: 'closed', overhead: 'closed', deck: 'closed' });
    aisle(FX, ux + 0.8, ux + 0.8 + BAY, { racks: { deck: [5], plus: [0], overhead: [2], minus: [4] } });
    aisle(FX, ux + 0.8 + BAY, s1, {});
    bulkhead(FX, s1, 'open', -1);
    // 左舷の口 → トランクウィリティ
    tunnel(c.minus.o, V(ux, Y0, L.node3[1] - END), c.minus.ex, c.minus.ey);
    for (const s of [s0 + 0.45, s0 + 0.9]) bag(FX, s, 6, [0.5, 0.45, 0.28], -0.25);
    bag(FX, s0 + 0.6, 4, [0.6, 0.5, 0.25]);
    // 食卓（ギャレーのテーブル）: 右舷の面から、通路へ張り出した板
    box(B.standoff, FX.at(s0 + 0.75, HW - 0.42, -0.1), 0.8, 0.03, 0.62);
    for (const d of [-0.3, 0.3]) B.metal.add(...strut(FX.at(s0 + 0.75 + d, HW - 0.2, -0.12), FX.at(s0 + 0.75 + d, HW, -0.5), 0.015, 6));
    for (const d of [-0.2, 0.05, 0.25]) B.rail.add(...strut(FX.at(s0 + 0.75 + d, HW - 0.72, -0.08), FX.at(s0 + 0.75 + d, HW - 0.12, -0.08), 0.006, 4));
  }
  // ユニティ ⇄ デスティニー
  tunnel(V(L.unity[1] - END, Y0, 0), V(L.destiny[0] + END, Y0, 0), FX.v, FX.w);
  // デスティニー（米国実験棟）: ラック 6 列 × 4 面。床の 1 か所は、地球を見下ろす窓（直径 約 0.5 m）
  const labWindowX = L.destiny[0] + END + 0.65 + 2.5 * BAY;
  {
    const s0 = L.destiny[0] + END, s1 = L.destiny[1] - END, r0 = s0 + 0.65, r1 = r0 + 6 * BAY;
    bulkhead(FX, s0, 'open', 1);
    aisle(FX, s0, r0, {});
    // ラックの場所の番号は、後ろ（ユニティの側）から 1〜6 と見た（推定。docs/iss.md）。床の 3 番 = 窓、左舷の 5 番 = ロボットアームの操作卓、
    // 床の 4 番の前 = 自転車こぎの運動器具（CEVIS）
    aisle(FX, r0, r1, { racks: { deck: [4, 1, -1, -1, 1, 4], plus: [3, 3, 0, 3, 1, 6], overhead: [1, 2, 0, 1, 2, 5], minus: [6, 3, 6, 1, -1, 3] } });
    rackFace(FX, r0 + 3 * BAY, r0 + 4 * BAY, 0, 4);
    rackFace(FX, r0 + 4 * BAY, r0 + 5 * BAY, 6, 1);
    robotics(FX, r0 + 4.5 * BAY);
    cevis(FX, r0 + 3.5 * BAY);
    aisle(FX, r1, s1, {});
    bulkhead(FX, s1, 'open', -1);
    // 窓: 床のラック 1 台ぶんを、丸い口の開いた板にして、外板まで暗い筒を通す（筒の底は開いていて、地球が見える）
    const wr = 0.26, o = FX.at(labWindowX, 0, -HW), circle = Array.from({ length: 28 }, (_, i) => [wr * Math.cos(i / 28 * 2 * Math.PI), wr * Math.sin(i / 28 * 2 * Math.PI)]);
    plate(B.standoff, o, FX.u, FX.v, [[-BAY / 2, -C], [BAY / 2, -C], [BAY / 2, C], [-BAY / 2, C]], circle);
    const ring = y => circle.map(q => V(labWindowX + q[0], y, q[1]));
    loft(B.dark, ring(Y0 - HW), ring(Y0 - 2.12));
    const rim = roundedCircle(wr + 0.05), rimIn = circle;
    plate(B.frame, o.clone().add(V(0, 0.006, 0)), FX.u, FX.v, rim, rimIn);
    B.glass.add(new THREE.CircleGeometry(wr, 28), new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(V(labWindowX, Y0 - 2.1, 0)));
    // 作業の跡: ノートパソコンと、留めてある袋
    laptop(FX, r0 + 1.5 * BAY, 2, 0.25); laptop(FX, r0 + 0.5 * BAY, 6, -0.1); laptop(FX, r0 + 3.5 * BAY, 4, 0.3); laptop(FX, r0 + 5.5 * BAY, 2, -0.2);
    bag(FX, r0 + 5.5 * BAY, 0, [0.6, 0.5, 0.3], 0.2); bag(FX, r0 + 0.5 * BAY, 0, [0.5, 0.45, 0.28], -0.3);
  }
  tunnel(V(L.destiny[1] - END, Y0, 0), V(L.harmony[0] + END, Y0, 0), FX.v, FX.w);
  // ハーモニー（第 2 結合部）: 後ろにラック 2 列（うち 1 列は個室 4 つ）、前寄りに四方の口、前の端は閉じたハッチ（ドッキング口）
  {
    const s0 = L.harmony[0] + END, s1 = L.harmony[1] - END, r0 = s0 + 0.3;
    bulkhead(FX, s0, 'open', 1);
    aisle(FX, s0, r0, {});
    aisle(FX, r0, r0 + BAY, { racks: { deck: [1], plus: [4], overhead: [1], minus: [4] } });
    // 個室（クルークォーター）: 4 面に 1 つずつ。戸のある白い箱
    aisle(FX, r0 + BAY, r0 + 2 * BAY, { racks: { deck: [-1], plus: [-1], overhead: [-1], minus: [-1] } });
    for (const f of [0, 2, 4, 6]) crewQuarter(FX, r0 + 1.5 * BAY, f);
    aisle(FX, r0 + 2 * BAY, hx - 0.8, {});
    const c = portBay(FX, hx - 0.8, hx + 0.8, { minus: 'open', plus: 'open', overhead: 'closed', deck: 'closed' });
    aisle(FX, hx + 0.8, s1, {});
    bulkhead(FX, s1, 'closed', -1);
    tunnel(c.minus.o, V(hx, Y0, L.kibo[1] - END), c.minus.ex, c.minus.ey);
    tunnel(c.plus.o, V(hx, Y0, L.columbus[0] + END), c.plus.ex, c.plus.ey);
    bag(FX, hx - 1.2, 4, [0.55, 0.5, 0.28]); bag(FX, s1 - 0.3, 0, [0.5, 0.5, 0.3]);
  }
  function crewQuarter(F, s, f) {
    const [a0, b0] = OCT[f], [a1, b1] = OCT[(f + 1) % 8];
    const o = F.at(s, (a0 + a1) / 2, (b0 + b1) / 2), ey = F.at(0, a1, b1).sub(F.at(0, a0, b0)).normalize();
    const ez = new THREE.Vector3().crossVectors(F.u, ey), w = BAY / 2, door = [[-0.3, -0.62], [0.3, -0.62], [0.3, 0.5], [-0.3, 0.5]];
    plate(B.bag, o, F.u, ey, [[-w, -C], [w, -C], [w, C], [-w, C]]);
    // 戸（壁からわずかに浮かせた、生成りの板）、戸のまわりの縁、取っ手、通気口
    const inn = ez.clone().multiplyScalar(ez.dot(F.at(s, 0, 0).sub(o)) > 0 ? 1 : -1);      // 通路の側の向き
    plate(B.fabric, o.clone().addScaledVector(inn, 0.012), F.u, ey, door, null, 1.4);
    plate(B.frame, o.clone().addScaledVector(inn, 0.006), F.u, ey, [[-0.33, -0.65], [0.33, -0.65], [0.33, 0.53], [-0.33, 0.53]], door);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, ey, ez));
    box(B.metal, o.clone().addScaledVector(inn, 0.03).addScaledVector(F.u, 0.22), 0.03, 0.16, 0.03, q);
    box(B.standoff, o.clone().addScaledVector(inn, 0.008).addScaledVector(ey, 0.66), 0.36, 0.06, 0.004, q);
  }
  /** ラック 1 台の正面（aisle が番号を負にして空けた場所を、呼ぶ側が埋める） */
  function rackFace(F, s0, s1, f, kind) {
    const [a0, b0] = OCT[f], [a1, b1] = OCT[(f + 1) % 8], u0 = kind / RACK_KINDS, u1 = (kind + 1) / RACK_KINDS;
    quad(B.rack, F.at(s0, a0, b0), F.at(s1, a0, b0), F.at(s1, a1, b1), F.at(s0, a1, b1), [u0, 0, u1, 0, u1, 1, u0, 1]);
  }
  /**
   * ロボットアーム（カナダアーム 2）の操作卓。デスティニーの左舷（−v の面）のラックの前に組む。
   * 形は写真 iss038e019276 に寄せた: 上にノートパソコン 3 台、その下に小さな表示器 3 台、下の段に押しボタンの操作盤、
   * 平行に動かす操作桿（銀色の箱）、ノートパソコン、回す操作桿（握り）。写真の札「LAB1P5」から、左舷の 5 番の場所に置いた
   */
  function robotics(F, s) {
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, F.w, F.v));
    const P = (ds, b, h) => F.at(s + ds, -HW + h, b);                     // 軸に沿って ds、高さ b、壁から通路へ h
    box(B.gray, P(0, 0, 0.012), 1.0, 1.4, 0.02, q);                       // 取り付けの板
    const lap = (ds, b, kind) => {
      box(B.black, P(ds, b, 0.1), 0.32, 0.22, 0.014, q);
      screenQuad(P(ds, b, 0.108), F.u, F.w, 0.29, 0.18, kind);
      box(B.black, P(ds, b - 0.115, 0.215), 0.32, 0.014, 0.23, q);
      box(B.gray, P(ds, b - 0.107, 0.225), 0.28, 0.003, 0.12, q);        // キーボード
      B.metal.add(...strut(P(ds, b - 0.12, 0.13), P(ds, b - 0.14, 0.02), 0.01, 6));
    };
    for (const [i, ds] of [-0.34, 0, 0.34].entries()) lap(ds, 0.45, [0, 1, 3][i]);
    for (const ds of [-0.29, 0, 0.29]) {
      box(B.black, P(ds, 0.06, 0.06), 0.27, 0.2, 0.05, q);
      screenQuad(P(ds, 0.065, 0.086), F.u, F.w, 0.21, 0.155, 2);
      B.metal.add(...strut(P(ds, 0.06, 0.035), P(ds, 0.06, 0.02), 0.012, 6));
    }
    // 操作盤（押しボタンの並んだ面）
    box(B.black, P(-0.3, -0.3, 0.07), 0.42, 0.24, 0.12, q);
    quad(B.buttons, P(-0.51, -0.42, 0.131), P(-0.09, -0.42, 0.131), P(-0.09, -0.18, 0.131), P(-0.51, -0.18, 0.131));
    // 平行に動かす操作桿（銀色の箱と T 字のつまみ）と、回す操作桿（握り）
    box(B.metal, P(0, -0.2, 0.07), 0.15, 0.14, 0.1, q);
    B.black.add(...strut(P(0, -0.2, 0.12), P(0, -0.2, 0.18), 0.018, 8));
    B.black.add(...strut(P(-0.05, -0.2, 0.18), P(0.05, -0.2, 0.18), 0.012, 6));
    lap(0.28, -0.26, 0);
    box(B.black, P(0.47, -0.42, 0.05), 0.09, 0.08, 0.08, q);
    B.black.add(...strut(P(0.47, -0.42, 0.09), P(0.47, -0.33, 0.21), 0.022, 8));
    // 機器をつなぐケーブル（白と黒が、操作卓のまわりで輪になっている）
    for (const [x0, y0, x1, y1, c] of [[-0.45, 0.3, -0.5, -0.1, 'cable'], [0.45, 0.32, 0.5, 0.0, 'cable'], [-0.1, -0.05, 0.15, -0.12, 'dark'], [0.2, 0.25, 0.42, -0.2, 'cable'], [-0.2, -0.45, 0.05, -0.55, 'dark'], [0.38, 0.05, 0.5, -0.5, 'rail']]) {
      cable(B[c], P(x0, y0, 0.03), P(x1, y1, 0.03), F.v.clone().multiplyScalar(0.08 + rand() * 0.08).addScaledVector(F.u, 0.05), 0.006);
    }
    paper(F, s - 0.45, 6, -0.92, 0.12, 0.16, 0.05, 0);
    paper(F, s + 0.4, 6, 0.85, 0.08, 0.08, -0.1, 3);
  }
  /**
   * 自転車こぎの運動器具（CEVIS）。デスティニーの床に据える。写真（iss030e032829・iss039e014696）の形に寄せた:
   * 白い布で覆った箱（こぐ時の負荷を作る本体）の両わきにペダル、手前に灰色の柱と握り。座る所は無い（体を帯で留めて、こぐ）
   */
  function cevis(F, s) {
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, F.w, F.v));
    const P = (ds, a, h) => F.at(s + ds, a - 0.15, -HW + h);              // 軸に沿って ds、横へ a（左舷へ 0.15 m 寄せる）、床から h
    box(B.bag, P(0.05, -0.15, 0.17), 0.62, 0.32, 0.38, q);
    for (const d of [-0.2, 0.2]) box(B.gray, P(0.05 + d, -0.15, 0.17), 0.025, 0.33, 0.39, q);     // 留める帯
    box(B.gray, P(0.05, -0.15, 0.01), 0.7, 0.02, 0.44, q);                // 床の取り付け台
    // ペダル: 回る軸から、両側へ逆向きのクランク
    const axle = P(0.2, -0.15, 0.2);
    for (const side of [-1, 1]) {
      const ang = side > 0 ? 0.7 : 0.7 + Math.PI, hub = axle.clone().addScaledVector(F.v, side * 0.215);
      const end = hub.clone().addScaledVector(F.u, 0.17 * Math.cos(ang)).addScaledVector(F.w, 0.17 * Math.sin(ang)).addScaledVector(F.v, side * 0.02);
      B.metal.add(...strut(hub, end, 0.012, 6));
      box(B.black, end.clone().addScaledVector(F.v, side * 0.05), 0.1, 0.025, 0.08, q);
    }
    // 手前の柱と握り、小さな表示器
    for (const a of [-0.36, 0.06]) B.gray.add(...strut(P(-0.42, a, 0.02), P(-0.42, a, 0.6), 0.02, 8));
    B.gray.add(...strut(P(-0.42, -0.36, 0.6), P(-0.42, 0.06, 0.6), 0.018, 8));
    for (const a of [-0.36, 0.06]) B.black.add(...strut(P(-0.42, a, 0.55), P(-0.32, a, 0.55), 0.018, 8));
    box(B.black, P(-0.42, -0.15, 0.66), 0.05, 0.1, 0.17, q);
    screenQuad(P(-0.392, -0.15, 0.66), F.v, F.w, 0.14, 0.07, 0);
    cable(B.dark, P(0.3, -0.05, 0.1), P(0.5, 0.3, 0.005), F.w.clone().multiplyScalar(0.08), 0.007);
    cable(B.cable, P(-0.42, 0.08, 0.6), P(-0.2, 0.45, 0.005), F.u.clone().multiplyScalar(0.12), 0.005);
  }

  // ---- トランクウィリティ（第 3 結合部。ユニティの左舷。軸は −Z）----
  const FN = frame(V(ux, Y0, 0), V(0, 0, -1));
  {
    const s0 = -(L.node3[1] - END), s1 = -(L.node3[0] + END), nz = -L.node3Z;       // 軸に沿った距離（左舷へ正）
    bulkhead(FN, s0, 'open', 1);
    aisle(FN, s0, s0 + 0.25, {});
    // ラック 2 列: 水と空気の再生装置、トイレ（通路へ張り出した個室）、運動器具
    aisle(FN, s0 + 0.25, s0 + 0.25 + 2 * BAY, { racks: { deck: [1, 4], plus: [1, -1], overhead: [4, 2], minus: [1, -1] } });
    toilet(FN, s0 + 0.25 + 1.5 * BAY);
    treadmill(FN, s0 + 0.25 + 1.5 * BAY);
    aisle(FN, s0 + 0.25 + 2 * BAY, nz - 0.8, {});
    exerciser(FN, (s0 + 0.25 + 2 * BAY + nz - 0.8) / 2);
    const c = portBay(FN, nz - 0.8, nz + 0.8, { deck: 'open', plus: 'closed', minus: 'closed', overhead: 'wall' });
    aisle(FN, nz + 0.8, s1, {});
    bulkhead(FN, s1, 'closed', -1);
    // 床の口 → キューポラ（外板まで。その先は、近景のシーンのキューポラの中）
    tunnel(c.deck.o, V(ux, Y0 - 2.2, L.node3Z), c.deck.ex, c.deck.ey);
    bag(FN, s1 - 0.2, 4, [0.5, 0.5, 0.26]);
  }
  /** トイレの個室: 通路の横の面から張り出した、白い箱（戸は布の幕） */
  function toilet(F, s) {
    const p = F.at(s, -(HW - 0.2), -0.05);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, F.w, F.v));
    box(B.fabric, p, BAY - 0.06, 1.7, 0.42, q);
    box(B.bag, F.at(s, -(HW - 0.415), -0.05), BAY - 0.3, 1.5, 0.012, q);
    box(B.frame, F.at(s, -(HW - 0.42), 0.72), BAY - 0.2, 0.03, 0.02, q);
  }
  /** トレッドミル: 通路の横の面（ラック 1 台ぶん）に据えた、走る帯と枠。乗組員は、この面を「床」にして走る */
  function treadmill(F, s) {
    const a = HW - 0.02, q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, F.w, F.v));
    box(B.standoff, F.at(s, a + 0.01, 0), BAY, 2 * C, 0.02, q);
    box(B.black, F.at(s, a - 0.03, -0.1), 0.5, 1.25, 0.05, q);
    box(B.metal, F.at(s - 0.3, a - 0.03, -0.1), 0.05, 1.4, 0.07, q);
    box(B.metal, F.at(s + 0.3, a - 0.03, -0.1), 0.05, 1.4, 0.07, q);
    box(B.screen, F.at(s, a - 0.05, 0.68), 0.3, 0.16, 0.02, q);
  }
  /** 運動器具（抵抗運動の装置）: 天井の側に据えた枠と、腕、足を置く板 */
  function exerciser(F, s) {
    const top = HW - 0.02;
    box(B.metal, F.at(s, 0, top - 0.06), 0.9, 0.1, 0.7);
    // 使っていない時の形: 腕を天井の側へ畳んである
    for (const a of [-0.3, 0.3]) {
      B.metal.add(...strut(F.at(s - 0.35, a, top - 0.1), F.at(s - 0.35, a, top - 0.34), 0.03, 8));
      B.red.add(...strut(F.at(s - 0.35, a, top - 0.34), F.at(s + 0.3, a, top - 0.26), 0.028, 8));
    }
    B.metal.add(...strut(F.at(s + 0.3, -0.45, top - 0.26), F.at(s + 0.3, 0.45, top - 0.26), 0.02, 8));
    box(B.black, F.at(s - 0.1, 0, top - 0.14), 0.6, 0.03, 0.5);
  }

  // ---- きぼう（船内実験室。ハーモニーの左舷。軸は −Z）----
  const FK = frame(V(hx, Y0, 0), V(0, 0, -1));
  {
    const s0 = -(L.kibo[1] - END), s1 = -(L.kibo[0] + END), r0 = s0 + 0.5, r1 = r0 + 6 * BAY;
    bulkhead(FK, s0, 'open', 1);
    aisle(FK, s0, r0, {});
    // ラックは、床と前後の面に 6 台ずつ、天井に 5 台。天井の残りの所は、船内保管室への口（ここでは閉じたハッチ）
    const e0 = r0 + 5 * BAY, e1 = L.elmS + 0.8;
    aisle(FK, r0, e0, { racks: { deck: [4, 1, 0, 5, 1], plus: [3, 0, 3, 3, 1], overhead: [2, 1, 2, 0, 1], minus: [1, 3, 3, 0, 3] } });
    aisle(FK, e0, r1, { racks: { deck: [4], plus: [0], minus: [3] }, faces: { overhead: null } });
    aisle(FK, r1, e1, { faces: { overhead: null } });
    facePanel(FK, e0, e1, 'overhead', 'closed');
    aisle(FK, e1, s1, {});
    // 端の壁: まん中にエアロックの丸い扉、その両わきに丸い窓が 2 つ
    const o = FK.at(s1, 0, 0), ar = 0.42, wr = 0.2, circ = (cx, cy, r) => Array.from({ length: 24 }, (_, i) => [cx + r * Math.cos(-i / 24 * 2 * Math.PI), cy + r * Math.sin(-i / 24 * 2 * Math.PI)]);
    const shape = new THREE.Shape(OCT.map(p => new THREE.Vector2(p[0], p[1])));
    for (const cx of [-0.68, 0.68]) shape.holes.push(new THREE.Path(circ(cx, 0.45, wr).map(p => new THREE.Vector2(p[0], p[1]))));
    const g = new THREE.ShapeGeometry(shape), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.9, uv.getY(i) * 0.9);
    // （面の向きの 3 本は右手系に。左手系にすると、面の表裏と法線が食い違って、壁が暗くなる）
    B.fabric.add(g, new THREE.Matrix4().makeBasis(FK.v.clone().negate(), FK.w, FK.u).setPosition(o));
    for (const cx of [-0.68, 0.68]) {
      const c0 = FK.at(s1, cx, 0.45);
      const ring = d => circ(0, 0, wr).map(q => c0.clone().addScaledVector(FK.v, q[0]).addScaledVector(FK.w, q[1]).addScaledVector(FK.u, d));
      loft(B.dark, ring(0), ring(0.4));
      plate(B.frame, c0.clone().addScaledVector(FK.u, -0.008), FK.v, FK.w, circ(0, 0, wr + 0.05).reverse(), circ(0, 0, wr).reverse());
    }
    // エアロックの内側の扉（丸い、金属の扉）
    B.metal.add(new THREE.CylinderGeometry(ar, ar, 0.06, 32), new THREE.Matrix4().compose(FK.at(s1 - 0.04, 0, -0.25), new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), FK.u), V(1, 1, 1)));
    B.frame.add(new THREE.TorusGeometry(ar + 0.03, 0.035, 8, 32), new THREE.Matrix4().compose(FK.at(s1 - 0.05, 0, -0.25), new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), FK.u), V(1, 1, 1)));
    B.black.add(...strut(FK.at(s1 - 0.09, -0.2, -0.25), FK.at(s1 - 0.09, 0.2, -0.25), 0.018, 8));
    laptop(FK, r0 + 2.5 * BAY, 2, 0.2); laptop(FK, r0 + 4.5 * BAY, 6, 0.1);
    bag(FK, r0 + 5.6 * BAY, 0, [0.6, 0.5, 0.3], -0.2); bag(FK, s0 + 0.25, 4, [0.4, 0.5, 0.25]);
  }

  // ---- コロンバス（欧州実験棟。ハーモニーの右舷。軸は +Z）----
  const FC = frame(V(hx, Y0, 0), V(0, 0, 1));
  {
    const s0 = L.columbus[0] + END, s1 = L.columbus[1] - END - 0.25, r0 = s0 + 0.4, r1 = r0 + 4 * BAY;
    bulkhead(FC, s0, 'open', 1);
    aisle(FC, s0, r0, {});
    aisle(FC, r0, r1, { racks: { deck: [4, 1, 1, 4], plus: [3, 3, 0, 3], overhead: [2, 0, 2, 1], minus: [3, 1, 3, 3] } });
    aisle(FC, r1, s1, {});
    bulkhead(FC, s1, null);
    laptop(FC, r0 + 1.5 * BAY, 2, 0.15);
    for (const [a, b] of [[-0.45, 0.4], [0.4, 0.35], [-0.3, -0.45], [0.45, -0.4]]) box(B.bag, FC.at(s1 - 0.16, a, b), 0.3, 0.45, 0.5, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(FC.u, FC.w, FC.v)));
  }

  // ---- 道筋（目が動ける線分。分かれ道で切ってある）----
  const U = V(ux, Y0, 0), Hn = V(hx, Y0, 0), N = V(ux, Y0, L.node3Z);
  rail(V(L.unity[0] + END + 0.45, Y0, 0), U);
  rail(U, Hn);
  rail(Hn, V(L.harmony[1] - END - 0.45, Y0, 0));
  rail(U, N);
  rail(N, V(ux, Y0, L.node3[0] + END + 0.4));
  rail(N, L.cupolaEye.clone());
  rail(Hn, V(hx, Y0, L.kibo[0] + END + 0.6));
  rail(Hn, V(hx, Y0, L.columbus[1] - END - 0.8));

  // ---- 材質ごとにまとめる ----
  for (const k of Object.keys(B)) {
    if (!B[k].p.length) continue;
    const mesh = B[k].mesh(M[k]);
    if (k === 'glass') mesh.renderOrder = 2;
    group.add(mesh);
  }

  // ---- 灯り: 全体をならして照らす光（船内は、白い壁どうしの照り返しで、影の薄い明るさになる）と、区画ごとの灯り ----
  const hemi = new THREE.HemisphereLight(0xfff6ea, 0xa4abb8, 1.12);
  hemi.position.set(0, 1, 0);
  group.add(hemi, new THREE.AmbientLight(0xffffff, 0.22));
  const spots = [
    [V(ux, Y0 + 0.5, 0), 5], [V((L.destiny[0] + L.destiny[1]) / 2 - 2, Y0 + 0.5, 0), 5], [V((L.destiny[0] + L.destiny[1]) / 2 + 2, Y0 + 0.5, 0), 5],
    [V(hx - 1.5, Y0 + 0.5, 0), 5], [V(ux, Y0 + 0.5, -5.2), 5], [V(hx, Y0 + 0.5, -5.5), 5], [V(hx, Y0 + 0.5, -10.5), 5], [V(hx, Y0 + 0.5, 5.6), 5],
  ];
  for (const [p, i] of spots) {
    const light = new THREE.PointLight(0xfff1dc, i * 0.36, 7, 1.6);
    light.position.copy(p);
    group.add(light);
  }

  const az = { fwd: 0, port: -Math.PI / 2, stbd: Math.PI / 2, aft: Math.PI };
  const level = Math.PI / 2 - 0.06;
  const places = [
    { id: 'cupola', name: 'キューポラ', eye: L.cupolaEye.clone(), az: 0, tilt: 0.92 },
    { id: 'node3', name: 'トランクウィリティ', eye: V(ux, Y0, -4.2), az: az.port, tilt: level },
    { id: 'node1', name: 'ユニティ', eye: V(ux - 1.0, Y0, 0), az: az.fwd, tilt: level },
    { id: 'lab', name: 'デスティニー', eye: V(L.destiny[0] + 1.6, Y0, 0), az: az.fwd, tilt: level },
    { id: 'node2', name: 'ハーモニー', eye: V(L.harmony[0] + 1.2, Y0, 0), az: az.fwd, tilt: level },
    { id: 'jem', name: 'きぼう', eye: V(hx, Y0, L.kibo[1] - 1.6), az: az.port, tilt: level },
    { id: 'columbus', name: 'コロンバス', eye: V(hx, Y0, L.columbus[0] + 1.4), az: az.stbd, tilt: level },
  ];

  return {
    group, rails, places,
    /** 窓のある場所の一覧（確認用）: デスティニーの床の窓の位置 */
    labWindow: V(labWindowX, Y0, 0),
    update() {},
  };
}
function roundedCircle(r, n = 28) {
  return Array.from({ length: n }, (_, i) => [r * Math.cos(i / n * 2 * Math.PI), r * Math.sin(i / n * 2 * Math.PI)]);
}
