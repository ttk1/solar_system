// ISS のモデル（js/mission/issModel.js・issInterior.js）と軌道（js/mission/iss.js）の確認用のページ。場面は ?view= で選ぶ（下の VIEWS）。
//   bash scripts/e2e.sh --page tools/dev/iss.html --shot 'iss-front=?view=front' --wait 2500
// ほかのクエリ: cam=x,y,z / target=x,y,z / fov=度（カメラの上書き。座標はモデルの座標 = +X 進行方向、+Y 天頂、+Z 右舷）、
//               sun=x,y,z（太陽の向き）、shadows=0（影を切る）、yaw=度 / pitch=度（キューポラの中で首を振る）、
//               jd=ユリウス日（軌道の値を出す時刻。省くと 2460000.5）
import { Engine, THREE } from '../../js/render/engine.js';
import { createLocalLighting } from '../../js/mission/models.js';
import { createIss } from '../../js/mission/issModel.js';
import { createCupola } from '../../js/mission/issInterior.js';
import { issInfo, jdToSim, ISS_RANGE } from '../../js/mission/iss.js';

const qp = new URLSearchParams(location.search);
const vec = (s, d) => (s ? s.split(',').map(Number) : d);

const VIEWS = {
  // 前から（進行方向の側から、後ろを見る。写真 iss066e081130 と同じ向き）
  front: { cam: [95, 6, 0], target: [0, -2, 0], fov: 48, sun: [0.75, 0.6, 0.25] },
  // 天頂の側から見下ろす（写真 iss066e079887 と同じ向き）
  zenith: { cam: [-8, 120, 0.1], target: [-8, 0, 0], fov: 48, up: [1, 0, 0], sun: [0.2, 0.9, 0.35], earth: false },
  // 地球の側の斜め後ろから（写真 iss066e080432 に近い向き）
  nadir: { cam: [-40, -62, -46], target: [-6, -4, -4], fov: 42, sun: [-0.3, -0.5, -0.8], earth: false },
  // 斜め前の上から、全体
  wide: { cam: [70, 45, 80], target: [-4, -3, 0], fov: 46, sun: [0.5, 0.7, 0.5] },
  // 与圧モジュールのまわり（寄り）
  modules: { cam: [30, -18, -34], target: [-2, -6, -4], fov: 40, sun: [0.6, 0.2, -0.75], earth: false },
  // ロシア側
  russian: { cam: [-52, -6, 26], target: [-27, -9, 0], fov: 40, sun: [-0.5, 0.5, 0.7] },
  // 太陽電池パドルと放熱板（寄り）
  truss: { cam: [26, 22, 52], target: [0, 2, 28], fov: 42, sun: [0.6, 0.6, 0.5] },
  // キューポラの中から、地球を見下ろす
  cupola: { cupola: true, fov: 78, sun: [0.5, 0.3, 0.8] },
  'cupola-side': { cupola: true, fov: 78, pitch: 38, sun: [0.5, 0.3, 0.8] },
};
const view = VIEWS[qp.get('view')] ?? VIEWS.wide;

const engine = new Engine(document.body);
engine.controls.enabled = false;
const { scene, localScene, camera, localCamera, renderer } = engine;
renderer.info.autoReset = false;

// ---- 遠景（宇宙のシーン）: 地球の代わりの青い球（下 = −Y が地球の側）と、まばらな星 ----
const sunDir = new THREE.Vector3(...vec(qp.get('sun'), view.sun ?? [0.5, 0.7, 0.5])).normalize();
if (view.earth !== false) {
  const earth = new THREE.Mesh(new THREE.SphereGeometry(6371, 96, 64), new THREE.MeshStandardMaterial({ color: 0x2a5fb8, roughness: 0.7 }));
  earth.position.set(0, -6371 - 420, 0);          // 高度 420 km（宇宙のシーンは km の単位で置いてある）
  scene.add(earth);
}
{
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.copy(sunDir);
  scene.add(sun);
  const sp = [];
  for (let k = 0; k < 700; k++) { const v = new THREE.Vector3().randomDirection().multiplyScalar(30000); sp.push(v.x, v.y, v.z); }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false })));
}

