// アルテミス II の機体（SLS Block 1 ＋ Orion）・発射台・コックピットの 3D モデル。
//
// どれも Three.js の形状から手で組んである（外部のモデル・画像は使わない。模様は canvas に描く）。
// 近景のシーン（js/render/engine.js の localScene、単位はメートル）に置く前提で、寸法は実物に合わせてある。
// ロゴや文字は入れていない。
//
// 機体の座標: +Y が機首、原点はコア段の底（エンジン取り付け面）の中心。SRB は ±X、発射台の塔は −Z の側。

import * as THREE from '../../vendor/three/three.module.js';
import {
  LOGDEPTH_VERT_PARS, LOGDEPTH_VERT, LOGDEPTH_FRAG_PARS, LOGDEPTH_FRAG, NOISE_GLSL,
} from '../render/engine.js';
import { Plume, createGlowTexture } from './plumes.js';
import {
  rng, canvasTexture, mottle, Builder, TRS, strut, revolve, domeProfile, ogiveProfile, windowShape,
} from './kit.js';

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
/**
 * 窓 4 枚の並びの中心の方位 [rad]（機体の軸のまわり。0 = +X、π/2 = +Z。位置は (cos, ·, sin)）。側面のハッチ（−Z、発射台で
 * 塔の側）から 97° 回った向き（機内の配置 js/mission/cockpit.js と同じ）。+X から 約 7° で、+Z ではない。
 * 飛行中の姿勢（js/mission/view.js）は、この向きを「窓の側」として目標へ向ける
 */
export const WINDOW_AZ = -Math.PI / 2 + 97 * Math.PI / 180;
const FBC_Y = 85.4;               // クルーモジュールの前方の覆い（forward bay cover）の継ぎ目の高さ（写真からの目測）
const CM_WATERLINE = CM_BASE + 0.1;   // 着水して浮いた時の水面の高さ（写真 KED01-0300 では、円錐の下の縁が水面にある）
const SRB_R = 1.855;              // SRB の半径（直径 3.71 m）
const SRB_X = 6.35;               // SRB の軸の位置
const FAIRING_R = 2.53;


