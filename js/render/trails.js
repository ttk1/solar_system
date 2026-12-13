// 軌道の軌跡（惑星・月・彗星）と、銀河公転の表現。
//
// 軌跡は「一定の距離を進むごと」に点を打つ（時間ではなく距離。速さを変えても長さがほぼ一定に保たれる）。
// 明るさは、先端（今の位置）からの道のりで決め、その天体の軌道およそ 1 周ぶんで消える。
// 時刻を飛ばした時・時間を巻き戻している間は、点を足す代わりに、いまの位置から過去へ遡った道筋で埋め直す（fill）。
//
// 浮動原点: 頂点は「世界の座標 − trailRef」を float32 で持つ。基準 trailRef を、注目している天体（注目が無ければ
// 銀河公転の変位）へ寄せ続けることで、(1) 実スケールで天体に寄った時に軌跡が稲妻のようにがたつく、
// (2) 銀河公転で座標が数百万ユニットへ育つと階段状になる、の 2 つを防ぐ。基準を動かす時は、持っている頂点も
// 同じだけ平行移動する（見た目は変わらない）。
//
// 銀河公転: 物理は変えず、軌跡だけを「太陽系が銀河を進んだぶん」後ろへ流す。惑星は原点付近に描いたままなので、
// 精度は落ちない。進む向きと速さは実際の値（js/sim/galaxy.js の SUN_GALACTIC_MOTION。銀河中心に対して
// 秒速 約 250 km、はくちょう座の方向。出典は docs/galaxy.md）。黄道面はこの向きに対して約 60° 傾いているので、
// 惑星の軌跡は、進行方向に引き伸ばされた斜めのらせんになる。数千年の範囲では、銀河軌道の曲がりは無視できる
// （1 周 2 億年あまり）ので、まっすぐ進むものとして扱う。

import * as THREE from '../../vendor/three/three.module.min.js';
import { BODIES, COMETS, MOON, EARTH } from '../sim/bodies.js';
import { AU, YEAR } from '../sim/constants.js';
import { keplerState } from '../sim/nbody.js';
import { SUN_GALACTIC_MOTION } from '../sim/galaxy.js';
import { SCALE, M2U } from './coords.js';

