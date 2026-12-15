// 再突入の時に機体を包む、光る空気の層（プラズマ）。近景のシーン（メートル単位）に置く。
//
// 事実として使うのは、「大気に入る高度 約 40 万フィート（122 km）のあたりから、機体のまわりにプラズマができ、
// 約 6 分、通信が途切れる」という NASA の説明だけ（docs/mission.md の「再突入の光」）。形・色・明るさは見た目の見立て:
//   - 形: 耐熱シールドの前の面がいちばん明るく、そこから、大気に対する速度と反対の向きへ、すぼまりながら尾を引く。
//     光の板（いつもカメラを向く、中心が明るい円）を軸に沿って並べて描く。面（円錐など）で描くと、外形が円錐の母線の
//     まっすぐな縁になり、どう明暗を付けても硬く見えたため（Claude の判断、2026-12-15）。機内からは、壁にさえぎられて、
//     窓の外の板だけが見える。
//   - 明るさ: 空気の濃さの平方根 × 速さの 6 乗（濃い所ほど、速いほど明るい。光る量は速さに強く効くので、速さが落ちると
//     急に消える）を、月から戻る再突入のいちばん明るいあたり（高度 70 km・秒速 10.6 km）を 1 として使う。
//   - 色: 前の面（いちばん熱い所）は白に近い黄、尾は橙から赤みへ。HDR の値で、エンジンのブルームで光る。
//   - 前の面の光で、機体（耐熱シールドと側面）を照らす（外から見る時だけ。機内では光が壁をすり抜けるので使わない）。

import * as THREE from '../../vendor/three/three.module.min.js';
import { createGlowTexture } from './plumes.js';
import { airDensity, R_EARTH } from './artemis2.js';

/** 明るさの基準（高度 70 km・秒速 10.6 km で 1） */
const REF = Math.sqrt(airDensity(70e3)) * Math.pow(10600, 6);

/**
 * 光る空気の層の明るさ（0〜。いちばん明るいあたりで 1 前後）。
 * @param {number} altitude 高度 [m] @param {number} speed 大気に対する速さ [m/s]
 */
export function plasmaLevel(altitude, speed) {
  if (!(altitude < 130e3) || !(speed > 1500)) return 0;
  return Math.sqrt(airDensity(Math.max(0, altitude))) * Math.pow(speed, 6) / REF;
}

/**
 * 再突入で受けた熱の、時刻 t までの割合（0〜1。大気に入る時 0、減速用パラシュートを開く時 1）。外装が焼けていく進み方に使う。
 * よどみ点の対流加熱の近似 q ∝ √ρ v³（Sutton–Graves の式の形。係数とノーズ半径は割合では消える）を 1 秒刻みで積む。
 * 速さは慣性の速さ（地球の自転のぶん、最大 約 0.4 km/s を無視。割合の形はほとんど変わらない）。ミッションごとに 1 回だけ作る
 * @returns {(t:number) => number}
 */
export function entryHeat(mission) {
  const t0 = mission.log.entry?.t, t1 = mission.log.splash?.drogueT;
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || !(t1 > t0)) return () => 0;
  // 最後の 1 歩は端数の長さ（減速用パラシュートの時刻ちょうどで 1 になるように）
  const span = t1 - t0, n = Math.ceil(span), cum = new Float64Array(n + 1), y = new Float64Array(6);
  const stepOf = i => Math.min(1, span - (i - 1));
  for (let i = 1; i <= n; i++) {
    const dt = stepOf(i);
    mission.stateAt(t0 + i - 1 + dt / 2, y);
    const h = Math.hypot(y[0], y[1], y[2]) - R_EARTH, v = Math.hypot(y[3], y[4], y[5]);
    cum[i] = cum[i - 1] + Math.sqrt(airDensity(Math.max(0, h))) * v * v * v * dt;
  }
  const total = cum[n] || 1;
  return t => {
    if (!(t > t0)) return 0;
    if (t >= t1) return 1;
    const x = t - t0, i = Math.min(n - 1, Math.floor(x));
    return (cum[i] + (cum[i + 1] - cum[i]) * (x - i) / stepOf(i + 1)) / total;
  };
}

