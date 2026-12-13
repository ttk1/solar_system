// 絵の上に浮かべる文字（天体名・彗星名・方位など）。DOM の要素を、3D の位置を画面へ投影した所へ動かす。

import * as THREE from '../../vendor/three/three.module.min.js';

const _v = new THREE.Vector3();

export class Labels {
  /** @param {HTMLElement} container */
  constructor(container) {
    this.container = container;
    this.items = [];
  }

  /**
   * ラベルを足す。
   * @param {string} text  @param {string} cls 追加のクラス（'comet'・'craft'・'compass'）
   * @param {(() => void)|null} onClick
   * @returns {{el:HTMLElement, shown:boolean}}
   */
  add(text, cls, onClick) {
    const el = document.createElement('div');
    el.className = 'label' + (cls ? ' ' + cls : '');
    el.textContent = text;
    el.style.display = 'none';
    if (onClick) el.addEventListener('click', e => { e.stopPropagation(); onClick(); });
    this.container.appendChild(el);
    const item = { el, shown: false };
    this.items.push(item);
    return item;
  }

  hide(item) {
    if (item.shown) { item.el.style.display = 'none'; item.shown = false; }
  }

  /** フレームの始めに呼ぶ（重なりの判定に使う、置いた場所の記録を消す） */
  begin() { this._placed = []; }

  /**
   * ラベルを、描画の位置 pos を投影した所へ置く。画面の外・カメラの後ろなら隠す。
   * @param {number} lift 位置から上へずらす量 [px]（天体の見かけの半径など）
   * @param {number} opacity
   */
  place(item, pos, camera, width, height, lift = 10, opacity = 1) {
    _v.copy(pos).project(camera);
    if (_v.z > 1 || _v.z < -1 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1) { this.hide(item); return; }
    const x = (_v.x * 0.5 + 0.5) * width, y = (-_v.y * 0.5 + 0.5) * height - lift;
    // 先に置いたラベルとほぼ同じ場所なら出さない（太陽と月が重なる日食の時など。先に呼んだものが優先）
    const placed = this._placed ?? (this._placed = []);
    for (const p of placed) if (Math.abs(p[0] - x) < 34 && Math.abs(p[1] - y) < 15) { this.hide(item); return; }
    placed.push([x, y]);
    const el = item.el;
    if (!item.shown) { el.style.display = 'block'; item.shown = true; }
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    el.style.opacity = opacity.toFixed(2);
  }

  /** 位置 pos にある半径 radius の球の、画面上の半径 [px] */
  static screenRadius(pos, radius, camera, height) {
    const d = pos.distanceTo(camera.position);
    if (d <= radius) return height;
    return Math.asin(Math.min(1, radius / d)) / (camera.fov * Math.PI / 360) * (height / 2);
  }
}
