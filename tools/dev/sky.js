// 地表の空（js/render/sky.js）と天の川（js/render/milkyway.js）の確認用のページ。
//
// 空: ?view=sky&alt=<太陽の高度 度>&az=<視線の方位（太陽からの角度）度>&pitch=<視線の仰角 度>
//         &vis=<見えている太陽の割合 0〜1>&dens=<大気の濃さ 0〜1>&fov=<画角>
//   例: bash scripts/e2e.sh --page tools/dev/sky.html --shot 'sky-noon=?view=sky&alt=60' --shot 'sky-sunset=?view=sky&alt=2'
// 天の川: ?view=mw&look=center|anti|cygnus|south&fov=<画角>
//   恒星カタログ（data/stars.json）の 3.5 等より明るい星を点で重ね、向きの確かめ用に
//   デネブ（赤）・アルタイル（緑）・アークトゥルス（黄）・アンタレス（橙）・南十字のアクルックス（水色）に印を付ける。
import { Engine, THREE } from '../../js/render/engine.js';
import { SkyDome } from '../../js/render/sky.js';
import { MilkyWay } from '../../js/render/milkyway.js';
import { equatorialToScene, SKY_RADIUS } from '../../js/render/coords.js';

const qp = new URLSearchParams(location.search);
const num = (k, d) => (qp.has(k) && Number.isFinite(parseFloat(qp.get(k))) ? parseFloat(qp.get(k)) : d);
const view = qp.get('view') ?? 'sky';
const DEG = Math.PI / 180;

const engine = new Engine(document.body);
const { scene, camera } = engine;
engine.controls.enabled = false;
camera.position.set(0, 0, 0);
camera.near = 0.0001;
camera.fov = num('fov', view === 'mw' ? 100 : 75);
camera.updateProjectionMatrix();

let tick = () => {};

if (view === 'sky') {
  const alt = num('alt', 60) * DEG, az = num('az', 0) * DEG, pitch = num('pitch', 14) * DEG;
  const vis = num('vis', 1), dens = num('dens', 1);
  const up = new THREE.Vector3(0, 1, 0);
  // 太陽は −z の方位（画面の奥）に置く
  const sunDir = new THREE.Vector3(0, Math.sin(alt), -Math.cos(alt));
  // 地面: 目の高さ 1.6 m ぶん下の、暗い円盤（地平線を見せるため）
  const ground = new THREE.Mesh(new THREE.CircleGeometry(40, 96), new THREE.MeshBasicMaterial({ color: 0x020302 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.0016;
  scene.add(ground);
  // 太陽の円盤（視半径 0.266°）。日食の時は見えている割合で暗くする（黒い月は置かない）
  const sun = new THREE.Mesh(new THREE.SphereGeometry(100 * Math.tan(0.266 * DEG), 32, 16),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(30, 28, 24).multiplyScalar(Math.max(vis, 0.0)) }));
  sun.position.copy(sunDir).multiplyScalar(100);
  sun.visible = vis > 0;
  scene.add(sun);
  // 月（影の側が空の色に沈むかを見るための、半分だけ光る球）: 太陽から 70° 離れた所に置く
  const moonDir = new THREE.Vector3(Math.sin(70 * DEG) * Math.cos(alt + 0.3), Math.sin(Math.min(alt + 0.5, 1.2)), -Math.cos(70 * DEG)).normalize();
  const moon = new THREE.Mesh(new THREE.SphereGeometry(90 * Math.tan(0.6 * DEG), 32, 16), new THREE.MeshLambertMaterial({ color: 0xbbbbbb }));
  moon.position.copy(moonDir).multiplyScalar(90);
  scene.add(moon);
  const light = new THREE.DirectionalLight(0xffffff, 2.5);
  light.position.copy(sunDir);
  scene.add(light);

  const sky = new SkyDome();
  scene.add(sky.mesh);
  const look = new THREE.Vector3(-Math.sin(az) * Math.cos(pitch), Math.sin(pitch), -Math.cos(az) * Math.cos(pitch));
  camera.up.copy(up);
  camera.lookAt(look);
  tick = () => {
    sky.update({ cameraPos: camera.position, up, sunDir, sunVisible: vis, density: dens, radius: 50, horizonDip: 0 });
    window.__sky = { starDim: sky.starDim, horizon: sky.horizonColor.toArray(), zenith: sky.zenithColor.toArray() };
  };
} else {
  const mw = new MilkyWay();
  mw.setBrightness(num('bright', 1));
  scene.add(mw.mesh);
  const looks = {
    center: [266.405, -28.936],   // 銀河中心（いて座）
    anti: [86.405, 28.936],       // 反対側（ぎょしゃ座・おうし座のあたり）
    cygnus: [305, 30],            // はくちょう座〜わし座（夏の大三角）
    south: [190, -60],            // 南十字・ケンタウルス座
    arcturus: [213.92, 19.18],    // 天の川から遠い所
  };
  const [ra, dec] = looks[qp.get('look') ?? 'center'] ?? looks.center;
  const v = [0, 0, 0];
  equatorialToScene(ra * DEG, dec * DEG, 1, v);
  // 黄道の北（描画の +y）を上にして見る
  camera.up.set(0, 1, 0);
  camera.lookAt(v[0], v[1], v[2]);

  const marks = [
    [310.36, 45.28, 0xff3333],    // デネブ
    [297.70, 8.87, 0x33ff55],     // アルタイル
    [213.92, 19.18, 0xffee33],    // アークトゥルス
    [247.35, -26.43, 0xff8833],   // アンタレス
    [186.65, -63.10, 0x55ddff],   // アクルックス（南十字）
  ];
  const mp = [], mc = [];
  for (const [r, d, c] of marks) {
    equatorialToScene(r * DEG, d * DEG, SKY_RADIUS * 0.9, v);
    mp.push(v[0], v[1], v[2]);
    const col = new THREE.Color(c);
    mc.push(col.r, col.g, col.b);
  }
  const mg = new THREE.BufferGeometry();
  mg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(mp), 3));
  mg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(mc), 3));
  const markPts = new THREE.Points(mg, new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true }));
  markPts.frustumCulled = false;
  if (qp.get('marks') !== '0') scene.add(markPts);

  fetch('../../data/stars.json').then(r => r.json()).then(data => {
    const pos = [];
    for (const [sra, sdec, mag] of data.stars) {
      if (mag > 3.5) continue;
      equatorialToScene(sra, sdec, SKY_RADIUS, v);
      pos.push(v[0], v[1], v[2]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 2.5, sizeAttenuation: false, color: 0xffffff }));
    pts.frustumCulled = false;
    scene.add(pts);
    window.__starsLoaded = true;
  });
}

function frame() {
  requestAnimationFrame(frame);
  engine.resize();
  tick();
  engine.render();
  if (view !== 'mw' || window.__starsLoaded) document.documentElement.dataset.ready = '1';
}
frame();
window.__app = { state: () => ({ hdr: engine.hdr, sky: window.__sky ?? null }) };
