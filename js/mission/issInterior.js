// ISS の船内: キューポラ（地球を見下ろす観測用の出窓）の中。
//
// キューポラは、トランクウィリティ（第 3 結合部）の地球の側に付いた、六角錐台の出窓。まわりに台形の窓が 6 枚、
// 真下（地球の向き）に丸い窓が 1 枚ある。ここでは、その内側の枠と壁だけを作る（窓の外は、外観のモデル
// js/mission/issModel.js と、宇宙のシーンの地球がそのまま見える）。形は外観のモデルのキューポラと同じ寸法で、
// 窓の位置も合わせてある。乗組員・ノートパソコンなどの持ち込み品は描いていない。資料と推定の線引きは docs/iss.md。
//
// 座標: 原点 = 目（キューポラの中央）。−Z = 地球の向き（真下の丸い窓の向き）、+Y = 進行方向、+X = 右舷。
// 外観のモデルの座標（+X 進行方向、+Y 天頂、+Z 右舷）とは、X → Z、Y → X、Z → Y の対応。

import * as THREE from '../../vendor/three/three.module.min.js';
import { Builder, TRS, strut } from './kit.js';

// 外観のモデルのキューポラと同じ寸法 [m]（目から測った高さ。上 = 天頂の側）
const Z_TOP = 0.5;                // トランクウィリティの外壁
const Z_MID = -0.05;              // 円筒の部分と、六角錐台の境目
const Z_BOT = -0.8;               // 真下の丸い窓の面
const R_MID = 1.42, R_BOT = 0.78; // 六角錐台の、角までの半径（境目・窓の面）
const WALL = 0.05;                // 壁の厚み（内側の面は、このぶん内へ寄せる）

/**
 * キューポラの中を作る。
 * @returns {{ group: THREE.Group, update(dt: number, time: number): void }}
 *   group は、目を原点にして置く（−Z を地球の向き、+Y を進行方向に合わせる）。外観のモデルは、
 *   createIss().cupola.eye が同じ点に来るように置く。
 */
