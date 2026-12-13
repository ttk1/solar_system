// 近景のシーン（機体・発射台・機内）の光一式。影を落とすのは太陽だけ。
//
// 明るさの目安（線形 HDR）: 太陽の光（強さ 3）が白い面に正面から当たると、明るさはほぼ 1。
// 地球照（地球に照らされた淡い青い光）は低軌道の昼の側で太陽の 1〜2 割、空の光（大気の中）は地上の昼で 2 割ほど。
// 宇宙では、影の中はほぼ真っ黒になる（わずかな環境光だけ残して、形が分かる程度にする）。

import * as THREE from '../../vendor/three/three.module.min.js';

const SUN_WHITE = new THREE.Color(1.0, 0.96, 0.9);
const SUN_LOW = new THREE.Color(1.0, 0.62, 0.34);      // 朝夕（sunLight が小さい時）の色

/**
 * 近景の光一式を作る。
 * @returns {{
 *   group: THREE.Group,
 *   sun: THREE.DirectionalLight,
 *   update(o: {sunDir: THREE.Vector3, sunLight?: number, earthDir?: THREE.Vector3|null, earthLight?: number,
 *              ambient?: number, center?: THREE.Vector3, radius?: number}): void,
 *   setShadows(on: boolean): void,
 * }}
 */
export function createLocalLighting() {
  const group = new THREE.Group();

  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 2.2;          // 影の縁のぼかし（PCF）
  sun.shadow.blurSamples = 12;
  group.add(sun, sun.target);

  // 地球照: 地球の方向から来る、影を落とさない淡い光
  const earth = new THREE.DirectionalLight(0x9cc2ff, 0);
  group.add(earth, earth.target);

  // 空の光（大気の中だけ）: 上から空色、下から地面の照り返し
  const sky = new THREE.HemisphereLight(0xbcd3ff, 0x4a4235, 0);
  group.add(sky);

  // 最低限の環境光（宇宙でも、影の中の形がかすかに分かるように）
  const fill = new THREE.AmbientLight(0xdfe6ff, 0.035);
  group.add(fill);

  let shadows = true, lastRadius = -1;
  const _c = new THREE.Vector3();

  function update({ sunDir, sunLight = 1, earthDir = null, earthLight = 0, ambient = 0, center = null, radius = 70 }) {
    const c = center ? _c.copy(center) : _c.set(0, 0, 0);
    // 太陽: 影を作る範囲（center を中心に半径 radius）を、光の向きから見た正射影の箱で覆う
    sun.intensity = 3 * Math.max(0, sunLight);
    sun.color.copy(SUN_LOW).lerp(SUN_WHITE, Math.min(1, Math.max(0, sunLight) / 0.6));
    sun.target.position.copy(c);
    sun.position.copy(c).addScaledVector(sunDir, radius * 4);
    sun.castShadow = shadows && sunLight > 0.01;
    if (radius !== lastRadius) {
      lastRadius = radius;
      const cam = sun.shadow.camera;
      cam.left = -radius; cam.right = radius; cam.top = radius; cam.bottom = -radius;
      cam.near = radius * 0.2; cam.far = radius * 8;
      cam.updateProjectionMatrix();
      // 影のしま模様（自己遮蔽の誤判定）を防ぐずらし量は、影の 1 画素の大きさに比例させる
      const texel = 2 * radius / sun.shadow.mapSize.x;
      sun.shadow.normalBias = texel * 2.0;
      sun.shadow.bias = -0.00012;
    }
    if (earthDir && earthLight > 0.002) {
      earth.intensity = 0.55 * earthLight;
      earth.target.position.copy(c);
      earth.position.copy(c).addScaledVector(earthDir, radius * 4);
    } else {
      earth.intensity = 0;
    }
    sky.intensity = 0.6 * Math.max(0, ambient);
    fill.intensity = 0.035 + 0.05 * Math.max(0, ambient);
  }

  return {
    group, sun, update,
    /** 影を切る（描画の軽い設定用） */
    setShadows(on) { shadows = !!on; sun.castShadow = shadows; },
  };
}
