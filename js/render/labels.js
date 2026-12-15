// 絵の上に浮かべる文字（天体名・彗星名・方位など）。DOM の要素を、3D の位置を画面へ投影した所へ動かす。

import * as THREE from '../../vendor/three/three.module.min.js';

const _v = new THREE.Vector3();
const _ray = new THREE.Vector3(), _offset = new THREE.Vector3();

// 手前の球に、天体の円盤が丸ごと隠れたら消す（太陽の前を通る水星のように、手前の方が小さければ消さない）。
// 手前の球の所まで縮めた円盤の半径を、球の半径から引いて、視線との距離と比べる。縁は約 1 画素でぼかす。
function visibility(pos, camera, height, bodies) {
  _ray.subVectors(pos, camera.position);
  const d2 = _ray.lengthSq();
  let opacity = 1, own = 0;                              // own: 名前を出す天体の半径（彗星は 0）
  for (let i = 0; i < bodies.radius.length; i++) if (bodies.position(i) === pos) own = bodies.radius[i];
  for (let i = 0; i < bodies.radius.length; i++) {
    const center = bodies.position(i);
    if (center === pos) continue;
    _offset.subVectors(center, camera.position);
    const dot = _offset.dot(_ray);
    if (dot <= 0 || _offset.lengthSq() >= d2) continue;
    const t = dot / d2, r = bodies.radius[i] - own * t;
    const b2 = _offset.addScaledVector(_ray, -t).lengthSq();
    if (r <= 0) continue;
    if (b2 >= r * r) continue;
    const edge = Math.min(0.05 * r, 2 * t * Math.sqrt(d2) / (height * camera.projectionMatrix.elements[5]));
    if (b2 <= (r - edge) ** 2) return 0;
    opacity = Math.min(opacity, THREE.MathUtils.smoothstep(Math.sqrt(b2), r - edge, r));
  }
  return opacity;
}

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
   * @param {import('./planets.js').Bodies|null} bodies 天体名・彗星名を隠す球（地表では渡さない）
   */
  place(item, pos, camera, width, height, lift = 10, opacity = 1, bodies = null) {
    _v.copy(pos).project(camera);
    if (_v.z > 1 || _v.z < -1 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1) { this.hide(item); return; }
    if (bodies) {
      opacity *= visibility(pos, camera, height, bodies);
      if (opacity < 0.005) { this.hide(item); return; }
    }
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