// ---- 近景の光と、モデル ----
const lighting = createLocalLighting({ earthHemisphere: true });
localScene.add(lighting.group);
if (qp.get('shadows') === '0') lighting.setShadows(false);
const iss = createIss();
iss.setSunDirection(sunDir);
localScene.add(iss.group);
let cupola = null;
if (view.cupola) {
  // 機内は、目を原点にして置く（−Z = 地球の向き、+Y = 進行方向）。外観のモデルは、目の位置が原点に来るようにずらす
  cupola = createCupola();
  localScene.add(cupola.group);
  // 機内の座標 → モデルの座標: X（右舷）→ Z、Y（進行方向）→ X、Z（天頂）→ Y
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)));
  cupola.group.quaternion.copy(q);
  iss.group.position.copy(iss.cupola.eye).negate();
  cupola.setEarthLight(0.6, { earthLight: 0.6 * (6371 / 6791) ** 2, sunDir: new THREE.Vector3(sunDir.z, sunDir.x, sunDir.y) });
}
engine.localActive = true;

// ---- カメラ ----
camera.fov = Number(qp.get('fov') ?? view.fov ?? 50);
camera.updateProjectionMatrix();
const helper = new THREE.PerspectiveCamera();
if (view.cupola) {
  // 地球（−Y）を見下ろし、画面の上を進行方向（+X）に。首を振る: pitch は上（進行方向の側）へ、yaw は左へ
  helper.position.set(0, 0, 0);
  helper.up.set(1, 0, 0);
  helper.lookAt(0, -1, 0);
  const yaw = Number(qp.get('yaw') ?? view.yaw ?? 0) * Math.PI / 180, pitch = Number(qp.get('pitch') ?? view.pitch ?? 0) * Math.PI / 180;
  helper.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')));
} else {
  helper.position.set(...vec(qp.get('cam'), view.cam));
  if (view.up) helper.up.set(...view.up);
  helper.lookAt(...vec(qp.get('target'), view.target));
}
camera.position.set(0, 0, 0);
camera.quaternion.copy(helper.quaternion);
localCamera.position.copy(helper.position);

// ---- 軌道の値（読み込めて、計算できることの確認）----
const jd = Number(qp.get('jd') ?? 2460000.5);
const info = issInfo(jdToSim(jd), [sunDir.x, sunDir.z * -1, sunDir.y]);
const orbitText = `JD ${jd}: 直下点 ${info.lat.toFixed(2)}°, ${info.lon.toFixed(2)}°  高度 ${(info.altitude / 1e3).toFixed(1)} km  `
  + `速さ ${(info.speed / 1e3).toFixed(3)} km/s  周期 ${(info.period / 60).toFixed(2)} 分  傾き ${info.inclination.toFixed(2)}°  `
  + `期間内 ${info.inRange}（データ ${((ISS_RANGE.end - ISS_RANGE.start) / 86400).toFixed(0)} 日ぶん）`;

const stats = document.getElementById('stats');
const earthDir = new THREE.Vector3(0, -1, 0);
let time = 0, frames = 0, last = performance.now();
function frame() {
  requestAnimationFrame(frame);
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  time += dt;
  engine.resize();
  lighting.update({
    sunDir, sunLight: 1, earthDir, earthLight: 0.6 * (6371 / 6791) ** 2, ambient: 0,
    center: view.cupola ? new THREE.Vector3(0, 0, 0) : iss.focus, radius: view.cupola ? 4 : iss.radius,
  });
  iss.update(dt, time);
  cupola?.update?.(dt, time);
  renderer.info.reset();
  engine.render();
  if (++frames === 4) {
    stats.textContent = `view=${qp.get('view') ?? 'wide'}  描画 ${renderer.info.render.calls} 回 / 三角形 ${renderer.info.render.triangles.toLocaleString()}\n${orbitText}`;
    document.documentElement.dataset.ready = '1';
  }
}
frame();
window.__app = { state: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, info: { ...info, state: undefined } }) };
