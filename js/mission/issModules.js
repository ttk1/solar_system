// ISS の船内: 米国側の結合部と実験棟の中（トランクウィリティ・ユニティ・デスティニー・ハーモニー・きぼう（船内実験室・
// 船内保管室）・コロンバス・補給モジュール「レオナルド」・エアロック「クエスト」）。船内は、いまの構成（2015-05 にレオナルドを
// 移した後）で作る。
//
// Three.js の形状から手で組んである（外部のモデル・画像は使わない。模様は canvas に描く）。形は外観のモデル
// （js/mission/issModel.js）の寸法に合わせてあり、同じ座標（+X = 進行方向、+Y = 天頂、+Z = 右舷、原点は中央のトラス）で作る。
// キューポラの中は js/mission/issInterior.js（太陽の光が入るので、近景のシーンに置く）。ここで作るものは、船内のシーン
// （js/render/engine.js の innerScene）に置き、船内の照明と、キューポラの口から回り込む光で照らす。
//
// どのモジュールも、ラックの正面が四方を囲む四角い通路で、四隅に「スタンドオフ」（配管と照明が通る斜めの面）がある。
// 結合部（ノード）は、その一部が、四方へ口の開いた区画になっている。口の向こうは、隣のモジュールへ続くか、閉じたハッチ。
// 実物の雑然さ（ラックの前のケーブルの輪・貼り紙・留めた袋・ノートパソコン）は、NASA の写真（iss042e136109・iss042e136094）に
// 寄せて、決まった乱数で置く。デスティニーには、ロボットアームの操作卓と自転車こぎの運動器具（CEVIS）がある。乗組員は描かない。
// 資料に基づく所と、推定・簡略化した所の線引きは docs/iss.md。

import * as THREE from '../../vendor/three/three.module.js';
import { rng, canvasTexture, mottle, Builder, strut } from './kit.js';
import { ISS_LAYOUT as L } from './issModel.js';
import { cabinLight } from './issCabinLight.js';
import { bagTexture, cabinReflection, clothNormal, keyboardTexture, seam, softBox, stowBag, surfaceGrain, threads } from './issCabinSurface.js';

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
 * at(s, a, b) は、軸に沿って s、横へ a、上へ b の点。軸が天頂を向くモジュール（きぼうの船内保管室）では、
 * 「上」（天井の面の向き）を w で渡す（u と直交すること）
 */