// ---------------------------------------------------------------------------
// 模様（canvas に描く）と材質
// ---------------------------------------------------------------------------
let _mats = null;
function materials() {
  if (_mats) return _mats;

  // 周囲の映り込み用の、ごく簡単な環境（上は暗い宇宙、水平に淡い明るみ、下は地球の青い照り返し）。
  // 金属の質感（銀色の反射テープ・ノズル）は、映り込むものが無いと真っ黒になる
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
    // 市松の目印（写真測量用）: ブースターの側面に縦に並ぶ（発射台の上の写真 KSC-01282026-Artemis II_Moon Shots-12）
    const cell = w / 16;
    for (const v0 of [0.105, 0.2, 0.33, 0.47, 0.6, 0.74]) for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      if ((a + b) % 2 === 0) {
        ctx.fillRect(w * 0.25 + a * cell, yOf(v0) + b * cell, cell, cell);
        ctx.fillRect(w * 0.75 + a * cell, yOf(v0) + b * cell, cell, cell);
      }
    }
    ctx.fillRect(w * 0.5 - cell * 0.5, yOf(0.80), cell, cell * 3);
  }, { repeat: false });
  srb.wrapS = THREE.RepeatWrapping;

  // クルーモジュール: 耐熱タイルの上に貼った銀色の反射テープ（飛行中の写真 art002e004357）。
  // 大きな板が段ごとに並び（継ぎ目は細い線）、継ぎ目に沿って小さな黒い印（タイルのすき間の詰め物・留め具の穴）が
  // 点々と並ぶ。板ごとに、銀の色合いが青緑・紫へ少しずれる（薄膜の虹色は材質の iridescence で足す）。1 枚 = 1.3 m
  const tile = canvasTexture(512, 512, (ctx, w, h) => {
    const r = rng(41);
    ctx.fillStyle = '#c3ccd2'; ctx.fillRect(0, 0, w, h);
    const rows = 4, rh = h / rows;
    for (let j = 0; j < rows; j++) {
      let x = -r() * 120;
      while (x < w) {
        const pw = 110 + r() * 110, q = r(), l = 192 + r() * 22;
        const col = q < 0.3 ? [l - 6, l + 2, l + 6] : q < 0.5 ? [l, l - 2, l + 6] : [l, l + 2, l + 4];
        ctx.fillStyle = `rgb(${col[0] | 0},${col[1] | 0},${col[2] | 0})`;
        // 端をまたぐ板は反対側にも描く（継ぎ目が出ないように）
        for (const dx of [0, w]) ctx.fillRect(x - dx, j * rh, pw, rh);
        ctx.fillStyle = 'rgba(30,36,46,0.55)';
        for (const dx of [0, w]) ctx.fillRect(x - dx, j * rh, 1.5, rh);
        x += pw;
      }
    }
    mottle(ctx, w, h, r, 260, q => { const l = 170 + q() * 70; return [l, l + 6, l + 12]; }, 0.12, 6, 40);
    // 板の中の細かな筋（テープの重ね目）
    for (let i = 0; i < 240; i++) { ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(40,50,60,0.10)'; ctx.fillRect(r() * w, r() * h, 8 + r() * 40, 1); }
    // 段の継ぎ目と、それに沿う黒い印の列
    for (let j = 0; j <= rows; j++) {
      const y = j * rh;
      ctx.fillStyle = 'rgba(28,32,40,0.65)'; ctx.fillRect(0, y - 1, w, 2);
      ctx.fillStyle = 'rgba(16,18,24,0.85)';
      for (let x = r() * 10; x < w; x += 11 + r() * 3) {
        if (r() < 0.82) ctx.fillRect(x, y + 4, 3, 4);
        if (r() < 0.5) ctx.fillRect(x + 5, y - 9, 3, 4);
      }
    }
    // 板の中に散らばる印
    for (let i = 0; i < 90; i++) { ctx.fillStyle = 'rgba(16,18,24,0.8)'; ctx.fillRect(r() * w, r() * h, 3, 3 + r() * 3); }
    for (let i = 0; i < 60; i++) { ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillRect(r() * w, r() * h, 2, 2); }
  });

  // 白い多層断熱材（ESM の上下の帯と底面。飛行中の写真 art002e012489 では白い。縫い目の格子と、しわ）
  const mliWhite = canvasTexture(256, 256, (ctx, w, h) => {
    const r = rng(59);
    ctx.fillStyle = '#e4e4e0'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 300; i++) {
      const x = r() * w, y = r() * h, s = 8 + r() * 30;
      ctx.fillStyle = r() < 0.5 ? `rgba(255,255,255,${(0.2 + r() * 0.3).toFixed(3)})` : `rgba(120,120,116,${(0.08 + r() * 0.16).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(x + (r() - 0.5) * s, y + (r() - 0.5) * s); ctx.lineTo(x + (r() - 0.5) * s, y + (r() - 0.5) * s); ctx.lineTo(x + (r() - 0.5) * s, y + (r() - 0.5) * s);
      ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(110,110,104,0.45)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    for (let k = 0; k < 4; k++) {
      ctx.beginPath(); ctx.moveTo(k * w / 4 + 0.5, 0); ctx.lineTo(k * w / 4 + 0.5, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k * h / 4 + 0.5); ctx.lineTo(w, k * h / 4 + 0.5); ctx.stroke();
    }
    ctx.setLineDash([]);
  });

  // 太陽電池パドル: 左半分が表（セル）、右半分が裏。
  // 表は、飛行中の写真（art002e012489）では黒に近いセルが細かく並び、セルの間の配線が細い金色の線に見える。
  // パネル 1 枚の中は、縦の太い区切りで 3 列に分かれ、ところどころに明るい小さな四角（配線の端子）がある
  const solar = canvasTexture(512, 256, (ctx, w, h) => {
    const r = rng(67), hw = w / 2;
    ctx.fillStyle = '#3a3a3c'; ctx.fillRect(0, 0, hw, h);              // 縁の枠（暗い灰色）
    const g = ctx.createLinearGradient(0, 0, hw, h);
    g.addColorStop(0, '#0c0d12'); g.addColorStop(1, '#16171f');
    ctx.fillStyle = g; ctx.fillRect(6, 6, hw - 12, h - 12);
    const nx = 24, ny = 14, cw = (hw - 12) / nx, ch = (h - 12) / ny;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      ctx.fillStyle = `rgba(${30 + r() * 20 | 0},${34 + r() * 20 | 0},${52 + r() * 30 | 0},${(0.15 + r() * 0.2).toFixed(3)})`;
      ctx.fillRect(6 + i * cw + 0.6, 6 + j * ch + 0.6, cw - 1.2, ch - 1.2);
    }
    ctx.strokeStyle = 'rgba(168,136,84,0.45)'; ctx.lineWidth = 0.8;
    for (let i = 0; i <= nx; i++) { ctx.beginPath(); ctx.moveTo(6 + i * cw, 6); ctx.lineTo(6 + i * cw, h - 6); ctx.stroke(); }
    for (let j = 0; j <= ny; j++) { ctx.beginPath(); ctx.moveTo(6, 6 + j * ch); ctx.lineTo(hw - 6, 6 + j * ch); ctx.stroke(); }
    ctx.fillStyle = '#4a4a4e';
    for (const k of [1, 2]) ctx.fillRect(6 + k * (hw - 12) / 3 - 2, 6, 4, h - 12);
    ctx.fillStyle = 'rgba(214,196,150,0.85)';
    for (let k = 0; k < 14; k++) ctx.fillRect(10 + r() * (hw - 24), 10 + r() * (h - 24), 3, 3);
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

  // ESM の放熱板: 白い板が縦に並び、細い横の溝（ルーバー）と留め具がある
  const radiator = canvasTexture(512, 512, (ctx, w, h) => {
    const r = rng(83);
    ctx.fillStyle = '#e6e7e3'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 160, q => [205 + q() * 30, 207 + q() * 30, 204 + q() * 30], 0.12, 14, 70);
    ctx.fillStyle = 'rgba(70,74,82,0.16)';
    for (let y = 6; y < h; y += 8) ctx.fillRect(0, y, w, 1);
    ctx.strokeStyle = 'rgba(40,42,48,0.5)'; ctx.lineWidth = 2;
    for (let k = 0; k <= 4; k++) { ctx.beginPath(); ctx.moveTo(k * w / 4 + 1, 0); ctx.lineTo(k * w / 4 + 1, h); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(w, 2); ctx.moveTo(0, h - 2); ctx.lineTo(w, h - 2); ctx.stroke();
    ctx.fillStyle = 'rgba(60,62,68,0.5)';
    for (let k = 0; k < 4; k++) for (let j = 0; j < 6; j++) { ctx.beginPath(); ctx.arc(k * w / 4 + 12, 20 + j * 92, 2.5, 0, Math.PI * 2); ctx.fill(); ctx.beginPath(); ctx.arc((k + 1) * w / 4 - 10, 20 + j * 92, 2.5, 0, Math.PI * 2); ctx.fill(); }
  });

  // 移動式発射台の床: 鋼板の継ぎ目、すべり止めの縞、汚れ、排気でこげた跡
  const deckTex = canvasTexture(1024, 1024, (ctx, w, h) => {
    const r = rng(89);
    ctx.fillStyle = '#6f747b'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 500, q => { const l = 80 + q() * 70; return [l, l + 2, l + 6]; }, 0.2, 14, 90);
    mottle(ctx, w, h, r, 120, () => [38, 34, 30], 0.22, 30, 140);
    ctx.strokeStyle = 'rgba(20,22,26,0.6)'; ctx.lineWidth = 2;
    for (let k = 0; k <= 8; k++) {
      ctx.beginPath(); ctx.moveTo(k * w / 8, 0); ctx.lineTo(k * w / 8, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, k * h / 8); ctx.lineTo(w, k * h / 8); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(190,194,200,0.35)';
    for (let k = 0; k < 8; k++) for (let j = 0; j < 8; j++) for (const [dx, dy] of [[8, 8], [120, 8], [8, 120], [120, 120]]) ctx.fillRect(k * 128 + dx - 2, j * 128 + dy - 2, 4, 4);
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = `rgba(25,22,18,${(0.05 + r() * 0.1).toFixed(3)})`;
      ctx.fillRect(r() * w, r() * h, 2 + r() * 6, 40 + r() * 160);
    }
  });

  // 移動式発射台の台座の側面: 明るい灰色の縦長のパネル（1 枚の絵が横 12 m・高さ 7.6 m）。継ぎ目、上下の帯、雨だれの汚れ
  const mlSideTex = canvasTexture(512, 256, (ctx, w, h) => {
    const r = rng(97);
    ctx.fillStyle = '#a3a8ad'; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 160, q => { const l = 150 + q() * 40; return [l, l + 3, l + 7]; }, 0.18, 10, 60);
    ctx.fillStyle = 'rgba(70,74,80,0.55)';
    for (let k = 0; k <= 8; k++) ctx.fillRect(k * w / 8 - 1, 0, 2, h);
    ctx.fillStyle = 'rgba(80,84,90,0.6)';
    ctx.fillRect(0, 10, w, 3); ctx.fillRect(0, h - 14, w, 3);
    for (let i = 0; i < 60; i++) {
      ctx.fillStyle = `rgba(60,58,52,${(0.04 + r() * 0.08).toFixed(3)})`;
      ctx.fillRect(r() * w, 13 + r() * 20, 1 + r() * 3, 30 + r() * 120);
    }
  });

  // 再突入の後のクルーモジュールの外装（回収の写真 KSC-20260411-KED01-0300・0232）: 銀色の反射テープが焼けて、
  // 下の黒い耐熱タイルが出ている。タイルの目地の格子に、焼け残った銀色のまだらと、タイルのすき間の白い詰め物が点々と残る
  const charred = canvasTexture(512, 512, (ctx, w, h) => {
    const r = rng(131);
    ctx.fillStyle = '#26221f'; ctx.fillRect(0, 0, w, h);
    const tw = 64, th = 48;
    for (let j = 0; j < h / th; j++) {
      for (let i = 0; i < w / tw; i++) {
        const l = 28 + r() * 22, warm = r() * 8;
        ctx.fillStyle = `rgb(${l + warm | 0},${l + warm * 0.5 | 0},${l - 2 | 0})`;
        ctx.fillRect(i * tw + 1, j * th + 1, tw - 2, th - 2);
      }
    }
    // 焼け残った銀色のテープ（ちぎれた形のまだら）
    for (let k = 0; k < 70; k++) {
      const x = r() * w, y = r() * h, s = 6 + r() * 34, l = 150 + r() * 60;
      ctx.fillStyle = `rgba(${l | 0},${l + 4 | 0},${l + 8 | 0},${(0.45 + r() * 0.45).toFixed(3)})`;
      ctx.beginPath();
      const n = 5 + (r() * 4 | 0);
      for (let q = 0; q < n; q++) {
        const a = q / n * Math.PI * 2, rr = s * (0.4 + r() * 0.6);
        ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.6);
      }
      ctx.closePath(); ctx.fill();
    }
    mottle(ctx, w, h, r, 120, q => { const l = 10 + q() * 30; return [l + 6, l + 2, l]; }, 0.35, 10, 50);
    // 目地（細い黒い線）と、白い詰め物の点
    ctx.fillStyle = 'rgba(8,8,8,0.8)';
    for (let x = 0; x <= w; x += tw) ctx.fillRect(x - 1, 0, 2, h);
    for (let y = 0; y <= h; y += th) ctx.fillRect(0, y - 1, w, 2);
    for (let k = 0; k < 260; k++) {
      ctx.fillStyle = `rgba(225,222,214,${(0.5 + r() * 0.5).toFixed(3)})`;
      const x = Math.round(r() * w / tw) * tw, y = r() * h;
      if (r() < 0.5) ctx.fillRect(x - 2, y, 4, 3 + r() * 6); else ctx.fillRect(r() * w, Math.round(y / th) * th - 2, 3 + r() * 7, 4);
    }
  });

  // 主パラシュート・減速用パラシュートの布（オレンジと白。回収の写真 KSC-20260410-PH-JMB01_0001）。
  // 横（u）が周方向の布（ゴア）、縦（v）が下の縁（0）→ 頂部（1）。オレンジと白の幅の広い帯（1 周に 20 本。ゴア 2 枚ずつ）が
  // 下の縁から頂部まで通り、中ほどの 1 段だけ色が入れ替わる。段とゴアの縫い目は細く明るい線（写真では格子が淡く見えるだけ）。
  // 下から 3 段目に青い小さな四角（帯の数・入れ替わる段は写真からの目測）
  const chute = canvasTexture(1024, 256, (ctx, w, h) => {
    const r = rng(137), gores = 40, rings = 9, gw = w / gores, rh = h / rings;
    for (let j = 0; j < rings; j++) {
      const flip = j === 4 ? 1 : 0;
      for (let i = 0; i < gores; i++) {
        const orange = ((i >> 1) + flip) % 2 === 0;
        const l = r() * 8;
        ctx.fillStyle = orange ? `rgb(${226 + l | 0},${92 + l | 0},${44 + l * 0.5 | 0})` : `rgb(${240 + l * 0.4 | 0},${238 + l * 0.4 | 0},${232 | 0})`;
        ctx.fillRect(i * gw, h - (j + 1) * rh, gw, rh);
      }
    }
    ctx.fillStyle = 'rgba(200,190,180,0.45)';
    for (let j = 1; j < rings; j++) ctx.fillRect(0, h - j * rh - 1, w, 1.5);
    ctx.fillStyle = 'rgba(150,140,130,0.3)';
    for (let i = 0; i <= gores; i++) ctx.fillRect(i * gw - 0.5, 0, 1, h);
    ctx.fillStyle = '#2f5aa8';
    for (let i = 1; i < gores; i += 4) ctx.fillRect(i * gw + gw * 0.25, h - 2.6 * rh, gw * 0.5, rh * 0.35);
  });

  // 起こすための浮き袋（オレンジ色の球。写真 KSC-20260411-KED01-0300）: 縦の縫い目と、白いひもの網
  const bag = canvasTexture(256, 128, (ctx, w, h) => {
    const r = rng(139);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    // 写真では日に透けて鮮やかな赤橙に見える（濃いれんが色にならないよう、地を明るめに、むらを弱めに）
    g.addColorStop(0, '#ff4a26'); g.addColorStop(1, '#e8391b');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    mottle(ctx, w, h, r, 60, () => [190, 45, 15], 0.1, 6, 30);
    ctx.fillStyle = 'rgba(120,25,8,0.6)';
    for (let i = 0; i < 12; i++) ctx.fillRect(i * w / 12, 0, 1.5, h);
    // 白いひも: 上半分に、ジグザグの網
    ctx.strokeStyle = 'rgba(245,240,235,0.95)'; ctx.lineWidth = 2;
    for (const y0 of [h * 0.2, h * 0.36]) {
      ctx.beginPath();
      for (let i = 0; i <= 12; i++) ctx.lineTo(i * w / 12, y0 + (i % 2 ? 9 : -9));
      ctx.stroke();
    }
    ctx.beginPath(); for (let i = 0; i < 6; i++) { ctx.moveTo(i * w / 6 + 5, 0); ctx.lineTo(i * w / 6 + 5, h * 0.2 - 9); } ctx.stroke();
  }, { repeat: false });
  bag.wrapS = THREE.RepeatWrapping;

  // ドッキングの目標（ISS の目標に似た形。黒い板に、白い輪と十字）
  const target = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#e8e8e4'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#0d0d0f'; ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.47, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#f2f2ee'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.36, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.18, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#f2f2ee';
    ctx.fillRect(w / 2 - 3, h * 0.08, 6, h * 0.2); ctx.fillRect(w / 2 - 3, h * 0.72, 6, h * 0.2);
    ctx.fillRect(w * 0.08, h / 2 - 3, w * 0.2, 6); ctx.fillRect(w * 0.72, h / 2 - 3, w * 0.2, 6);
  }, { repeat: false });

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
    nozzle: std({ color: 0x34373c, roughness: 0.4, metalness: 0.85, envMapIntensity: 0.9 }),
    harness: std({ color: 0xc27a55, roughness: 0.75, metalness: 0.05, envMapIntensity: 0.3 }),
    // 姿勢制御スラスターのノズル: 写真では青みのある金属
    rcsNozzle: std({ color: 0x7f90a6, roughness: 0.35, metalness: 0.6, envMapIntensity: 0.8 }),
    // 補助エンジンのノズル: 写真ではつやの少ない明るい灰色（暗い宇宙を映す金属にすると黒く沈む）
    auxNozzle: std({ color: 0xa9a7a4, roughness: 0.6, metalness: 0.15, envMapIntensity: 0.3 }),
    // ノズルの内側: 外より明るい、つやの無い面（開口の奥行きが分かるように）
    nozzleIn: std({ color: 0x8c7f74, roughness: 0.85, metalness: 0.1, envMapIntensity: 0.1, side: THREE.BackSide }),
    carbon: std({ color: 0x17181b, roughness: 0.55, metalness: 0.35, envMapIntensity: 0.5 }),
    blanket: std({ map: foam, color: 0xe8e2d2, roughness: 0.95, envMapIntensity: 0.08 }),
    radiatorPanel: std({ map: radiator, roughness: 0.32, metalness: 0.2, envMapIntensity: 0.6 }),
    deckPlate: std({ map: deckTex, roughness: 0.85, envMapIntensity: 0.08 }),
    mlSide: std({ map: mlSideTex, roughness: 0.7, metalness: 0.2, envMapIntensity: 0.25 }),
    pipe: std({ color: 0xb9bcc2, roughness: 0.5, metalness: 0.55, envMapIntensity: 0.5 }),
    hazard: std({ color: 0xd8a81e, roughness: 0.7, envMapIntensity: 0.1 }),
    base: std({ color: 0xb9b8b0, roughness: 0.85 }),
    black: std({ color: 0x0c0d0f, roughness: 0.9, envMapIntensity: 0.05, side: THREE.DoubleSide }),
    // 反射テープ: 見る角度で青緑〜紫に色づく（写真 art002e004357）のを、薄膜の干渉（iridescence）で出す
    tile: new THREE.MeshPhysicalMaterial({
      map: tile, envMap: env, envMapIntensity: 1.5, roughness: 0.3, metalness: 0.62,
      iridescence: 0.55, iridescenceIOR: 1.4, iridescenceThicknessMinimum: 260, iridescenceThicknessMaximum: 460,
    }),
    mliWhite: std({ map: mliWhite, bumpMap: mliWhite, bumpScale: 0.4, roughness: 0.6, metalness: 0.08, envMapIntensity: 0.35, side: THREE.DoubleSide }),
    heatShield: std({ color: 0x5a4c40, roughness: 0.92, envMapIntensity: 0.1 }),
    glass: std({ color: 0x05070a, roughness: 0.06, metalness: 0.95, envMapIntensity: 1.3 }),
    radiator: std({ map: white, roughness: 0.3, metalness: 0.15, envMapIntensity: 0.5 }),
    solar: std({ map: solar, roughness: 0.28, metalness: 0.45, envMapIntensity: 0.9 }),
    concrete: std({ map: concrete, roughness: 0.95, envMapIntensity: 0.05 }),
    towerSteel: std({ color: 0x8c9096, roughness: 0.7, metalness: 0.3, envMapIntensity: 0.25 }),
    deck: std({ map: white, color: 0x858a92, roughness: 0.85, envMapIntensity: 0.08 }),
    charred: std({ map: charred, roughness: 0.62, metalness: 0.35, envMapIntensity: 0.7 }),
    heatShieldBurnt: std({ color: 0x1e1a17, roughness: 0.95, envMapIntensity: 0.05 }),
    // 布は薄く、下から見上げると日に透けて明るい（機内からの写真）。透ける割合は推定
    chute: translucent(std({ map: chute, roughness: 0.85, envMapIntensity: 0.1, side: THREE.DoubleSide }), 1.0),
    bag: translucent(std({ map: bag, roughness: 0.5, envMapIntensity: 0.5 }), 0.9),
    target: std({ map: target, roughness: 0.6, envMapIntensity: 0.1 }),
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

/**
 * 回転体の面（円錐・円筒）の上に、面に沿わせて板を置く行列。a は周方向の角、y は高さ、r は y での半径、
 * slope は dr/dy（円筒は 0）、d は面から外への浮かせ量。板のローカルの +Z が外向きの法線、+Y が面に沿って上
 * （3 本の軸は右手系: t × u = n）
 */
function onSurface(a, y, r, slope, d = 0.01) {
  const cn = 1 / Math.hypot(1, slope), sn = -slope * cn;
  const n = new THREE.Vector3(Math.cos(a) * cn, sn, Math.sin(a) * cn);
  const t = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
  const u = new THREE.Vector3().crossVectors(n, t);
  return new THREE.Matrix4().makeBasis(t, u, n).setPosition(Math.cos(a) * r + n.x * d, y + n.y * d, Math.sin(a) * r + n.z * d);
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
  // 後部スカートの補強の輪と、縦の補強材
  for (const [y, r] of [[-2.3, 2.66], [-1.2, 2.53], [0.2, 2.2]]) rings.add(new THREE.TorusGeometry(r, 0.06, 8, 48), TRS(0, y, 0, Math.PI / 2, 0, 0));
  for (let k = 0; k < 16; k++) {
    const a = k / 16 * Math.PI * 2;
    rings.add(...strut(new THREE.Vector3(Math.cos(a) * 2.68, -2.45, Math.sin(a) * 2.68), new THREE.Vector3(Math.cos(a) * 2.2, 0.25, Math.sin(a) * 2.2), 0.045, 5));
  }
  // コア段への取り付け（後部の輪の金具と、前部の球の受け）
  rings.add(new THREE.BoxGeometry(0.5, 0.7, 1.3), TRS(-SRB_R - 0.12, 2.6, 0));
  rings.add(new THREE.SphereGeometry(0.42, 16, 12), TRS(-SRB_R - 0.05, 43.9, 0));
  // ノズルの出口の輪と、首振りの作動筒
  rings.add(new THREE.TorusGeometry(1.88, 0.05, 8, 40), TRS(0, -4.48, 0, Math.PI / 2, 0, 0));
  for (const a of [Math.PI / 4, -Math.PI / 4]) rings.add(...strut(new THREE.Vector3(Math.cos(a) * 2.3, -2.4, Math.sin(a) * 2.3), new THREE.Vector3(Math.cos(a) * 1.5, -3.3, Math.sin(a) * 1.5), 0.09, 8));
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
  inner.add(new THREE.Mesh(geo.body, M.srb), new THREE.Mesh(geo.rings, M.steel), new THREE.Mesh(geo.nozzle, M.nozzle),
    new THREE.Mesh(geo.nozzle, M.nozzleIn));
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
  const bells = nozzles.build();
  inner.add(new THREE.Mesh(bells, M.nozzle), new THREE.Mesh(bells, M.nozzleIn));
  // RS-25 の細部: ノズルを巻く補強の輪（冷却管をまとめる帯）、出口の輪、根元の断熱の覆い、配管
  const detail = new Builder(), blankets = new Builder();
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * 1.85, z = sz * 1.85;
    for (const [y, r] of [[-2.98, 1.2], [-2.3, 1.15], [-1.7, 1.03], [-1.1, 0.86], [-0.55, 0.67]]) detail.add(new THREE.TorusGeometry(r + 0.012, 0.028, 6, 32), TRS(x, y, z, Math.PI / 2, 0, 0));
    // 冷却材の配管（ノズルの外を斜めに下りる）と、首振りの作動筒 2 本
    detail.add(...strut(new THREE.Vector3(x + 0.45, 0.1, z), new THREE.Vector3(x + 1.16, -2.25, z + 0.2), 0.05, 6));
    detail.add(...strut(new THREE.Vector3(x - sx * 0.9, 0.0, z), new THREE.Vector3(x - sx * 0.62, -0.75, z), 0.06, 6));
    detail.add(...strut(new THREE.Vector3(x, 0.0, z - sz * 0.9), new THREE.Vector3(x, -0.75, z - sz * 0.62), 0.06, 6));
    blankets.add(new THREE.TorusGeometry(0.62, 0.2, 10, 24), TRS(x, 0.02, z, Math.PI / 2, 0, 0));
  }
  // 底面の耐熱の覆い（エンジンのまわりの白い布）と、外周の縁
  blankets.add(new THREE.CylinderGeometry(3.9, 3.9, 0.08, 48), TRS(0, -0.03, 0));
  detail.add(new THREE.TorusGeometry(3.93, 0.07, 8, 64), TRS(0, 0.0, 0, Math.PI / 2, 0, 0));
  inner.add(detail.mesh(M.darkSteel), blankets.mesh(M.blanket));
  // タンクの継ぎ目の帯（フランジ）と、与圧用の細い配管
  const flanges = new Builder();
  for (const y of [1.6, 40.2, 43.7, 50.5, 62.9, CORE_TOP]) flanges.add(new THREE.CylinderGeometry(CORE_R + 0.035, CORE_R + 0.035, 0.22, 64, 1, true), TRS(0, y, 0));
  for (const dx of [-0.5, 0.5]) flanges.add(new THREE.CylinderGeometry(0.06, 0.06, 55, 8), TRS(dx, 34, CORE_R + 0.1));
  inner.add(flanges.mesh(M.foamDark));
  // LVSA（橙の円錐）の丸い開口のふた: 黒い円板に、金属の縁。同じ向きに上下 2 つ（発射台の上の写真
  // KSC-01282026-Artemis II_Moon Shots-10。反対の側にもあるか、正確な位置と数は推定）
  {
    const slope = (ICPS_R + 0.02 - CORE_R) / (LVSA_TOP - CORE_TOP);
    const ports = new Builder(), rims = new Builder();
    for (const a of [Math.PI / 2, -Math.PI / 2]) {
      for (const y of [67.8, 71.4]) {
        const r = CORE_R + slope * (y - CORE_TOP);
        ports.add(new THREE.CircleGeometry(0.44, 28), onSurface(a, y, r, slope, 0.02));
        rims.add(new THREE.RingGeometry(0.43, 0.5, 28), onSurface(a, y, r, slope, 0.025));
      }
    }
    inner.add(ports.mesh(M.carbon), rims.mesh(M.darkSteel));
  }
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
  // Orion ステージアダプター（OSA）と宇宙船アダプターの内側の壁。Orion が離れた後、上からのぞくと見える
  inner.add(new THREE.Mesh(revolve([[ICPS_R - 0.03, ICPS_TOP], [2.67, OSA_TOP], [FAIRING_R - 0.04, SA_TOP]], { flip: true, seg: 48 }), M.darkSteel));
  // OSA の底の隔壁（diaphragm）: 炭素繊維の浅い皿で、アダプターの中を下の段から仕切る（NASA「Orion Stage Adapter」
  // https://www.nasa.gov/reference/sls-space-launch-system-orion-stage-adapter 、写真 1301443 では黒っぽい皿形）。
  // これで ICPS の上端が閉じる（ふたが無いと、機内からのぞいた時に、中の支柱やタンクが見えていた）。皿の深さは推定
  const dish = [];
  for (let i = 0; i <= 12; i++) { const r = (ICPS_R - 0.04) * (1 - i / 12); dish.push([r, ICPS_TOP + 0.05 - 0.45 * (1 - (r / (ICPS_R - 0.04)) ** 2)]); }
  inner.add(new THREE.Mesh(revolve(dish, { smooth: true, seg: 48 }), M.carbon));
  const DISH_Y = ICPS_TOP + 0.05 - 0.45;
  // ドッキングの目標 2 つ（NASA「Key Test Drive of Orion…」: 「a two-foot auxiliary target mounted inside the top of the
  // stage」と、側面のもう 1 つ。ISS の目標に似た形）。上の目標は隔壁の中央、側面の目標は液体水素タンクの +Z の面に置いた
  // （どちらも、取り付けの位置と形の細部は推定。側面の向きは、そばでの操縦の経路（view.js の PROX_KEYS）の +Z に合わせた）
  const tgt = new Builder(), post = new Builder();
  tgt.add(new THREE.CircleGeometry(0.305, 32), TRS(0, DISH_Y + 0.03, 0, -Math.PI / 2, 0, 0));
  tgt.add(new THREE.CircleGeometry(0.305, 32), onSurface(Math.PI / 2, 74.9, ICPS_R, 0, 0.06));
  // 目標の中央に立つ棒と、その先の十字（距離と向きの目安）
  post.add(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 8), TRS(0, DISH_Y + 0.18, 0));
  post.add(new THREE.BoxGeometry(0.2, 0.025, 0.025), TRS(0, DISH_Y + 0.33, 0));
  post.add(new THREE.BoxGeometry(0.025, 0.025, 0.2), TRS(0, DISH_Y + 0.33, 0));
  post.add(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 8), TRS(0, 74.9, ICPS_R + 0.2, Math.PI / 2, 0, 0));
  post.add(new THREE.BoxGeometry(0.2, 0.025, 0.025), TRS(0, 74.9, ICPS_R + 0.35));
  post.add(new THREE.BoxGeometry(0.025, 0.2, 0.025), TRS(0, 74.9, ICPS_R + 0.35));
  // 側面の目標の台（タンクの面から少し浮かせる）
  post.add(new THREE.CylinderGeometry(0.33, 0.33, 0.05, 24), TRS(0, 74.9, ICPS_R + 0.03, Math.PI / 2, 0, 0));
  // 超小型衛星（CubeSat）の放出器 4 つ: OSA の内側の壁に取り付ける（NASA の同じページ: アルテミス II は 4 機を OSA から放つ。
  // 取り付けの位置・向き・大きさは推定）
  const disp = new Builder();
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4;
    disp.add(new THREE.BoxGeometry(0.42, 0.38, 0.3), TRS(Math.cos(a) * 2.38, 77.25, Math.sin(a) * 2.38, 0, -a, 0));
    disp.add(new THREE.BoxGeometry(0.5, 0.06, 0.38), TRS(Math.cos(a) * 2.42, 77.02, Math.sin(a) * 2.42, 0, -a, 0));
  }
  inner.add(disp.mesh(M.steel));
  // 液体水素タンクの外の、縦の配線の覆いと、黒い市松の目印（写真 Moon Shots-10）
  const marks = new Builder();
  for (const [a, y] of [[0.3, 75.4], [Math.PI + 0.3, 75.4]]) {
    marks.add(new THREE.PlaneGeometry(0.34, 0.34), onSurface(a, y, ICPS_R, 0, 0.008));
    marks.add(new THREE.PlaneGeometry(0.34, 0.34), onSurface(a + 0.135, y - 0.34, ICPS_R, 0, 0.008));
  }
  inner.add(marks.mesh(M.black));
  for (const a of [Math.PI / 2 + 0.55, -Math.PI / 2 + 0.55]) {
    post.add(new THREE.CylinderGeometry(0.11, 0.11, 2.9, 12), TRS(Math.cos(a) * (ICPS_R + 0.1), 75.05, Math.sin(a) * (ICPS_R + 0.1)));
    post.add(new THREE.SphereGeometry(0.11, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), TRS(Math.cos(a) * (ICPS_R + 0.1), 76.5, Math.sin(a) * (ICPS_R + 0.1)));
  }
  inner.add(tgt.mesh(M.target), post.mesh(M.white));
  // RL10 のノズル（炭素複合材の長い延長ノズル）
  // 奥（スロートの先の燃焼室）は閉じる（開いたままだと、後ろからのぞいた時に向こうが透ける）
  const nozzle = revolve([[1.07, 62.9], [1.02, 63.6], [0.86, 64.5], [0.6, 65.4], [0.34, 66.2], [0.22, 66.6], [0.12, 66.74], [0.18, 66.9], [0.18, 67.02], [0, 67.02]], { smooth: true, seg: 36 });
  inner.add(new THREE.Mesh(nozzle, M.carbon), new THREE.Mesh(nozzle, M.nozzleIn));
  // RL10 の細部: 出口と継ぎ目の輪、燃焼室とターボポンプ、配管、首振りの作動筒
  const eng = new Builder();
  eng.add(new THREE.TorusGeometry(1.07, 0.03, 8, 48), TRS(0, 62.92, 0, Math.PI / 2, 0, 0));
  eng.add(new THREE.TorusGeometry(0.87, 0.025, 6, 40), TRS(0, 64.45, 0, Math.PI / 2, 0, 0));
  eng.add(new THREE.TorusGeometry(0.62, 0.025, 6, 32), TRS(0, 65.33, 0, Math.PI / 2, 0, 0));
  eng.add(new THREE.CylinderGeometry(0.2, 0.24, 0.5, 16), TRS(0, 66.8, 0));
  eng.add(new THREE.SphereGeometry(0.2, 14, 10), TRS(0.36, 66.75, 0.1));
  eng.add(new THREE.CylinderGeometry(0.13, 0.13, 0.5, 12), TRS(-0.34, 66.7, -0.12, 0, 0, 0.5));
  eng.add(...strut(new THREE.Vector3(0.36, 66.6, 0.1), new THREE.Vector3(0.5, 65.6, 0.3), 0.04, 6));
  eng.add(...strut(new THREE.Vector3(-0.34, 66.5, -0.12), new THREE.Vector3(-0.56, 65.5, -0.25), 0.04, 6));
  for (const a of [0.4, 0.4 + Math.PI / 2]) eng.add(...strut(new THREE.Vector3(Math.cos(a) * 0.9, 67.7, Math.sin(a) * 0.9), new THREE.Vector3(Math.cos(a) * 0.5, 65.9, Math.sin(a) * 0.5), 0.035, 6));
  inner.add(eng.mesh(M.steel));
  const plume = new Plume('rl10', [new THREE.Vector3(0, 62.9, 0)]);
  inner.add(plume.group);
  return { part, plume };
}

function buildFairing(M, k) {
  // パネル 3 枚は、すき間なく合わさる（継ぎ目の線だけが見える幅にする。広いと、向こうが透けて見える）
  const a0 = k * Math.PI * 2 / 3 + 0.003 + Math.PI / 6, a1 = (k + 1) * Math.PI * 2 / 3 - 0.003 + Math.PI / 6, am = (a0 + a1) / 2;
  const part = makePart(`fairing${k}`, new THREE.Vector3(Math.cos(am) * FAIRING_R, 81, Math.sin(am) * FAIRING_R));
  const geo = revolve([[FAIRING_R, SA_TOP], [FAIRING_R, CM_BASE]], { arc: [a0, a1], seg: 20, tile: 4 });
  part.userData.inner.add(new THREE.Mesh(geo, M.whiteDouble));
  // 黒い市松の目印（写真 Moon Shots-10。パネルごとに置いたのは推定）
  const marks = new Builder();
  marks.add(new THREE.PlaneGeometry(0.36, 0.36), onSurface(am - 0.07, 81.75, FAIRING_R, 0, 0.006));
  marks.add(new THREE.PlaneGeometry(0.36, 0.36), onSurface(am + 0.072, 81.39, FAIRING_R, 0, 0.006));
  part.userData.inner.add(marks.mesh(M.black));
  part.userData.angle = am;
  return part;
}

function buildLas(M) {
  const part = makePart('las', new THREE.Vector3(0, 89, 0));
  const inner = part.userData.inner;
  // 形（発射台の上の写真 KSC-01282026-Artemis II_Moon Shots-10・組立棟の写真 KSC-20260319-PH-FMX01_0067）:
  // クルーモジュールを覆う丸いドーム → 細い円錐 → 細い塔。塔の途中に、緊急脱出モーターのノズル 4 つが外へ張り出し、
  // その上の塔に姿勢制御モーターの丸い口が並ぶ。先端は尖ったノーズ。各部の高さは写真の比からの目測
  const MANIFOLD = 92.85;
  const white = new Builder()
    .add(revolve([[FAIRING_R, CM_BASE], [FAIRING_R, 83.5]], { tile: 4 }))
    .add(revolve(ogiveProfile(FAIRING_R, 83.5, 1.02, 87.3, 22), { smooth: true, tile: 4 }))
    .add(revolve([[1.02, 87.3], [0.47, 90.6]], { tile: 2 }))
    .add(revolve([[0.47, 90.6], [0.47, 92.5], [0.56, 92.65], [0.56, 93.05], [0.47, 93.2], [0.47, 96.4]], { tile: 2 }))
    .add(revolve(ogiveProfile(0.47, 96.4, 0.02, HEIGHT, 10), { smooth: true, tile: 2 }));
  // 緊急脱出モーターのノズル 4 つ: 外へ、やや下向きに張り出す。外は白、中は黒い（奥はふさぐ）
  const jets = [], dark = new Builder();
  const up = new THREE.Vector3(0, 1, 0);
  for (let k = 0; k < 4; k++) {
    const a = k / 4 * Math.PI * 2 + Math.PI / 4;
    const d = new THREE.Vector3(Math.cos(a) * Math.cos(0.5), -Math.sin(0.5), Math.sin(a) * Math.cos(0.5));
    const base = new THREE.Vector3(Math.cos(a) * 0.45, MANIFOLD + 0.05, Math.sin(a) * 0.45);
    const q = new THREE.Quaternion().setFromUnitVectors(up, d);
    const at = (s, len) => new THREE.Matrix4().compose(base.clone().addScaledVector(d, s + len / 2), q, new THREE.Vector3(1, 1, 1));
    white.add(new THREE.CylinderGeometry(0.27, 0.19, 0.5, 20, 1, true), at(0, 0.5));
    dark.add(new THREE.CylinderGeometry(0.25, 0.17, 0.48, 20, 1, true), at(0.01, 0.48));
    dark.add(new THREE.CircleGeometry(0.18, 20), new THREE.Matrix4().compose(base.clone().addScaledVector(d, 0.06), q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0))), new THREE.Vector3(1, 1, 1)));
    jets.push(base.clone().addScaledVector(d, 0.5));
  }
  // 姿勢制御モーターの口（塔の上部に 8 つ）
  for (let k = 0; k < 8; k++) dark.add(new THREE.CircleGeometry(0.075, 16), onSurface(k / 8 * Math.PI * 2, 95.7, 0.47, 0, 0.004));
  inner.add(white.mesh(M.whiteDouble), dark.mesh(M.black));
  const grey = new Builder();
  for (const y of [90.6, 92.5, 93.2, 96.4]) grey.add(new THREE.CylinderGeometry(0.485, 0.485, 0.1, 24, 1, true), TRS(0, y, 0));
  // ドームの付け根の、黒い細い継ぎ目
  grey.add(new THREE.CylinderGeometry(FAIRING_R + 0.008, FAIRING_R + 0.008, 0.05, 64, 1, true), TRS(0, 83.5, 0));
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
  inner.add(body.mesh(M.radiatorPanel));
  // 白い断熱材（飛行中の写真 art002e012489）: 胴の上下の帯、底面、エンジンまわり
  const blanket = new Builder()
    .add(revolve([[ESM_R + 0.025, ESM_BOTTOM], [ESM_R + 0.025, ESM_BOTTOM + 0.45]], { tile: 1.2 }))
    .add(revolve([[ESM_R + 0.025, ESM_TOP - 0.3], [ESM_R + 0.025, ESM_TOP]], { tile: 1.2 }))
    // 底の断熱材は、主エンジンのノズルの外側で止める（中心の近くまで延ばすと、ノズルの鐘の内側へ突き抜けて、
    // 後ろからのぞいた時に、ノズルの奥に断熱材の輪が見える。この高さでのノズルの半径は 約 0.39）
    .add(revolve([[0.45, ESM_BOTTOM - 0.2], [1.2, ESM_BOTTOM - 0.05], [ESM_R + 0.025, ESM_BOTTOM]], { tile: 1.2 }));
  inner.add(blanket.mesh(M.mliWhite));
  const metal = new Builder(), podWrap = new Builder(), rcs = new Builder();
  // 姿勢制御スラスターの台（4 か所）と小さなノズル。台は白い断熱材で包まれ、ノズルは青みのある金属
  // （飛行中の写真 art002e012489。台の形とノズルの向きの並びは推定）
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
    // 台は、外へ向かってすぼまる八角の台座（箱に見えないように）。その上に、4 方向へ向いたノズルの束
    podWrap.add(new THREE.CylinderGeometry(0.15, 0.27, 0.3, 8), TRS(c * (ESM_R + 0.13), 80.9, s * (ESM_R + 0.13), 0, -a, -Math.PI / 2, 1, 1, 1.25));
    podWrap.add(new THREE.CylinderGeometry(0.13, 0.15, 0.1, 8), TRS(c * (ESM_R + 0.32), 80.9, s * (ESM_R + 0.32), 0, -a, -Math.PI / 2));
    // ノズル 1 本: 中心 p に置き、広い口を out の向きへ（円筒の +Y が細い側なので、+Y を out の反対へ向ける）
    const radial = new THREE.Vector3(c, 0, s), tangent = new THREE.Vector3(-s, 0, c), up = new THREE.Vector3(0, 1, 0);
    const nozzle = (p, out) => rcs.add(new THREE.CylinderGeometry(0.035, 0.075, 0.2, 12, 1, true),
      new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(up, out.clone().negate())).setPosition(p));
    for (const dy of [-0.11, 0.11]) nozzle(radial.clone().multiplyScalar(ESM_R + 0.45).setY(80.9 + dy), radial);
    for (const dt of [-1, 1]) {
      nozzle(radial.clone().multiplyScalar(ESM_R + 0.3).addScaledVector(tangent, dt * 0.2).setY(80.9), tangent.clone().multiplyScalar(dt));
      nozzle(radial.clone().multiplyScalar(ESM_R + 0.3).setY(80.9 + dt * 0.2), up.clone().multiplyScalar(dt));
    }
  }
  inner.add(podWrap.mesh(M.mliWhite));
  const rcsGeo = rcs.build();
  inner.add(new THREE.Mesh(rcsGeo, M.rcsNozzle), new THREE.Mesh(rcsGeo, M.nozzleIn));
  // クルーモジュールアダプターの板を這い、胴へ斜めに下りる配線の束（橙色の被覆。写真 art002e012489。通る位置・本数・太さは推定）
  const harness = new Builder();
  // 面の半径: クルーモジュールアダプター（円錐の板）、胴の上の白い帯、その下の胴
  const surfR = y => (y > ESM_TOP ? 2.07 + (y - ESM_TOP) / 0.85 * 0.35 : y > ESM_TOP - 0.3 ? ESM_R + 0.025 : ESM_R);
  // 角度は、アダプターの通信アンテナ（π/4 ＋ 90° ごと）の板の上を通らない範囲
  for (const [a0, a1, dy, rr] of [[1.1, 2.0, 0, 0.032], [1.15, 1.95, 0.07, 0.022], [2.7, 3.6, 0.03, 0.028], [4.25, 5.15, 0.02, 0.03]]) {
    const pts = [];
    for (let i = 0; i <= 16; i++) {
      const u = i / 16, a = a0 + (a1 - a0) * u;
      // アダプターの板の継ぎ目に沿って這い、終わりの 3 割で、白い帯をまたいで胴へ斜めに下りる
      const y = ESM_TOP + 0.38 + dy - Math.max(0, (u - 0.7) / 0.3) * 0.95;
      const r = surfR(y) + rr + 0.004;
      pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
    }
    harness.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, rr, 6));
    // 管の両端は開いているので、球でふさぐ
    for (const p of [pts[0], pts[pts.length - 1]]) harness.add(new THREE.SphereGeometry(rr, 8, 6), TRS(p.x, p.y, p.z));
  }
  inner.add(harness.mesh(M.harness));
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
  // ノズルは、いちばん細い所（スロート）の先に燃焼室を付けて、奥を閉じる。開いたままだと、後ろからのぞいた時に、
  // スロートの穴の向こうの外装（金色の断熱材）が透けて見える
  const nozzles = new Builder()
    .add(revolve([[0.75, 77.9], [0.7, 78.25], [0.55, 78.7], [0.36, 79.05], [0.22, 79.25], [0.13, 79.36], [0.19, 79.5], [0.19, 79.62], [0, 79.62]], { smooth: true, seg: 32 }));
  const bells = nozzles.build();
  inner.add(new THREE.Mesh(bells, M.nozzle), new THREE.Mesh(bells, M.nozzleIn));
  // 補助エンジン: 底の縁の近くから下へ突き出す、明るい灰色の細長い円錐。2 基ずつ並び、わずかに外へ開く
  // （飛行中の写真 art002e012489。長さ・太さ・4 組の並び・開きの角度は、写真の見え方からの推定）
  const aux = new Builder();
  const auxBell = revolve([[0.15, -0.62], [0.13, -0.46], [0.09, -0.26], [0.055, -0.09], [0.045, 0], [0.075, 0.03], [0.075, 0.12], [0, 0.12]], { smooth: true, seg: 20 });
  for (let k = 0; k < 4; k++) {
    for (const d of [-0.14, 0.14]) {
      const a = k * Math.PI / 2 + Math.PI / 4 + d;
      // 燃焼室の上端（+0.12）を、底の断熱材（この半径で ESM_BOTTOM − 0.02）より下に置く。上に出すと、断熱材が
      // スロートをふさいで、後ろからのぞいた時にノズルの奥に白い円が見える
      aux.add(auxBell, TRS(Math.cos(a) * 1.72, ESM_BOTTOM - 0.16, Math.sin(a) * 1.72, 0, -a, 0.1));
    }
  }
  const auxGeo = aux.build();
  inner.add(new THREE.Mesh(auxGeo, M.auxNozzle), new THREE.Mesh(auxGeo, M.nozzleIn));
  // 主エンジンの出口の輪と、首振りの枠。タンクの球の下の面（金色の断熱材の間にのぞく）
  const eng = new Builder();
  eng.add(new THREE.TorusGeometry(0.75, 0.025, 8, 40), TRS(0, 77.92, 0, Math.PI / 2, 0, 0));
  // 首振りの輪は、ノズルの外側（ノズルと断熱材のすき間をふさぐ位置）に置く
  eng.add(new THREE.TorusGeometry(0.43, 0.035, 8, 28), TRS(0, 79.0, 0, Math.PI / 2, 0, 0));
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4;
    eng.add(...strut(new THREE.Vector3(Math.cos(a) * 0.43, 79.0, Math.sin(a) * 0.43), new THREE.Vector3(Math.cos(a) * 1.0, 79.25, Math.sin(a) * 1.0), 0.03, 6));
  }
  inner.add(eng.mesh(M.steel));
  const arrays = buildArrays(M);
  inner.add(arrays.group);
  const plume = new Plume('aj10', [new THREE.Vector3(0, 77.9, 0)]);
  inner.add(plume.group);
  return { part, plume, arrays };
}


// 再突入の間に、外装が少しずつ焼けていく材質（クルーモジュールに 1 組）。焼けきった姿（回収の写真の、黒いタイルに銀色の
// テープが焼け残った外装 = M.charred）へ、受けた熱の割合 burn（js/mission/plasma.js の entryHeat）に合わせて移る。
// 焼けの広がり方は見立て（資料は無い）: 耐熱シールドに近い下の縁から上へ、むら（3 次元の値のノイズ）をもって広がる。
// 焼けた所は、テープの銀・虹色の反射が消えて、つやの少ない黒になる。耐熱シールドは、茶色から焼けた黒茶へ一様に移る
const BURN_GLSL = /* glsl */`
uniform float uBurn;
uniform sampler2D uChar;
varying vec3 vBurnP;
float bHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float bNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bHash(i), bHash(i + vec3(1, 0, 0)), f.x), mix(bHash(i + vec3(0, 1, 0)), bHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(bHash(i + vec3(0, 0, 1)), bHash(i + vec3(1, 0, 1)), f.x), mix(bHash(i + vec3(0, 1, 1)), bHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;
/**
 * 薄い布の透け: 太陽の反対の側を向いた面にも、布を通った光を足す（写真 KSC-20260411-KED01-0300 の浮き袋は、
 * 逆光でも赤橙に明るく光る）。太陽は、影を落とす最初の平行光（three.js は影を落とす光を先に並べる）。k = 同じ角度で
 * 表から日が当たった時の拡散光に対する割合（推定。three.js の拡散と同じ BRDF_Lambert を通すので、1 で表と同じ明るさ）。
 * 太陽が沈めば光の強さとともに消えるので、夜には光らない
 */
function translucent(mat, k) {
  mat.onBeforeCompile = sh => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        float transmit = max(dot(-normal, directionalLights[ 0 ].direction), 0.0);
        reflectedLight.indirectDiffuse += BRDF_Lambert( diffuseColor.rgb ) * directionalLights[ 0 ].color * (transmit * ${k.toFixed(3)});
      #endif`);
  };
  mat.customProgramCacheKey = () => `translucent${k}`;
  return mat;
}
function burnMaterials(M) {
  const uniforms = { uBurn: { value: 0 }, uChar: { value: M.charred.map } };
  const shellMat = M.tile.clone();
  shellMat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBurnP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBurnP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + BURN_GLSL)
      .replace('#include <map_fragment>', `#include <map_fragment>
        // 焼ける順: 下の縁（高さ 0）ほど早く、むらで前後する。burn = 1 で全部が焼けきる
        // 焼け始める前（打ち上げから月の往復まで）は、ノイズと焼けた絵を読まない（uBurn は全画素で同じ値の分岐）
        float burnM = 0.0;
        if (uBurn > 0.0) {
          float bH = clamp((vBurnP.y - ${CM_BASE.toFixed(2)}) / 3.2, 0.0, 1.0);
          float bN = 0.65 * bNoise(vBurnP * 1.3) + 0.35 * bNoise(vBurnP * 4.1);
          float bT = 0.5 * bH + 0.5 * bN;
          float bX = uBurn * 1.2 - 0.1 - bT;              // 焼けの前線からの進み（正 = 焼けた側）
          burnM = smoothstep(-0.05, 0.05, bX);
          // 前線の手前の帯: テープが熱で変色し、くすんだ金茶になる（見立て。資料・写真は無い）
          float bTint = smoothstep(-0.16, -0.04, bX) * (1.0 - burnM);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.78, 0.58, 0.36), bTint);
          diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(uChar, vMapUv).rgb, burnM);
        }`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.35, burnM);
        roughnessFactor = mix(roughnessFactor, 0.62, burnM);`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_IRIDESCENCE
        material.iridescence *= 1.0 - burnM;
        // 虹色が 0 の画素では、Three.js が虹色の反射の値を計算しないまま、後の mix に渡す（値は不定。GPU によっては NaN）。
        // 先に 0 を入れておく（虹色の残る画素では、Three.js が上書きする）
        material.iridescenceFresnel = vec3(0.0);
        material.iridescenceF0Dielectric = vec3(0.0);
        material.iridescenceF0Metallic = vec3(0.0);
        #endif`);
  };
  shellMat.customProgramCacheKey = () => 'cmBurn';
  const shieldMat = M.heatShield.clone();
  const c0 = M.heatShield.color.clone(), c1 = M.heatShieldBurnt.color.clone();
  const e0 = M.tile.envMapIntensity, e1 = M.charred.envMapIntensity;
  const s0 = { r: M.heatShield.roughness, e: M.heatShield.envMapIntensity }, s1 = { r: M.heatShieldBurnt.roughness, e: M.heatShieldBurnt.envMapIntensity };
  return {
    shellMat, shieldMat,
    setBurn(b) {
      b = Math.min(1, Math.max(0, b));
      uniforms.uBurn.value = b;
      // 映り込みの強さは、焼けた面の割合に合わせて全体で下げる（面ごとの値は持てないので）
      shellMat.envMapIntensity = e0 + (e1 - e0) * b;
      // 耐熱シールドは、熱をいちばん受ける面なので早めに焼けきる（焼けきった材質へ差し替える時に、見た目が飛ばないように揃える）
      const k = Math.min(1, b * 1.5);
      shieldMat.color.lerpColors(c0, c1, k);
      shieldMat.roughness = s0.r + (s1.r - s0.r) * k;
      shieldMat.envMapIntensity = s0.e + (s1.e - s0.e) * k;
    },
  };
}

