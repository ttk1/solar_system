// 機体モデル（js/mission/models.js・cockpit.js・lighting.js）の確認用のページ。場面は ?view= で選ぶ（下の VIEWS）。
//   bash scripts/e2e.sh --page tools/dev/models.html --shot 'models-pad=?view=pad' --wait 2000
// ほかのクエリ: t=秒（切り離しの演出をその秒数だけ進めてから止める）、play=1（止めずに動かす）、
//               cam=x,y,z / target=x,y,z / fov=度（カメラの上書き）、sun=x,y,z（太陽の向き）、
//               yaw=度 / pitch=度（機内で首を振る。yaw は左が正）、vp=seat|window（機内の目の位置）、shadows=0（影を切る）
import { Engine, THREE } from '../../js/render/engine.js';
import { createLaunchVehicle, createLaunchSite, createCockpit, createLocalLighting } from '../../js/mission/models.js';

const qp = new URLSearchParams(location.search);
const vec = (s, d) => (s ? s.split(',').map(Number) : d);

// cam・target は機体の座標（メートル）。site を置く場面では、発射台の座標と同じ。
// shadow: [中心の y, 半径]（影を作る範囲）
const VIEWS = {
  pad: { site: true, day: 1, config: 'stack', cam: [150, 10, 215], target: [0, 42, -6], fov: 36, shadow: [40, 190] },
  'pad-close': { site: true, day: 1, config: 'stack', cam: [48, 30, 70], target: [0, 60, -3], fov: 50, shadow: [45, 110] },
  'pad-base': { site: true, day: 1, config: 'stack', cam: [38, 4, 46], target: [0, 6, 0], fov: 50, shadow: [20, 80] },
  'pad-night': { site: true, day: 0, config: 'stack', cam: [150, 10, 215], target: [0, 42, -6], fov: 36, shadow: [40, 190] },
  'pad-wide': { site: true, day: 1, config: 'stack', cam: [-700, 420, 900], target: [0, 20, 0], fov: 45, shadow: [40, 400] },
  liftoff: { site: true, day: 1, config: 'stack', alt: 150, thrust: { srb: 1, core: 1 }, pressure: 0.98, exhaust: 0.7,
    cam: [300, -6, 380], target: [0, 105, 0], fov: 40, shadow: [100, 260] },
  'liftoff-close': { site: true, day: 1, config: 'stack', alt: 150, thrust: { srb: 1, core: 1 }, pressure: 0.98, exhaust: 0.7,
    cam: [70, 120, 95], target: [0, 150, 0], fov: 50, shadow: [150, 110] },
  'liftoff-night': { site: true, day: 0, config: 'stack', alt: 150, thrust: { srb: 1, core: 1 }, pressure: 0.98, exhaust: 0.7,
    cam: [300, -6, 380], target: [0, 105, 0], fov: 40, shadow: [100, 260] },
  ascent: { sky: 0.45, config: 'stack', thrust: { srb: 1, core: 1 }, pressure: 0.25, cam: [95, -70, 130], target: [0, -10, 0], fov: 45 },
  'ascent-far': { sky: 0.7, config: 'stack', thrust: { srb: 1, core: 1 }, pressure: 0.5, cam: [520, -260, 700], target: [0, -190, 0], fov: 45 },
  'ascent-high': { sky: 0.05, config: 'stack', thrust: { srb: 1, core: 1 }, pressure: 0.02, cam: [140, -120, 200], target: [0, -40, 0], fov: 45 },
  stack: { sky: 0.0, config: 'stack', thrust: {}, pressure: 0, cam: [60, 60, 95], target: [0, 46, 0], fov: 45 },
  'stack-top': { sky: 0.0, config: 'stack', thrust: {}, pressure: 0, cam: [16, 92, 26], target: [0, 80, 0], fov: 50 },
  'stack-base': { sky: 0.0, config: 'stack', thrust: {}, pressure: 0, cam: [16, -12, 22], target: [0, 4, 0], fov: 50 },
  staging: { sky: 0, config: 'core', jettison: ['srbs'], t: 3, thrust: { core: 1 }, pressure: 0.003, cam: [70, 10, 120], target: [0, 28, 0], fov: 45 },
  lasjet: { sky: 0, config: 'coreNoLas', jettison: ['las', 'fairings'], t: 0.7, thrust: { core: 1 }, pressure: 0,
    cam: [30, 70, 40], target: [2, 92, 2], fov: 50 },
  coresep: { sky: 0, config: 'upper', jettison: ['core'], t: 14, thrust: {}, pressure: 0, cam: [22, 92, 30], target: [0, 62, 0], fov: 50 },
  upper: { sky: 0, config: 'upper', thrust: { icps: 1 }, pressure: 0, cam: [17, 66, 27], target: [0, 72, 0], fov: 45, shadow: [74, 16] },
  'upper-aft': { sky: 0, config: 'upper', thrust: {}, pressure: 0, cam: [7, 56, 9], target: [0, 66, 0], fov: 50, shadow: [70, 16] },
  orion: { sky: 0, config: 'orion', thrust: {}, pressure: 0, cam: [15, 87, 19], target: [0, 81.4, 0], fov: 40, shadow: [81.5, 12] },
  'orion-back': { sky: 0, config: 'orion', thrust: { esm: 1 }, pressure: 0, cam: [-13, 73, -16], target: [0, 80.5, 0], fov: 40, shadow: [81.5, 12] },
  'orion-close': { sky: 0, config: 'orion', thrust: {}, pressure: 0, cam: [3.6, 84.2, 7.6], target: [0, 82.6, 0], fov: 45, shadow: [81.5, 12] },
  'orion-side': { sky: 0, config: 'orion', thrust: {}, pressure: 0, cam: [9, 80.5, 4], target: [0, 81.2, 0], fov: 40, shadow: [81.5, 12] },
  cm: { sky: 0, config: 'cm', thrust: {}, pressure: 0, cam: [4.4, 82.4, 6.6], target: [0, 84.4, 0], fov: 40, shadow: [84.5, 5] },
  // 機内。yaw は左が正・pitch は上が正 [度]。sun は機内の座標（−Z が船長の前の窓の向き）での太陽の向き。
  // vp は目の位置（'seat' = 船長席、'window' = 窓に顔を寄せた位置）。席から見ると、窓が正面（pitch 0）、
  // 計器盤はその下（pitch −48° で真正面）、パイロットとハッチは右、足の側は下の奥
  cockpit: { cockpit: true, fov: 62, sun: [-0.35, 0.5, -0.8] },
  'cockpit-panel': { cockpit: true, fov: 62, pitch: -48, sun: [-0.35, 0.5, -0.8] },
  'cockpit-du': { cockpit: true, fov: 30, pitch: -50, yaw: 3, sun: [0.3, 0.2, 0.9] },
  'cockpit-wide': { cockpit: true, fov: 95, pitch: -26, sun: [-0.35, 0.5, -0.8] },
  'cockpit-left': { cockpit: true, fov: 62, yaw: 70, pitch: -10, sun: [-0.8, 0.4, -0.45] },
  'cockpit-right': { cockpit: true, fov: 62, yaw: -70, pitch: -15, sun: [-0.35, 0.5, -0.8] },
  'cockpit-up': { cockpit: true, fov: 62, pitch: 55, sun: [-0.35, 0.5, -0.8] },
  'cockpit-down': { cockpit: true, fov: 80, pitch: -62, yaw: -20, sun: [-0.35, 0.5, -0.8] },
  'cockpit-back': { cockpit: true, fov: 80, yaw: -108, pitch: -55, sun: [-0.35, 0.5, -0.8] },
  'cockpit-sun': { cockpit: true, fov: 62, pitch: -20, yaw: -25, sun: [-0.12, 0.3, -0.95] },
  'cockpit-dark': { cockpit: true, fov: 62, pitch: -20, sun: [0.2, -0.3, 0.9] },
  'cockpit-covered': { cockpit: true, covered: true, fov: 62, pitch: -30, sun: [-0.35, 0.5, -0.8] },
  'cockpit-window': { cockpit: true, vp: 'window', fov: 62, sun: [-0.35, 0.5, -0.8] },
  // 機内を、席以外の場所から見る（配置の確認用）。cabinCam・cabinTarget は機体の座標（+Y が頂部、−Z が頭の側、+X が乗員の左）
  'cockpit-hatch': { cockpit: true, fov: 85, cabinCam: [-1.05, 1.5, 0.15], cabinTarget: [0.3, 0.95, -0.35], sun: [-0.35, 0.5, -0.8] },
  'cockpit-feet': { cockpit: true, fov: 85, cabinCam: [0, 1.5, 0.95], cabinTarget: [0, 1.15, -1.0], sun: [-0.35, 0.5, -0.8] },
  'cockpit-side': { cockpit: true, fov: 85, cabinCam: [-1.2, 0.85, 0.25], cabinTarget: [0.1, 1.25, -0.9], sun: [-0.35, 0.5, -0.8] },
  'cockpit-under': { cockpit: true, fov: 85, cabinCam: [-0.9, 0.8, -0.2], cabinTarget: [0.1, 1.55, -0.85], sun: [0.3, 0.2, 0.9] },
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
const sunDir = new THREE.Vector3(...vec(qp.get('sun'), view.sun ?? [0.5, 0.45, 0.7])).normalize();
if (!view.site && skyLevel === 0) {
  // 宇宙の場面: 地球（の代わりの球）と、まばらな星。機内の場面では、正面の窓の下に地球が見える位置に置く
  const earth = new THREE.Mesh(new THREE.SphereGeometry(900, 64, 48), new THREE.MeshStandardMaterial({ color: 0x2a5fb8, roughness: 0.7 }));
  if (view.cockpit) earth.position.set(150, -980, -620); else earth.position.set(-200, -1050, -500);
  scene.add(earth);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.copy(sunDir);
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

// ---- 近景の光（本番では親が同じ形で使う） ----
const lighting = createLocalLighting();
localScene.add(lighting.group);
if (qp.get('shadows') === '0') lighting.setShadows(false);

// ---- モデル ----
let vehicle = null, site = null, cockpit = null;
const pressure = view.pressure ?? (view.site ? 1 : 0);
if (view.cockpit) {
  cockpit = createCockpit();
  cockpit.setCovered(!!view.covered);
  cockpit.setViewpoint(qp.get('vp') ?? view.vp ?? 'seat');
  cockpit.setTelemetry(view.covered
    ? { met: 95, phase: '上昇', phaseId: 'ascent', altitude: 2.9e4, speed: 1150, accelG: 2.1, earthDistance: 6.4e6, moonDistance: 3.9e8, pitch: 0.9, roll: 0.02, yaw: 0, thrust: 1 }
    : { met: 5 * 86400 + 1500, phase: '月フライバイ', phaseId: 'flyby', altitude: 4.06e8, speed: 1182, accelG: 0.0,
      earthDistance: 4.131e8, moonDistance: 8.3e6, pitch: 0.2, roll: -0.12, yaw: 0.05, thrust: 0 });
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

// 影を作る範囲
const shadowCenter = new THREE.Vector3(0, 0, 0);
let shadowRadius = 3.4;
if (!view.cockpit) {
  const s = view.shadow ?? [vehicle.focusY(view.config) + (view.alt ?? 0), 75];
  shadowCenter.set(0, s[0], 0); shadowRadius = s[1];
}
const earthDir = new THREE.Vector3(0, -1, -0.2).normalize();

// ---- カメラ ----
const cam = vec(qp.get('cam'), view.cam ?? [0, 0, 0]);
const target = vec(qp.get('target'), view.target ?? [0, 0, -1]);
camera.fov = Number(qp.get('fov') ?? view.fov ?? 50);
camera.updateProjectionMatrix();
const helper = new THREE.PerspectiveCamera();
helper.position.set(...cam);
helper.lookAt(...target);
if (view.cockpit) {
  const yaw = Number(qp.get('yaw') ?? view.yaw ?? 0) * Math.PI / 180, pitch = Number(qp.get('pitch') ?? view.pitch ?? 0) * Math.PI / 180;
  helper.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
  if (view.cabinCam) {
    // 機体の座標 → 機内の group の座標（group の最初の子が、機体の座標の入れ物）
    const cabin = cockpit.group.children[0];
    const toGroup = a => new THREE.Vector3(...a).applyQuaternion(cabin.quaternion).add(cabin.position);
    helper.position.copy(toGroup(view.cabinCam));
    helper.up.copy(cockpit.noseAxis);
    helper.lookAt(toGroup(view.cabinTarget));
  }
}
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
  lighting.update({
    sunDir, sunLight: view.site ? day : 1,
    earthDir: view.site ? null : earthDir, earthLight: view.site ? 0 : 0.5,
    ambient: view.site ? day : skyLevel, center: shadowCenter, radius: shadowRadius,
  });
  if (vehicle) vehicle.update(play ? dt : 0, time, pressure);
  if (cockpit) cockpit.update(dt, time);
  if (site && view.exhaust) site.setExhaust(view.exhaust, time);
  renderer.info.reset();
  engine.render();
  if (++frames === 4) {
    stats.textContent = `view=${qp.get('view') ?? 'pad'}  描画 ${renderer.info.render.calls} 回 / 三角形 ${renderer.info.render.triangles.toLocaleString()}`;
    document.documentElement.dataset.ready = '1';
  }
}
frame();
window.__app = { state: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }) };
