// 視点のつまみ（右下の小さな円盤。マウスで操作する端末だけ）。
//
// 絵の上を直にドラッグすると、左右と上下が一緒に回って、狙った向きに合わせにくい。このつまみは、ドラッグを
// 始めた向き（左右か上下）のどちらか 1 つの軸だけを回す。「上」「横」のボタンは、真上から・真横からの向きへ寄せる。
// 円盤は、いまの視点から見た基準の面（宇宙では黄道面、地表では地平面、銀河の表示では銀河面）の傾きを表し、
// 棒はその面の北、印は基準の向き（宇宙では春分点の方向、地表では北）を指す。
//
// 図の部品（SVG）は index.html に置いてあり、ここでは属性を書き換えるだけ。

import * as app from '../app.js';
import { S } from '../app.js';
import { $ } from './dom.js';

const R = 34;                       // 円盤の半径（SVG の単位）
const RAD_PER_PX = 0.012;           // ドラッグ 1 画素あたりの回転 [rad]（約 260 画素で半周）
const KEY_STEP = 0.09;              // 矢印キー 1 回の回転 [rad]（約 5°）

let snapTo = null;                  // 「上」「横」で寄せている途中の、目標の上下の角 [rad]
let last = '';

function draw() {
  const a = app.viewAngles();
  if (!Number.isFinite(a.theta + a.phi)) return;
  const key = `${a.theta.toFixed(3)},${a.phi.toFixed(3)},${a.kind}`;
  if (key === last) return;
  last = key;
  const st = Math.sin(a.theta), ct = Math.cos(a.theta), sp = Math.sin(a.phi), cp = Math.cos(a.phi);
  // 面の円は、視線の傾きのぶんだけつぶれた楕円に見える。面の北は、画面の上へ sin(phi) の長さ
  $('gizmoDisc').setAttribute('ry', Math.max(0.6, R * Math.abs(cp)).toFixed(2));
  $('gizmoPole').setAttribute('y2', (-R * sp).toFixed(2));
  $('gizmoDial').classList.toggle('below', cp < 0);       // 面を裏（南）の側から見ている
  // 基準の向き: 宇宙・銀河・ミッションでは面の中の +x、地表では北（面の中の −z）
  const vx = a.kind === 'surface' ? 0 : 1, vz = a.kind === 'surface' ? -1 : 0;
  const x = R * (vx * ct - vz * st), y = R * cp * (vx * st + vz * ct);
  $('gizmoTick').setAttribute('cx', x.toFixed(2));
  $('gizmoTick').setAttribute('cy', y.toFixed(2));
  const mark = $('gizmoMark');
  mark.textContent = a.kind === 'surface' ? '北' : '';
  mark.setAttribute('x', (x * 1.0).toFixed(2));
  mark.setAttribute('y', (y - 6).toFixed(2));
}

/**
 * 上下の角の目標: 宇宙では、真上から（90°）・真横から（0°）。地表・機内では、真上を見上げる・水平を見る。
 * 場面ごとの上限（機内の首の可動域など）で止まった時は、そこで終える（下の、動かなくなったら終える判定）
 */
function snap(name) {
  snapTo = name === 'top' ? Math.PI / 2 - (S.surface ? 0.001 : 0.02) : 0;
}

export function initGizmo() {
  // タッチ端末では出さない（2 本指の操作があり、小さなつまみは押しにくい）
  if (window.matchMedia('(pointer: coarse)').matches) return;
  const box = $('gizmo'), dial = $('gizmoDial');
  box.classList.remove('hidden');

  let dragging = false, axis = null, sx = 0, sy = 0, lx = 0, ly = 0;
  dial.addEventListener('pointerdown', e => {
    dragging = true; axis = null; snapTo = null;
    sx = lx = e.clientX; sy = ly = e.clientY;
    dial.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  dial.addEventListener('pointermove', e => {
    if (!dragging) return;
    // 動かし始めた向きで、回す軸を決める（この 1 回のドラッグの間は変えない）
    if (!axis) {
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) + Math.abs(dy) < 4) return;
      axis = Math.abs(dx) >= Math.abs(dy) ? 'az' : 'el';
      dial.dataset.axis = axis;
    }
    const k = RAD_PER_PX * (e.shiftKey ? 0.25 : 1);       // Shift で細かく
    if (axis === 'az') app.rotateView(-(e.clientX - lx) * k, 0);
    else app.rotateView(0, (e.clientY - ly) * k);
    lx = e.clientX; ly = e.clientY;
  });
  const end = () => { dragging = false; axis = null; delete dial.dataset.axis; };
  dial.addEventListener('pointerup', end);
  dial.addEventListener('pointercancel', end);
  for (const b of $('gizmoSnaps').children) b.addEventListener('click', () => snap(b.dataset.snap));

  app.tickers.push(dt => {
    if (snapTo != null) {
      const el = app.viewAngles().el, d = snapTo - el;
      if (Math.abs(d) < 0.003) snapTo = null;
      else {
        app.rotateView(0, d * Math.min(1, dt * 9) + Math.sign(d) * 0.0015);
        if (Math.abs(app.viewAngles().el - el) < 1e-6) snapTo = null;      // 上限に当たって動かない
      }
    }
    draw();
  });
  return { snap };
}

/** 矢印キー: ← → で左右、↑ ↓ で上下に、1 つの軸だけ回す（Shift で細かく）。処理したら true */
export function gizmoKey(e) {
  const k = KEY_STEP * (e.shiftKey ? 0.2 : 1);
  if (e.key === 'ArrowLeft') app.rotateView(k, 0);
  else if (e.key === 'ArrowRight') app.rotateView(-k, 0);
  else if (e.key === 'ArrowUp') app.rotateView(0, k);
  else if (e.key === 'ArrowDown') app.rotateView(0, -k);
  else return false;
  snapTo = null;
  return true;
}