function frame(o, u, w = V(0, 1, 0)) {
  const v = new THREE.Vector3().crossVectors(u, w);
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
function rackAtlas(layout) {
  const W = 256, H = 512, scale = 1.75;
  return canvasTexture(W * RACK_KINDS * scale, H * scale, ctx => {
    ctx.scale(scale, scale);
    for (let k = 0; k < RACK_KINDS; k++) {
      const { panels, handles } = layout[k], detail = rng(1263 + k);
      const r = rng(900 + k * 17), x0 = k * W;
      ctx.save();
      ctx.translate(x0, 0);
      ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
      // 地の色（白に近い灰色〜生成り）と、かすかなむら
      const base = [[210, 209, 202], [200, 202, 203], [212, 208, 196], [196, 198, 201], [208, 208, 203], [204, 202, 193], [206, 204, 196]][k];
      ctx.fillStyle = `rgb(${base})`; ctx.fillRect(0, 0, W, H);
      mottle(ctx, W, H, r, 50, q => [base[0] - 26 + q() * 30, base[1] - 26 + q() * 30, base[2] - 26 + q() * 30], 0.2, 20, 90);
      const line = (a, b, c, d, style = 'rgba(40,42,48,0.55)', w = 1.5) => { ctx.strokeStyle = style; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(c, d); ctx.stroke(); };
      // 模様と実際の段差を同じ座標で作る。機器は奥、引き出しは手前、縁は細く面を取る。
      const panel = (x, y, w, h, fill = null) => {
        panels.push([x, y, w, h, fill ? -0.023 : 0]);
        const g = ctx.createLinearGradient(x, y, x + 0.13 * w, y + h);
        g.addColorStop(0, fill ? '#5c6168' : '#ffffff48');
        g.addColorStop(0.28, fill || '#fafafa10'); g.addColorStop(1, fill ? '#272c35' : '#615f571d');
        ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = '#343438bc'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
        ctx.strokeStyle = '#ffffff9c'; ctx.lineWidth = 1; ctx.strokeRect(x + 1.6, y + 1.6, w - 3.2, h - 3.2);
        line(x + 1, y + h - 2, x + w - 1, y + h - 2, '#282a3044', 1);
        // 小さいラベルと切り欠き、通気のスリット。配列を段ごとに変える。
        if (w > 90 && h > 50) {
          const a = x + w - 34, b = y + 8;
          ctx.fillStyle = '#fafaf1bb'; ctx.fillRect(a, b, 26, 10);
          for (let i = 0; i < 12; i++) {
            ctx.fillStyle = detail() < 0.3 ? '#3c4446' : '#777974';
            ctx.fillRect(a + 2 + i * 1.8, b + 1.5, 0.5 + detail(), 6);
          }
          if (fill || detail() < 0.42) for (let i = 0; i < 12; i++) {
            const u = x + 9 + i * 2.6;
            line(u, y + h - 13, u, y + h - 7, '#10121a99', 1.2);
          }
        }
      };
      const handle = (x, y, w) => {
        handles.push([x, y + 2, w]);
        // 手が触れる縁の短いこすれ。形の並びに使う乱数とは分ける。
        for (let i = 0; i < 16; i++) {
          const a = x + w * detail(), b = y - 3 + 13 * detail();
          line(a, b, a + 1 + 3 * detail(), b - detail(), i % 2 ? '#ffffff73' : '#615e533e', 0.6);
        }
        ctx.fillStyle = '#24293438'; ctx.fillRect(x - 3, y - 1, w + 6, 11);
        ctx.fillStyle = '#46484c'; ctx.fillRect(x - 1, y, w + 2, 6);
        ctx.fillStyle = '#15191e'; ctx.fillRect(x + 2, y + 1, w - 4, 3);
      };
      const screws = (x, y, w, h) => {
        for (const a of [x + 5, x + w - 5]) for (const b of [y + 5, y + h - 5]) {
          ctx.fillStyle = '#575a5c'; ctx.beginPath(); ctx.arc(a, b, 1.8, 0, 7); ctx.fill();
          ctx.fillStyle = '#c7c9c9'; ctx.beginPath(); ctx.arc(a, b - 0.3, 1.25, 0, 7); ctx.fill();
          line(a - 0.9, b + 0.45, a + 0.9, b - 0.45, '#343739', 0.7);
        }
      };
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
        threads(ctx, W, H);
        panels.push([m, 8, W - 2 * m, H - 16, 0]);
        for (let i = 1; i < 4; i++) line(m, 8 + i * (H - 16) / 4, W - m, 8 + i * (H - 16) / 4, 'rgba(90,86,74,0.5)', 1);
        line(W / 2, 8, W / 2, H - 8, 'rgba(90,86,74,0.5)', 1);
        for (let i = 0; i < 4; i++) { const y = 60 + i * 124; line(m + 6, y, W - m - 6, y + 14, 'rgba(46,78,140,0.85)', 3); line(m + 6, y + 40, W - m - 6, y + 26, 'rgba(46,78,140,0.85)', 3); }
      } else if (k === 3) {
        // 実験のラック: 上に実験装置の箱が 2 段、下に引き出し。装置の面は暗く、表示灯が点く
        for (let row = 0; row < 2; row++) for (let col = 0; col < 2; col++) {
          const x = m + col * (W - 2 * m) / 2 + 2, y = 14 + row * 150, w = (W - 2 * m) / 2 - 4, h = 144;
          const dark = (row + col) % 2 === 0;
          panel(x, y, w, h, dark ? '#2a2e36' : null); screws(x, y, w, h);
          if (dark) {
            ctx.fillStyle = '#65d198'; ctx.fillRect(x + 14, y + 16, 5, 5);
            ctx.fillStyle = '#ecbd59'; ctx.fillRect(x + 26, y + 16, 5, 5);
            ctx.fillStyle = '#1b2025'; ctx.fillRect(x + 10, y + 36, w - 20, 58);
            ctx.fillStyle = '#37424b'; ctx.fillRect(x + 14, y + 40, w - 28, 50);
            for (let j = 0; j < 7; j++) line(x + 18, y + 45 + j * 6, x + 20 + detail() * 55, y + 45 + j * 6, '#9eadbc', 0.85);
            for (let j = 0; j < 5; j++) {
              const u = x + 16 + j * 17;
              ctx.fillStyle = '#929697'; ctx.beginPath(); ctx.arc(u, y + 110, 5, 0, 7); ctx.fill();
              ctx.fillStyle = '#16191f'; ctx.beginPath(); ctx.arc(u, y + 110, 3.5, 0, 7); ctx.fill();
            }
          } else handle(x + w / 2 - 20, y + h - 18, 40);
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
          panels.push([m + 4, y, W - 2 * m - 8, h, 0]);
          ctx.save(); ctx.translate(m + 14, y + 10);
          threads(ctx, W - 2 * m - 28, h - 20, true);
          ctx.strokeStyle = '#c5a888'; ctx.lineWidth = 0.7; ctx.setLineDash([2, 2]);
          ctx.strokeRect(3, 3, W - 2 * m - 34, h - 26);
          ctx.restore();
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
          panels.push([x, y, w, h, 0]);
          ctx.save(); ctx.translate(x, y); threads(ctx, w, h); ctx.restore();
          line(x + 8, y + h * 0.3, x + w - 8, y + h * 0.3, 'rgba(100,98,90,0.6)', 1);
          ctx.fillStyle = 'rgba(46,78,140,0.8)'; ctx.fillRect(x + w / 2 - 4, y, 8, h);
        }
      }
      // 貼ってある札（写真では、ラックの場所の名前・中身の札・バーコード・注意の縞が、あちこちに貼ってある。文字は入れず、線で表す）
      for (let i = 0, n = k === 6 ? 0 : 3 + (r() * 3 | 0); i < n; i++) {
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
        const trim = ctx.createLinearGradient(x, 0, x + m, 0);
        for (const [t, color] of [[0, '#5a6066'], [0.13, '#dfe1e2'], [0.3, '#a2a7a9'], [0.7, '#b3b7ba'], [0.88, '#e2e4e1'], [1, '#585b63']]) trim.addColorStop(t, color);
        ctx.fillStyle = trim; ctx.fillRect(x, 0, m, H);
        for (let y = 8; y < H; y += 16) {
          ctx.fillStyle = '#e2e2e2'; ctx.fillRect(x + m / 2 - 2, y, 4, 7);
          ctx.fillStyle = '#363b41'; ctx.fillRect(x + m / 2 - 2, y, 4, 5.5);
        }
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
/** 白い布の覆い（端の壁・結合部の壁）: 織り目、縫い目、留め具 */
function fabricTexture() {
  return canvasTexture(512, 512, (ctx, w, h) => {
    const r = rng(77);
    ctx.fillStyle = '#d9d8d0'; ctx.fillRect(0, 0, w, h);
    threads(ctx, w, h);
    // 留め具と縫い目の外側だけ、隣の覆いとの目地を暗くする。
    ctx.strokeStyle = '#898c8a'; ctx.lineWidth = 3; ctx.strokeRect(0, 0, w, h);
    seam(ctx, 10, 10, w - 20, h - 20, 23);
    for (const x of [29, w - 57]) for (const y of [32, h - 56]) {
      ctx.fillStyle = '#888980'; ctx.fillRect(x, y, 27, 18);
      ctx.fillStyle = '#eeeee7'; ctx.fillRect(x + 2, y + 1, 23, 14);
      ctx.strokeStyle = '#928e83'; ctx.beginPath(); ctx.moveTo(x + 3, y + 2); ctx.lineTo(x + 24, y + 14); ctx.stroke();
    }
    for (const [x, y] of [[82, 51], [340, 399]]) {
      ctx.fillStyle = '#9d9d9277'; ctx.fillRect(x + 1, y + 3, 85, 40);
      ctx.fillStyle = '#fffef3'; ctx.fillRect(x, y, 85, 40);
      ctx.fillStyle = '#55575b';
      for (let i = 0; i < 4; i++) ctx.fillRect(x + 6, y + 6 + 7 * i, 29 + r() * 42, 2);
    }
  });
}
/**
 * ハッチの扉: 角の丸い四角の、灰色の金属の板。写真（KSC-2009-6844。トランクウィリティの結合口のハッチ）に寄せた:
 * 板は放射状の補強の筋で区切られ、まん中に歯車のような輪に囲まれた丸い窓、そこから四方八方へ留め金の腕が伸び、
 * 縁の近くの留め金の箱へつながる。上下に金色の取っ手、片側に回すハンドル。文字の札は線で表す
 */
function hatchTexture() {
  return canvasTexture(768, 768, ctx => {
    const w = 256, h = 256;
    ctx.scale(3, 3);
    const r = rng(5), cx = w / 2, cy = h / 2;
    const g = ctx.createRadialGradient(112, 104, 14, cx, cy, 150);
    g.addColorStop(0, '#84888d'); g.addColorStop(0.36, '#d0d1ce'); g.addColorStop(0.74, '#b5babd'); g.addColorStop(1, '#787c83');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 80, q => [126 + q() * 72, 128 + q() * 74, 131 + q() * 70], 0.28, 5, 39);
    // 放射状の補強の筋（中心から縁へ）。陰の帯の上に、光を受ける側の細い明るい縁。どちらも淡く
    // （濃い線を重ねていた時は、寄ると細かい縞が並んで騒がしかった。凹凸の絵にもこの絵を使うので、強さが倍に効く）
    for (let i = 0; i < 24; i++) {
      const a = i / 24 * 2 * Math.PI;
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(a);
      const length = 114 / Math.max(Math.abs(Math.sin(a)), Math.abs(Math.cos(a))) - 40;
      ctx.fillStyle = '#3639471c'; ctx.fillRect(38, -2.4, length, 4.8);
      ctx.fillStyle = '#f2f2ea48'; ctx.fillRect(38, -1.4, length, 1.2);
      ctx.fillStyle = '#565960'; ctx.beginPath(); ctx.arc(length + 34, 5, 1.4, 0, 7); ctx.fill();
      ctx.restore();
    }
    ctx.strokeStyle = 'rgba(50,52,58,0.6)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.roundRect(10, 10, w - 20, h - 20, 40); ctx.stroke();
    // 留め金の腕と、縁の留め金の箱（8 つ）
    for (let i = 0; i < 8; i++) {
      const a = (i + 0.5) / 8 * 2 * Math.PI, ex = cx + 98 * Math.cos(a), ey = cy + 98 * Math.sin(a);
      ctx.strokeStyle = 'rgba(96,100,108,0.95)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(cx + 34 * Math.cos(a), cy + 34 * Math.sin(a)); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.save(); ctx.translate(ex, ey); ctx.rotate(a);
      ctx.fillStyle = '#8d9198'; ctx.fillRect(-6, -10, 22, 20);
      ctx.strokeStyle = 'rgba(40,42,48,0.8)'; ctx.lineWidth = 1.5; ctx.strokeRect(-6, -10, 22, 20);
      ctx.restore();
    }
    // まん中の輪（暗い灰色、穴の並んだ歯車の形）と、丸い窓
    ctx.fillStyle = '#5d6168'; ctx.beginPath(); ctx.arc(cx, cy, 36, 0, 7); ctx.fill();
    ctx.fillStyle = '#9ea2a8';
    for (let i = 0; i < 14; i++) { const a = i / 14 * 2 * Math.PI; ctx.beginPath(); ctx.arc(cx + 29 * Math.cos(a), cy + 29 * Math.sin(a), 3.2, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#dcdcd6'; ctx.beginPath(); ctx.arc(cx, cy, 22, 0, 7); ctx.fill();
    ctx.fillStyle = '#121519'; ctx.beginPath(); ctx.arc(cx, cy, 15, 0, 7); ctx.fill();
    // 上下の金色の取っ手と、片側の回すハンドル（黄色）
    ctx.fillStyle = '#b89a48';
    for (const y of [42, h - 50]) { ctx.fillRect(cx - 32, y, 64, 8); ctx.fillRect(cx - 34, y - 2, 6, 12); ctx.fillRect(cx + 28, y - 2, 6, 12); }
    ctx.strokeStyle = '#c9a832'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(46, cy - 22); ctx.lineTo(80, cy - 22); ctx.lineTo(92, cy - 10); ctx.stroke();
    // 手順の札（白い地に、文字の代わりの線）
    for (const [x, y] of [[44, 26], [w - 92, h - 70]]) {
      ctx.fillStyle = 'rgba(240,240,236,0.95)'; ctx.fillRect(x, y, 48, 26);
      ctx.fillStyle = 'rgba(40,40,44,0.7)'; for (let l = 0; l < 4; l++) ctx.fillRect(x + 4, y + 4 + l * 5, 36 * (0.5 + r() * 0.5), 1.5);
    }
  }, { repeat: false });
}
/** スタンドオフの奥。配管に沿った溝と継ぎ目、留め金の列。 */
function channelTexture() {
  return canvasTexture(384, 192, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    for (const [t, color] of [[0, '#343942'], [0.2, '#8a8e91'], [0.33, '#c8c8c2'], [0.7, '#aeafae'], [0.92, '#696e75'], [1, '#34383e']]) g.addColorStop(t, color);
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (const y of [12, 39, 148, 175]) {
      c.fillStyle = '#383f46'; c.fillRect(0, y, w, 5);
      c.fillStyle = '#c2c3c0'; c.fillRect(0, y + 5, w, 2);
    }
    c.fillStyle = '#575959'; c.fillRect(0, 41, 3, 107);
    for (const x of [12, 372]) for (const y of [58, 129]) {
      c.fillStyle = '#5b5f64'; c.beginPath(); c.arc(x, y, 4, 0, 7); c.fill();
      c.fillStyle = '#d0d0c9'; c.beginPath(); c.arc(x, y - 1, 2.5, 0, 7); c.fill();
    }
  });
}
/** スタンドオフの小箱の塗装と合わせ目。各面の実寸で中央を切り出す（1 画素 1 mm）。 */
function caseTexture() {
  return canvasTexture(280, 100, (c, w, h) => {
    c.fillStyle = '#d6d7d3'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#767a7e'; c.fillRect(0, 31, w, 2);
    c.fillStyle = '#f5f5f0'; c.fillRect(0, 33, w, 1);
    for (const x of [86, 194]) {
      c.fillStyle = '#74797c'; c.beginPath(); c.arc(x, 59, 3.5, 0, 7); c.fill();
      c.fillStyle = '#bfc3c5'; c.beginPath(); c.arc(x, 58.5, 2.5, 0, 7); c.fill();
    }
  }, { repeat: false });
}
/** 拡散板の内側に並ぶ細長い光。縁はケースの陰。 */
function lampTexture() {
  return canvasTexture(320, 64, (c, w, h) => {
    c.fillStyle = '#999b9e'; c.fillRect(0, 0, w, h);
    for (const y of [2, 33]) {
      const g = c.createLinearGradient(0, y, 0, y + 29);
      g.addColorStop(0, '#bdbebe'); g.addColorStop(0.5, '#ffffff'); g.addColorStop(1, '#cacccc');
      c.fillStyle = g; c.fillRect(4, y, w - 8, 29);
    }
    c.fillStyle = '#68696842';
    for (let x = 8; x < w; x += 8) c.fillRect(x, 0, 1, h);
    for (const x of [0, w - 9]) { c.fillStyle = '#5656588c'; c.fillRect(x, 0, 9, h); }
  }, { repeat: false });
}
/** 口から入る光は両端が明るく、まん中の結合の輪で遮られる。 */
function passageTexture() {
  return canvasTexture(512, 512, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    for (const [t, color] of [[0, '#757578'], [0.06, '#d7d5cf'], [0.22, '#b2b1aa'], [0.39, '#89898b'], [0.46, '#4b4e55'], [0.54, '#4b4e55'], [0.61, '#89898b'], [0.78, '#b2b1aa'], [0.94, '#d7d5cf'], [1, '#757578']]) g.addColorStop(t, color);
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    for (const y of [27, 296]) {
      seam(c, 10, y, w - 20, 189, 14);
      for (let x = 32; x < w; x += 74) {
        c.fillStyle = '#45474a'; c.fillRect(x, y + 20, 13, 7);
        c.fillStyle = '#dfddd5'; c.fillRect(x, y + 21, 12, 4);
      }
    }
  });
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
let screens, buttons;
export function screenAtlas() {
  const W = 128, H = 96;
  return screens ??= canvasTexture(W * SCREEN_KINDS, H, ctx => {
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
  return buttons ??= canvasTexture(256, 128, (ctx, w, h) => {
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
/** 4 点の板。表を向けたい方向があれば、模様の向きは保ったまま巻きと法線をそろえる。 */
function quad(b, p0, p1, p2, p3, uv = [0, 0, 1, 0, 1, 1, 0, 1], toward = null) {
  // ラックの側面だけでも数千枚ある。板ごとに一時ジオメトリを作らず Builder に直接まとめる。
  const i = b.p.length / 3;
  const n = p1.clone().sub(p0).cross(p3.clone().sub(p0));
  const len = n.length();
  if (!len) return;
  n.divideScalar(len);
  const flip = toward && n.dot(toward) < 0;
  if (flip) n.negate();
  for (const p of [p0, p1, p2, p3]) {
    b.p.push(p.x, p.y, p.z);
    b.n.push(n.x, n.y, n.z);
  }
  b.u.push(...uv);
  if (flip) b.i.push(i, i + 2, i + 1, i, i + 3, i + 2);
  else b.i.push(i, i + 1, i + 2, i, i + 2, i + 3);
}
/** 角の丸い四角の輪郭（中心が原点、半分の幅 h、角の丸み r）の点の並び */
function roundedSquare(h, r, n = 9) {
  const out = [];
  for (let c = 0; c < 4; c++) {
    const cx = [1, -1, -1, 1][c] * (h - r), cy = [1, 1, -1, -1][c] * (h - r);
    for (let i = 0; i <= n; i++) { const a = c * Math.PI / 2 + i / n * Math.PI / 2; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  }
  return out;
}
const HATCH_PTS = roundedSquare(HATCH, HATCH_R);
/** 平面の上の形（2 次元の点の並び。穴つき）を、origin・ex・ey の面へ置く */
function plate(b, origin, ex, ey, outline, hole = null, uvScale = 1, uvOffset = 0) {
  const shape = new THREE.Shape(outline.map(p => new THREE.Vector2(p[0], p[1])));
  if (hole) shape.holes.push(new THREE.Path(hole.map(p => new THREE.Vector2(p[0], p[1]))));
  const g = new THREE.ShapeGeometry(shape);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uvScale + uvOffset, uv.getY(i) * uvScale + uvOffset);
  const ez = new THREE.Vector3().crossVectors(ex, ey);
  b.add(g, new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(origin));
}
/** 2 つの輪郭（同じ点の数）の間を、帯でつなぐ（筒の壁） */
function loft(b, ringA, ringB, center = null) {
  const n = ringA.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const toward = center && center.clone().sub(ringA[i]);
    quad(b, ringA[i], ringA[j], ringB[j], ringB[i], [i / n * 4, 0, (i + 1) / n * 4, 0, (i + 1) / n * 4, 1, i / n * 4, 1], toward);
  }
}
const box = (b, p, sx, sy, sz, q = null) => {
  const m = new THREE.Matrix4().compose(p, q ?? new THREE.Quaternion(), V(1, 1, 1));
  b.add(new THREE.BoxGeometry(sx, sy, sz), m);
};
/**
 * 点の並びに沿った細い管（ケーブル・配管・束）。節ごとの輪を前後で共有する 1 本の筒で、端のふたは付けない
 * （細い棒を節ごとに別々に置くと、ふたと継ぎ目のぶん三角形が 2〜3 倍になる）。radial は周の角数。
 * 輪の向きは、前の節の向きを次の節の軸に垂直へ写して受け渡す（ねじれない）。法線は管の外向き。
 */
export function tube(b, pts, r, radial = 4) {
  const n = pts.length, pos = [], nor = [], idx = [];
  let N = null;
  const t = new THREE.Vector3(), Bn = new THREE.Vector3(), d = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    t.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    if (!N || Math.abs(N.dot(t)) > 0.99) N = Math.abs(t.y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0);
    N.addScaledVector(t, -N.dot(t)).normalize();
    Bn.crossVectors(t, N);
    for (let j = 0; j < radial; j++) {
      const a = j / radial * 2 * Math.PI;
      d.copy(N).multiplyScalar(Math.cos(a)).addScaledVector(Bn, Math.sin(a));
      pos.push(pts[i].x + d.x * r, pts[i].y + d.y * r, pts[i].z + d.z * r);
      nor.push(d.x, d.y, d.z);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) {
    const a = i * radial + j, c = i * radial + (j + 1) % radial;
    idx.push(a, c, a + radial, c, c + radial, a + radial);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  b.add(g);
}
/** たるんだケーブルの点の並び: p0 から p1 へ、bulge（ベクトル）の向きにふくらんだ弧を n 区切りで */
export function sagPoints(p0, p1, bulge, n = 6) {
  return Array.from({ length: n + 1 }, (_, i) => p0.clone().lerp(p1, i / n).addScaledVector(bulge, Math.sin(Math.PI * i / n)));
}

// ---------------------------------------------------------------------------
// 組み立て
// ---------------------------------------------------------------------------
/**
 * 船内を作る。
 * @returns {{
 *   group: THREE.Group,
 *   rails: {a: THREE.Vector3, b: THREE.Vector3}[],
 *   places: {id: string, name: string, eye: THREE.Vector3, az: number, tilt: number}[],
 *   setCabinLight(level: number): void,
 *   update(dt: number, time: number, o?: {earthLight?: number}): void,
 * }}
 *   group は、外観のモデルと同じ座標（同じ位置・向きに置く）。
 *   rails は、目が動ける道筋（モジュールの軸と、ハッチをくぐる線）。端の点を共有する線分どうしがつながっている。
 *   places は、移動先の一覧（目の位置と、着いた時の向き。az は進行方向から右舷の側へ、tilt は真下からの傾き [rad]）。
 */
export function createStationInterior() {
  const group = new THREE.Group();
  const std = o => new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide, ...o });
  const light = cabinLight(Y0, L.cupolaEye, L);
  const { night } = light;
  const layout = Array.from({ length: RACK_KINDS }, () => ({ panels: [], handles: [] }));
  const rack = rackAtlas(layout), fabric = fabricTexture(), hatch = hatchTexture(), bagMap = bagTexture();
  const weave = surfaceGrain(true), grain = surfaceGrain(false), reflection = cabinReflection();
  const alloy = { ...reflection, roughnessMap: grain, roughness: 0.43, metalness: 0.63 };
  const normal = clothNormal(), rackNormal = normal.clone(), bagNormal = normal.clone();
  // ラックは横に 7 種、荷袋はふたと側面が並ぶ。法線の元画像は共有する。
  rackNormal.repeat.set(RACK_KINDS, 2);
  bagNormal.repeat.set(2, 1);
  const cloth = { map: fabric, roughness: 1, normalMap: normal };
  const M = {
    rack: std({ map: rack, roughness: 0.77, bumpMap: rack, bumpScale: 0.45, roughnessMap: grain }),
    rackCloth: std({ map: rack, roughness: 1, normalMap: rackNormal }),
    fabric: std(cloth),
    cover: std(cloth),
    casing: std({ map: caseTexture(), roughness: 0.72 }),
    standoff: std({ map: channelTexture(), roughness: 0.76, roughnessMap: grain }),
    frame: std({ ...alloy, color: 0xc6c9ca, metalness: 0.46 }),
    dark: std({ color: 0x363a40, roughness: 0.6 }),
    hatch: std({ map: hatch, roughness: 0.62, metalness: 0.22, bumpMap: hatch, bumpScale: 0.68, roughnessMap: grain }),
    tunnel: std({ map: passageTexture(), roughness: 1, normalMap: normal }),
    rail: std({ ...alloy, color: 0x367dc1, metalness: 0.35, roughness: 0.39 }),
    lamp: std({ map: lampTexture(), roughness: 0.86 }),
    screen: new THREE.MeshStandardMaterial({ color: 0x06080c, emissive: 0x6f9fd8, emissiveIntensity: 0.5, roughness: 0.3 }),
    display: new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: screenAtlas(), emissiveIntensity: 0.75, roughness: 0.25, side: THREE.DoubleSide }),
    buttons: std({ map: buttonPanelTexture(), roughness: 0.6 }),
    paper: std({ map: paperAtlas(), roughness: 0.9 }),
    black: std({ color: 0x292d32, roughness: 0.56, roughnessMap: grain }),
    bag: std({ map: bagMap, roughness: 1, normalMap: bagNormal }),
    keyboard: std({ map: keyboardTexture(), roughness: 0.65 }),
    webbing: std({ color: 0x3e71a4, roughness: 0.88, bumpMap: weave, bumpScale: 0.48 }),
    brass: std({ ...alloy, color: 0xc49f55 }),
    cable: std({ color: 0xe2e1da, roughness: 0.7 }),
    hose: std({ color: 0x7c877a, roughness: 0.85 }),            // 編んだ覆いのホース（写真の灰緑色）
    seal: std({ color: 0x8a3a2c, roughness: 0.6 }),
    metal: std({ ...alloy, color: 0xb1b5b9 }),
    gray: std({ color: 0x81858a, roughness: 0.61, metalness: 0.22, roughnessMap: grain }),
    red: std({ color: 0x9c2f2a, roughness: 0.6 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x8fb4d8, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.06, depthWrite: false }),
    // クエスト: 機器室の奥の黄色い隔壁（写真 s104e5078・iss058e015358 の、黄緑がかった黄色の下地の塗装）、
    // クルーロックの灰白の壁、天井を通る橙の送風ダクト、宇宙服（白い布の外被・金色の日よけ・頭を覆うベージュの布）
    yellow: std({ color: 0xc9c447, roughness: 0.55, metalness: 0.1, roughnessMap: grain }),
    lock: std({ color: 0xbfc2c0, roughness: 0.66, metalness: 0.12, roughnessMap: grain }),
    duct: std({ color: 0xb8492a, roughness: 0.8, bumpMap: weave, bumpScale: 0.5 }),
    suit: std({ color: 0xe9e8e2, roughness: 0.95, normalMap: normal }),
    visor: std({ ...alloy, color: 0xd8ad55, metalness: 0.9, roughness: 0.12 }),
    hood: std({ color: 0xb39c78, roughness: 1, normalMap: normal }),
    olive: std({ color: 0x434a3b, roughness: 1, normalMap: bagNormal }),   // 深緑の布の袋（クエストの機器室の写真）
  };
  M.lamp.defines.ISS_LAMP = 1;
  // デスティニーの画面は同じ絵を共有し、暗い時の輝度だけを別に調整する。
  M.labDisplay = M.display.clone();
  const B = Object.fromEntries(Object.keys(M).map(k => [k, new Builder()]));
  const rails = [];
  const stowed = [], looseBags = [];
  const rand = rng(2026);
  const bagShape = rng(311);        // 荷袋の形の偏り
  const rand2 = rng(7019);         // スタンドオフの中の機器と、後から足した小物（rand の並びを変えないよう、別の種）

  // ---- 部品 ----
  /**
   * 通路の壁（八角形の筒）を s0〜s1 に張る。faces は面ごとの中身: 'rack'（既定）・'fabric'・null（張らない。口の区画が自分で張る）。
   * bare は、雑然さと袋を置かない面の名前（開いたハッチの扉を畳んで重ねる面）
   */
  function aisle(F, s0, s1, { racks = null, faces = {}, lights = true, handrails = true, cables = true, bags = true, mess = true, bare = [], standoffs = true } = {}) {
    const len = s1 - s0, n = racks ? Math.max(1, Math.round(len / BAY)) : 1, ds = len / n;
    for (let f = 0; f < 8; f++) {
      const [a0, b0] = OCT[f], [a1, b1] = OCT[(f + 1) % 8];
      if (f % 2 === 1) {
        const start = B.standoff.p.length, height = CH * Math.SQRT2;
        const o = onFace(F, (s0 + s1) / 2, f, 0);
        const ey = F.at(0, a1, b1).sub(F.at(0, a0, b0)).normalize();
        const u = len / 0.76;
        quad(B.standoff, F.at(s0, a0, b0), F.at(s1, a0, b0), F.at(s1, a1, b1), F.at(s0, a1, b1), [0, 0, u, 0, u, 1, 0, 1], faceBasis(F, f).ez);
        light.panel(o, F.u, ey, len, height, 'corner')(B.standoff, start);
        continue;
      }
      const name = Object.keys(FACE).find(k => FACE[k] === f), kind = name in faces ? faces[name] : (racks ? 'rack' : 'fabric');
      if (kind === null) continue;
      if (kind === 'rack') {
        for (let k = 0; k < n; k++) {
          const t = racks?.[name]?.[k] ?? Math.floor(rand() * RACK_KINDS);
          if (t >= 0) rackFace(F, s0 + k * ds, s0 + (k + 1) * ds, f, t);
        }
      } else {
        const start = B.fabric.p.length;
        quad(B.fabric, F.at(s0, a0, b0), F.at(s1, a0, b0), F.at(s1, a1, b1), F.at(s0, a1, b1), [0, 0, len / 1.2, 0, len / 1.2, 1.6, 0, 1.6], faceBasis(F, f).ez);
        light.panel(onFace(F, (s0 + s1) / 2, f, 0), F.u, faceBasis(F, f).ey, len, 2 * C)(B.fabric, start);
      }
    }
    // 天井の側の 2 つのスタンドオフに、照明（細長い灯り）。床の側の 2 つに、青い手すり
    const mid = (f, k) => { const [a0, b0] = OCT[f], [a1, b1] = OCT[(f + 1) % 8]; return [(a0 + a1) / 2 * k, (b0 + b1) / 2 * k]; };
    const count = Math.max(1, Math.round(len / (2 * BAY)));
    for (let i = 0; i < count; i++) {
      const s = s0 + (i + 0.5) * len / count;
      if (lights && len > 0.9) for (const f of [3, 5]) {
        const { ex, ey, ez } = faceBasis(F, f);
        const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, ey, ez));
        const w = Math.min(0.65, len * 0.54), o = onFace(F, s, f, 0);
        const P = (x, y, z) => o.clone().addScaledVector(ex, x).addScaledVector(ey, y).addScaledVector(ez, z);
        box(B.gray, P(0, 0, 0.018), w, 0.166, 0.038, q);
        box(B.frame, P(0, 0, 0.04), w - 0.035, 0.145, 0.014, q);
        const a = w / 2 - 0.031;
        quad(B.lamp, P(-a, -0.062, 0.049), P(a, -0.062, 0.049), P(a, 0.062, 0.049), P(-a, 0.062, 0.049));
        light.lamps.push(P(0, 0, 0.135));
        light.shadow(o, ez, w, 0.163, 0.05, 0.55);
      }
      if (handrails && len > 0.9) for (const f of [1, 7]) {
        const [a, b] = mid(f, 0.955), [a2, b2] = mid(f, 1.0), h = Math.min(0.28, len * 0.25);
        handrail(F.at(s - h, a2, b2), F.at(s - h, a, b), F.at(s + h, a, b), F.at(s + h, a2, b2));
      }
    }
    // 配線の束: 天井の側のスタンドオフの縁に沿って、留め具の間でたるみながら走る
    if (cables && len > 1.2) for (const f of [4, 5]) {
      const [a, b] = OCT[f], n2 = Math.max(2, Math.round(len / 0.55)), pts = [F.at(s0, a * 0.975, b * 0.975)];
      for (let i = 1; i <= n2; i++) {
        const k = 0.975 - (i % 2 ? 0.03 + rand() * 0.02 : 0);
        pts.push(F.at(s0 + len * i / n2, a * k, b * k));
      }
      tube(B.dark, pts, 0.011, 4);
    }
    // 面の雑然さ（呼ぶ側が別のもので埋める場所 = 番号が負、と、張らない面は除く。布の壁の短い区画にも置く）
    if (mess && (racks || len >= 0.6)) clutter(F, s0, s1, racks ? n : Math.max(1, Math.round(len / BAY)), (f, k) => {
      const name = Object.keys(FACE).find(q => FACE[q] === f);
      return (name in faces && faces[name] === null) || (racks?.[name]?.[k] ?? 0) < 0 || bare.includes(name);
    });
    // 天井の側の配線の束（写真では、白いケーブルが束になって、天井の角の留め具の間にたるんでいる）
    if (cables && racks && len > 1.2) for (const f of [3, 5]) {
      const [a, b] = OCT[f], n3 = Math.max(2, Math.round(len / 0.7));
      for (let i = 0; i < n3; i++) {
        const sa = s0 + len * i / n3, sb = s0 + len * (i + 1) / n3, k0 = 0.93;
        const p0 = F.at(sa, a * k0, b * k0), p1 = F.at(sb, a * k0, b * k0);
        for (let j = 0; j < 3; j++) cable(B.cable, p0.clone().addScaledVector(F.w, -j * 0.012), p1.clone().addScaledVector(F.w, -j * 0.012), F.at(0, -a, -b).sub(F.o).normalize().multiplyScalar(0.04 + 0.03 * j + rand() * 0.04), 0.006, 4);
      }
    }
    // 端の区画（ラックの無い所）には、留めてある収納の袋
    if (bags && !racks && len >= 0.5) {
      const f = [0, 2, 4, 6][Math.floor(rand() * 4)], size = [Math.min(0.5, len * 0.8), 0.4 + rand() * 0.15, 0.2 + rand() * 0.1], shift = (rand() - 0.5) * 0.6;
      const name = Object.keys(FACE).find(q => FACE[q] === f);
      if (!bare.includes(name) && faces[name] !== null) looseBags.push([F, s0 + len / 2, f, size, shift]);
    }
    if (standoffs) standoffGear(F, s0, s1, !!racks);
  }
  /**
   * スタンドオフ（四隅の斜めの面）の中の配管と機器。写真（iss039e014696・iss030e032829・iss042e136094）では、
   * ラックの上下の角に沿って、銀色の配管と、灰緑色の編んだ覆いのホース、白や灰色の機器の箱、ケーブルの束が走り、
   * ラックの面との境に、青い帯（手すりと同じ色の、細長い取り付けの帯）が通る。1 つずつは実物と対応しない（並べ方は推定）。
   * 配管は区画の端から端までの 1 本の管、箱は区画ごとに決まった乱数（rand2。雑然さの並びを変えないよう、別の種）で置く
   */
  function standoffGear(F, s0, s1, rackBay) {
    const len = s1 - s0;
    if (len < 0.3) return;
    for (const f of [1, 3, 5, 7]) {
      const { ey, ez } = faceBasis(F, f);
      // 面の縁寄りに、配管 2 本（銀色の管と、灰緑色のホース）。灯り・手すりのある真ん中は空ける
      tube(B.metal, [onFace(F, s0, f, -0.93, 0.022), onFace(F, s1, f, -0.93, 0.022)], 0.013, 4);
      tube(B.hose, [onFace(F, s0, f, 0.915, 0.03), onFace(F, s1, f, 0.915, 0.03)], 0.017, 5);
      // 機器の箱（区画の 0.7 m ごとに、半分くらい）。灯りの両わきに、面に沿わせて置く
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, new THREE.Vector3().crossVectors(ez, F.u), ez));
      for (let i = 0, m = Math.max(1, Math.round(len / 0.7)); i < m; i++) {
        if (rand2() < 0.45) continue;
        // 天井側は灯具の半幅 83 mm と両縁の配管の間に収める。
        const offset = f === 3 || f === 5 ? 0.64 : 0.56;
        const s = s0 + (i + 0.3 + rand2() * 0.4) * len / m, t = rand2() < 0.5 ? -offset : offset, l = 0.14 + rand2() * 0.14, d = 0.05 + rand2() * 0.05;
        const mat = [B.casing, B.gray, B.metal, B.black][Math.floor(rand2() * 4)];
        const center = onFace(F, s, f, t, d / 2);
        if (mat === B.casing) {
          const g = new THREE.BoxGeometry(l, 0.07, d);
          const { normal, uv } = g.attributes;
          for (let j = 0; j < uv.count; j++) {
            const w = normal.getX(j) ? d : l, h = normal.getY(j) ? d : 0.07;
            uv.setXY(j, 0.5 + (uv.getX(j) - 0.5) * w / 0.28, 0.5 + (uv.getY(j) - 0.5) * h / 0.1);
          }
          mat.add(g, new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(center));
        } else box(mat, center, l, 0.07, d, q);
        // 表示灯は配管の間の機器の正面に載せる。配線の配置用の乱数とは分ける。
        night.equipment(onFace(F, s, f, t, d + 0.0015), F.u, ey, f === 3);
        light.shadow(onFace(F, s, f, t), ez, l, 0.071, 0.07);
        // 箱から出る短いケーブル（たるんで、配管へ）
        if (rand2() < 0.6) cable(rand2() < 0.6 ? B.cable : B.dark, onFace(F, s + l / 2, f, t, d * 0.6), onFace(F, Math.min(s1 - 0.02, s + l / 2 + 0.15 + rand2() * 0.2), f, t < 0 ? -0.93 : 0.915, 0.03), ez.clone().multiplyScalar(0.04 + rand2() * 0.05), 0.004);
      }
    }
    // ラックの面との境の青い帯（ラックの並ぶ区画だけ。写真で、ラックの上下の縁に沿って走る）
    if (rackBay) for (let k = 0; k < 8; k++) {
      const [a, b] = OCT[k], n = Math.hypot(a, b), sc = (n - 0.018) / n;
      tube(B.rail, [F.at(s0, a * sc, b * sc), F.at(s1, a * sc, b * sc)], 0.014, 4);
    }
  }
  /**
   * 通路の端の壁（軸に垂直）。hatch: 'open'（口だけ）・'closed'（閉じた扉）・null（口なし）。dir: 通路のある側（+1 = 軸の向き）。
   * wall: 壁の材質（既定は白い布。クエストの機器室の奥は、黄色い金属の隔壁）
   */
  function bulkhead(F, s, hatch, dir, wall = B.fabric) {
    const o = F.at(s, 0, 0);
    const start = wall.p.length;
    const across = dir > 0 ? F.v.clone().negate() : F.v;
    plate(wall, o, across, F.w, OCT, hatch ? HATCH_PTS : null, 0.9);
    light.panel(o, F.v, F.w, 2 * HW, 2 * HW, 'end')(wall, start);
    if (!hatch) return;
    hatchFrame(o, F.v, F.w, F.u.clone().multiplyScalar(dir), hatch === 'closed', true);
    // 口の両わきの手すり（くぐる時につかむ）
    for (const a of [-(HATCH + 0.2), HATCH + 0.2]) {
      const p0 = F.at(s + dir * 0.06, a, -0.3), p1 = F.at(s + dir * 0.06, a, 0.3);
      handrail(p0.clone().addScaledVector(F.u, -dir * 0.06), p0, p1, p1.clone().addScaledVector(F.u, -dir * 0.06));
      light.shadow(F.at(s, a, 0), F.u, 0.035, 0.62, 0.072, 0.62);
      for (const b of [-0.3, 0.3]) box(B.gray, F.at(s + dir * 0.012, a, b), 0.04, 0.065, 0.04);
    }
  }
  /** ハッチの枠（口のまわりの金属の縁）。closed なら、扉でふさぐ */
  function hatchFrame(o, ex, ey, inn, closed, blue = false) {
    // 口に向かって見たときの右を横軸にし、扉の絵と留め金も同じ向きにする。
    if (new THREE.Vector3().crossVectors(ex, ey).dot(inn) < 0) ex = ex.clone().negate();
    const outer = roundedSquare(HATCH + 0.09, HATCH_R + 0.05);
    const seal = roundedSquare(HATCH + 0.018, HATCH_R + 0.01);
    const P = (x, y, z) => o.clone().addScaledVector(ex, x).addScaledVector(ey, y).addScaledVector(inn, z);
    // 開口の輪郭は筒と共有。内側の段の断面も閉じる。
    const ring = z => HATCH_PTS.map(([x, y]) => P(x, y, z));
    loft(B.gray, ring(0), ring(0.023), o);
    plate(B.frame, P(0, 0, 0.016), ex, ey, outer, HATCH_PTS);
    plate(B.seal, P(0, 0, 0.023), ex, ey, seal, HATCH_PTS);
    if (blue) plate(B.rail, P(0, 0, 0.01), ex, ey, roundedSquare(HATCH + 0.12, HATCH_R + 0.065, 10), roundedSquare(HATCH + 0.095, HATCH_R + 0.05, 10));
    if (!closed) for (const x of [-0.21, 0.21]) night.mark(P(x, -HATCH - 0.052, 0.018), ex, ey);
    light.shadow(o, inn, 1.45, 1.45, 0.16, 1, 0.29);
    // 金具と壁の境の留め具。隅に沿う部分は口より外に置く。
    const basis = new THREE.Matrix4().makeBasis(ex, ey, new THREE.Vector3().crossVectors(ex, ey));
    const q = new THREE.Quaternion().setFromRotationMatrix(basis);
    for (const side of [-1, 1]) for (const t of [-0.36, 0, 0.36]) {
      box(B.gray, P(side * 0.69, t, 0.021), 0.034, 0.058, 0.014, q);
      box(B.gray, P(t, side * 0.69, 0.021), 0.058, 0.034, 0.014, q);
    }
    if (closed) {
      const g = new THREE.ShapeGeometry(new THREE.Shape(HATCH_PTS.map(p => new THREE.Vector2(p[0], p[1]))));
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / (2 * HATCH) + 0.5, uv.getY(i) / (2 * HATCH) + 0.5);
      B.hatch.add(g, basis.setPosition(o));
      latch(o, ex, ey, inn, HATCH);
    }
  }
  // 扉の絵に合わせて、窓の押さえ、留め金の箱、金色の取っ手を浮き出させる。
  function latch(o, ex, ey, inn, half) {
    const P = (x, y, z) => o.clone().addScaledVector(ex, x * half).addScaledVector(ey, y * half).addScaledVector(inn, z);
    const ez = new THREE.Vector3().crossVectors(ex, ey);
    const basis = new THREE.Matrix4().makeBasis(ex, ey, ez);
    B.metal.add(new THREE.RingGeometry(half * 0.17, half * 0.2, 20), basis.clone().setPosition(P(0, 0, 0.017)));
    const belt = z => roundedCircle(half * 0.17, 20).map(([x, y]) => P(x / half, y / half, z));
    loft(B.gray, belt(0), belt(0.017), o);
    for (let i = 0; i < 8; i++) {
      const a = (i + 0.5) * Math.PI / 4;
      const q = new THREE.Quaternion().setFromRotationMatrix(basis).multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), a));
      box(B.metal, P(0.8 * Math.cos(a), 0.8 * Math.sin(a), 0.012), 0.101, 0.082, 0.026, q);
    }
    for (const y of [-0.64, 0.64]) tube(B.brass, [P(-0.24, y, 0), P(-0.24, y, 0.055), P(0.24, y, 0.055), P(0.24, y, 0)], 0.016, 5);
  }
  /** ハッチの口どうしをつなぐ通り道（角の丸い四角の筒）。p0・p1 は両端の口の中心、ex・ey は口の面の向き */
  function tunnel(p0, p1, ex, ey) {
    const ring = p => HATCH_PTS.map(q => p.clone().addScaledVector(ex, q[0]).addScaledVector(ey, q[1]));
    const r0 = ring(p0), r1 = ring(p1);
    // 角だけに頂点が集まっているので、周の実長で模様を割り振る。
    const per = r0.reduce((length, pt, i) => length + pt.distanceTo(r0[(i + 1) % r0.length]), 0);
    let u = 0;
    for (let i = 0; i < r0.length; i++) {
      const j = (i + 1) % r0.length, v = u + 4 * r0[i].distanceTo(r0[j]) / per;
      quad(B.tunnel, r0[i], r0[j], r1[j], r1[i], [u, 0, v, 0, v, 1, u, 1], p0.clone().sub(r0[i]));
      u = v;
    }
    // 結合の輪（通り道のまん中の、金属の帯）
    const mid = p0.clone().lerp(p1, 0.5), dir = p1.clone().sub(p0).normalize();
    const inner = roundedSquare(HATCH - 0.02, HATCH_R), a = mid.clone().addScaledVector(dir, -0.09), c = mid.clone().addScaledVector(dir, 0.09);
    const r2 = p => inner.map(q => p.clone().addScaledVector(ex, q[0]).addScaledVector(ey, q[1]));
    loft(B.frame, r2(a), r2(c), mid);
    loft(B.gray, ring(a), r2(a), p0); loft(B.gray, ring(c), r2(c), p1);
  }
  /**
   * 四方に口のある区画（結合部）。ports は面ごとの中身: 'open'（隣へ続く口）・'closed'（閉じたハッチ）・'wall'（布の壁）。
   * 戻り値は、面ごとの口の中心（通り道をつなぐのに使う）
   */
  function portBay(F, s0, s1, ports, doors = {}) {
    const centers = {};
    for (const name of Object.keys(FACE)) centers[name] = facePanel(F, s0, s1, name, ports[name] ?? 'wall');
    aisle(F, s0, s1, { faces: { deck: null, plus: null, overhead: null, minus: null }, handrails: false, bags: false, mess: false });
    // 口の無い面（布の壁）には、ほかの面と同じ雑然さ
    clutter(F, s0, s1, 1, f => (ports[Object.keys(FACE).find(q => FACE[q] === f)] ?? 'wall') !== 'wall');
    // 開いた口の扉: 口のわきへ畳んで、隣の面に重ねる（doors の値は、畳む側。軸に沿って +1 か −1）
    for (const [name, dir] of Object.entries(doors)) if (ports[name] === 'open') openDoor(F, centers[name], dir);
    // 口の区画のまわりの雑然さ（写真 iss042e136109: 口と口の間の角に、ケーブルの輪と、留めた袋・札）。
    // 斜めの面（スタンドオフ）から出て、となりの斜めの面へ渡る、たるんだケーブル
    for (const f of [1, 3, 5, 7]) {
      const { ez } = faceBasis(F, f);
      for (let i = 0, m = 1 + Math.floor(rand2() * 2); i < m; i++) {
        const sa = s0 + (0.15 + rand2() * 0.7) * (s1 - s0), sb = s0 + (0.15 + rand2() * 0.7) * (s1 - s0);
        cable(rand2() < 0.7 ? B.cable : B.dark, onFace(F, sa, f, -0.6, 0.03), onFace(F, sb, f, 0.6, 0.03), ez.clone().multiplyScalar(0.06 + rand2() * 0.1), 0.005);
      }
      if (rand2() < 0.5) paper(F, s0 + (0.2 + rand2() * 0.6) * (s1 - s0), f, (rand2() - 0.5) * 0.6, 0.08, 0.08, (rand2() - 0.5) * 0.3, 2 + Math.floor(rand2() * 2));
    }
    return centers;
  }
  /**
   * 開いたハッチの扉。写真（iss042e136109: ハーモニーの横の口。開いた扉が、口のわきの面に平らに畳んである。
   * KSC-2009-6844: 扉の形）に寄せて、口の縁を蝶番にして 180° 開き、同じ面の、口のわき（軸に沿って dir の側）に重ねる。
   * どちらの側へ畳むかは推定。扉は厚み 5 cm の、角の丸い四角の板（表に、閉じた扉と同じ模様）
   */
  function openDoor(F, c, dir) {
    // 面から軸へ向かう向き（通路の側）: 口の中心から、軸の上のいちばん近い点へ
    const inn = c.o.clone().sub(F.o).projectOnVector(F.u).add(F.o).sub(c.o).normalize();
    const hw = HATCH + 0.03, hinge = HATCH + 0.09;
    const center = c.o.clone().addScaledVector(c.ex, dir * (hinge + hw + 0.01));
    // 面の中の向き（ex = 軸の向き、ey = 断面の辺の向き）と、通路の側。右手系にそろえる
    let ex = c.ex.clone(), ey = c.ey.clone();
    if (new THREE.Vector3().crossVectors(ex, ey).dot(inn) < 0) ex.negate();
    const pts = roundedSquare(hw, HATCH_R + 0.02);
    const ring = d => pts.map(q => center.clone().addScaledVector(ex, q[0]).addScaledVector(ey, q[1]).addScaledVector(inn, d));
    loft(B.frame, ring(0.012), ring(0.06));                    // 扉の縁（厚み）
    const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1]))));
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / (2 * hw) + 0.5, uv.getY(i) / (2 * hw) + 0.5);
    B.hatch.add(g, new THREE.Matrix4().makeBasis(ex, ey, inn).setPosition(center.clone().addScaledVector(inn, 0.06)));
    latch(center.clone().addScaledVector(inn, 0.06), ex, ey, inn, hw);
    light.shadow(center, inn, hw * 2, hw * 2, 0.12, 0.9, HATCH_R);
    // 蝶番（口の縁と扉の縁をつなぐ、2 つの金具）と、扉を留めておく帯
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, ey, inn));
    for (const t of [-0.4, 0.4]) box(B.metal, c.o.clone().addScaledVector(c.ex, dir * (hinge + 0.005)).addScaledVector(ey, t).addScaledVector(inn, 0.035), 0.06, 0.1, 0.05, q);
    box(B.rail, center.clone().addScaledVector(c.ex, dir * (hw - 0.08)).addScaledVector(inn, 0.064), 0.04, 2 * hw - 0.1, 0.006, q);     // 自由な側の縁の近く
  }
  /** 通路の 1 つの面（s0〜s1）を、布の壁で張る。kind: 'open'（ハッチの口）・'closed'（閉じたハッチ）・'wall' */
  function facePanel(F, s0, s1, name, kind) {
    const f = FACE[name], [a0, b0] = OCT[f], [a1, b1] = OCT[(f + 1) % 8], hl = (s1 - s0) / 2;
    // 面の中心と、面の中の 2 つの向き（ex = 軸の向き、ey = 断面の辺の向き）
    const o = F.at((s0 + s1) / 2, (a0 + a1) / 2, (b0 + b1) / 2);
    const ey = F.at(0, a1, b1).sub(F.at(0, a0, b0)).normalize();
    const start = B.fabric.p.length;
    plate(B.fabric, o, F.u.clone().negate(), ey, [[-hl, -C], [hl, -C], [hl, C], [-hl, C]], kind === 'wall' ? null : HATCH_PTS, 0.9);
    light.panel(o, F.u, ey, 2 * hl, 2 * C)(B.fabric, start);
    if (kind !== 'wall') hatchFrame(o, F.u, ey, faceBasis(F, f).ez, kind === 'closed');
    return { o, ex: F.u.clone(), ey };
  }
  const rail = (a, b) => rails.push({ a, b });
  // 白い布の袋。締め帯は金属の手すりと分け、ふたのくぼみから側面まで回す。
  function cargo(o, ex, ey, ez, w, h, d) {
    const P = (x, y, z) => o.clone().addScaledVector(ex, x).addScaledVector(ey, y).addScaledVector(ez, z);
    const basis = new THREE.Matrix4().makeBasis(ex, ey, ez);
    const r = Math.min(0.07, 0.18 * h), y = h / 2, z = d + 0.004;
    B.bag.add(stowBag(w, h, d, r, bagShape), basis.setPosition(P(0, 0, d / 2)));
    const strap = [[-y - 0.003, 0], [-y - 0.003, z - r], [-y + 0.24 * r, z - r * 0.25], [-y + r, z],
      [y - r, z], [y - 0.24 * r, z - r * 0.25], [y + 0.003, z - r], [y + 0.003, 0]];
    for (let i = 1; i < strap.length; i++) {
      const a = strap[i - 1], b = strap[i];
      quad(B.webbing, P(-0.019, ...a), P(0.019, ...a), P(0.019, ...b), P(-0.019, ...b));
    }
    const q = new THREE.Quaternion().setFromRotationMatrix(basis);
    box(B.gray, P(0, -0.2 * h, z + 0.004), 0.05, 0.034, 0.01, q);
    box(B.webbing, P(0, -0.2 * h, z + 0.01), 0.036, 0.019, 0.004, q);
    light.shadow(o, ez, w, h, 0.19, 1.12, 0.065);
  }
  function bag(F, s, face, size = [0.5, 0.42, 0.26], shift = 0) {
    const { ex, ey, ez } = faceBasis(F, face);
    const o = onFace(F, s, face, shift / C);
    const d = new THREE.Vector3();
    for (const item of stowed) {
      d.subVectors(o, item.o);
      if (Math.abs(ez.dot(item.ez)) > 0.99 && Math.abs(d.dot(ez)) < 0.01 &&
          Math.abs(d.dot(ex)) < (size[0] + item.w) / 2 && Math.abs(d.dot(ey)) < (size[1] + item.h) / 2) return;
    }
    stowed.push({ o, ez, w: size[0], h: size[1] });
    cargo(o, ex, ey, ez, ...size);
  }
  /** ノートパソコン。画面と本体は角を丸め、ヒンジの間にキーボードをはめる。 */
  function computer(p, ey, inn, w, h, kind) {
    const right = new THREE.Vector3().crossVectors(ey, inn);
    const P = (x, y, z) => p.clone().addScaledVector(right, x).addScaledVector(ey, y).addScaledVector(inn, z);
    const basis = new THREE.Matrix4().makeBasis(right, ey, inn);
    B.black.add(softBox(w, h, 0.018, 0.007), basis.setPosition(p));
    screenQuad(P(0, 0, 0.0105), right, ey, w - 0.036, h - 0.043, kind);
    const y = -h / 2;
    B.black.add(softBox(w, 0.019, 0.24, 0.008), basis.setPosition(P(0, y - 0.006, 0.113)));
    const a = w / 2 - 0.017;
    quad(B.keyboard, P(-a, y + 0.005, 0.22), P(a, y + 0.005, 0.22), P(a, y + 0.005, 0.023), P(-a, y + 0.005, 0.023));
    for (const x of [-w * 0.37, w * 0.37]) {
      box(B.gray, P(x, y + 0.003, 0.005), 0.048, 0.021, 0.025, new THREE.Quaternion().setFromRotationMatrix(basis));
    }
  }
  function laptop(F, s, face, shift = 0, angle = 0, kind = Math.floor(rand() * SCREEN_KINDS)) {
    const { ex, ey: up, ez } = faceBasis(F, face);
    const ey = angle ? up : onFace(F, s, face, 1).sub(onFace(F, s, face, 0)).normalize();
    const o = onFace(F, s, face, shift / C), p = o.clone().addScaledVector(ez, 0.2);
    const inn = ez.clone().applyAxisAngle(ey, angle), side = ex.clone().applyAxisAngle(ey, angle);
    computer(p, ey, inn, 0.36, 0.25, kind);
    B.metal.add(...strut(p.clone().addScaledVector(inn, -0.009), o.clone().addScaledVector(ez, -0.025), 0.012, 6));
    cable(B.dark, p.clone().addScaledVector(side, 0.14).addScaledVector(ey, -0.12), o.clone().addScaledVector(ex, 0.23), ey.clone().multiplyScalar(-0.17));
    light.shadow(o, ez, 0.28, 0.19, 0.23, 0.54);
    stowed.push({ o, ez, w: 0.4, h: 0.31 });
  }
  /** 画面（自ら光る板）。c = 中心、ex・ey = 面の中の向き、kind = 絵の種類 */
  function screenQuad(c, ex, ey, w, h, kind) {
    const lab = c.x > L.destiny[0] && c.x < L.destiny[1] && w >= 0.2;
    night.screen(c, ex, ey, w, kind, lab);
    const u0 = kind / SCREEN_KINDS, u1 = (kind + 1) / SCREEN_KINDS;
    const P = (a, b) => c.clone().addScaledVector(ex, a * w / 2).addScaledVector(ey, b * h / 2);
    quad(lab ? B.labDisplay : B.display, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [u0, 0, u1, 0, u1, 1, u0, 1]);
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
  const papers = [];
  /** 貼り紙（テープで留めた紙・札）を、面の上に、少し傾けて貼る */
  function paper(F, s, f, t, w, h, rot, kind) {
    const { ex, ey, ez } = faceBasis(F, f), o = onFace(F, s, f, t);
    // 傾けた紙も外接円が重なる時だけ、先に貼った紙の上に置く。
    const radius = Math.hypot(w, h) / 2;
    let depth = 0.004;
    for (const a of papers) {
      if (a.ez.dot(ez) > 0.99 && o.distanceTo(a.o) < a.radius + radius) depth = Math.max(depth, a.depth + 0.001);
    }
    papers.push({ o, ez, radius, depth });
    const c = o.clone().addScaledVector(ez, depth);
    light.shadow(o, ez, w, h, 0.028, 0.46, 0.003);
    const cx = ex.clone().multiplyScalar(Math.cos(rot)).addScaledVector(ey, Math.sin(rot)), cy = ey.clone().multiplyScalar(Math.cos(rot)).addScaledVector(ex, -Math.sin(rot));
    const P = (a, b) => c.clone().addScaledVector(cx, a * w / 2).addScaledVector(cy, b * h / 2);
    const u0 = kind / PAPER_KINDS, u1 = (kind + 1) / PAPER_KINDS;
    quad(B.paper, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [u0, 0, u1, 0, u1, 1, u0, 1]);
  }
  /**
   * たるんだケーブル: p0 から p1 へ、bulge（ベクトル）の向きにふくらんだ弧。長さ方向 3〜6 区切りの 1 本の管で、周は
   * 細いもの（半径 7 mm 未満）が 3 角、太いものが 4 角（画面の上では数画素の太さで、法線をなめらかにしてあるので、
   * 角数を増やしても見た目は変わらない。前は周 5 角の棒を 8 本つないでいて、船内の三角形の大半がケーブルだった）
   */
  function cable(b, p0, p1, bulge, r = 0.006, n = null) {
    // 区切りの数は、弧の長さの目安から（短い輪は 3、長くたるんだものは 6 まで）
    n ??= Math.max(3, Math.min(6, Math.round((p0.distanceTo(p1) + 2 * bulge.length()) / 0.16)));
    tube(b, sagPoints(p0, p1, bulge, n), r, r >= 0.007 ? 4 : 3);
  }
  /** 手すり: 壁から浮かせた棒と、両端の脚（a0・a1 = 壁の上の脚の根元、b0・b1 = 棒の両端）を、1 本の管で */
  function handrail(a0, b0, b1, a1, r = 0.014) {
    tube(B.rail, [a0, b0, b1, a1], r, 5);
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
      if (rand() < 0.1) looseBags.push([F, s + (rand() - 0.5) * ds * 0.4, f, [0.42 + rand() * 0.15, 0.3 + rand() * 0.12, 0.2 + rand() * 0.08], (rand() - 0.5) * 0.5]);
    }
  }

  // ---- 前後の列: ユニティ → デスティニー → ハーモニー（軸は +X）----
  const FX = frame(V(0, Y0, 0), V(1, 0, 0));
  const ux = L.unityX, hx = L.harmonyX;
  // ユニティ（第 1 結合部）: 後ろは結合アダプター（ロシア側へ。ここでは閉じたハッチ）、まん中が四方の口、前にラック 1 列。
  // 右舷の口はエアロック「クエスト」へ開いている。その扉は、口より前の面へ畳む（後ろの面には食卓があるので。向きは推定）
  let questPort = null;
  {
    const s0 = L.unity[0] + END, s1 = L.unity[1] - END;
    bulkhead(FX, s0, 'closed', 1);
    aisle(FX, s0, ux - 0.8, { faces: { deck: 'fabric', plus: 'fabric', overhead: 'fabric', minus: 'fabric' }, bare: ['minus'] });
    const c = portBay(FX, ux - 0.8, ux + 0.8, { minus: 'open', plus: 'open', overhead: 'closed', deck: 'closed' }, { minus: -1, plus: 1 });
    questPort = c.plus;
    aisle(FX, ux + 0.8, ux + 0.8 + BAY, { racks: { deck: [5], plus: [0], overhead: [2], minus: [4] }, faces: { plus: 'fabric' }, bare: ['plus'] });
    aisle(FX, ux + 0.8 + BAY, s1, { bare: ['plus'] });
    bulkhead(FX, s1, 'open', -1);
    // 左舷の口 → トランクウィリティ
    tunnel(c.minus.o, V(ux, Y0, L.node3[1] - END), c.minus.ex, c.minus.ey);
    for (const s of [s0 + 0.38, s0 + 0.93]) bag(FX, s, 0, [0.5, 0.45, 0.28], -0.25);       // 左舷の面は、開いた扉が畳んである
    bag(FX, s0 + 0.6, 4, [0.6, 0.5, 0.25]);
    // 食卓（ギャレーのテーブル）: 右舷の面から、通路へ張り出した板
    box(B.cover, FX.at(s0 + 0.75, HW - 0.42, -0.1), 0.8, 0.03, 0.62);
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
    rackFace(FX, r0 + 4 * BAY, r0 + 5 * BAY, 6, 1, false);   // 操作卓の取り付け板の裏には取っ手を出さない
    robotics(FX, r0 + 4.5 * BAY);
    cevis(FX, r0 + 3.5 * BAY);
    aisle(FX, r1, s1, {});
    bulkhead(FX, s1, 'open', -1);
    // 窓: 床のラック 1 台ぶんを、丸い口の開いた板にして、外板まで暗い筒を通す（筒の底は開いていて、地球が見える）
    const wr = 0.26, o = FX.at(labWindowX, 0, -HW), circle = roundedCircle(wr, 80);
    const start = B.fabric.p.length;
    // 覆いの中央に窓を置き、縫い目や札が窓枠の下で切れないようにする。
    plate(B.fabric, o, FX.u.clone().negate(), FX.v, [[-BAY / 2, -C], [BAY / 2, -C], [BAY / 2, C], [-BAY / 2, C]], circle, 0.9, 0.5);
    light.panel(o, FX.u, FX.v, BAY, 2 * C)(B.fabric, start);
    light.shadow(o, FX.w, 0.69, 0.69, 0.13, 1, 0.345);
    const ring = y => circle.map(q => V(labWindowX + q[0], y, q[1]));
    loft(B.dark, ring(Y0 - HW), ring(Y0 - 2.12), o);
    loft(B.gray, ring(Y0 - HW), ring(Y0 - HW + 0.024), o);
    plate(B.metal, o.clone().add(V(0, 0.01, 0)), FX.u.clone().negate(), FX.v, roundedCircle(0.35, circle.length), circle);
    plate(B.frame, o.clone().add(V(0, 0.024, 0)), FX.u.clone().negate(), FX.v, roundedCircle(0.309, circle.length), circle);
    for (let i = 0; i < 20; i++) {
      const a = i * Math.PI / 10;
      B.gray.add(new THREE.ConeGeometry(0.011, 0.006, 6, 1, true), new THREE.Matrix4().setPosition(o.clone().add(V(0.33 * Math.cos(a), 0.013, 0.33 * Math.sin(a)))));
    }
    B.glass.add(new THREE.CircleGeometry(wr, circle.length), new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(V(labWindowX, Y0 - 2.1, 0)));
    // 作業の跡: ノートパソコンと、留めてある袋
    laptop(FX, r0 + 1.5 * BAY, 2, 0.25); laptop(FX, r0 + 0.5 * BAY, 6, -0.1); laptop(FX, r0 + 3.5 * BAY, 4, 0.3); laptop(FX, r0 + 5.5 * BAY, 2, -0.2);
    // 左舷の 3 列目はユニティから入ってくる側へ画面を振る。位置と角度は推定。
    laptop(FX, r0 + 2.3 * BAY, 6, -0.17, -0.68, 0);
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
    aisle(FX, r0 + 2 * BAY, hx - 0.8, { bare: ['minus', 'plus'] });
    const c = portBay(FX, hx - 0.8, hx + 0.8, { minus: 'open', plus: 'open', overhead: 'closed', deck: 'closed' }, { minus: -1, plus: -1 });
    aisle(FX, hx + 0.8, s1, {});
    bulkhead(FX, s1, 'closed', -1);
    tunnel(c.minus.o, V(hx, Y0, L.kibo[1] - END), c.minus.ex, c.minus.ey);
    tunnel(c.plus.o, V(hx, Y0, L.columbus[0] + END), c.plus.ex, c.plus.ey);
    bag(FX, hx - 1.2, 4, [0.55, 0.5, 0.28]); bag(FX, s1 - 0.3, 0, [0.5, 0.5, 0.3]);
  }
  function crewQuarter(F, s, f) {
    const { ex, ey, ez } = faceBasis(F, f), w = BAY / 2;
    const P = (x, y, z) => onFace(F, s + x, f, -y / C, z);
    const start = B.fabric.p.length;
    plate(B.fabric, P(0, 0, 0), ex, ey, [[-w, -C], [w, -C], [w, C], [-w, C]]);
    light.panel(P(0, 0, 0), ex, ey, BAY, 2 * C)(B.fabric, start);
    // 戸の裏は閉じたまま、戸枠と戸の間に黒い目地を残す。
    const basis = new THREE.Matrix4().makeBasis(ex, ey, ez);
    const q = new THREE.Quaternion().setFromRotationMatrix(basis);
    box(B.frame, P(0, -0.06, 0.018), 0.69, 1.21, 0.037, q);
    box(B.dark, P(0, -0.06, 0.038), 0.64, 1.16, 0.009, q);
    B.cover.add(softBox(0.622, 1.142, 0.046, 0.02), basis.setPosition(P(0, -0.06, 0.045)));
    light.shadow(P(0, -0.06, 0), ez, 0.69, 1.21, 0.1);
    tube(B.metal, [P(0.23, -0.13, 0.066), P(0.23, -0.13, 0.115), P(0.23, 0.05, 0.115), P(0.23, 0.05, 0.066)], 0.013, 5);
    box(B.dark, P(0, 0.653, 0.012), 0.4, 0.09, 0.026, q);
    for (let i = -2; i <= 2; i++) box(B.frame, P(0, 0.653 + i * 0.016, 0.026), 0.38, 0.007, 0.009, q);
  }
  /** ラック 1 台の正面（aisle が番号を負にして空けた場所を、呼ぶ側が埋める） */
  function rackFace(F, s0, s1, f, kind, withHandles = true) {
    const { panels, handles } = layout[kind];
    const len = s1 - s0;
    const P = (x, y, z) => onFace(F, s0 + x / 256 * len, f, 1 - y / 256, z);
    const o = P(128, 256, 0), ey = P(128, 0, 0).sub(o).normalize();
    const start = B.rack.p.length, clothStart = B.rackCloth.p.length;
    const material = [2, 5, 6].includes(kind) ? B.rackCloth : B.rack;
    // 一枚の暗い裏板で継ぎ目を閉じ、パネルの側面は奥まで折り返す。
    quad(B.dark, P(0, 512, -0.046), P(256, 512, -0.046), P(256, 0, -0.046), P(0, 0, -0.046), undefined, faceBasis(F, f).ez);
    // 外周は元の壁まで戻す。ラックを斜めから見ても外板の向こうが抜けないようにする。
    for (const y of [0, 512]) quad(B.dark, P(0, y, 0), P(256, y, 0), P(256, y, -0.046), P(0, y, -0.046));
    for (const x of [0, 256]) {
      const u = x === 0 ? 0.5 : 255.5;
      quad(B.dark, P(x, 0, 0), P(x, 512, 0), P(u, 512, -0.046), P(u, 0, -0.046));
    }
    function front(x, y, w, h, z, mat = B.rack) {
      const u0 = (kind + x / 256) / RACK_KINDS, u1 = u0 + w / (256 * RACK_KINDS);
      const v0 = 1 - (y + h) / 512, v1 = 1 - y / 512;
      const xy = [[x, y + h], [x + w, y + h], [x + w, y], [x, y]];
      const a = xy.map(([u, v]) => P(u, v, z));
      quad(mat, ...a, [u0, v0, u1, v0, u1, v1, u0, v1], faceBasis(F, f).ez);
      const b = xy.map(([u, v]) => P(u, v, -0.046));
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        quad(B.gray, a[i], a[j], b[j], b[i]);
      }
    }
    for (const part of panels) front(...part, material);
    // 機器の絵の表示窓に合わせ、引っ込んだパネルでは光も同じだけ奥へ置く。
    const { ex, ey: up } = faceBasis(F, f);
    if (kind === 1) night.cluster(P(173.5, 238.5, 0.0015), ex, up, 4, 14 * len / 256, f === 2);
    if (kind === 3) for (const [x, y, , , z] of panels) {
      if (z < 0) night.cluster(P(x + 22.5, y + 18.5, z + 0.0015), ex, up, 2, 12 * len / 256, f === 2);
    }
    front(0.5, 1, 15, 510, 0.012); front(240.5, 1, 15, 510, 0.012);
    const receive = light.panel(o, F.u, ey, len, 2 * C);
    receive(B.rack, start);
    if (material === B.rackCloth) receive(B.rackCloth, clothStart);
    if (withHandles) for (const [x, y, w] of handles) {
      tube(B.metal, [P(x, y, 0), P(x, y, 0.032), P(x + w, y, 0.032), P(x + w, y, 0)], 0.009, 4);
    }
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
    light.shadow(P(0, 0, 0), F.v, 1, 1.4, 0.08);
    const lap = (ds, b, kind) => {
      computer(P(ds, b, 0.1), F.w, F.v, 0.32, 0.22, kind);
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
   * 白い布で覆った箱（こぐ時の負荷を作る本体）の両わきにペダル、手前に灰色の柱と握り。座る所は無い（体を帯で留めて、こぐ）。
   * 柱は、写真では左舷のラックのそばに立つ角柱 1 本で、中ほどから黒い握りが 2 本、こぐ人の側へ斜めに突き出す
   * （前の版は、柱 2 本を横木でつないでいて、通路に立つ「門」に見えた）。柱の下の方に、白い当て物の筒。
   */
  function cevis(F, s) {
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, F.w, F.v));
    const P = (ds, a, h) => F.at(s + ds, a - 0.15, -HW + h);              // 軸に沿って ds、横へ a（左舷へ 0.15 m 寄せる）、床から h
    B.cover.add(softBox(0.62, 0.32, 0.38, 0.047), new THREE.Matrix4().makeBasis(F.u, F.w, F.v).setPosition(P(0.05, -0.15, 0.17)));
    light.shadow(P(0.05, -0.15, 0), F.w, 0.7, 0.44, 0.16, 1.1);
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
    // 手前の柱（左舷の壁寄りに 1 本の角柱。床の取り付け台から立ち上がる）、握り、当て物、小さな表示器
    const pa = -0.6, ph = 0.95;
    box(B.gray, P(-0.42, pa, 0.02 + ph / 2), 0.05, ph, 0.05, q);
    box(B.gray, P(-0.42, pa, 0.03), 0.16, 0.04, 0.14, q);                 // 柱の根元の金具
    for (const h of [0.5, 0.58]) {
      // 握り: 柱の留め金から、こぐ人の側（右舷・後ろ寄り）へ斜め上に突き出す黒い棒
      box(B.metal, P(-0.42, pa + 0.035, h), 0.06, 0.04, 0.04, q);
      tube(B.black, [P(-0.42, pa + 0.05, h), P(-0.37, pa + 0.2, h + 0.08), P(-0.34, pa + 0.25, h + 0.16)], 0.016, 8);
    }
    B.cover.add(new THREE.CylinderGeometry(0.035, 0.035, 0.22, 12), new THREE.Matrix4().compose(P(-0.42, pa + 0.065, 0.3), new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), F.w), V(1, 1, 1)));
    for (const h of [0.21, 0.39]) box(B.gray, P(-0.42, pa + 0.065, h), 0.075, 0.015, 0.075, q);   // 当て物を留める帯
    box(B.black, P(-0.42, pa, ph + 0.06), 0.05, 0.1, 0.17, q);
    screenQuad(P(-0.392, pa, ph + 0.06), F.v, F.w, 0.14, 0.07, 0);
    cable(B.dark, P(0.3, -0.05, 0.1), P(0.5, 0.3, 0.005), F.w.clone().multiplyScalar(0.08), 0.007);
    cable(B.cable, P(-0.42, pa + 0.03, ph), P(-0.2, 0.45, 0.005), F.u.clone().multiplyScalar(0.12), 0.005);
  }

  // ---- トランクウィリティ（第 3 結合部。ユニティの左舷。軸は −Z）----
  const FN = frame(V(ux, Y0, 0), V(0, 0, -1));
  let pmmPort = null;           // 前の面の、レオナルドへの口
  {
    const s0 = -(L.node3[1] - END), s1 = -(L.node3[0] + END), nz = -L.node3Z;       // 軸に沿った距離（左舷へ正）
    bulkhead(FN, s0, 'open', 1);
    aisle(FN, s0, s0 + 0.25, {});
    // ラック 2 列: 水と空気の再生装置、トイレ（通路へ張り出した個室）、運動器具
    aisle(FN, s0 + 0.25, s0 + 0.25 + 2 * BAY, { racks: { deck: [1, 4], plus: [1, -1], overhead: [4, 2], minus: [1, -1] } });
    toilet(FN, s0 + 0.25 + 1.5 * BAY);
    treadmill(FN, s0 + 0.25 + 1.5 * BAY);
    aisle(FN, s0 + 0.25 + 2 * BAY, nz - 0.8, { bare: ['deck'] });
    exerciser(FN, (s0 + 0.25 + 2 * BAY + nz - 0.8) / 2);
    // 床の口 = キューポラ、前の口 = レオナルド、後ろの口 = BEAM（作っていない）。扉は、どちらも口よりユニティの側へ畳む
    // （外側の端の側は、端の壁まで 0.35 m しかない。向きは推定）
    const c = portBay(FN, nz - 0.8, nz + 0.8, { deck: 'open', plus: 'open', minus: 'closed', overhead: 'wall' }, { deck: -1, plus: -1 });
    pmmPort = c.plus;
    aisle(FN, nz + 0.8, s1, {});
    bulkhead(FN, s1, 'closed', -1);
    // 床の口 → キューポラ（外板まで。その先は、近景のシーンのキューポラの中）
    tunnel(c.deck.o, V(ux, Y0 - 2.2, L.node3Z), c.deck.ex, c.deck.ey);
    bag(FN, s1 - 0.27, 4, [0.5, 0.5, 0.26]);
  }
  /** トイレの個室: 通路の横の面から張り出した、白い箱（戸は布の幕） */
  function toilet(F, s) {
    const basis = new THREE.Matrix4().makeBasis(F.u, F.w, F.v);
    const q = new THREE.Quaternion().setFromRotationMatrix(basis);
    // 幕を折って張る。個室の両わきまで下地を通す。
    facePanel(F, s - BAY / 2, s + BAY / 2, 'minus', 'wall');
    light.shadow(F.at(s, -HW, 0), F.v, 0.96, 1.5, 0.15);
    B.cover.add(softBox(BAY - 0.09, 1.53, 0.42, 0.052), basis.setPosition(F.at(s, -HW + 0.205, 0)));
    const curtain = (i, y) => F.at(s - 0.368 + 0.046 * i, -HW + 0.43 + (i % 2) * 0.022, y);
    for (let i = 0; i < 16; i++) {
      const a = i / 16, b = (i + 1) / 16;
      quad(B.cover, curtain(i, -0.7), curtain(i + 1, -0.7), curtain(i + 1, 0.68), curtain(i, 0.68), [a, 0, b, 0, b, 1, a, 1]);
    }
    box(B.frame, F.at(s, -HW + 0.44, 0.69), BAY - 0.2, 0.035, 0.035, q);
  }
  /** トレッドミル: 通路の横の面（ラック 1 台ぶん）に据えた、走る帯と枠。乗組員は、この面を「床」にして走る */
  function treadmill(F, s) {
    const a = HW - 0.02, q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(F.u, F.w, F.v));
    box(B.cover, F.at(s, a + 0.01, 0), BAY, 2 * C, 0.02, q);
    box(B.black, F.at(s, a - 0.03, -0.1), 0.5, 1.25, 0.05, q);
    box(B.metal, F.at(s - 0.3, a - 0.03, -0.1), 0.05, 1.4, 0.07, q);
    box(B.metal, F.at(s + 0.3, a - 0.03, -0.1), 0.05, 1.4, 0.07, q);
    box(B.screen, F.at(s, a - 0.05, 0.68), 0.3, 0.16, 0.02, q);
    night.screen(F.at(s, a - 0.06, 0.68), F.u.clone().negate(), F.w, 0.3, 1);
  }
  /** 運動器具（抵抗運動の装置）: 天井の側に据えた枠と、腕、足を置く板 */
  function exerciser(F, s) {
    const top = HW - 0.02;
    light.shadow(F.at(s, 0, HW), F.w, 0.7, 0.9, 0.17);
    stowed.push({ o: F.at(s, 0, HW), ez: F.w, w: 0.7, h: 0.9 });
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
  let elmPort = null;           // 船内実験室の天井の、船内保管室への口
  {
    const s0 = -(L.kibo[1] - END), s1 = -(L.kibo[0] + END), r0 = s0 + 0.5, r1 = r0 + 6 * BAY;
    bulkhead(FK, s0, 'open', 1);
    aisle(FK, s0, r0, {});
    // ラックは、床と前後の面に 6 台ずつ、天井に 5 台。天井の残りの所は、船内保管室への口。開いた扉は、口より奥の
    // 天井へ畳む（向きは推定）
    const e0 = r0 + 5 * BAY, e1 = L.elmS + 0.8;
    aisle(FK, r0, e0, { racks: { deck: [4, 1, 0, 5, 1], plus: [3, 0, 3, 3, 1], overhead: [2, 1, 2, 0, 1], minus: [1, 3, 3, 0, 3] } });
    aisle(FK, e0, r1, { racks: { deck: [4], plus: [0], minus: [3] }, faces: { overhead: null } });
    aisle(FK, r1, e1, { faces: { overhead: null } });
    elmPort = facePanel(FK, e0, e1, 'overhead', 'open');
    openDoor(FK, elmPort, 1);
    aisle(FK, e1, s1, { bare: ['overhead'] });
    // 端の壁: まん中にエアロックの丸い扉、その両わきに丸い窓が 2 つ
    const o = FK.at(s1, 0, 0), ar = 0.42, wr = 0.2;
    const circ = (cx, cy, r) => roundedCircle(r, 48).map(([x, y]) => [cx + x, cy - y]);
    const shape = new THREE.Shape(OCT.map(p => new THREE.Vector2(p[0], p[1])));
    for (const cx of [-0.68, 0.68]) shape.holes.push(new THREE.Path(circ(cx, 0.45, wr).map(p => new THREE.Vector2(p[0], p[1]))));
    const g = new THREE.ShapeGeometry(shape), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.9, uv.getY(i) * 0.9);
    // （面の向きの 3 本は右手系に。左手系にすると、面の表裏と法線が食い違って、壁が暗くなる）
    const start = B.fabric.p.length;
    B.fabric.add(g, new THREE.Matrix4().makeBasis(FK.v, FK.w, FK.u.clone().negate()).setPosition(o));
    light.panel(o, FK.v, FK.w, 2 * HW, 2 * HW, 'end')(B.fabric, start);
    light.shadow(FK.at(s1, 0, -0.25), FK.u, 0.94, 0.94, 0.15, 1, 0.47);
    for (const cx of [-0.68, 0.68]) {
      const c0 = FK.at(s1, cx, 0.45);
      const ring = d => circ(0, 0, wr).map(q => c0.clone().addScaledVector(FK.v, q[0]).addScaledVector(FK.w, q[1]).addScaledVector(FK.u, d));
      loft(B.dark, ring(0), ring(0.4), c0);
      B.glass.add(new THREE.CircleGeometry(wr, 48), new THREE.Matrix4().makeBasis(FK.v, FK.w, FK.u.clone().negate()).setPosition(c0.clone().addScaledVector(FK.u, 0.38)));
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
    for (const [a, b] of [[-0.45, 0.4], [0.4, 0.35], [-0.3, -0.45], [0.45, -0.4]]) {
      cargo(FC.at(s1, a, b), FC.v, FC.w, FC.u.clone().negate(), 0.5, 0.45, 0.3);
    }
  }

  // ---- きぼうの船内保管室（船内実験室の天井の口の上。軸は天頂 +Y）----
  // ラック 8 台（JAXA: 「8 つのラックを搭載することができます」「軌道上では主に保管庫として使用」）を、4 面に 2 台ずつ。
  // 保管庫なので、ラックの絵は引き出し・布の覆い・袋を並べた面だけにし、上の区画の壁と端の壁にも袋を留める。
  // 上の端は口の無い壁。中の並びと、どの面を「天井」とするかは推定（ここでは、船内実験室の奥（左舷）の側を天井にした）。
  // ほかのモジュールの雑然さの並びを変えないよう、最後に作る
  const FE = frame(V(hx, Y0, -L.elmS), V(0, 1, 0), V(0, 0, -1));
  const elmS0 = L.elm[0] + END, elmS1 = L.elm[1] - END;
  {
    light.setUp(FE.o, FE.w);
    const r0 = elmS0 + 0.3, r1 = r0 + 2 * BAY;
    bulkhead(FE, elmS0, 'open', 1);
    tunnel(elmPort.o, FE.at(elmS0, 0, 0), elmPort.ex, elmPort.ey);
    aisle(FE, elmS0, r0, {});
    aisle(FE, r0, r1, { racks: { deck: [5, 0], plus: [2, 5], overhead: [0, 2], minus: [5, 2] } });
    aisle(FE, r1, elmS1, {});
    bulkhead(FE, elmS1, null);
    for (const [a, b] of [[-0.42, 0.38], [0.38, 0.4], [-0.4, -0.42], [0.42, -0.36]]) {
      cargo(FE.at(elmS1, a, b), FE.v, FE.w, FE.u.clone().negate(), 0.5, 0.45, 0.3);
    }
    for (const [f, shift] of [[0, -0.3], [2, 0.25], [4, 0.1], [6, -0.2]]) bag(FE, (r1 + elmS1) / 2, f, [0.55, 0.45, 0.28], shift);
    light.setUp();
  }

  // 写真から場所を決めた機器と袋を優先し、残りの袋は取り付け面が空いている時だけ置く。
  for (const args of looseBags) bag(...args);
  const looseDone = looseBags.length;

  // ---- 補給モジュール「レオナルド」（PMM。トランクウィリティの前の口の先。軸は +X）----
  // ラックは最大 16 台、端の円錐には袋を置く場所がある（NASA の PMM のページ: 「up to 16 racks」「an end-cone that has
  // additional storage space for cargo bags」）。4 面に 4 台ずつ並べ、倉庫として、引き出し・布の覆い・袋の絵の面だけにする。
  // 端の壁と、ラックの先の通路には袋をぎっしり留める（乗組員が荷を出し入れする場所。並びと量は推定）。
  // ほかのモジュールの雑然さの並びと袋の形（袋の形の乱数は、全部の袋で共有）を変えないよう、ほかの袋を全部置いてから作る
  const FP = frame(V(ux, Y0, L.node3Z), V(1, 0, 0));
  const pmmS0 = L.pmm[0] + END, pmmS1 = L.pmm[1] - END;
  {
    const r0 = pmmS0 + 0.4, r1 = r0 + 4 * BAY;
    bulkhead(FP, pmmS0, 'open', 1);
    tunnel(pmmPort.o, FP.at(pmmS0, 0, 0), pmmPort.ex, pmmPort.ey);
    aisle(FP, pmmS0, r0, {});
    aisle(FP, r0, r1, { racks: { deck: [5, 0, 2, 5], plus: [2, 5, 0, 2], overhead: [0, 2, 5, 0], minus: [5, 2, 2, 0] } });
    aisle(FP, r1, pmmS1, {});
    bulkhead(FP, pmmS1, null);
    for (const [a, b] of [[-0.45, 0.42], [0.05, 0.44], [0.48, 0.4], [-0.42, -0.02], [0.45, 0.02], [-0.46, -0.44], [0.02, -0.45], [0.44, -0.42]]) {
      cargo(FP.at(pmmS1, a, b), FP.v, FP.w, FP.u.clone().negate(), 0.42, 0.4, 0.26 + 0.08 * ((a + b + 2) % 1));
    }
    for (const [f, shift] of [[0, 0.3], [0, -0.35], [2, -0.2], [4, 0.25], [6, 0.15], [6, -0.3]]) {
      bag(FP, (r1 + pmmS1) / 2 + (shift > 0 ? 0.15 : -0.15), f, [0.5, 0.45, 0.28], shift);
    }
    for (const args of looseBags.slice(looseDone)) bag(...args);
  }

  // ---- エアロック「クエスト」（ユニティの右舷の口の先。軸は +Z）----
  // 写真（iss058e015358・iss058e011974: ユニティの口から見た機器室。s104e5078: 機器室の奥の、クルーロックへの口）に寄せる。
  // 機器室は白い壁の四角い通路で、左右の壁に宇宙服が 1 着ずつ、背中を壁に付けて立つ。奥は黄色い金属の隔壁で、
  // 角の丸い四角の口からクルーロックへ続く。天井の角から橙の送風ダクトがクルーロックへ入る。
  // クルーロックは細い筒で、宇宙服の命綱をつなぐ盤（Wikipedia: Umbilical Interface Assembly。2 着ぶん）と、端に船外への扉。
  // 宇宙服がどちらの壁に立つか、クルーロックの中の並び、船外への扉の形（丸）は推定。ほかのモジュールの雑然さの並びを
  // 変えないよう、最後に作る
  const FQ = frame(V(ux, Y0, 0), V(0, 0, 1));
  const qS0 = L.quest[0] + END, qS1 = L.quest[1] - END;
  const RC = 0.86;                                   // クルーロックの中の半径（外形 1.0 m。壁の厚みは推定）
  const cl0 = L.crewLock[0] + 0.05, cl1 = L.crewLock[1] - 0.4, um0 = (cl0 + cl1) / 2;
  {
    bulkhead(FQ, qS0, 'open', 1);
    tunnel(questPort.o, FQ.at(qS0, 0, 0), questPort.ex, questPort.ey);
    aisle(FQ, qS0, qS1, { faces: { deck: 'fabric', plus: 'fabric', overhead: 'fabric', minus: 'fabric' }, bare: ['plus', 'minus'], bags: false });
    bulkhead(FQ, qS1, 'open', -1, B.yellow);
    tunnel(FQ.at(qS1, 0, 0), FQ.at(cl0, 0, 0), FQ.v, FQ.w);
    // 宇宙服 2 着: 足を床に、背中を左右の壁に付けて、通路のまん中を向く
    const sm = (qS0 + qS1) / 2;
    emu(FQ.at(sm, HW - 0.47, -HW + 0.02), FQ.w, FQ.v.clone().negate(), { hood: true, stripe: true });
    emu(FQ.at(sm + 0.05, -(HW - 0.47), -HW + 0.02), FQ.w, FQ.v, {});
    // 床の、宇宙服の間の青い横棒（足を掛ける棒。写真の手前の床）
    B.rail.add(...strut(FQ.at(qS0 + 0.35, -0.45, -HW + 0.08), FQ.at(qS0 + 0.35, 0.45, -HW + 0.08), 0.018, 8));
    for (const a of [-0.45, 0.45]) box(B.gray, FQ.at(qS0 + 0.35, a, -HW + 0.04), 0.05, 0.05, 0.08);
    // 壁の小物（写真 iss058e015358・iss058e011974）: 左の壁の口の側の上に、記章と紙の貼り紙。右の壁の奥（宇宙服の後ろ）に、
    // 留めた白い荷袋 2 つと、床の側に深緑の大きな袋。数と位置は写真の印象から
    paper(FQ, qS0 + 0.32, FACE.minus, -0.62, 0.21, 0.28, 0.03, 0);
    paper(FQ, qS0 + 0.58, FACE.minus, -0.72, 0.15, 0.15, -0.05, 2);
    paper(FQ, qS0 + 0.36, FACE.minus, -0.05, 0.21, 0.28, -0.02, 1);
    {
      const ex = FQ.u.clone().negate(), ez = FQ.v.clone().negate();    // 右手系: (−u) × w = −v（壁から軸へ）
      const sb = qS1 - 0.37;
      cargo(FQ.at(sb, HW, 0.42), ex, FQ.w, ez, 0.48, 0.4, 0.26);
      cargo(FQ.at(sb, HW, -0.04), ex, FQ.w, ez, 0.48, 0.38, 0.22);
      const d = 0.4, o = FQ.at(sb, HW - d / 2, -0.56);
      B.olive.add(stowBag(0.5, 0.44, d, 0.07, bagShape), new THREE.Matrix4().makeBasis(ex, FQ.w, ez).setPosition(o));
      light.shadow(FQ.at(sb, HW, -0.56), ez, 0.5, 0.44, 0.19, 1.12, 0.065);
      // 右の壁の手前の上: 灰色の金属の棚（壁から張り出す板と、前の縁の柱）に、白い荷袋。天井の角にも袋を 1 つ
      const s0 = qS0 + 0.33;
      box(B.gray, FQ.at(s0, HW - 0.16, 0.29), 0.32, 0.025, 0.5);      // 板（軸は世界の軸と同じ向きなので、回さない）
      for (const s of [s0 - 0.24, s0 + 0.24]) box(B.gray, FQ.at(s, HW - 0.31, 0.52), 0.03, 0.55, 0.03);
      cargo(FQ.at(s0, HW, 0.48), ex, FQ.w, ez, 0.42, 0.34, 0.24);
      bag(FQ, s0, 3, [0.42, 0.28, 0.2]);
    }
    // 床の、宇宙服の間の帯の束（写真 iss058e015358 の床: ベージュの帯と金具を絡めた山）。決まった乱数で、平たい帯を重ねる
    {
      const rq = rng(907), up = FQ.w;
      // 山のまん中ほど高く積む。平たい帯の上に、たるんで弧を描く帯を絡める
      const heap = (k) => { const r = Math.sqrt(rq()) * k, q = rq() * 2 * Math.PI; return [r * Math.cos(q), r * Math.sin(q), r / k]; };
      for (let i = 0; i < 22; i++) {
        const [ds, da, e] = heap(0.24);
        const p0 = FQ.at(sm + 0.15 + ds, da * 0.8, -HW + 0.01), q = rq() * 2 * Math.PI, len = 0.12 + rq() * 0.14;
        const p1 = p0.clone().addScaledVector(FQ.u, Math.cos(q) * len).addScaledVector(FQ.v, Math.sin(q) * len);
        cable(B.hood, p0, p1, up.clone().multiplyScalar(0.03 + 0.09 * (1 - e) * rq()), 0.009);
      }
      for (let i = 0; i < 30; i++) {
        const [ds, da, e] = heap(0.3);
        const s = sm + 0.15 + ds, a = da * 0.8, h = -HW + 0.006 + i * 0.0025 + 0.03 * (1 - e) * rq();
        const t = rq() * Math.PI, len = 0.12 + rq() * 0.14, wd = 0.03;
        const d = FQ.u.clone().multiplyScalar(Math.cos(t)).addScaledVector(FQ.v, Math.sin(t));
        const n = FQ.u.clone().multiplyScalar(-Math.sin(t)).addScaledVector(FQ.v, Math.cos(t));
        const c = FQ.at(s, a, h);
        const P = (x, y) => c.clone().addScaledVector(d, x * len / 2).addScaledVector(n, y * wd / 2);
        quad(B.hood, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), undefined, up);
        if (i % 3 === 0) box(B.metal, c.clone().addScaledVector(d, len / 2).addScaledVector(up, 0.008), 0.035, 0.012, 0.035);
      }
      for (const [s, a] of [[sm + 0.3, -0.12], [sm - 0.05, 0.1]]) {
        B.metal.add(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 14), new THREE.Matrix4().compose(FQ.at(s, a, -HW + 0.04),
          new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), FQ.u.clone().multiplyScalar(0.8).addScaledVector(FQ.v, a > 0 ? 0.6 : -0.6)), V(1, 1, 1)));
      }
    }
    // 隔壁のわきの操作盤（写真 s104e5078 の、口の左の、表示と押しボタンの盤）
    // （向きの 3 本は右手系。手すり（口の両わき、高さ ±0.3 m）の上に置く）
    const pq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(FQ.v, FQ.w, FQ.u.clone().negate()));
    box(B.buttons, FQ.at(qS1 - 0.03, HATCH + 0.2, 0.52), 0.26, 0.2, 0.05, pq);
    // 送風ダクト: 機器室の天井のまん中寄り（宇宙服の頭の間）を通り、口の上の隅をくぐって、クルーロックの床の側へ
    // （写真 iss059e001041 では、クルーロックの口の下の隅から入る）
    tube(B.duct, [FQ.at(qS0 + 0.1, -0.22, 0.96), FQ.at(sm, -0.24, 0.95), FQ.at(qS1 - 0.35, -0.42, 0.62), FQ.at(qS1 - 0.12, -0.5, 0.2),
      FQ.at(qS1 + 0.1, -0.5, -0.38), FQ.at(cl0 + 0.35, -0.52, -0.52), FQ.at(cl0 + 0.8, -0.5, -0.6)], 0.06, 12);

    // クルーロック（写真 iss059e001041）: 白い筒の壁。入口と奥に、ボルトの並ぶ銀色の輪。奥のまん中に、丸い船外への扉。
    // 壁に沿って、赤い線の入った白い命綱が大きく輪を描き、床の側に命綱をつなぐ盤（Wikipedia: Umbilical Interface Assembly。
    // 2 着ぶん）。端の板は、細かい同心の輪で作る（頂点に焼く光が、扇形のむらにならないように）
    const circle = roundedCircle(RC, 48);
    const ringAt = s => circle.map(([a, b]) => FQ.at(s, a, b));
    plate(B.lock, FQ.at(cl0, 0, 0), FQ.v.clone().negate(), FQ.w, circle, HATCH_PTS);
    const n = Math.ceil((cl1 - cl0) / 0.3);
    for (let i = 0; i < n; i++) {
      const sa = cl0 + (cl1 - cl0) * i / n, sb = cl0 + (cl1 - cl0) * (i + 1) / n;
      loft(B.lock, ringAt(sa), ringAt(sb), FQ.at((sa + sb) / 2, 0, 0));
    }
    const back = new THREE.Matrix4().makeBasis(FQ.v, FQ.w, FQ.u.clone().negate());
    B.lock.add(new THREE.RingGeometry(0.56, RC, 48, 5), back.clone().setPosition(FQ.at(cl1, 0, 0)));
    // 入口と奥の銀色の輪（ボルトの頭つき）
    const zq = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), FQ.u);
    for (const s of [cl0 + 0.03, cl1 - 0.03]) {
      B.frame.add(new THREE.TorusGeometry(RC - 0.035, 0.035, 6, 64), new THREE.Matrix4().compose(FQ.at(s, 0, 0), zq, V(1, 1, 0.6)));
      for (let i = 0; i < 36; i++) {
        const t = i / 36 * 2 * Math.PI;
        box(B.gray, FQ.at(s + (s < um0 ? 0.02 : -0.02), Math.cos(t) * (RC - 0.035), Math.sin(t) * (RC - 0.035)), 0.012, 0.016, 0.016);
      }
    }
    // 船外への扉（内側へ開く、気密の扉。Wikipedia）: 奥の板のまん中の、暗い灰色の丸い扉。縁の輪と、放射状の補強、取っ手
    const ar = 0.5;
    B.frame.add(new THREE.TorusGeometry(ar + 0.035, 0.04, 8, 48), new THREE.Matrix4().compose(FQ.at(cl1 - 0.02, 0, 0), zq, V(1, 1, 1)));
    B.gray.add(new THREE.RingGeometry(0.02, ar + 0.04, 48, 4), back.clone().setPosition(FQ.at(cl1 - 0.005, 0, 0)));
    for (let i = 0; i < 8; i++) {
      const t = (i + 0.5) / 8 * 2 * Math.PI, c = Math.cos(t), s2 = Math.sin(t);
      B.dark.add(...strut(FQ.at(cl1 - 0.025, c * 0.12, s2 * 0.12), FQ.at(cl1 - 0.025, c * (ar - 0.04), s2 * (ar - 0.04)), 0.014, 6));
    }
    B.metal.add(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 24), new THREE.Matrix4().compose(FQ.at(cl1 - 0.04, 0, 0), new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), FQ.u), V(1, 1, 1)));
    for (const a of [-0.3, 0.3]) tube(B.metal, [FQ.at(cl1 - 0.01, a, -0.1), FQ.at(cl1 - 0.08, a, -0.1), FQ.at(cl1 - 0.08, a, 0.1), FQ.at(cl1 - 0.01, a, 0.1)], 0.014, 6);
    // 天井の灯り 1 つ（灯りの光は、まわりの壁と小物の頂点に焼く）
    const down = FQ.w.clone().negate();
    {
      const c0 = FQ.at(um0, 0, RC - 0.04);
      box(B.gray, c0, 0.06, 0.18, 0.5, new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(FQ.w, FQ.v, FQ.u)));
      const P = (x, y) => FQ.at(um0 + x, y, RC - 0.075);
      quad(B.lamp, P(-0.22, -0.06), P(0.22, -0.06), P(0.22, 0.06), P(-0.22, 0.06), undefined, down);
      light.lamps.push(FQ.at(um0, 0, RC - 0.25));
    }
    // 銀色の手すり（右上の壁に、軸に沿って）
    {
      const t = 0.75, a = Math.sin(t) * RC, b = Math.cos(t) * RC, k = 0.86;
      handrail(FQ.at(cl0 + 0.4, a, b), FQ.at(cl0 + 0.4, a * k, b * k), FQ.at(cl1 - 0.4, a * k, b * k), FQ.at(cl1 - 0.4, a, b));
    }
    // 命綱をつなぐ盤: 床の側の、白い箱。つなぎ口が 2 つ
    const uq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(FQ.v, FQ.u, FQ.w));   // 右手系（v × u = w）
    B.casing.add(softBox(0.7, 0.45, 0.2, 0.02), new THREE.Matrix4().compose(FQ.at(um0 + 0.15, 0, -RC + 0.18), uq, V(1, 1, 1)));
    for (const a of [-0.18, 0.18]) B.metal.add(...strut(FQ.at(um0 + 0.1, a, -RC + 0.27), FQ.at(um0 + 0.1, a, -RC + 0.36), 0.035, 12));
    // 命綱 2 本: 盤から出て、壁に沿って大きく輪を描く（白い覆いに、赤い線）。留め帯は、ベージュの布
    for (const side of [-1, 1]) {
      const pts = [];
      for (let i = 0; i <= 14; i++) {
        const t = i / 14, ang = -Math.PI / 2 + side * (0.25 + 2.6 * t), r = RC - 0.07 - 0.03 * Math.sin(t * Math.PI);
        pts.push(FQ.at(um0 + 0.1 - 0.5 * Math.sin(t * Math.PI) * side * 0.6 + 0.2 * t, Math.cos(ang) * r, Math.sin(ang) * r));
      }
      pts.unshift(FQ.at(um0 + 0.1, side * 0.18, -RC + 0.36));
      tube(B.suit, pts, 0.045, 10);
      tube(B.red, pts.map(p => p.clone().addScaledVector(FQ.u, 0.046)), 0.008, 5);
      tube(B.red, pts.map(p => p.clone().addScaledVector(FQ.u, -0.046)), 0.008, 5);
      for (const k of [4, 9]) {
        const d = pts[k + 1].clone().sub(pts[k]).normalize();
        B.hood.add(new THREE.CylinderGeometry(0.056, 0.056, 0.05, 12), new THREE.Matrix4().compose(pts[k], new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d), V(1, 1, 1)));
      }
    }
    // 留めた荷袋 1 つ（左上の壁）
    // （向きの 3 本は右手系: 軸 × 壁に沿う向き = 壁から軸へ向かう向き）
    const vw = (a, b) => FQ.v.clone().multiplyScalar(a).addScaledVector(FQ.w, b);
    cargo(FQ.at(cl0 + 0.55, -0.6 * (RC - 0.02), 0.8 * (RC - 0.02)), FQ.u, vw(0.8, 0.6), vw(0.6, -0.8), 0.5, 0.4, 0.25);
  }

  /**
   * 宇宙服（船外活動用の EMU）。o = 両足の間の床の点、up = 頭の向き、front = 胸の向き。写真（iss058e015358・iss046e025801）の
   * 外形: 硬い胴（上半身）と背中の生命維持装置の箱、胸の操作盤、首の輪と丸いヘルメット（日よけは金色）、布の腕と脚。
   * hood: ヘルメットにベージュの布の覆いを掛ける。stripe: 脚に赤い帯（2 人の服を見分ける印）。寸法は写真からの目測
   */
  function emu(o, up, front, { hood = false, stripe = false } = {}) {
    const side = new THREE.Vector3().crossVectors(up, front);
    const P = (x, y, z) => o.clone().addScaledVector(side, x).addScaledVector(up, y).addScaledVector(front, z);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, front));
    const at = (p, sx, sy, sz) => new THREE.Matrix4().compose(p, q, V(sx, sy, sz));
    const limb = (pts, r) => {
      for (let i = 0; i + 1 < pts.length; i++) B.suit.add(...strut(pts[i], pts[i + 1], r, 14));
      for (const p of pts) B.suit.add(new THREE.SphereGeometry(r * 1.04, 14, 10), new THREE.Matrix4().setPosition(p));
    };
    // 背中の生命維持装置と、胴
    B.suit.add(softBox(0.58, 0.72, 0.24, 0.05), at(P(0, 1.3, -0.25), 1, 1, 1));
    B.suit.add(new THREE.SphereGeometry(0.5, 24, 16), at(P(0, 1.33, 0.02), 0.6, 0.56, 0.42));
    B.gray.add(softBox(0.3, 0.13, 0.13, 0.025), at(P(0, 1.22, 0.24), 1, 1, 1));            // 胸の操作盤
    // 首の輪とヘルメット（日よけを下ろした金色の面。覆いを掛けた服は、布の袋）
    B.metal.add(new THREE.CylinderGeometry(0.15, 0.15, 0.05, 24), at(P(0, 1.6, 0.04), 1, 1, 1));
    if (hood) B.hood.add(new THREE.SphereGeometry(0.21, 24, 16), at(P(0, 1.77, 0.05), 1, 1.05, 1));
    else {
      B.suit.add(new THREE.SphereGeometry(0.19, 24, 16), at(P(0, 1.77, 0.03), 1, 1.05, 1));
      B.visor.add(new THREE.SphereGeometry(0.195, 24, 16, Math.PI * 0.12, Math.PI * 0.76, Math.PI * 0.22, Math.PI * 0.42), at(P(0, 1.77, 0.03), 1, 1.05, 1));
      for (const s of [-1, 1]) B.gray.add(...strut(P(s * 0.19, 1.86, 0.0), P(s * 0.19, 1.86, 0.12), 0.03, 10));   // ヘルメットの灯り
    }
    // 腕（肩 → ひじ → 手首）と手袋
    for (const s of [-1, 1]) {
      limb([P(s * 0.31, 1.45, 0.02), P(s * 0.37, 1.16, 0.08), P(s * 0.3, 0.96, 0.22)], 0.072);
      B.gray.add(softBox(0.09, 0.14, 0.06, 0.025), at(P(s * 0.29, 0.88, 0.25), 1, 1, 1));
    }
    // 腰と脚（腰 → ひざ → 足首）と靴
    B.suit.add(new THREE.SphereGeometry(0.5, 20, 12), at(P(0, 1.0, 0.0), 0.46, 0.3, 0.34));
    for (const s of [-1, 1]) {
      limb([P(s * 0.12, 0.92, 0.0), P(s * 0.13, 0.5, 0.04), P(s * 0.12, 0.13, 0.0)], 0.085);
      B.suit.add(softBox(0.13, 0.11, 0.28, 0.04), at(P(s * 0.12, 0.055, 0.05), 1, 1, 1));
      if (stripe) for (const y of [0.72, 0.3]) B.red.add(new THREE.CylinderGeometry(0.091, 0.091, 0.04, 16, 1, true), at(P(s * 0.125, y, 0.02), 1, 1, 1));
    }
    // 壁に留める支え（背中の箱から壁へ）
    B.metal.add(...strut(P(0, 1.3, -0.37), P(0, 1.3, -0.47), 0.03, 8));
    light.shadow(P(0, 1.1, -0.47), front, 0.6, 1.6, 0.15, 0.6, 0.2);
  }

  // ---- 道筋（目が動ける線分。分かれ道で切ってある）----
  const U = V(ux, Y0, 0), Hn = V(hx, Y0, 0), N = V(ux, Y0, L.node3Z);
  rail(V(L.unity[0] + END + 0.45, Y0, 0), U);
  rail(U, Hn);
  rail(Hn, V(L.harmony[1] - END - 0.45, Y0, 0));
  rail(U, N);
  rail(N, V(ux, Y0, L.node3[0] + END + 0.4));
  rail(N, L.cupolaEye.clone());
  const K = V(hx, Y0, -L.elmS);
  rail(Hn, K);
  rail(K, V(hx, Y0, L.kibo[0] + END + 0.6));
  rail(K, FE.at(elmS1 - 0.6, 0, 0));
  rail(N, FP.at(pmmS1 - 0.6, 0, 0));
  rail(U, FQ.at(cl1 - 0.5, 0, 0));
  rail(Hn, V(hx, Y0, L.columbus[1] - END - 0.8));

  // ---- 材質ごとにまとめる ----
  const map = light.bake();
  for (const k of Object.keys(B)) {
    if (!B[k].p.length) continue;
    const mesh = B[k].mesh(M[k]);
    if (!['screen', 'display', 'labDisplay', 'glass'].includes(k)) light.shade(mesh, B[k], map);
    if (k === 'glass') mesh.renderOrder = 2;
    group.add(mesh);
  }

  light.install(group);

  const az = { fwd: 0, port: -Math.PI / 2, stbd: Math.PI / 2, aft: Math.PI };
  const level = Math.PI / 2 - 0.06;
  const places = [
    { id: 'cupola', name: 'キューポラ', eye: L.cupolaEye.clone(), az: 0, tilt: 0.92 },
    { id: 'node3', name: 'トランクウィリティ', eye: V(ux, Y0, -4.2), az: az.port, tilt: level },
    { id: 'node1', name: 'ユニティ', eye: V(ux - 1.0, Y0, 0), az: az.fwd, tilt: level },
    { id: 'lab', name: 'デスティニー', eye: V(L.destiny[0] + 1.6, Y0, 0), az: az.fwd, tilt: level },
    { id: 'node2', name: 'ハーモニー', eye: V(L.harmony[0] + 1.2, Y0, 0), az: az.fwd, tilt: level },
    { id: 'jem', name: 'きぼう', eye: V(hx, Y0, L.kibo[1] - 1.6), az: az.port, tilt: level },
    // 保管室は、船内実験室の天井より上（通り道と保管室の中）にいる時だけ「いまいる場所」にする
    { id: 'elm', name: '船内保管室', eye: FE.at(elmS1 - 0.7, 0, 0), az: az.port, tilt: 0.45,
      zone: new THREE.Box3(V(hx - HW, Y0 + HW, -L.elmS - HW), V(hx + HW, Y0 + L.elm[1], -L.elmS + HW)) },
    { id: 'columbus', name: 'コロンバス', eye: V(hx, Y0, L.columbus[0] + 1.4), az: az.stbd, tilt: level },
    // レオナルドは、トランクウィリティの前の面より先（通り道とモジュールの中）にいる時だけ
    { id: 'pmm', name: 'レオナルド', eye: FP.at(pmmS0 + 0.5, 0, 0), az: az.fwd, tilt: level,
      zone: new THREE.Box3(V(ux + HW, Y0 - HW, L.node3Z - HW), V(ux + L.pmm[1], Y0 + HW, L.node3Z + HW)) },
    // クエストは、ユニティの右舷の面より先（通り道・機器室・クルーロック）にいる時だけ
    { id: 'quest', name: 'クエスト', eye: FQ.at(qS0 + 0.15, 0, 0.1), az: az.stbd, tilt: level,
      zone: new THREE.Box3(V(ux - HW, Y0 - HW, HW), V(ux + HW, Y0 + HW, L.crewLock[1])) },
  ];

  return {
    group, rails, places,
    /** 窓のある場所の一覧（確認用）: デスティニーの床の窓の位置 */
    labWindow: V(labWindowX, Y0, 0),
    setCabinLight(level) {
      light.setCabinLight(level);
      M.display.emissive.setRGB(1, 0.92 + 0.08 * level, 0.80 + 0.20 * level);
      M.display.emissiveIntensity = 0.58 + 0.17 * level;
      M.labDisplay.emissive.copy(M.display.emissive);
      M.labDisplay.emissiveIntensity = 0.75 + 0.07 * (1 - level);
      M.screen.emissiveIntensity = 0.31 + 0.19 * level;
    },
    update(dt, time, { earthLight = 0 } = {}) { light.setEarthLight(earthLight); },
  };
}
function roundedCircle(r, n) {
  return Array.from({ length: n }, (_, i) => [r * Math.cos(i / n * 2 * Math.PI), r * Math.sin(i / n * 2 * Math.PI)]);
}
