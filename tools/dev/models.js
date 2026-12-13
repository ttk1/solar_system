// 機体モデル（js/mission/models.js）の確認用のページ。場面は ?view= で選ぶ（下の VIEWS）。
//   bash scripts/e2e.sh --page tools/dev/models.html --shot 'models-pad=?view=pad' --wait 2000
// ほかのクエリ: t=秒（切り離しの演出をその秒数だけ進めてから止める）、play=1（止めずに動かす）、
//               cam=x,y,z / target=x,y,z / fov=度（カメラの上書き）
import { Engine, THREE } from '../../js/render/engine.js';
import { createLaunchVehicle, createLaunchSite, createCockpit } from '../../js/mission/models.js';

const qp = new URLSearchParams(location.search);
const vec = (s, d) => (s ? s.split(',').map(Number) : d);

// cam・target は機体の座標（メートル）。site を置く場面では、発射台の座標と同じ
const VIEWS = {
  pad: { site: true, day: 1, config: 'stack', cam: [150, 10, 215], target: [0, 42, -6], fov: 36 },
  'pad-close': { site: true, day: 1, config: 'stack', cam: [48, 30, 70], target: [0, 60, -3], fov: 50 },
  'pad-base': { site: true, day: 1, config: 'stack', cam: [38, 4, 46], target: [0, 6, 0], fov: 50 },
  'pad-night': { site: true, day: 0, config: 'stack', cam: [150, 10, 215], target: [0, 42, -6], fov: 36 },
  'pad-wide': { site: true, day: 1, config: 'stack', cam: [-700, 420, 900], target: [0, 20, 0], fov: 45 },
  liftoff: { site: true, day: 1, config: 'stack', alt: 150, thrust: { srb: 1, core: 1 }, pressure: 0.98, exhaust: 0.7,
    cam: [300, -6, 380], target: [0, 105, 0], fov: 40 },
  'liftoff-close': { site: true, day: 1, config: 'stack', alt: 150, thrust: { srb: 1, core: 1 }, pressure: 0.98, exhaust: 0.7,
    cam: [70, 120, 95], target: [0, 150, 0], fov: 50 },
  'liftoff-night': { site: true, day: 0, config: 'stack', alt: 150, thrust: { srb: 1, core: 1 }, pressure: 0.98, exhaust: 0.7,
    cam: [300, -6, 380], target: [0, 105, 0], fov: 40 },
  ascent: { sky: 0.45, config: 'stack', thrust: { srb: 1, core: 1 }, pressure: 0.25, cam: [95, -70, 130], target: [0, -10, 0], fov: 45 },
  'ascent-far': { sky: 0.7, config: 'stack', thrust: { srb: 1, core: 1 }, pressure: 0.5, cam: [520, -260, 700], target: [0, -190, 0], fov: 45 },
  'ascent-high': { sky: 0.05, config: 'stack', thrust: { srb: 1, core: 1 }, pressure: 0.02, cam: [140, -120, 200], target: [0, -40, 0], fov: 45 },
  staging: { sky: 0, config: 'core', jettison: ['srbs'], t: 3, thrust: { core: 1 }, pressure: 0.003, cam: [70, 10, 120], target: [0, 28, 0], fov: 45 },
  lasjet: { sky: 0, config: 'coreNoLas', jettison: ['las', 'fairings'], t: 0.7, thrust: { core: 1 }, pressure: 0,
    cam: [30, 70, 40], target: [2, 92, 2], fov: 50 },
  coresep: { sky: 0, config: 'upper', jettison: ['core'], t: 14, thrust: {}, pressure: 0, cam: [22, 92, 30], target: [0, 62, 0], fov: 50 },
  upper: { sky: 0, config: 'upper', thrust: { icps: 1 }, pressure: 0, cam: [17, 66, 27], target: [0, 72, 0], fov: 45 },
  orion: { sky: 0, config: 'orion', thrust: {}, pressure: 0, cam: [15, 87, 19], target: [0, 81.4, 0], fov: 40 },
  'orion-back': { sky: 0, config: 'orion', thrust: { esm: 1 }, pressure: 0, cam: [-13, 73, -16], target: [0, 80.5, 0], fov: 40 },
  'orion-close': { sky: 0, config: 'orion', thrust: {}, pressure: 0, cam: [3.6, 84.2, 7.6], target: [0, 82.6, 0], fov: 45 },
  cm: { sky: 0, config: 'cm', thrust: {}, pressure: 0, cam: [4.4, 82.4, 6.6], target: [0, 84.4, 0], fov: 40 },
  cockpit: { sky: 0, cockpit: true, fov: 50 },
  'cockpit-right': { sky: 0, cockpit: true, fov: 50, yaw: -0.5 },
  'cockpit-covered': { sky: 0, cockpit: true, covered: true, fov: 50 },
};
const view = VIEWS[qp.get('view')] ?? VIEWS.pad;

