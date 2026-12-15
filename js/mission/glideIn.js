// 「軌道全体」から「外から」へ、今の絵のまま続けて寄る（「外から」を引ききって「軌道全体」へ移る glide の逆向き）。
// アルテミス II（view.js）と ISS（issView.js）が使う。
//
// 寄る操作: 「軌道全体」で、マウスを機体の印に重ねてホイールで寄る、か、2 本指の中心を機体に重ねて広げる。
// 機体の印から離れた所で寄った時は、今までどおり、地球を中心にした視点のズーム（OrbitControls）になる。
import { THREE } from '../render/engine.js';

/** 機体の印のまわりの、寄る操作を機体へ向けるとみなす範囲 [CSS px] */
const NEAR_PX = 56;

const _p = new THREE.Vector3(), _d0 = new THREE.Vector3(), _d1 = new THREE.Vector3(), _q = new THREE.Quaternion(), _qId = new THREE.Quaternion();

/**
 * カメラの位置と向きを、始めの構図から「外から」の構図へ補間する。
 * 位置は、注視点（機体）から見た向きを回転で、距離を対数で補間する（桁の違う距離の間を、同じ調子で寄る）。
 */
export function createGlideIn() {
  let g = null;
  return {
    get active() { return !!g; },
    /**
     * @param {THREE.Vector3} rel 注視点から見た、今のカメラの位置 [m]（描画の軸）
     * @param {THREE.Quaternion} q 今のカメラの向き
     */
    start(rel, q, dur = 1.6) { g = { t: 0, dur, rel: rel.clone(), q0: q.clone() }; },
    cancel() { g = null; },
    /**
     * 「外から」のカメラを置いた後に呼ぶ。off（注視点から見た、着く所のカメラの位置 [m]）を、今の位置に書き換え、
     * camera.quaternion（着く所の向き）を、今の向きに書き換える。
     * @returns {boolean} 補間したか
     */
    apply(off, camera, realDt) {
      if (!g) return false;
      g.t = Math.min(1, g.t + Math.max(0, realDt) / g.dur);
      const e = 1 - Math.pow(1 - g.t, 3);     // 終わりにかけて減速
      const r0 = g.rel.length(), r1 = off.length();
      if (r0 > 1e-6 && r1 > 1e-6) {
        _d0.copy(g.rel).divideScalar(r0);
        _d1.copy(off).divideScalar(r1);
        _q.setFromUnitVectors(_d0, _d1).slerp(_qId, 1 - e);
        off.copy(_d0.applyQuaternion(_q)).multiplyScalar(Math.exp(Math.log(r0) + (Math.log(r1) - Math.log(r0)) * e));
      }
      // （slerpQuaternions は受け手を先に 1 つ目で上書きするので、着く所の向きは別の入れ物へ写してから渡す）
      _q.copy(camera.quaternion);
      camera.quaternion.slerpQuaternions(g.q0, _q, e);
      if (g.t >= 1) g = null;
      return true;
    },
  };
}

/** 画面の点（clientX, clientY）が、描画の座標の点 p の近くか */
function nearOnScreen(p, camera, cv, x, y) {
  _p.copy(p).project(camera);
  if (_p.z < -1 || _p.z > 1) return false;
  const r = cv.getBoundingClientRect();
  const sx = r.left + (_p.x + 1) / 2 * r.width, sy = r.top + (1 - _p.y) / 2 * r.height;
  return Math.hypot(sx - x, sy - y) <= NEAR_PX;
}

/**
 * 「軌道全体」の間、機体を指して寄る操作（ホイール・2 本指で広げる）を見張る。見つけたら onEnter(touches) を呼び、
 * その操作を OrbitControls へ渡さない（同じ要素に、先に（capture で）登録する）。
 * @param {HTMLElement} cv 描画の canvas
 * @param {() => boolean} isOn 「軌道全体」を出しているか
 * @param {() => THREE.Vector3} craftPos 機体の位置（描画の座標）
 * @param {THREE.Camera} camera
 * @param {(touches: {id:number, x:number, y:number}[]) => void} onEnter touches: 2 本指で寄った時の、置いている指（「外から」の操作へ引き継ぐ。指を離さずに、続けて寄れるように）。ホイールでは空
 */
export function watchPointAndZoom(cv, isOn, craftPos, camera, onEnter) {
  cv.addEventListener('wheel', e => {
    if (!isOn() || e.deltaY >= 0 || !nearOnScreen(craftPos(), camera, cv, e.clientX, e.clientY)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    onEnter([]);
  }, { capture: true, passive: false });
  // 2 本指: 中心が機体の近くで、指の間が始めより 8% 以上広がったら
  const touches = new Map();
  let pinch0 = 0;
  const pair = () => {
    const [a, b] = [...touches.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  cv.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch0 = touches.size === 2 ? pair().d : 0;
  }, { capture: true });
  cv.addEventListener('pointermove', e => {
    const t = touches.get(e.pointerId);
    if (!t) return;
    t.x = e.clientX; t.y = e.clientY;
    if (!isOn() || touches.size !== 2 || pinch0 <= 0) return;
    const p = pair();
    if (p.d > pinch0 * 1.08 && nearOnScreen(craftPos(), camera, cv, p.x, p.y)) {
      pinch0 = 0;
      e.stopImmediatePropagation();
      onEnter([...touches].map(([id, t]) => ({ id, x: t.x, y: t.y })));
    }
  }, { capture: true });
  const end = e => { touches.delete(e.pointerId); pinch0 = 0; };
  for (const type of ['pointerup', 'pointercancel']) cv.addEventListener(type, end, { capture: true });
}
