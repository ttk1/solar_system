// 軌道の軌跡（惑星・月・彗星）と、銀河公転の表現。
//
// 軌跡は「一定の距離を進むごと」に点を打つ（時間ではなく距離。速さを変えても長さがほぼ一定に保たれる）。
// 明るさは、先端（今の位置）からの道のりで決め、その天体の軌道およそ 1 周ぶんで消える。
//
// 浮動原点: 頂点は「世界の座標 − trailRef」を float32 で持つ。基準 trailRef を、注目している天体（注目が無ければ
// 銀河公転の変位）へ寄せ続けることで、(1) 実スケールで天体に寄った時に軌跡が稲妻のようにがたつく、
// (2) 銀河公転で座標が数百万ユニットへ育つと階段状になる、の 2 つを防ぐ。基準を動かす時は、持っている頂点も
// 同じだけ平行移動する（見た目は変わらない）。
//
// 銀河公転: 物理は変えず、軌跡だけを「太陽系が銀河を進んだぶん」後ろへ流す。惑星は原点付近に描いたままなので、
// 精度は落ちない。速さは実際の比（地球の公転の約 7.4 倍）、黄道面は銀河面に対して約 63° 傾いている。

import * as THREE from '../../vendor/three/three.module.min.js';
import { BODIES, COMETS, MOON } from '../sim/bodies.js';
import { AU, YEAR } from '../sim/constants.js';
import { SCALE, M2U } from './coords.js';

const TRAIL_MAX = 1500;          // 1 本の頂点の数
const TRAIL_SEG = 0.3;           // 点を打つ間隔 [描画ユニット]
const GALAXY_TILT = 63 * Math.PI / 180;
const GALAXY_SPEED = 2 * Math.PI * SCALE * (220 / 29.8);       // [ユニット/年]（地球の公転の約 7.4 倍）
const GALAXY_OMEGA = 2 * Math.PI / 2.25e8;                     // [rad/年]（1 周 約 2.25 億年）

