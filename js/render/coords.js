// 物理の座標（黄道 J2000、メートル、z が黄道の北）と、描画の座標（Three.js。y が上）の対応。
//
//   描画 (x, y, z) = 物理 (x, z, −y) × SCALE / AU
//
// 軸を入れ替えるだけの回転（鏡像ではない）なので、向き・回転の向きはそのまま保たれる。

import * as THREE from '../../vendor/three/three.module.min.js';
import { AU } from '../sim/constants.js';

/** 1 AU あたりの描画ユニット数。水星の近日点（0.31 AU）が、誇張した太陽の半径（12）に入り込まない広さ */
export const SCALE = 48;
/** メートル → 描画ユニット */
export const M2U = SCALE / AU;
/** 描画ユニット → メートル */
export const U2M = AU / SCALE;

/** 物理の位置 [m]（配列 arr の i 番目の天体）→ 描画の位置。out を返す */
export function toScene(arr, i, out) {
  const k = i * 3;
  return out.set(arr[k] * M2U, arr[k + 2] * M2U, -arr[k + 1] * M2U);
}
/** 物理のベクトル（長さ 3 の配列。向きや相対位置）→ 描画のベクトル。scale を掛ける（向きだけなら 1） */
export function vecToScene(v, out, scale = 1) {
  return out.set(v[0] * scale, v[2] * scale, -v[1] * scale);
}
/** 描画のベクトル → 物理のベクトル（長さ 3 の配列） */
export function sceneToVec(v, out, scale = 1) {
  out[0] = v.x * scale; out[1] = -v.z * scale; out[2] = v.y * scale;
  return out;
}

const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _m4 = new THREE.Matrix4();
/**
 * 天体の姿勢の行列（js/sim/orientation.js の「天体に固定した座標系 → 黄道 J2000」、行優先の長さ 9）を、
 * 球のメッシュの回転（クォータニオン）に直す。
 *
 * Three.js の SphereGeometry に正距円筒図法の画像を貼ると、メッシュのローカル座標は
 *   +x = 経度 0° の赤道、+y = 北極、−z = 東経 90° の赤道
 * になる（画像の中央が経度 0°）。天体に固定した座標系（x = 経度 0°、y = 東経 90°、z = 北極）との対応は
 *   ローカル x → 固定 x、ローカル y → 固定 z、ローカル z → 固定 −y
 */
export function orientationToQuaternion(m, out) {
  _x.set(m[0], m[6], -m[3]);       // 固定 x 軸（行列の第 1 列）を描画の座標へ
  _y.set(m[2], m[8], -m[5]);       // 固定 z 軸（第 3 列）
  _z.set(-m[1], -m[7], m[4]);      // 固定 −y 軸（第 2 列の符号を反転）
  return out.setFromRotationMatrix(_m4.makeBasis(_x, _y, _z));
}

/** 赤道座標（J2000）の向き（赤経 ra・赤緯 dec [rad]）→ 描画の座標の単位ベクトル × radius */
const COS_E = Math.cos(84381.448 * Math.PI / 648000), SIN_E = Math.sin(84381.448 * Math.PI / 648000);
export function equatorialToScene(ra, dec, radius, out, offset = 0) {
  const cd = Math.cos(dec), xe = cd * Math.cos(ra), ye = cd * Math.sin(ra), ze = Math.sin(dec);
  const yc = ye * COS_E + ze * SIN_E, zc = -ye * SIN_E + ze * COS_E;   // 赤道 → 黄道
  out[offset] = xe * radius; out[offset + 1] = zc * radius; out[offset + 2] = -yc * radius;
  return out;
}
/** 赤道座標（J2000）の接線方向のベクトル（成分で与える）→ 描画の座標 */
export function equatorialVecToScene(xe, ye, ze, radius, out, offset = 0) {
  const yc = ye * COS_E + ze * SIN_E, zc = -ye * SIN_E + ze * COS_E;
  out[offset] = xe * radius; out[offset + 1] = zc * radius; out[offset + 2] = -yc * radius;
  return out;
}

/** 天球の半径 [描画ユニット]（惑星より十分遠く、カメラの far の内側） */
export const SKY_RADIUS = 9000;