function buildCm(M) {
  const part = makePart('cm', new THREE.Vector3(0, 84.4, 0));
  const inner = part.userData.inner;
  const top = 85.75, rTop = 0.98;
  // 外板は、頂部の前方の覆い（forward bay cover。パラシュートの区画のふた。再突入の後、パラシュートを開く前に外す）の
  // 継ぎ目 FBC_Y で 2 つに分ける。覆いの側は、ドッキング機構ごと fbc の入れ物に入れて、外した後は消す
  const rFbc = CM_R + (rTop - CM_R) * (FBC_Y - CM_BASE - 0.05) / (top - CM_BASE - 0.05);
  const { shellMat, shieldMat, setBurn } = burnMaterials(M);
  const lowerShell = new THREE.Mesh(revolve([[CM_R, CM_BASE + 0.05], [rFbc, FBC_Y]], { tile: 1.3, seg: 64 }), shellMat);
  inner.add(lowerShell);
  const fbc = new THREE.Group();
  inner.add(fbc);
  const shell = new Builder()
    .add(revolve([[rFbc, FBC_Y], [rTop, top]], { tile: 1.3, seg: 64 }))
    .add(revolve([[rTop, top], [0.8, 86.2]], { tile: 1.3, seg: 48 }))
    .add(revolve([[0.8, 86.2], [0.64, 86.3]], { tile: 1.3, seg: 48 }));
  const fbcShell = shell.mesh(shellMat);
  fbc.add(fbcShell);
  const dark = new Builder()
    .add(revolve([[0.64, 86.3], [0, 86.3]], { seg: 32 }))                          // ドッキング口のふた
    .add(new THREE.CylinderGeometry(0.5, 0.5, 0.12, 32, 1, false), TRS(0, 86.34, 0));
  // ドッキング機構: 受けの輪と、位置合わせの花びら形の案内 3 枚、まわりの留め金
  dark.add(new THREE.TorusGeometry(0.6, 0.045, 10, 40), TRS(0, 86.42, 0, Math.PI / 2, 0, 0));
  for (let k = 0; k < 3; k++) {
    const a = k / 3 * Math.PI * 2 + 0.5;
    dark.add(new THREE.BoxGeometry(0.34, 0.2, 0.03), TRS(Math.cos(a) * 0.52, 86.52, Math.sin(a) * 0.52, 0, -a + Math.PI / 2, 0, 1, 1, 1));
  }
  for (let k = 0; k < 12; k++) {
    const a = k / 12 * Math.PI * 2;
    dark.add(new THREE.BoxGeometry(0.06, 0.07, 0.1), TRS(Math.cos(a) * 0.72, 86.27, Math.sin(a) * 0.72, 0, -a, 0));
  }
  fbc.add(dark.mesh(M.darkSteel));
  // 耐熱シールド（底のゆるい球面）
  const hs = [];
  for (let i = 0; i <= 10; i++) { const t = i / 10 * Math.PI / 2; hs.push([(CM_R - 0.14) * Math.sin(t), CM_BASE - 0.14 - 0.42 * Math.cos(t)]); }
  const shield = new Builder()
    .add(revolve(hs, { smooth: true, seg: 64 }))
    .add(revolve([[CM_R - 0.14, CM_BASE - 0.14], [CM_R + 0.01, CM_BASE + 0.06]], { seg: 64 }));   // 肩の部分
  const shieldMesh = shield.mesh(shieldMat);
  inner.add(shieldMesh);

  // 窓 4 枚（円錐の面に沿わせる）と、その枠
  const slope = (rTop - CM_R) / (top - CM_BASE - 0.05);                             // dr/dy
  const cn = 1 / Math.hypot(1, slope), sn = -slope * cn;                            // 面の法線の（動径, 上）成分
  const glass = new Builder(), frame = new Builder(), lip = new Builder();
  // g = ガラスの形の [下の幅, 上の幅, 高さ, 角の丸み]。ガラスは、まわりの銀色の縁（外板から 3.5 cm 立ち上がる）より
  // 一段奥に置く（写真 art002e004357 では、窓は明るい縁に囲まれた暗いくぼみに見える。縁の幅と高さは推定）
  const place = (a, y, g, outer) => {
    const r = CM_R + slope * (y - CM_BASE - 0.05);
    const n = new THREE.Vector3(Math.cos(a) * cn, sn, Math.sin(a) * cn);
    const t = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    // n × t は斜面を下へ向くので、形の上（上の幅 wt。機内の cockpit.js の窓と同じ向き）が上へ来るよう、t と一緒に裏返す
    // （(−t, t × n, n) も右手系。窓の形は左右対称なので、t の向きを変えても形は変わらない）
    const u = new THREE.Vector3().crossVectors(t, n), tm = t.clone().negate();
    const at = d => new THREE.Matrix4().makeBasis(tm, u, n).setPosition(Math.cos(a) * r + n.x * d, y + n.y * d, Math.sin(a) * r + n.z * d);
    glass.add(new THREE.ShapeGeometry(windowShape(...g), 6), at(0.022));
    frame.add(new THREE.ShapeGeometry(outer, 6), at(0.012));
    const rim = windowShape(g[0] + 0.07, g[1] + 0.07, g[2] + 0.07, g[3] + 0.035);
    rim.holes.push(windowShape(...g));
    lip.add(new THREE.ExtrudeGeometry(rim, { depth: 0.035, bevelEnabled: false, curveSegments: 6 }), at(0.012));
  };
  // 配置は機内（cockpit.js）と同じ: 窓 4 枚は乗員の頭の側に横に並び（前の 2 枚が ±15°、側面の 2 枚が ±52°）、
  // 側面のハッチは乗員の右（窓の並びの中心から 97°）。ハッチが塔の側（−Z）を向くので、窓の中心はそこから 97° 回った向き
  const HATCH_A = -Math.PI / 2, WIN_A = WINDOW_AZ;
  for (const da of [-0.26, 0.26]) {
    place(WIN_A + da, 84.78, [0.5, 0.43, 0.48, 0.08], windowShape(0.64, 0.56, 0.62, 0.13));
  }
  for (const da of [-0.91, 0.91]) {
    place(WIN_A + da, 84.78, [0.58, 0.49, 0.52, 0.09], windowShape(0.72, 0.62, 0.66, 0.14));
  }
  // 側面のハッチ（塔の側）の枠と窓
  place(HATCH_A, 84.78, [0.22, 0.22, 0.22, 0.1], windowShape(1.0, 0.84, 0.95, 0.18));
  // 姿勢制御スラスター: 楕円の台に、噴射口が 2 つ並ぶ（飛行中の写真 art002e004357。周方向に長い楕円で、
  // 中に銀の縁の丸い口が 2 つ）。下の縁の近くに 4 か所、上部に 4 か所（上部は口 1 つ。前方の覆いの継ぎ目のすぐ下）
  const ring = new Builder(), hole = new Builder();
  const pod = (a, y, nozzles) => {
    const r = CM_R + slope * (y - CM_BASE - 0.05);
    const n = new THREE.Vector3(Math.cos(a) * cn, sn, Math.sin(a) * cn);
    const t = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const u = new THREE.Vector3().crossVectors(n, t);
    const at = (dt, d) => new THREE.Matrix4().makeBasis(t, u, n).setPosition(
      Math.cos(a) * r + t.x * dt + n.x * d, y + n.y * d, Math.sin(a) * r + t.z * dt + n.z * d);
    const half = nozzles === 2 ? 0.17 : 0.1;
    frame.add(new THREE.CircleGeometry(1, 28), at(0, 0.012).multiply(new THREE.Matrix4().makeScale(half, 0.1, 1)));
    for (const dt of nozzles === 2 ? [-0.075, 0.075] : [0]) {
      ring.add(new THREE.RingGeometry(0.043, 0.06, 20), at(dt, 0.016));
      hole.add(new THREE.CircleGeometry(0.044, 20), at(dt, 0.014));
    }
  };
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2 + Math.PI / 4;
    pod(a, 83.55, 2);
    pod(a + Math.PI / 4, 85.25, 1);
  }
  inner.add(glass.mesh(M.glass), frame.mesh(M.darkSteel), lip.mesh(M.steel), ring.mesh(M.steel), hole.mesh(M.black));

  // ---- 前方の覆いを外した後に見える、パラシュートの区画（回収の写真 KSC-20260411-KED01-0300・0232）----
  // 床の輪、中央のドッキング用のトンネル、パラシュートを打ち出す筒（減速用 2・引き出し用 3）、主パラシュートの取り付け金具。
  // 筒の数はパラシュートの数から。並び・大きさ・傾きは写真からの目測と推定
  const bay = new THREE.Group();
  bay.visible = false;
  inner.add(bay);
  const BAY_FLOOR = FBC_Y - 0.12;
  const bayDark = new Builder()
    .add(revolve([[rFbc - 0.04, BAY_FLOOR], [0.62, BAY_FLOOR]], { seg: 48 }))                         // 床（上向き）
    .add(revolve([[rFbc - 0.03, BAY_FLOOR], [rFbc - 0.01, FBC_Y]], { flip: true, seg: 64 }));        // 外板の内側の縁
  const bayMetal = new Builder()
    .add(revolve([[0.62, BAY_FLOOR], [0.62, 86.0]], { seg: 40 }))                                    // トンネル
    .add(revolve([[0.62, 86.0], [0.5, 86.0]], { seg: 40 }))
    .add(new THREE.TorusGeometry(0.58, 0.04, 8, 40), TRS(0, 86.02, 0, Math.PI / 2, 0, 0));
  bayDark.add(revolve([[0.5, 85.96], [0, 85.96]], { seg: 32 }));                                     // ハッチ
  for (let k = 0; k < 5; k++) {
    const a = k / 5 * Math.PI * 2 + 0.3, big = k < 2;
    const rr = big ? 0.17 : 0.12, len = big ? 0.6 : 0.45;
    const c = new THREE.Vector3(Math.cos(a) * 0.92, BAY_FLOOR + len / 2 * Math.cos(0.3), Math.sin(a) * 0.92);
    const m = TRS(c.x, c.y, c.z, 0, -a, -0.3);
    bayMetal.add(new THREE.CylinderGeometry(rr, rr, len, 16, 1, true), m);
    bayDark.add(new THREE.CircleGeometry(rr * 0.95, 16), m.clone().multiply(TRS(0, -len / 2 + 0.04, 0, -Math.PI / 2, 0, 0)));
  }
  for (let k = 0; k < 3; k++) {
    const a = k / 3 * Math.PI * 2 + 1.0;
    bayMetal.add(new THREE.BoxGeometry(0.22, 0.18, 0.3), TRS(Math.cos(a) * 0.78, BAY_FLOOR + 0.09, Math.sin(a) * 0.78, 0, -a, 0));
  }
  bay.add(bayDark.mesh(M.darkSteel), bayMetal.mesh(M.steel));

  // ---- 起こすための浮き袋（Crew Module Uprighting System）5 つ ----
  // 着水の後にふくらむ（NASA の画像 jsc2022e045692 の説明「CMUS is designed to inflate five bags after the Orion
  // spacecraft and its crew splash down」）。回収の写真（KED01-0300）では、頂部のまわりに、オレンジ色の球が縁から
  // はみ出して並ぶ。直径 約 1.5 m・置き場所は写真からの目測
  const bags = new THREE.Group();
  bags.visible = false;
  inner.add(bags);
  const bagGeo = new THREE.SphereGeometry(0.75, 28, 18);
  const bagList = [];
  for (let k = 0; k < 5; k++) {
    const a = k / 5 * Math.PI * 2 + 0.95;
    const b = new THREE.Mesh(bagGeo, M.bag);
    b.position.set(Math.cos(a) * 1.18, FBC_Y + 0.5, Math.sin(a) * 1.18);
    b.rotation.set(0, -a, 0);
    b.castShadow = b.receiveShadow = true;
    bags.add(b);
    bagList.push(b);
  }

  let charredNow = null;
  /**
   * 再突入の間と後の姿。burn: 外装の焼けの進み（0〜1。再突入で受けた熱の割合）、charred: 焼けきった外装、
   * fbc: 前方の覆いを外した、bags: 浮き袋のふくらみ（0〜1）
   */
  function setRecovery({ burn = 0, charred = false, fbcOff = false, bags: inflate = 0 } = {}) {
    if (charred !== charredNow) {
      charredNow = charred;
      lowerShell.material = fbcShell.material = charred ? M.charred : shellMat;
      shieldMesh.material = charred ? M.heatShieldBurnt : shieldMat;
    }
    if (!charred) setBurn(burn);
    fbc.visible = !fbcOff;
    bay.visible = fbcOff;
    bags.visible = inflate > 0.001;
    if (bags.visible) {
      // ふくらむ間は、しぼんだ袋が縁から持ち上がって丸くなる
      const s = 0.25 + 0.75 * inflate;
      for (const b of bagList) b.scale.set(s, s * (0.6 + 0.32 * inflate), s);
      bags.position.y = -0.4 * (1 - inflate);
    }
  }
  return { part, setRecovery };
}