export class Trails {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.visible = true;
    this.galaxy = false;
    this.cometsVisible = true;
    this.moonVisible = false;
    this.ref = new THREE.Vector3();            // 基準の原点（世界の座標。倍精度）
    this.galaxyDisp = new THREE.Vector3();     // 銀河公転の累積の変位
    this._galaxyAngle = 0;
    this._segLen = new Float32Array(TRAIL_MAX);
    this._w = new THREE.Vector3();
    /** 軌跡の一覧。先頭から天体（BODIES の順）、続いて彗星 */
    this.items = [];
    const make = (color, seg, capLen, opacity) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3));
      g.setDrawRange(0, 0);
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({
        vertexColors: true, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      line.frustumCulled = false;
      this.group.add(line);
      const item = { line, last: null, seg, capLen, color: new THREE.Color(color) };
      this.items.push(item);
      return item;
    };
    BODIES.forEach((b, i) => {
      // 月は地球のまわりの 1 周（半径 約 0.12 ユニット）が小さいので、細かい間隔で打つ
      const orbitAU = i === MOON ? 0.00257 : Math.hypot(b.pos[0], b.pos[1], b.pos[2]);
      make(b.color, i === MOON ? 0.015 : TRAIL_SEG, 2 * Math.PI * orbitAU * SCALE, 0.9);
    });
    for (let q = 0; q < COMETS.length; q++) make(0x7fd4ff, 0.6, 420, 0.55);
    this._applyVisibility();
  }

  _applyVisibility() {
    const nb = BODIES.length;
    this.items.forEach((t, k) => {
      let on = this.visible;
      if (k === 0) on = on && this.galaxy;                 // 太陽の軌跡は銀河公転の時だけ
      else if (k === MOON) on = on && this.moonVisible;    // 月は実スケール表示の時だけ（誇張表示では位置を動かして描くため）
      else if (k >= nb) on = on && this.cometsVisible;
      t.line.visible = on;
    });
  }
  setVisible(on) { this.visible = on; this._applyVisibility(); }
  setMoonVisible(on) { this.moonVisible = on; this._applyVisibility(); }
  setCometsVisible(on) { this.cometsVisible = on; this._applyVisibility(); }
  setGalaxy(on) { this.galaxy = on; this.clear(); this._applyVisibility(); }

  /** 軌跡を全部消す（時刻を飛ばした時・座標系が変わる時） */
  clear() {
    for (const t of this.items) { t.last = null; t.line.geometry.setDrawRange(0, 0); }
    this._galaxyAngle = 0;
    this.galaxyDisp.set(0, 0, 0);
    this.ref.set(0, 0, 0);
    this.group.position.set(0, 0, 0);
  }

  /** 銀河公転の変位を dtYears 年ぶん進める */
  advanceGalaxy(dtYears) {
    if (!this.galaxy) return;
    const move = GALAXY_SPEED * dtYears;
    const s = Math.sin(this._galaxyAngle), c = Math.cos(this._galaxyAngle);
    this.galaxyDisp.x += -s * move;
    this.galaxyDisp.y += c * move * Math.sin(GALAXY_TILT);
    this.galaxyDisp.z += c * move * Math.cos(GALAXY_TILT);
    this._galaxyAngle += GALAXY_OMEGA * dtYears;
  }

  /**
   * 基準の原点を newRef（世界の座標）へ移す。tol より近ければ何もしない。
   * 注目している天体がある時は tol = 0 でその天体へ、無い時は銀河公転の変位へ（tol を大きめに）寄せる。
   */
  rebase(newRef, tol = 0) {
    const dx = this.ref.x - newRef.x, dy = this.ref.y - newRef.y, dz = this.ref.z - newRef.z;
    if (dx * dx + dy * dy + dz * dz <= tol * tol) return;
    for (const t of this.items) {
      if (!t.last) continue;
      const arr = t.line.geometry.attributes.position.array;
      for (let k = 0; k < arr.length; k += 3) { arr[k] += dx; arr[k + 1] += dy; arr[k + 2] += dz; }
      t.line.geometry.attributes.position.needsUpdate = true;
    }
    this.ref.copy(newRef);
  }

  /** 天体 i の物理の位置を、銀河公転の変位を足した「世界の座標」にする */
  worldOf(arr, i, out) {
    const k = i * 3;
    out.set(arr[k] * M2U, arr[k + 2] * M2U, -arr[k + 1] * M2U);
    if (this.galaxy) out.add(this.galaxyDisp);
    return out;
  }

  _plotOne(t, w) {
    const arr = t.line.geometry.attributes.position.array;
    const x = w.x - this.ref.x, y = w.y - this.ref.y, z = w.z - this.ref.z;
    if (!t.last) {
      // 初回: 全部の頂点を最初の点で埋める（原点へ伸びる線が出ないように）
      for (let k = 0; k < TRAIL_MAX; k++) { arr[k * 3] = x; arr[k * 3 + 1] = y; arr[k * 3 + 2] = z; }
      t.last = w.clone();
      t.line.geometry.setDrawRange(0, TRAIL_MAX);
    } else if (t.last.distanceToSquared(w) >= t.seg * t.seg) {
      arr.copyWithin(0, 3);       // 全体を 1 つ古い側へずらす
      t.last.copy(w);
    }
    // 末尾（最新の点）は毎回、今の位置に合わせる（付け根が天体から離れて揺れないように）
    const e = (TRAIL_MAX - 1) * 3;
    arr[e] = x; arr[e + 1] = y; arr[e + 2] = z;
    t.line.geometry.attributes.position.needsUpdate = true;
  }

  /** 今の状態で点を打つ（1 フレームに何回か呼ばれる） */
  plot(sys) {
    if (!this.visible) return;
    const nb = BODIES.length, w = this._w;
    for (let i = this.galaxy ? 0 : 1; i < nb; i++) {
      if (!this.items[i].line.visible) continue;
      this._plotOne(this.items[i], this.worldOf(sys.p, i, w));
    }
    if (this.cometsVisible) {
      for (let q = 0; q < sys.np; q++) {
        // 太陽から遠い彗星（60 AU より外）は描かない（軌跡が画面の外へ長く伸びるだけなので）
        const k = q * 3, r2 = (sys.pp[k] - sys.p[0]) ** 2 + (sys.pp[k + 1] - sys.p[1]) ** 2 + (sys.pp[k + 2] - sys.p[2]) ** 2;
        if (r2 > (60 * AU) ** 2) { this.items[nb + q].last = null; this.items[nb + q].line.geometry.setDrawRange(0, 0); continue; }
        this._plotOne(this.items[nb + q], this.worldOf(sys.pp, q, w));
      }
    }
  }

  /** フレームの最後に呼ぶ: 描く位置を合わせ、明るさのグラデーションを塗り直す */
  finish() {
    // 描く位置 = 持っている値 + group.position。最新の点を天体に重ねるには group.position = ref − 銀河の変位
    this.group.position.copy(this.ref);
    if (this.galaxy) this.group.position.sub(this.galaxyDisp);
    if (!this.visible) return;
    const seg = this._segLen;
    for (const t of this.items) {
      if (!t.last || !t.line.visible) continue;
      const pos = t.line.geometry.attributes.position.array, col = t.line.geometry.attributes.color.array;
      let total = 0;
      for (let k = TRAIL_MAX - 1; k > 0; k--) {
        const a = k * 3, b = a - 3;
        const dx = pos[a] - pos[b], dy = pos[a + 1] - pos[b + 1], dz = pos[a + 2] - pos[b + 2];
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        seg[k] = len; total += len;
      }
      // 銀河公転では「1 周」が無い（らせんが伸び続ける）ので、全長にわたって減光する
      const eff = Math.max(this.galaxy ? total : Math.min(total, t.capLen), 1e-9);
      const r = t.color.r, g = t.color.g, bl = t.color.b;
      let cum = 0;
      for (let k = TRAIL_MAX - 1; k >= 0; k--) {
        const x = cum / eff, f = x >= 1 ? 0 : (1 - x) * (1 - x);
        col[k * 3] = r * f; col[k * 3 + 1] = g * f; col[k * 3 + 2] = bl * f;
        cum += seg[k];
      }
      t.line.geometry.attributes.color.needsUpdate = true;
    }
  }
}

export { YEAR };