const TRAIL_MAX = 1500;          // 1 本の頂点の数
const TRAIL_SEG = 0.3;           // 点を打つ間隔 [描画ユニット]
/** 太陽系が銀河の中を 1 年に進む距離 [描画ユニット] と、その向き（描画の座標の単位ベクトル） */
const GALAXY_SPEED = SUN_GALACTIC_MOTION.speed * 1000 * YEAR * M2U;
const GALAXY_DIR = new THREE.Vector3(SUN_GALACTIC_MOTION.dirEcliptic[0], SUN_GALACTIC_MOTION.dirEcliptic[2], -SUN_GALACTIC_MOTION.dirEcliptic[1]);
export { GALAXY_DIR };
// fill（過去へ遡って埋める）の作業用
const _r0 = [0, 0, 0], _v0 = [0, 0, 0], _re = [0, 0, 0], _ve = [0, 0, 0], _st = new Float64Array(6), _se = new Float64Array(6);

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
      // 地表から見ている間は、地球と月の軌跡を描かない（setHomeHidden）
      if (k === EARTH || k === MOON) on = on && !this.homeHidden;
      t.line.visible = on;
    });
  }
  setVisible(on) { this.visible = on; this._applyVisibility(); }
  setMoonVisible(on) { this.moonVisible = on; this._applyVisibility(); }
  setCometsVisible(on) { this.cometsVisible = on; this._applyVisibility(); }
  /**
   * 地球と月の軌跡を隠す（地表から見上げている間）。この 2 つは、足元の地球が通ってきた道筋で、地表からは、
   * 地面の下から空の 1 点へ伸びる筋にしか見えない。ほかの惑星・彗星の軌跡は、空の上の、公転の道筋として見える
   */
  setHomeHidden(on) {
    if (!!this.homeHidden === !!on) return;
    this.homeHidden = !!on;
    this.needFill = true;          // 隠していた間は点を打っていないので、出す時に埋め直す
    this._applyVisibility();
  }
  /** 軌跡の濃さ（0〜1）。昼の空では、星と同じように、空の明るさに沈める */
  setFade(f) {
    if (f === this._fade) return;
    this._fade = f;
    for (const t of this.items) { t.baseOpacity ??= t.line.material.opacity; t.line.material.opacity = t.baseOpacity * f; }
  }
  setGalaxy(on) {
    this.galaxy = on;
    // 銀河の中を進む速さは地球の公転の 8 倍あまりで、地球が 1 周する間に約 2,500 ユニット進む。
    // 波の形が何周ぶんか残るよう、点を打つ間隔を広げる（頂点 1,500 個で 約 12,000 ユニット）
    for (const t of this.items) { t.baseSeg ??= t.seg; t.seg = on ? 8 : t.baseSeg; }
    this.clear();
    this._applyVisibility();
  }

  /** 軌跡を全部消す（時刻を飛ばした時・座標系が変わる時） */
  clear() {
    this.needFill = true;        // 次のフレームで、過去へ遡った道筋で埋め直す（fill）
    for (const t of this.items) { t.last = null; t.line.geometry.setDrawRange(0, 0); }
    this.galaxyDisp.set(0, 0, 0);
    this.ref.set(0, 0, 0);
    this.group.position.set(0, 0, 0);
  }

  /** 銀河公転の変位を dtYears 年ぶん進める */
  advanceGalaxy(dtYears) {
    if (!this.galaxy) return;
    this.galaxyDisp.addScaledVector(GALAXY_DIR, GALAXY_SPEED * dtYears);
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

  /**
   * 軌跡を、いまの位置から過去へ遡った道筋で埋める（時刻を飛ばした後、時間を巻き戻している間）。
   *
   * 軌跡は、ふだんは時間が進むのに合わせて点を足していく。時刻を飛ばすと、何も無い所から伸び始める。時間を巻き戻すと、
   * 天体の「これから進む側」に線が残る（銀河公転の表示では、らせんが進行方向の前へ伸びて見える）。そこで、こういう時は、
   * いまの位置と速度から、太陽のまわりのケプラー運動（月は、地球のまわりも）で過去へ遡り、その道筋を軌跡にする。
   * ほかの惑星の引力は入らないので、多体の計算とはわずかに違う（地球‐月の重心を 1 年遡って 約 1,600 km、木星を 4 年
   * 遡って 約 0.001 AU。tests/kepler.test.mjs。絵では見分けられない）。
   * 時間が進み始めれば、先端には、いつもどおり多体の計算の位置が足されていく。
   */
  fill(sys) {
    this.needFill = false;
    if (!this.visible) return;
    const nb = BODIES.length, gs = this.galaxy ? GALAXY_SPEED : 0;
    const gmSun = sys.gm[0] * sys.gMul * sys.sunMul;
    const r0 = _r0, v0 = _v0, re = _re, ve = _ve, st = _st, se = _se;
    // 相対の位置・速度（中心 c のまわりの i。arr が彗星なら粒子の配列）
    const rel = (p, v, i, c, r, vv) => {
      for (let k = 0; k < 3; k++) { r[k] = p[i * 3 + k] - sys.p[c * 3 + k]; vv[k] = v[i * 3 + k] - sys.v[c * 3 + k]; }
    };
    const sunX = sys.p[0] * M2U, sunY = sys.p[2] * M2U, sunZ = -sys.p[1] * M2U;
    // 1 本を埋める。主の軌道 = r0・v0（太陽のまわり、GM は mu）。w2 が 0 でなければ、もう 1 つの軌道
    // （re・ve。地球から見た月、GM は mu2）を w2 倍して足す（地球と月は、地球‐月の重心を太陽のまわりで遡り、
    // そこから、互いのまわりの回り込みを足す。地球だけを太陽のまわりの軌道と見ると、月との回り込みの速さ 約 12 m/s が
    // 軌道の速さに混じって、3 か月で 14 万 km ずれる）
    const one = (t, mu, w2 = 0, mu2 = 0) => {
      const viaEarth = w2 !== 0;
      const arr = t.line.geometry.attributes.position.array;
      const ox = sunX + this.galaxyDisp.x * (this.galaxy ? 1 : 0) - this.ref.x;
      const oy = sunY + this.galaxyDisp.y * (this.galaxy ? 1 : 0) - this.ref.y;
      const oz = sunZ + this.galaxyDisp.z * (this.galaxy ? 1 : 0) - this.ref.z;
      let tau = 0, chi = NaN, chiE = NaN;
      st[0] = r0[0]; st[1] = r0[1]; st[2] = r0[2]; st[3] = v0[0]; st[4] = v0[1]; st[5] = v0[2];
      if (viaEarth) { se[0] = re[0]; se[1] = re[1]; se[2] = re[2]; se[3] = ve[0]; se[4] = ve[1]; se[5] = ve[2]; }
      for (let k = TRAIL_MAX - 1; k >= 0; k--) {
        // 太陽から見た位置・速度 [m, m/s]（月は、地球の位置・速度を足す）
        let px = st[0], py = st[1], pz = st[2], vx = st[3], vy = st[4], vz = st[5];
        if (viaEarth) { px += w2 * se[0]; py += w2 * se[1]; pz += w2 * se[2]; vx += w2 * se[3]; vy += w2 * se[4]; vz += w2 * se[5]; }
        const gy = gs * tau / YEAR;
        arr[k * 3] = ox + px * M2U + GALAXY_DIR.x * gy;
        arr[k * 3 + 1] = oy + pz * M2U + GALAXY_DIR.y * gy;
        arr[k * 3 + 2] = oz - py * M2U + GALAXY_DIR.z * gy;
        if (k === 0) break;
        // 次の点は、道のりで t.seg だけ手前（その場の速さから、遡る時間を決める）。速さは描画ユニット/年
        const wx = vx * M2U * YEAR + GALAXY_DIR.x * gs, wy = vz * M2U * YEAR + GALAXY_DIR.y * gs, wz = -vy * M2U * YEAR + GALAXY_DIR.z * gs;
        tau -= t.seg / Math.max(Math.hypot(wx, wy, wz), 1e-9) * YEAR;
        chi = keplerState(r0, v0, mu, tau, st, chi);
        if (viaEarth) chiE = keplerState(re, ve, mu2, tau, se, chiE);
      }
      t.last ??= new THREE.Vector3();
      const e = (TRAIL_MAX - 1) * 3;
      t.last.set(arr[e] + this.ref.x, arr[e + 1] + this.ref.y, arr[e + 2] + this.ref.z);
      t.line.geometry.setDrawRange(0, TRAIL_MAX);
      t.line.geometry.attributes.position.needsUpdate = true;
    };
    for (let i = this.galaxy ? 0 : 1; i < nb; i++) {
      const t = this.items[i];
      if (!t.line.visible) continue;
      if (i === 0) {
        // 太陽: 太陽系の重心のまわりの小さな揺れは無視して、銀河の中をまっすぐ進んできた線にする
        r0.fill(0); v0.fill(0);
        one(t, 0);
      } else if (i === EARTH || i === MOON) {
        // 主の軌道 = 地球‐月の重心（太陽から見て）。もう 1 つ = 地球から見た月
        const gmE = sys.gm[EARTH] * sys.gMul, gmM = sys.gm[MOON] * sys.gMul, f = gmM / (gmE + gmM);
        rel(sys.p, sys.v, EARTH, 0, r0, v0);
        rel(sys.p, sys.v, MOON, EARTH, re, ve);
        for (let k = 0; k < 3; k++) { r0[k] += f * re[k]; v0[k] += f * ve[k]; }
        one(t, gmSun + gmE + gmM, i === EARTH ? -f : 1 - f, gmE + gmM);
      } else {
        rel(sys.p, sys.v, i, 0, r0, v0);
        one(t, gmSun + sys.gm[i] * sys.gMul);
      }
    }
    if (this.cometsVisible) {
      for (let q = 0; q < sys.np; q++) {
        const t = this.items[nb + q];
        rel(sys.pp, sys.pv, q, 0, r0, v0);
        // 太陽から遠い彗星（60 AU より外）は描かない（plot と同じ決まり）
        if (r0[0] * r0[0] + r0[1] * r0[1] + r0[2] * r0[2] > (60 * AU) ** 2) { t.last = null; t.line.geometry.setDrawRange(0, 0); continue; }
        one(t, gmSun);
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