export function createCupola({ open = false } = {}) {
  const group = new THREE.Group();
  const std = o => new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0, side: THREE.DoubleSide, ...o });
  const wall = new Builder(), trim = new Builder(), dark = new Builder(), rail = new Builder();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const quad = (b, p0, p1, p2, p3) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...p0, ...p1, ...p2, ...p3], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    b.add(g);
  };
  // 六角錐台の面の上の点（角度 a・高さ z）。外観のモデルと同じ式で、壁の厚みぶんだけ内側
  const face = (a, am, z, inward = WALL) => {
    const R = R_BOT + (R_MID - R_BOT) * (z - Z_BOT) / (Z_MID - Z_BOT);
    const r = R * Math.cos(Math.PI / 6) / Math.cos(a - am) - inward;
    return [r * Math.cos(a), r * Math.sin(a), z];
  };
  for (let k = 0; k < 6; k++) {
    const a0 = k * Math.PI / 3, a1 = a0 + Math.PI / 3, am = (a0 + a1) / 2, inset = 0.2;
    // 面の四隅（上 = 境目、下 = 窓の面）と、窓の四隅（外観のモデルのガラスと同じ位置）
    const O = [face(a0, am, Z_MID), face(a1, am, Z_MID), face(a1, am, Z_BOT), face(a0, am, Z_BOT)];
    const I = [face(a0 + inset * 0.7, am, Z_MID - 0.1), face(a1 - inset * 0.7, am, Z_MID - 0.1), face(a1 - inset, am, Z_BOT + 0.1), face(a0 + inset, am, Z_BOT + 0.1)];
    quad(wall, O[0], O[1], I[1], I[0]); quad(wall, O[1], O[2], I[2], I[1]);
    quad(wall, O[2], O[3], I[3], I[2]); quad(wall, O[3], O[0], I[0], I[3]);
    // 窓の縁（暗い色の押さえ枠）: 窓の四隅を、壁の外側の面までつなぐ
    const X = [face(a0 + inset * 0.7, am, Z_MID - 0.1, -0.02), face(a1 - inset * 0.7, am, Z_MID - 0.1, -0.02), face(a1 - inset, am, Z_BOT + 0.1, -0.02), face(a0 + inset, am, Z_BOT + 0.1, -0.02)];
    for (let i = 0; i < 4; i++) quad(dark, I[i], I[(i + 1) % 4], X[(i + 1) % 4], X[i]);
    // 窓の下の手すり（角ごとの柱に渡した棒）
    const h0 = face(a0 + 0.12, am, Z_BOT + 0.03, 0.12), h1 = face(a1 - 0.12, am, Z_BOT + 0.03, 0.12);
    rail.add(...strut(V(...h0), V(...h1), 0.014, 6));
    // 窓のよろい戸を開け閉めするつまみ（窓ごとに 1 つ、上の縁の内側）
    trim.add(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 12), TRS(...face(am, am, Z_MID - 0.045, 0.09), Math.PI / 2, 0, am));
  }
  // 真下の丸い窓のまわり（六角形の底から、丸い窓の縁まで）
  {
    const ring = new THREE.RingGeometry(0.42, R_BOT - WALL, 48, 1);
    wall.add(ring, TRS(0, 0, Z_BOT + 0.01));
    trim.add(new THREE.TorusGeometry(0.43, 0.022, 8, 40), TRS(0, 0, Z_BOT + 0.02));
    dark.add(new THREE.CylinderGeometry(0.42, 0.42, 0.06, 40, 1, true), TRS(0, 0, Z_BOT - 0.02, Math.PI / 2, 0, 0));
  }
  // 円筒の部分（境目から、トランクウィリティの外壁まで）と、背中の側（船内へ続く開口のまわり）
  wall.add(new THREE.CylinderGeometry(R_MID - WALL, R_MID * Math.cos(Math.PI / 6), Z_TOP - Z_MID, 36, 1, true), TRS(0, 0, (Z_TOP + Z_MID) / 2, Math.PI / 2, 0, 0));
  wall.add(new THREE.RingGeometry(0.62, R_MID - WALL, 36, 1), TRS(0, 0, Z_TOP));
  // 背中の側: open なら、トランクウィリティへ続く口を開けたままにする（その先は js/mission/issModules.js が作る）。
  // そうでなければ、暗い筒でふさぐ
  if (!open) {
    dark.add(new THREE.CylinderGeometry(0.62, 0.62, 0.5, 32, 1, true), TRS(0, 0, Z_TOP + 0.25, Math.PI / 2, 0, 0));
    dark.add(new THREE.CircleGeometry(0.62, 32), TRS(0, 0, Z_TOP + 0.5));
  }
  // 円筒の部分の手すり（輪）と、機器の箱
  rail.add(new THREE.TorusGeometry(R_MID - WALL - 0.06, 0.016, 6, 48), TRS(0, 0, Z_MID + 0.14));
  for (const a of [0.5, 2.6, 4.2]) {
    trim.add(new THREE.BoxGeometry(0.34, 0.07, 0.24), TRS((R_MID - 0.12) * Math.cos(a), (R_MID - 0.12) * Math.sin(a), Z_MID + 0.34, 0, 0, a + Math.PI / 2));
  }

  group.add(
    wall.mesh(std({ color: 0xc9ccd1 })),
    trim.mesh(std({ color: 0x8d9198, roughness: 0.5, metalness: 0.3 })),
    dark.mesh(std({ color: 0x1b1d21, roughness: 0.6 })),
    rail.mesh(std({ color: 0x3a5788, roughness: 0.55 })),         // 手すりは青
  );
  group.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  // 地球からの照り返し（窓から入る青白い光）と、船内の弱い灯り
  const earthGlow = new THREE.PointLight(0xa8c4ff, 0.5, 4, 2);
  earthGlow.position.set(0, 0, Z_BOT + 0.15);
  const cabin = new THREE.PointLight(0xfff1dc, 0.12, 3, 2);
  cabin.position.set(0, 0, Z_TOP - 0.1);
  group.add(earthGlow, cabin);

  return {
    group,
    /** 毎フレーム呼ぶ（いまは動くものが無い） */
    update() {},
    /** 地球からの照り返しの強さ（0〜1。夜の側では 0 に近づける） */
    setEarthLight(x) { earthGlow.intensity = 0.5 * Math.max(0, Math.min(1, x)); },
  };
}