// ---------------------------------------------------------------------------
// パラシュート（減速用 2・主 3）
// ---------------------------------------------------------------------------
// 主パラシュート: 直径 116 ft（35.4 m）、取り付け点から頂部まで 約 265 ft（80.8 m）。減速用: 直径 23 ft（7.0 m）。
// 布はオレンジと白。主パラシュートは段階的に開く（全体の 3.5 % → 11 % → 全開）
// （NASA「A Canopy of Confidence: Orion's Parachutes」 https://www.nasa.gov/missions/artemis/orion/a-canopy-of-confidence-orions-parachutes 、
// 長さは NASA の Orion のパラシュートの資料（orion_parachutes.pdf）の「approximately 265 feet long from the crew module
// attachment to the crown」）。ふくらんだ時の見かけの直径（元の直径の 約 0.7 倍）、3 つの開き方の角度、吊りひもが
// 集まる点の高さ、減速用の長さは推定
const MAIN = { D: 35.4, L: 80.8, tilt: 0.21, hub: 30 };
export const MAIN_OPEN = 15;      // 主パラシュートが段階を踏んで全開になるまで [s]（推定。js/mission/artemis2.js の MAIN_SPAN の説明に合わせた）
const FBC_LEAD = 2;        // 前方の覆いを外してから減速用を開くまで [s]（推定）
const BAG_DELAY = 20, BAG_TIME = 90;   // 着水から浮き袋がふくらみ始めるまで・ふくらみきるまで [s]（推定）
const FOAM_REST = 0.3, FOAM_DECAY = 90; // 着水の泡が落ち着いた後に残る割合と、減る時定数 [s]（推定）
const DROGUE = { D: 7.0, L: 34, tilt: 0.1, hub: 18 };
function buildChutes(M) {
  const group = new THREE.Group();
  group.position.y = FBC_Y - 0.05;
  const lineMat = new THREE.LineBasicMaterial({ color: 0xd9d4ca, transparent: true, opacity: 0.55 });
  const make = (spec, angle) => {
    const R = spec.D * 0.35, H = R * 0.85;
    const root = new THREE.Group();
    // 開く向き: 軸から tilt だけ外へ傾ける（右手系の回転だけを使う）
    root.rotation.set(Math.sin(angle) * spec.tilt, 0, -Math.cos(angle) * spec.tilt);
    const open = new THREE.Group();                       // 横に広げる/すぼめる（開きぐあい）
    open.name = spec === MAIN ? 'main' : 'drogue';
    open.position.y = spec.L - H * 1.12;
    root.add(open);
    const canopy = new THREE.Mesh(revolve(domeProfile(R, 0, H, -14, 84, 16), { smooth: true, seg: 48, vMap: [-H * 0.25, H] }), M.chute);
    open.add(canopy);
    // 吊りひも: 下の縁から、集まる点（hub）まで。集まる点から取り付け点まで 1 本
    const n = 24, pts = [];
    const yEdge = H * Math.sin(-14 * Math.PI / 180), rEdge = R * Math.cos(14 * Math.PI / 180);
    const hubLocal = spec.hub - open.position.y;
    for (let k = 0; k < n; k++) {
      const a = k / n * Math.PI * 2;
      pts.push(Math.cos(a) * rEdge, yEdge, Math.sin(a) * rEdge, 0, hubLocal, 0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(g, lineMat);
    lines.frustumCulled = false;
    open.add(lines);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, spec.hub, 0], 3));
    const riser = new THREE.LineSegments(rg, lineMat);
    riser.frustumCulled = false;
    root.add(riser);
    group.add(root);
    return { root, open, riser, hub: spec.hub };
  };
  const mains = [0, 1, 2].map(k => make(MAIN, k / 3 * Math.PI * 2 + 0.4));
  const drogues = [0, 1].map(k => make(DROGUE, k * Math.PI + 0.4));
  /** drogue: 減速用を出すか。main: 主パラシュートの開き（0 = 出さない、0〜1 = 開いていく途中、1 = 全開） */
  function set(drogue, main, inside = false) {
    group.visible = drogue || main > 0;
    for (const d of drogues) d.root.visible = drogue;
    for (const m of mains) m.root.visible = main > 0;
    if (!group.visible) return;
    // 機内は窓の向きを変えるので、吊りひもが壁を貫かないよう根元の 3 m を省く。集まる点は動かさない
    for (const { riser, hub } of drogue ? drogues : mains) {
      riser.position.y = inside ? 3 : 0;
      riser.scale.y = 1 - riser.position.y / hub;
    }
    for (const m of mains) {
      // 開いた面積の割合（3.5 % → 11 % → 100 %）の平方根を、横の広がりにする
      const area = main < 0.4 ? 0.035 : main < 0.8 ? 0.11 : 0.11 + 0.89 * Math.min(1, (main - 0.8) / 0.2);
      const f = Math.sqrt(area);
      m.open.scale.set(f, 1, f);
    }
  }
  set(false, 0);
  const axisOf = c => new THREE.Vector3(0, 1, 0).applyQuaternion(c.root.quaternion);
  const mainAxis = axisOf(mains[0]), drogueAxis = axisOf(drogues[0]);
  return { group, set, mainAxis, drogueAxis };
}

