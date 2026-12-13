// 描画エンジン（js/render/engine.js）だけを動かす確認用のページ。
// 宇宙のシーンに「光る球」と「照らされた球」、近景のシーン（メートル単位）に箱を置いて、HDR・ブルーム・2 パスの重ね描きを見る。
//   bash scripts/e2e.sh --page tools/dev/smoke.html --shot smoke=
import { Engine, THREE } from '../../js/render/engine.js';

const engine = new Engine(document.body);
const { scene, localScene, camera, localCamera } = engine;

const sun = new THREE.Mesh(new THREE.SphereGeometry(12, 48, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 6, 3) }));
scene.add(sun);
const planet = new THREE.Mesh(new THREE.SphereGeometry(6, 48, 32), new THREE.MeshStandardMaterial({ color: 0x3366cc, roughness: 0.8 }));
planet.position.set(60, 0, 0);
scene.add(planet);
scene.add(new THREE.PointLight(0xffffff, 3, 0, 0));
scene.add(new THREE.AmbientLight(0x223344, 1));

// 近景: カメラの 30 m 先に 5 m の箱（宇宙のシーンの上に重なって見えるはず）
const box = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 5), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }));
localScene.add(box);
const light = new THREE.DirectionalLight(0xffffff, 3);
light.position.set(1, 1, 1);
localScene.add(light, new THREE.AmbientLight(0xffffff, 0.2));
engine.localActive = true;

function frame() {
  requestAnimationFrame(frame);
  engine.resize();
  engine.controls.update();
  // 近景のカメラ: 箱から見て、宇宙のカメラの視線の反対側 30 m、少し右にずらす
  const dir = new THREE.Vector3(0, 0, 1).applyQuaternion(camera.quaternion);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  localCamera.position.copy(dir.multiplyScalar(30)).addScaledVector(right, -12);
  box.rotation.y += 0.01;
  engine.render();
  document.documentElement.dataset.ready = '1';
}
frame();
window.__app = { state: () => ({ hdr: engine.hdr }) };