const engine = new Engine(document.body);
engine.controls.enabled = false;
const { scene, localScene, camera, localCamera, renderer } = engine;
renderer.info.autoReset = false;

// ---- 遠景（宇宙のシーン）: 空の色、または地球の代わりの青い球 ----
const day = view.day ?? 1;
const skyLevel = view.site ? day : (view.sky ?? 0);
const horizon = new THREE.Color(0.62, 0.74, 0.9).multiplyScalar(skyLevel).add(new THREE.Color(0.004, 0.006, 0.012));
const zenith = new THREE.Color(0.10, 0.25, 0.62).multiplyScalar(skyLevel).add(new THREE.Color(0.001, 0.002, 0.006));
{
  const g = new THREE.SphereGeometry(5000, 32, 24);
  const col = [];
  for (let k = 0; k < g.attributes.position.count; k++) {
    const h = Math.max(0, g.attributes.position.getY(k) / 5000);
    const c = horizon.clone().lerp(zenith, Math.pow(h, 0.45));
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false })));
}
if (!view.site && skyLevel === 0) {
  // 宇宙の場面: 下に地球（の代わりの球）と、まばらな星
  const earth = new THREE.Mesh(new THREE.SphereGeometry(900, 64, 48), new THREE.MeshStandardMaterial({ color: 0x2a5fb8, roughness: 0.7 }));
  earth.position.set(-200, -1050, -500);
  scene.add(earth);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(0.5, 0.45, 0.7);
  scene.add(sun);
  const sp = [];
  for (let k = 0; k < 600; k++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(4000);
    sp.push(v.x, v.y, v.z);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false })));
}

// ---- 近景の光（本番では親が置く） ----
const sunDir = new THREE.Vector3(0.5, 0.45, 0.7).normalize();
const sunLight = new THREE.DirectionalLight(0xfff4e6, view.site ? 3 * day : 3);
sunLight.position.copy(sunDir);
localScene.add(sunLight);
localScene.add(new THREE.HemisphereLight(0xbfd4ff, 0x40382c, view.site ? 0.55 * day + 0.02 : 0.12));

// ---- モデル ----
let vehicle = null, site = null, cockpit = null;
const pressure = view.pressure ?? (view.site ? 1 : 0);
if (view.cockpit) {
  cockpit = createCockpit();
  cockpit.setCovered(!!view.covered);
  localScene.add(cockpit.group);
} else {
  vehicle = createLaunchVehicle();
  vehicle.setConfig(view.config);
  vehicle.resetEffects();
  vehicle.setThrust(view.thrust ?? {});
  vehicle.group.position.y = view.alt ?? 0;
  localScene.add(vehicle.group);
  for (const part of view.jettison ?? []) vehicle.jettison(part);
  const t = Number(qp.get('t') ?? view.t ?? 0);
  for (let k = 0; k < t / 0.02; k++) vehicle.update(0.02, k * 0.02, pressure);
}
if (view.site) {
  site = createLaunchSite();
  site.setEnvironment({ horizonColor: horizon, sunDir, daylight: day });
  site.setAltitude(0);
  localScene.add(site.group);
}
engine.localActive = true;

// ---- カメラ ----
const cam = vec(qp.get('cam'), view.cam ?? [0, 0, 0]);
const target = vec(qp.get('target'), view.target ?? [0, 0, -1]);
camera.fov = Number(qp.get('fov') ?? view.fov ?? 50);
camera.updateProjectionMatrix();
const helper = new THREE.PerspectiveCamera();
helper.position.set(...cam);
helper.lookAt(...target);
if (view.cockpit && view.yaw) helper.rotation.y = view.yaw;
camera.position.set(0, 0, 0);
camera.quaternion.copy(helper.quaternion);
localCamera.position.copy(helper.position);

const stats = document.getElementById('stats');
const play = qp.get('play') === '1';
let time = 0, frames = 0, last = performance.now();
function frame() {
  requestAnimationFrame(frame);
  const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  time += dt;
  engine.resize();
  if (vehicle) vehicle.update(play ? dt : 0, time, pressure);
  if (site && view.exhaust) site.setExhaust(view.exhaust, time);
  renderer.info.reset();
  engine.render();
  if (++frames === 3) {
    stats.textContent = `view=${qp.get('view') ?? 'pad'}  描画 ${renderer.info.render.calls} 回 / 三角形 ${renderer.info.render.triangles.toLocaleString()}`;
    document.documentElement.dataset.ready = '1';
  }
}
frame();
window.__app = { state: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }) };