// 光の板の並び（軸に沿った位置 y [m]。正 = 上流 = 進む向き。原点 = 耐熱シールドの中心の頂点）。
// 前の面の 2 枚（白に近い芯と、肩まで包む橙のにじみ）と、尾の板（先へ行くほど小さく暗く、赤みへ）
const HOT = [1.0, 0.86, 0.62], MID = [1.0, 0.50, 0.18], TAIL = [0.95, 0.30, 0.18];
const TAIL_N = 18, TAIL_LEN = 40;
function layout() {
  const list = [
    { y: 0.5, size: 6.5, gain: 1.6, col: HOT, flick: 0.04 },
    { y: -0.6, size: 11, gain: 0.55, col: MID, flick: 0.08 },
  ];
  for (let i = 0; i < TAIL_N; i++) {
    const f = (i + 1) / TAIL_N;
    const c = MID.map((m, k) => m + (TAIL[k] - m) * Math.min(1, f * 1.4));
    list.push({ y: -2.5 - TAIL_LEN * Math.pow(f, 1.3), size: 8.5 * Math.pow(1 - f, 0.9) + 1.2, gain: 0.42 * Math.exp(-3.2 * f), col: c, flick: 0.3 });
  }
  return list;
}

export class Plasma {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'plasma';
    this.group.userData.level = 0;
    this.sprites = layout().map((d, i) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: createGlowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
      }));
      s.position.set(0, d.y, 0);
      s.renderOrder = 5;
      s.userData = { ...d, seed: i * 1.731 };
      this.group.add(s);
      return s;
    });
    this.light = new THREE.PointLight(0xff9a50, 0, 40, 2);
    this.light.position.set(0, 1.6, 0);
    this.group.add(this.light);
    this.group.visible = false;
  }

  /**
   * @param {number} level plasmaLevel の値（0 なら描かない）
   * @param {THREE.Vector3} origin 耐熱シールドの中心の頂点（近景のシーンの座標 [m]）
   * @param {THREE.Vector3} upstream 大気に対する速度の向き（単位ベクトル。同じ座標）
   * @param {number} time 揺らぎ用の時刻 [s]
   * @param {boolean} inside 機内から見ているか（機体を照らす光を消す）
   */
  set(level, origin, upstream, time, inside) {
    const on = level > 0.003;
    this.group.visible = on;
    this.group.userData.level = level;
    if (!on) return;
    // 見た目の明るさは、強さの 0.8 乗（大気に入った直後の 0.02 ほどでは、まだほとんど見えない。いちばん明るいあたりで 1）
    const k = Math.min(1.6, Math.pow(level, 0.8));
    this.group.position.copy(origin);
    this.group.quaternion.setFromUnitVectors(_Y, upstream);
    for (const s of this.sprites) {
      const d = s.userData;
      // 機内から: 目（原点）のそばの板は出さない。機内の向きは実際の姿勢と一致しない（窓を見たい物へ向ける割り切り）ので、
      // そばの板は壁より手前に来て、機内を塗りつぶす。壁より遠い板だけが、窓から見える
      s.visible = !inside || _p.copy(upstream).multiplyScalar(d.y).add(origin).length() > INSIDE_CLEAR;
      if (!s.visible) continue;
      // ゆらぎ: 尾の板ほど大きく、速く明滅する（流れていく塊のように）
      const w = 1 + d.flick * (Math.sin(time * 23 + d.seed * 5.1) + 0.6 * Math.sin(time * 41 + d.seed * 9.7));
      const g = d.gain * k * w;
      s.material.color.setRGB(d.col[0] * g, d.col[1] * g, d.col[2] * g);
      const sz = d.size * (0.85 + 0.15 * Math.min(1, k)) * (1 + 0.05 * d.flick * Math.sin(time * 17 + d.seed));
      s.scale.set(sz, sz, 1);
    }
    this.light.intensity = inside ? 0 : 700 * k;
  }
}
const _Y = new THREE.Vector3(0, 1, 0), _p = new THREE.Vector3();
/** 機内から見る時に出さない、目のまわりの範囲 [m]（機内の壁までの隔たりより大きく） */
const INSIDE_CLEAR = 3.5;
