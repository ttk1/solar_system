// 彗星の見た目（js/render/comets.js）の確認用のページ。N 体の積分で日時を合わせて、彗星を見る。
//
//   ?id=<彗星の id>&t=<UTC の日時。省くと COMETS[].showAt>&view=top|earth|side&fov=<画角>&dist=<カメラの距離の倍率>
//     top   … 黄道の北から見下ろす（太陽・地球・地球の軌道の円つき）。尾が太陽の反対へ伸び、塵の尾が曲がるのを見る
//     earth … 地球の位置から彗星を見上げる（空に見える姿）
//     side  … 軌道面の真上から、彗星に寄って見る
//   例: bash scripts/e2e.sh --page tools/dev/comets.html --shot 'comet-halebopp-top=?id=halebopp&view=top' --shot 'comet-halebopp-earth=?id=halebopp&view=earth'
import { Engine, THREE } from '../../js/render/engine.js';
import { CometVisuals } from '../../js/render/comets.js';
import { MilkyWay } from '../../js/render/milkyway.js';
import { toScene, equatorialToScene, SKY_RADIUS, SCALE, M2U } from '../../js/render/coords.js';
import { NBody, PHYS_DT } from '../../js/sim/nbody.js';
import { ALL_BODIES, COMETS, EARTH, BODIES } from '../../js/sim/bodies.js';
import { AU, unixMsToSim } from '../../js/sim/constants.js';

const qp = new URLSearchParams(location.search);
const id = qp.get('id') ?? 'halebopp';
const view = qp.get('view') ?? 'top';
const q = Math.max(0, COMETS.findIndex(c => c.id === id));
const comet = COMETS[q];
const when = qp.get('t') ?? comet.showAt;

const engine = new Engine(document.body);
const { scene, camera } = engine;
engine.controls.enabled = false;

const sys = new NBody(ALL_BODIES, COMETS);
sys.advanceTo(unixMsToSim(Date.parse(when)), PHYS_DT);

// 背景: 天の川と、明るい恒星
const mw = new MilkyWay();
scene.add(mw.mesh);
fetch('../../data/stars.json').then(r => r.json()).then(data => {
  const pos = [], col = [], v = [0, 0, 0];
  for (const [ra, dec, mag] of data.stars) {
    if (mag > 5.0) continue;
    equatorialToScene(ra, dec, SKY_RADIUS, v);
    pos.push(v[0], v[1], v[2]);
    const b = Math.min(1.2, Math.pow(10, -0.4 * mag * 0.45)) * 1.3;
    col.push(b, b, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
  const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: true }));
  pts.frustumCulled = false;
  scene.add(pts);
  window.__starsLoaded = true;
}).catch(() => { window.__starsLoaded = true; });

// 太陽（実際の半径）と地球（見やすいよう大きめの点）、地球の軌道の目安の円
const sunPos = toScene(sys.p, 0, new THREE.Vector3());
const earthPos = toScene(sys.p, EARTH, new THREE.Vector3());
const sun = new THREE.Mesh(new THREE.SphereGeometry(BODIES[0].radiusKm * 1000 * M2U, 32, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(30, 26, 18) }));
sun.position.copy(sunPos);
scene.add(sun);
if (view !== 'earth') {
  const earth = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 0.5, 1.6) }));
  earth.position.copy(earthPos);
  scene.add(earth);
  const ring = [];
  for (let i = 0; i <= 256; i++) ring.push(sunPos.x + SCALE * Math.cos(i / 256 * 2 * Math.PI), sunPos.y, sunPos.z + SCALE * Math.sin(i / 256 * 2 * Math.PI));
  const rg = new THREE.BufferGeometry();
  rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ring), 3));
  scene.add(new THREE.Line(rg, new THREE.LineBasicMaterial({ color: 0x223355 })));
}

const comets = new CometVisuals(scene, COMETS);
const cp = toScene(sys.pp, q, new THREE.Vector3());
const mult = parseFloat(qp.get('dist') ?? '1');

if (view === 'earth') {
  camera.position.copy(earthPos);
  camera.near = 1e-5;
  camera.fov = parseFloat(qp.get('fov') ?? '50');
  camera.up.set(0, 1, 0);
  // 尾も入るよう、彗星の少し太陽の反対側を見る
  const away = cp.clone().sub(sunPos).normalize();
  camera.lookAt(cp.clone().addScaledVector(away, cp.distanceTo(earthPos) * 0.12));
} else if (view === 'side') {
  // 軌道面の法線の方向から、彗星と尾を見る
  const k = q * 3;
  const r = new THREE.Vector3(sys.pp[k] - sys.p[0], sys.pp[k + 2] - sys.p[2], -(sys.pp[k + 1] - sys.p[1]));
  const v = new THREE.Vector3(sys.pv[k] - sys.v[0], sys.pv[k + 2] - sys.v[2], -(sys.pv[k + 1] - sys.v[1]));
  const nrm = r.clone().cross(v).normalize();
  const away = r.clone().normalize();
  const target = cp.clone().addScaledVector(away, 5 * mult);
  camera.position.copy(target).addScaledVector(nrm, 26 * mult);
  camera.fov = parseFloat(qp.get('fov') ?? '45');
  camera.up.copy(away);
  camera.lookAt(target);
} else {
  const mid = sunPos.clone().add(cp).multiplyScalar(0.5);
  const span = Math.max(70, sunPos.distanceTo(cp) * 2.4) * mult;
  camera.position.set(mid.x, mid.y + span, mid.z + span * 0.25);
  camera.fov = parseFloat(qp.get('fov') ?? '50');
  camera.up.set(0, 1, 0);
  camera.lookAt(mid);
}
camera.updateProjectionMatrix();

const t0 = performance.now();
function frame() {
  requestAnimationFrame(frame);
  engine.resize();
  comets.update(sys, camera, {
    visible: true, time: (performance.now() - t0) / 1000,
    pixelRatio: engine.renderer.getPixelRatio(), viewportHeight: window.innerHeight, fov: camera.fov,
  });
  engine.render();
  if (window.__starsLoaded) document.documentElement.dataset.ready = '1';
}
frame();

window.__app = {
  state: () => ({
    comet: comet.name, when,
    sunDistAU: comets.sunDistanceAU[q], earthDistAU: cp.distanceTo(earthPos) / SCALE, activity: comets.activity(q),
    AU,
  }),
};