// ---------------------------------------------------------------------------
// 着水の海面
// ---------------------------------------------------------------------------
const SEA_VERT = /* glsl */`
  ${LOGDEPTH_VERT_PARS}
  varying vec3 vPos;
  varying vec3 vView;
  varying vec3 vAxX, vAxY, vAxZ;     // 海面の軸（東西・上・南北）を、視点の座標で
  void main() {
    vPos = position;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vView = -mv.xyz;
    vAxX = normalMatrix * vec3(1.0, 0.0, 0.0);
    vAxY = normalMatrix * vec3(0.0, 1.0, 0.0);
    vAxZ = normalMatrix * vec3(0.0, 0.0, 1.0);
    gl_Position = projectionMatrix * mv;
    ${LOGDEPTH_VERT}
  }
`;
// 波は、向きと長さの違う正弦波の重ね合わせ（深い水の分散 ω² = g k で進む）。法線だけを揺らし、面は平らのまま。
// 色: 深い海の紺（回収の写真 KED01-0232・0300）＋ 空の映り込み（フレネル）＋ 太陽の照り返し。機体のまわりに白い泡
const SEA_FRAG = /* glsl */`
  ${LOGDEPTH_FRAG_PARS}
  ${NOISE_GLSL}
  uniform vec3 uHorizon, uSunDir;
  uniform float uDaylight, uTime, uRadius, uFoamR, uFoam, uFade;
  varying vec3 vPos;
  varying vec3 vView;
  varying vec3 vAxX, vAxY, vAxZ;
  void main() {
    ${LOGDEPTH_FRAG}
    vec2 p = vPos.xz;
    float dist = length(p);
    float far = length(vView);
    float fine = 1.0 - smoothstep(300.0, 4000.0, far);
    vec2 grad = vec2(0.0);
    // 1 画素に入る海面の広さ [m]。それより短い波は描かない（遠くで細い縞のちらつき・模様になる）
    float px = max(length(fwidth(p)), 1e-4);
    // (向き, 波長 [m], 振幅 [m])
    vec3 W[6];
    W[0] = vec3(0.0, 1.0, 0.0); W[1] = vec3(0.8, 0.6, 0.0); W[2] = vec3(-0.5, 0.86, 0.0);
    W[3] = vec3(0.3, -0.95, 0.0); W[4] = vec3(0.95, 0.3, 0.0); W[5] = vec3(-0.9, 0.4, 0.0);
    float L[6]; L[0] = 38.0; L[1] = 21.0; L[2] = 13.0; L[3] = 7.5; L[4] = 4.1; L[5] = 2.3;
    float A[6]; A[0] = 0.55; A[1] = 0.32; A[2] = 0.18; A[3] = 0.09; A[4] = 0.045; A[5] = 0.022;
    for (int i = 0; i < 6; i++) {
      float k = 6.2831853 / L[i];
      float w = sqrt(9.81 * k);
      vec2 d = normalize(W[i].xy);
      float ph = k * dot(d, p) - w * uTime + float(i) * 1.7;
      float fade = 1.0 - smoothstep(0.08, 0.35, px / L[i]);
      grad += fade * A[i] * k * d * cos(ph);
    }
    // 細かいさざ波（ノイズ）
    float e = 0.35;
    float n0 = fbm(vec3(p * 0.6, uTime * 0.35));
    float nx = fbm(vec3((p + vec2(e, 0.0)) * 0.6, uTime * 0.35));
    float nz = fbm(vec3((p + vec2(0.0, e)) * 0.6, uTime * 0.35));
    grad += (1.0 - smoothstep(0.05, 0.3, px)) * 0.07 * vec2(nx - n0, nz - n0) / e;
    vec3 Nobj = normalize(vec3(-grad.x, 1.0, -grad.y));
    vec3 N = normalize(Nobj.x * vAxX + Nobj.y * vAxY + Nobj.z * vAxZ);
    vec3 V = normalize(vView);
    vec3 Ls = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);          // 底は 0〜1 に切ってある（負の数の累乗は NaN）
    vec3 deep = vec3(0.004, 0.022, 0.060);
    vec3 body = deep * (0.25 + 0.95 * max(dot(N, Ls), 0.0)) * uDaylight + deep * 0.05;
    // 波の山の側の、光を通した青緑
    body += vec3(0.0, 0.03, 0.04) * pow(clamp(1.0 - ndv, 0.0, 1.0), 2.0) * uDaylight * 0.5;
    vec3 R = reflect(-V, N);
    // 映り込む空: 地平線の近くは地平線の色、上へ向かうほど濃い青（反射の向きの高さで混ぜる）
    float rUp = clamp(dot(R, normalize(vAxY)), 0.0, 1.0);
    vec3 refl = mix(uHorizon, uHorizon * vec3(0.45, 0.6, 0.95) * 0.75, sqrt(rUp)) * (0.6 + 0.4 * uDaylight);
    vec3 col = mix(body, refl * 0.8, fres * 0.7);
    float rs = max(dot(R, Ls), 0.0);
    col += vec3(1.0, 0.95, 0.85) * (pow(rs, 400.0) * 7.0 + pow(rs, 40.0) * 0.18) * uDaylight;
    // 白い泡: 機体の縁のまわり（波に揺られてできる）と、まばらな白波
    float foamN = fbm(vec3(p * 1.6, uTime * 0.5));
    // 輪の幅も、泡が減るにつれて細くなる（着水の直後 0.9 m、落ち着くと 約 0.45 m）
    float ringF = clamp(uFoam, 0.0, 1.0) * exp(-max(dist - uFoamR, 0.0) / (0.25 + 0.65 * uFoam)) * step(uFoamR - 0.3, dist);
    float foam = clamp(ringF * smoothstep(0.35, 0.65, foamN) * 1.2, 0.0, 1.0);
    foam += smoothstep(0.8, 0.86, fbm(vec3(p * 0.11, uTime * 0.04))) * smoothstep(0.55, 0.75, foamN) * 0.18 * fine;
    col = mix(col, vec3(0.82, 0.86, 0.88) * (0.15 + 0.85 * uDaylight), clamp(foam, 0.0, 1.0));
    // 遠くは地平線の色へ
    col = mix(col, uHorizon, (1.0 - exp(-far / 26000.0)) * 0.95);
    float edge = 1.0 - smoothstep(uRadius * 0.55, uRadius, dist);
    gl_FragColor = vec4(col, edge * uFade);
  }
`;
/** 海面の板を、目の高さ [m] がこの間で消していく（地球の絵の海へ渡す） */
const SEA_FADE = [8e3, 30e3];
function buildSea() {
  const radius = 60e3, radial = 96, rings = 44;
  const pos = [], nor = [], idx = [];
  for (let i = 0; i <= rings; i++) {
    const d = i === 0 ? 0 : 1.5 + radius * Math.pow(i / rings, 3.4);
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * Math.PI * 2;
      pos.push(Math.cos(a) * d, 0, Math.sin(a) * d);
      nor.push(0, 1, 0);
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
  const mat = new THREE.ShaderMaterial({
    vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, transparent: true,
    uniforms: {
      uHorizon: { value: new THREE.Color(0.55, 0.68, 0.85) }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uDaylight: { value: 1 }, uTime: { value: 0 }, uRadius: { value: radius }, uFoamR: { value: CM_R + 0.05 }, uFoam: { value: 0 }, uFade: { value: 1 },
    },
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'sea';
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  mesh.visible = false;
  return mesh;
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

/** 着水後の上下と傾き。波長 40 m 前後の波の周期（約 5 秒）に合わせた見立て。描画の時刻 [s] だけで決める */
export function rockAt(time) {
  return {
    heave: 0.09 * Math.sin(1.25 * time),
    rotation: new THREE.Euler(0.035 * Math.sin(0.83 * time + 0.4), 0, 0.03 * Math.sin(0.61 * time + 1.3)),
  };
}

/**
 * SLS Block 1 ＋ Orion の全体を作る。
 * @returns {{
 *   group: THREE.Group, height: number,
 *   recovery: {group: THREE.Group, mainAxis: THREE.Vector3, drogueAxis: THREE.Vector3},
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

  // 影: 不透明な材質の部品は、影を落とし、影を受ける（噴射炎は対象外）
  group.traverse(o => {
    if (o.isMesh && o.material && o.material.isMeshStandardMaterial && !o.material.transparent) { o.castShadow = true; o.receiveShadow = true; }
  });
  // パラシュートと海面（再突入の後だけ出す。setRecovery）。パラシュートは影を作る範囲（機体のまわり数 m）の外まで広がるので、
  // 影を落とさない
  const chutes = buildChutes(M);
  const sea = buildSea();
  // 機内で外装を隠しても窓の外に残す。機体と同じ軸で、原点だけを視点に合わせてずらす
  const recovery = { group: new THREE.Group(), mainAxis: chutes.mainAxis, drogueAxis: chutes.drogueAxis };
  recovery.group.name = 'recovery';
  recovery.group.visible = false;
  recovery.group.add(chutes.group, sea);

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

  // ---- 再突入の後: 前方の覆いの投棄・パラシュート・着水・浮き袋・海面 ----
  const _qi = new THREE.Quaternion(), _upG = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);
  let recovering = false;
  /**
   * o: null（出さない）か {t, drogueT, mainT, splashT: 時刻 [s], burn: 外装の焼けの進み（0〜1）, altitude: 高度 [m], up: その場の上（近景のシーンの座標）,
   *    sunDir: 太陽の向き（同じ座標）, horizon: 地平線の色, time: 揺らぎ用の時刻 [s], inside: 機内か, overview: 軌道全体か,
 *    chuteQ: パラシュートの束を吊りひもの向きへ沿わせる回転（機体の座標。無ければ機体の軸のまま）}。
   * 機体の姿勢（group.quaternion）を決めた後に呼ぶ（海面を水平に置くため）
   */
  function setRecovery(o) {
    if (!o || config !== 'cm') {
      if (recovering) {
        recovering = false;
        recovery.group.visible = false;
        cm.setRecovery();
        chutes.set(false, 0);
        sea.visible = false;
        restore(cm.part);
      }
      return;
    }
    recovering = true;
    const { t, drogueT, mainT, splashT } = o;
    const after = x => Number.isFinite(x) && t >= x;
    const splashed = after(splashT);
    // 前方の覆いは、減速用パラシュートを開く直前に外す（ここからは焼けきった外装。それまでは、受けた熱の割合 o.burn で焼けていく）
    const fbcOff = after(drogueT - FBC_LEAD);
    const inflate = splashed ? Math.min(1, Math.max(0, (t - splashT - BAG_DELAY) / BAG_TIME)) : 0;
    cm.setRecovery({ burn: o.burn ?? 0, charred: fbcOff, fbcOff, bags: inflate * inflate * (3 - 2 * inflate) });
    // （主を開いた時刻ちょうども、開き始めの形で出す。0 だと、減速用も主も出ない瞬間ができる）
    chutes.set(after(drogueT) && !after(mainT), after(mainT) && !splashed ? Math.min(1, Math.max(1e-6, (t - mainT) / MAIN_OPEN)) : 0, o.inside);
    // 束は、傾いて吊られた機体に引きずられず、吊りひもの向きに沿う（o.chuteQ: 機体の座標での回転。取り付け点のまわりに回す）
    if (o.chuteQ) chutes.group.quaternion.copy(o.chuteQ); else chutes.group.quaternion.identity();
    restore(cm.part);
    if (splashed) {
      const rock = rockAt(o.time ?? 0);
      cm.part.position.y += rock.heave;
      cm.part.rotation.copy(rock.rotation);
    }
    // 海面: その場の上に垂直な面を、クルーモジュールの喫水線から高度だけ下に置く。
    // 目が高く上がるほど消して、地球の絵の海へ渡す（半径 60 km の板なので、真上の遠くから見ると、まわりの海より暗い円になる）
    const seaFade = 1 - THREE.MathUtils.smoothstep(o.camAlt ?? o.altitude, SEA_FADE[0], SEA_FADE[1]);
    sea.visible = o.altitude < 20000 && !!o.up && seaFade > 0.001;
    sea.material.uniforms.uFade.value = seaFade;
    recovery.group.visible = !o.overview && (sea.visible || chutes.group.visible);
    recovery.group.quaternion.copy(group.quaternion);
    recovery.group.position.set(0, o.inside ? -FOCUS_Y[config] : 0, 0).applyQuaternion(group.quaternion);
    if (sea.visible) {
      _qi.copy(group.quaternion).invert();
      _upG.copy(o.up).applyQuaternion(_qi).normalize();
      sea.quaternion.setFromUnitVectors(_Y, _upG);
      sea.position.set(0, CM_WATERLINE, 0).addScaledVector(_upG, -Math.max(0, o.altitude));
      const u = sea.material.uniforms;
      // 泡は着水の直後がいちばん多く、数分で機体の縁の細い輪に落ち着く（回収の写真の、着水から時間のたった絵では泡がほとんど見えない。減り方は推定）
      u.uFoam.value = splashed ? FOAM_REST + (1 - FOAM_REST) * Math.exp(-(t - splashT) / FOAM_DECAY) : 0;
      if (o.horizon) u.uHorizon.value.copy(o.horizon);
      if (o.sunDir) {
        u.uSunDir.value.copy(o.sunDir).normalize();
        const s = o.sunDir.dot(o.up);
        u.uDaylight.value = Math.min(1, Math.max(0, (s + 0.08) / 0.28));
      }
      u.uTime.value = o.time ?? 0;
    }
  }

  setConfig('stack');
  esm.arrays.setDeploy(0);
  update(0, 0, 1);

  return {
    group,
    recovery,
    height: HEIGHT,
    parts,
    light,
    setConfig,
    focusY: name => FOCUS_Y[name ?? config],
    /** 耐熱シールドの中心の頂点の高さ（機体の座標の y [m]。再突入の光を置く所） */
    shieldY: CM_BASE - 0.56,
    setThrust(t) { thrust.srb = t.srb ?? 0; thrust.core = t.core ?? 0; thrust.icps = t.icps ?? 0; thrust.esm = t.esm ?? 0; },
    update,
    jettison,
    resetEffects,
    /** 太陽電池パドルを長軸まわりに回す [rad]（0 でセルが機首の向き） */
    setArrayRoll: angle => esm.arrays.setRoll(angle),
    setRecovery,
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
    float fres = pow(clamp(1.0 - dot(N, V), 0.0, 1.0), 5.0) * max(sea, inland);      // 底は 0〜1 に切る（負の数の累乗は NaN になる）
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
  // 後部のサービスマスト（TSMU）2 基: コア段の根元に液体酸素・液体水素の配管と電線をつなぐ、高さ 約 33 ft（10 m）の
  // 箱形の覆い（NASA の移動式発射台のアンビリカルの資料。発射台の上の写真 Moon Shots-12 では、灰色の箱の上に斜めの屋根）。
  // 幅・奥行き・屋根の形と、コア段へ伸びる腕の位置は推定
  for (const x of [-3.0, 3.0]) {
    deck.add(new THREE.BoxGeometry(3.4, 9.0, 3.4), TRS(x, DECK_TOP + 4.5, -9.3));
    deck.add(new THREE.BoxGeometry(3.5, 0.5, 4.1), TRS(x, DECK_TOP + 9.45, -9.45, -0.38, 0, 0));
    deck.add(new THREE.BoxGeometry(1.2, 1.5, 4.6), TRS(x, DECK_TOP + 6.2, -5.4));
  }
  // 床のへりの手すり（細い帯）と、SRB を支える台 8 つ
  for (const [w, d, x, z] of [[41.4, 0.3, 0, -32.1], [41.4, 0.3, 0, 18.1], [0.3, 50.4, -20.6, -7], [0.3, 50.4, 20.6, -7]]) {
    deck.add(new THREE.BoxGeometry(w, 1.1, d), TRS(x, DECK_TOP + 0.55, z));
  }
  structures.add(deck.mesh(M.deckPlate));
  // 台座の側面の外板: 明るい灰色の縦長のパネル（移動中の写真 KSC-01172026-Artemis II_Rollout-33・
  // KSC-03202026-Artemis II_Second_Rollout-4。パネルの幅と汚れは推定）。床と同じ暗い鋼板のままだと、写真より暗く沈む
  {
    const sides = new Builder();
    const side = (len, x, z, ry) => {
      const g = new THREE.PlaneGeometry(len, dh);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * len / 12);
      sides.add(g, TRS(x, dy, z, 0, ry, 0));
    };
    side(41, 0, 18.02, 0);
    side(41, 0, -32.02, Math.PI);
    side(50, 20.52, -7, Math.PI / 2);
    side(50, -20.52, -7, -Math.PI / 2);
    structures.add(sides.mesh(M.mlSide));
  }
  // 床の上の細部: 排気口のまわりの防護壁、消音用の放水管（大きな曲がり管）、配管、機器の箱、床のへりの手すり
  {
    const pipes = new Builder(), boxes = new Builder(), hazard = new Builder();
    // 排気口のまわりの立ち上がり（黄色と黒の縞の代わりに、黄色い縁）
    for (const [w, d, x, z] of [[23.4, 0.5, 0, -7.2], [23.4, 0.5, 0, 7.2], [0.5, 14.4, -11.7, 0], [0.5, 14.4, 11.7, 0]]) {
      hazard.add(new THREE.BoxGeometry(w, 0.9, d), TRS(x, DECK_TOP + 0.45, z));
    }
    // 放水管: 排気口の四隅と南北に、上へ立ち上がって内側へ曲がる太い管
    for (const [x, z, a] of [[-13, -9.5, 0.6], [13, -9.5, -0.6], [-13, 9.5, 2.5], [13, 9.5, -2.5], [0, 10.5, Math.PI], [-6.5, 10.5, Math.PI], [6.5, 10.5, Math.PI]]) {
      pipes.add(new THREE.CylinderGeometry(0.42, 0.42, 3.2, 12), TRS(x, DECK_TOP + 1.6, z));
      pipes.add(new THREE.CylinderGeometry(0.42, 0.55, 1.6, 12), TRS(x + Math.sin(a) * 0.6, DECK_TOP + 3.5, z - Math.cos(a) * 0.6, -1.0 * Math.cos(a), 0, -1.0 * Math.sin(a)));
    }
    // 床の上を走る配管の束（塔の側から後部のサービスマストへ）と、床のへりの管
    for (const dx of [-5.2, -4.4, 4.4, 5.2]) pipes.add(new THREE.CylinderGeometry(0.16, 0.16, 18, 8), TRS(dx, DECK_TOP + 0.3, -19, Math.PI / 2, 0, 0));
    for (const z of [-31.2, 17.2]) pipes.add(new THREE.CylinderGeometry(0.12, 0.12, 40, 8), TRS(0, DECK_TOP + 1.25, z, 0, 0, Math.PI / 2));
    for (const x of [-19.8, 19.8]) pipes.add(new THREE.CylinderGeometry(0.12, 0.12, 49, 8), TRS(x, DECK_TOP + 1.25, -7, Math.PI / 2, 0, 0));
    // 手すりの支柱
    for (let k = 0; k <= 20; k++) {
      for (const z of [-31.2, 17.2]) pipes.add(new THREE.CylinderGeometry(0.05, 0.05, 1.25, 6), TRS(-20 + k * 2, DECK_TOP + 0.62, z));
      for (const x of [-19.8, 19.8]) pipes.add(new THREE.CylinderGeometry(0.05, 0.05, 1.25, 6), TRS(x, DECK_TOP + 0.62, -31 + k * 2.4));
    }
    // 機器の箱・制御盤・階段の覆い
    const r = rng(101);
    for (let k = 0; k < 16; k++) {
      const x = (k % 2 ? 1 : -1) * (13.5 + r() * 5), z = -30 + r() * 44;
      if (Math.abs(z) < 9 && Math.abs(x) < 13) continue;
      boxes.add(new THREE.BoxGeometry(1.2 + r() * 2.2, 1.0 + r() * 1.8, 1.2 + r() * 2.4), TRS(x, DECK_TOP + 0.9, z));
    }
    boxes.add(new THREE.BoxGeometry(6, 3.2, 4), TRS(-14, DECK_TOP + 1.6, -27));
    boxes.add(new THREE.BoxGeometry(5, 2.6, 3.4), TRS(14.5, DECK_TOP + 1.3, -27.5));
    // 床の側面の、点検用の通路と梁
    for (const y of [DECK_TOP - 2.6, DECK_TOP - 5.4]) {
      boxes.add(new THREE.BoxGeometry(41.6, 0.25, 0.9), TRS(0, y, 18.4)); boxes.add(new THREE.BoxGeometry(41.6, 0.25, 0.9), TRS(0, y, -32.4));
      boxes.add(new THREE.BoxGeometry(0.9, 0.25, 50.6), TRS(20.9, y, -7)); boxes.add(new THREE.BoxGeometry(0.9, 0.25, 50.6), TRS(-20.9, y, -7));
    }
    structures.add(pipes.mesh(M.pipe), boxes.mesh(M.deck), hazard.mesh(M.hazard));
  }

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
  // 避雷塔 3 本: 高さ 約 600 ft（183 m）。鉄骨の塔の頂部の絶縁のマストから架線を張り、架線は「ほぼ斜めに地面へ」下りる
  // （NASA「Lightning Towers Stand Tall at NASA Kennedy's Launch Pad 39B」
  // https://www.nasa.gov/feature/lightning-towers-stand-tall-at-nasa-kennedy-s-launch-pad-39b ）。
  // 塔とマストの高さの割り振り（152 m ＋ 30 m）、塔の位置、架線の本数と地面の留め具の位置は推定
  const LT = [[190, -120], [-190, -120], [0, 230]];
  const ltMasts = [];
  for (const [lx, lz] of LT) {
    const lv = 12, lh = 152.4 / 12, base = GROUND;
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
  for (const [x, y, z] of ltMasts) whites.add(new THREE.CylinderGeometry(0.35, 0.8, 30.5, 10), TRS(x, y + 15.25, z));
  // 架線: マストの頂部どうしを結ぶ 3 本（たるませる）と、各マストから外へ斜めに地面へ下りる 3 本ずつ。1 画素の線で描く
  {
    const pts = [];
    const wire = (a, b, sag) => {
      const n = 32;
      for (let i = 0; i < n; i++) {
        for (const s of [i / n, (i + 1) / n]) {
          pts.push(a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s - 4 * sag * s * (1 - s), a[2] + (b[2] - a[2]) * s);
        }
      }
    };
    const tops = ltMasts.map(([x, y, z]) => [x, y + 30.5, z]);
    for (let k = 0; k < 3; k++) wire(tops[k], tops[(k + 1) % 3], 9);
    for (const t of tops) {
      const out = Math.atan2(t[2], t[0]);
      for (const da of [-0.55, 0, 0.55]) {
        const d = 330;
        wire(t, [t[0] + Math.cos(out + da) * d, GROUND, t[2] + Math.sin(out + da) * d], 6);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x3a3d42, transparent: true, opacity: 0.75 }));
    lines.frustumCulled = false;
    structures.add(lines);
  }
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

  // 影: 構造物は影を落とし、影を受ける。地面は自前のシェーダーなので、影だけを描く透明な面を地面のすぐ上に重ねる
  structures.traverse(o => {
    if (o.isMesh && o.material && o.material.isMeshStandardMaterial) { o.castShadow = true; o.receiveShadow = true; }
  });
  const catcher = new THREE.Mesh(new THREE.CircleGeometry(900, 48), new THREE.ShadowMaterial({ opacity: 0.55, depthWrite: false }));
  catcher.rotation.x = -Math.PI / 2;
  catcher.position.y = GROUND + 0.12;
  catcher.receiveShadow = true;
  catcher.renderOrder = -1;
  structures.add(catcher);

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


// 機内（パイロット視点）と、近景の光は別のファイルに分けてある
export { createCockpit } from './cockpit.js';
export { createLocalLighting } from './lighting.js';

// 確認用のページなどから使う
export { createGlowTexture };
