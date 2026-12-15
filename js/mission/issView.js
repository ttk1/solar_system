// 国際宇宙ステーション（ISS）の「見せる側」: 機体の配置、カメラ（外から・キューポラ・軌道）、計器、出来事への移動。
// 軌道は js/mission/iss.js が計算する（ここは、時刻 → 状態を引いて描くだけ）。出典と限界は docs/iss.md。
//
// 軌道のデータ（js/mission/issData.js。数百 KB）と機体のモデルは、始めた時に初めて読む（動的 import）。
// アプリとのつなぎは、アルテミス II（js/mission/view.js）と同じ窓口（S.mission に入れる view）を使う。
// 機体は「近景のシーン」（メートル単位、原点は機体）に置く。

import * as app from '../app.js';
import { engine, sys, bodies, S, settings, labels } from '../app.js';
import { createLocalLighting } from './lighting.js';
import { THREE } from '../render/engine.js';
import { vecToScene, M2U, U2M } from '../render/coords.js';
import { createGlideIn, watchPointAndZoom } from './glideIn.js';
import { track } from '../render/busy.js';
import { EARTH, MOON, SUN } from '../sim/bodies.js';
import { YEAR, DAY, DEG, simToUnixMs, unixMsToSim } from '../sim/constants.js';
import { earthMatrix, surfaceDirection } from '../sim/orientation.js';
import { nearestOnRails, findRoute, goTo, stepRoute } from './issRoute.js';
import { $, toast } from '../ui/dom.js';
import { selectTab, placeName, collapseIfNarrow, applySharedView } from '../ui/panel.js';

const { camera, controls, localScene, localCamera } = engine;
const SPEED_REAL = Math.log10(1 / YEAR);
/** ISS の表示の間の速さの上限（1 秒 = 1 時間。それより速いと、1 秒に何周もして、何も見えない） */
const MAX_SPEED_LOG = Math.log10(3600 / YEAR);
const R_EARTH = 6371000;
const coarse = window.matchMedia('(pointer: coarse)').matches;      // タッチ端末（スマホ・タブレット）
const PERIOD = 5580;                 // 1 周のおよその長さ [s]（探索の範囲と、軌道の線の長さに使う）

// ---------------------------------------------------------------------------
// 状態
// ---------------------------------------------------------------------------
let mod = null;              // 読み込んだ部品（iss.js の公開しているもの ＋ createIss・createCupola）
let loading = null;
let active = false;
let cam = 'chase';           // 'chase'（外から）| 'inside'（船内）| 'orbit'（地球を見渡す）
let saved = null;            // 始める前の設定（終える時に戻す）
let station = null, cupola = null, lighting = null;
// 船内（js/mission/issModules.js）: モジュールの中のモデルと、目が動ける道筋（線分の集まり）、移動先の一覧
let inner = null, rails = [], places = [];
let cabinLamp = true, lampLevel = 1;
const eyeM = new THREE.Vector3();              // 船内の目の位置（機体の座標）
// 船内の移動: 道筋のどの線分の、どこにいるか。input は、進む（+1）・下がる（−1）の入力
const walk = { seg: 0, s: 0, v: 0, input: 0, fast: false };
const WALK_SPEED = 0.9, WALK_FAST = 2.4;       // 進む速さ [m/s]（無重量の船内を、手で伝って進むくらいの速さ）
let orbitAttr = null, pastLine = null, aheadLine = null, marker = null, craftLabel = null, placeLabel = null;

// このフレームの機体の状態
const y = new Float64Array(6);                 // 地心の位置・速度 [m, m/s]（黄道 J2000）
let haveState = false, inRange = false, lastT = NaN, altitude = 0;
const craftS = new THREE.Vector3();            // 宇宙のシーンでの位置
const upS = new THREE.Vector3(0, 1, 0), fwdS = new THREE.Vector3(1, 0, 0), rightS = new THREE.Vector3(0, 0, 1);
const sunDirS = new THREE.Vector3(), earthDirS = new THREE.Vector3();
const sunEcl = [1, 0, 0];                      // 地球から太陽への向き（黄道 J2000）
const attitude = new THREE.Quaternion();       // 機体の姿勢: +X 進行方向、+Y 天頂、+Z 右舷（局所水平の系）
const baseQ = new THREE.Quaternion();          // キューポラの中の基準の向き: 真下を見て、画面の上が進行方向
let telemetryTimer = 0, shadowEvent = null;

// カメラの操作量
// 外から: 機体のまわり（方位は天頂の軸のまわり、0 = 右舷の側から。仰角は水平面から上へ）。距離は m
const chase = { az: 0.72, el: 0.3, dist: 170 };
// 船内: 真下（地球）からの傾き tilt（0 = 真下、90° = 水平、180° = 天頂）と、天頂の軸のまわりの向き az（0 = 進行方向、
// 右舷の側へ正）。真下を向いたまま az を変えると、その場で体を回すように景色が回る（キューポラで地球を見下ろす時）
const HEAD_FOV = 74, HEAD_TILT = 0.92;
const head = { az: 0, tilt: HEAD_TILT, fov: HEAD_FOV };

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _AX = new THREE.Vector3(1, 0, 0), _AZ = new THREE.Vector3(0, 0, 1);
const _M = new Float64Array(9), _ys = new Float64Array(6), _v3 = [0, 0, 0];
// 機内の座標（+X 右舷、+Y 進行方向、−Z 地球）→ 機体の座標（+X 進行方向、+Y 天頂、+Z 右舷）
const Q_INTERIOR = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)));

function load() {
  loading ??= track(Promise.all([import('./iss.js'), import('./issModel.js'), import('./issInterior.js'), import('./issModules.js')]))
    .then(([orbit, model, interior, modules]) => {
      mod = { ...orbit, createIss: model.createIss, createCupola: interior.createCupola, createStationInterior: modules.createStationInterior };
      return mod;
    });
  return loading;
}

// ---------------------------------------------------------------------------
// 機体の状態（位置・姿勢・光の向き）を、いまの時刻で計算する
// ---------------------------------------------------------------------------
function compute(force = false) {
  const t = sys.t;
  if (!force && t === lastT) return;
  lastT = t;
  // 日時を早送りで移っている間（「現在へ」など）は、軌道を引き直さない（1 コマで何日も進むので、区間の計算が
  // 追いつかない）。地球に対する位置を止めたまま、地球について行く
  if (!S.jump || !haveState) { inRange = mod.issStateAt(t, y); haveState = true; }
  const earthPos = bodies.position(EARTH);
  vecToScene(y, _a, M2U);
  craftS.copy(earthPos).add(_a);
  altitude = Math.hypot(y[0], y[1], y[2]) - R_EARTH;

  // 姿勢: 進行方向（+X）・天頂（+Y）・右舷（+Z）。ISS のふだんの飛び方（docs/iss.md の「限界」）
  upS.set(y[0], y[2], -y[1]).normalize();
  _b.set(y[3], y[5], -y[4]);
  fwdS.copy(_b).addScaledVector(upS, -_b.dot(upS)).normalize();
  rightS.crossVectors(fwdS, upS);
  attitude.setFromRotationMatrix(_m4.makeBasis(fwdS, upS, rightS));

  sunDirS.subVectors(bodies.position(SUN), craftS).normalize();
  earthDirS.copy(upS).negate();
  _a.subVectors(bodies.position(SUN), earthPos).normalize();
  sunEcl[0] = _a.x; sunEcl[1] = -_a.z; sunEcl[2] = _a.y;
}

// ---------------------------------------------------------------------------
// カメラ
// ---------------------------------------------------------------------------
function updateCamera(realDt = 0) {
  compute();
  if (cam === 'chase') {
    const ce = Math.cos(chase.el);
    const off = _a.set(Math.sin(chase.az) * ce, Math.sin(chase.el), Math.cos(chase.az) * ce).multiplyScalar(chase.dist).applyQuaternion(attitude);
    // 近景のカメラ: 機体の原点から見た位置 [m]。宇宙のカメラは同じ場所
    const focus = _b.copy(station.focus).applyQuaternion(attitude);
    localCamera.position.copy(focus).add(off);
    camera.position.copy(craftS).addScaledVector(localCamera.position, M2U);
    camera.up.copy(upS);
    camera.lookAt(_c.copy(craftS).addScaledVector(focus, M2U));
    // 「軌道全体」から寄ってきた途中: 今の構図から、ここで置いた構図へ補間する（js/mission/glideIn.js）
    if (glideIn.apply(off, camera, realDt)) {
      localCamera.position.copy(focus).add(off);
      camera.position.copy(craftS).addScaledVector(localCamera.position, M2U);
    }
    setFov(50);
  } else if (cam === 'inside') {
    baseQ.setFromRotationMatrix(_m4.makeBasis(rightS, fwdS, upS));
    camera.quaternion.copy(baseQ).multiply(_q.setFromAxisAngle(_AZ, -head.az)).multiply(_q2.setFromAxisAngle(_AX, head.tilt));
    // 目の位置（船内の道筋の上）。機体の原点（トラスの中央）から 10 m ほど
    _a.copy(eyeM).applyQuaternion(attitude);
    camera.position.copy(craftS).addScaledVector(_a, M2U);
    localCamera.position.set(0, 0, 0);
    setFov(head.fov);
  }
  if (camera.near !== 1e-9) { camera.near = 1e-9; camera.updateProjectionMatrix(); }
}
function setFov(f) {
  if (camera.fov !== f) { camera.fov = f; camera.updateProjectionMatrix(); }
}
const glideIn = createGlideIn();
/**
 * 「軌道全体」から、今の絵のまま続けて「外から」へ寄る（「軌道全体」で ISS を指して寄った時、ISS の名前を押した時）。
 * 着く所は、今のカメラの向きから見て、今の距離の 1 / GLIDE_OUT（「外から」の距離の上限より遠くても）
 */
function enterFromOverview() {
  compute(true);
  const aim = _c.copy(craftS).addScaledVector(_b.copy(station.focus).applyQuaternion(attitude), M2U);
  const rel = camera.position.clone().sub(aim).multiplyScalar(U2M);
  const q = camera.quaternion.clone();
  setCam('chase');
  const l = rel.clone().applyQuaternion(_q.copy(attitude).invert()).normalize();
  chase.el = Math.max(-1.45, Math.min(1.45, Math.asin(Math.max(-1, Math.min(1, l.y)))));
  chase.az = Math.atan2(l.x, l.z);
  // 上限より遠くても、そこで止める（縮尺を一気に変えない）。その先は、ホイールで寄る（上限より外では、寄る向きにだけ動く）
  chase.dist = Math.max(DIST_MIN, rel.length() / GLIDE_OUT);
  glideIn.start(rel, q);
}

// ---------------------------------------------------------------------------
// 毎フレーム: 機体・光・軌道の線・計器
// ---------------------------------------------------------------------------
function setLamp(on, instant = false) {
  cabinLamp = on;
  $('issLamp').checked = on;
  if (instant) {
    lampLevel = on ? 1 : 0;
    inner.setCabinLight(lampLevel);
    cupola.setCabinLight(lampLevel);
  }
}

function update(realDt, time) {
  compute();
  // 実時間で約 0.85 秒。途中で押し直したら、同じ明るさから引き返す。
  if (lampLevel !== Number(cabinLamp)) {
    lampLevel = THREE.MathUtils.clamp(lampLevel + (cabinLamp ? 1 : -1) * realDt / 0.85, 0, 1);
    const level = THREE.MathUtils.smoothstep(lampLevel, 0, 1);
    inner.setCabinLight(level);
    cupola.setCabinLight(level);
  }
  const inside = cam === 'inside', overview = cam === 'orbit';
  if (inside) stepWalk(realDt);
  engine.localActive = !overview;
  engine.innerActive = inside;
  station.group.visible = !overview;
  station.group.quaternion.copy(attitude);
  // 船内は、目を近景の原点にして置く。外観のモデル・キューポラの中・モジュールの中は、目の位置が原点に来るようにずらす
  if (inside) station.group.position.copy(eyeM).applyQuaternion(attitude).negate();
  else station.group.position.set(0, 0, 0);
  cupola.group.visible = inside;
  cupola.group.quaternion.copy(attitude).multiply(Q_INTERIOR);
  cupola.group.position.copy(station.cupola.eye).sub(eyeM).applyQuaternion(attitude);
  inner.group.quaternion.copy(attitude);
  inner.group.position.copy(station.group.position);
  // 太陽電池パドルを太陽へ向ける（機体の座標での太陽の向きを渡す）
  station.setSunDirection(_a.copy(sunDirS).applyQuaternion(_q.copy(attitude).invert()));
  station.update(realDt, time);
  station.setDate(sys.t, inside);                  // 日時に合わせた構成（後から足された・外された要素。船内では、外から見る時だけのふたを隠す）
  cupola.update(realDt, time);
  if (click && inside) walkTo(click.x, click.y);
  click = null;
  const inCupola = inside && eyeM.distanceToSquared(station.cupola.eye) < 1.5 * 1.5;

  // ---- 光: 太陽（地球の影に入ると消える）と、地球照 ----
  const sunLight = mod.sunlight(y, sunEcl);
  const elevation = upS.dot(sunDirS);
  const r = altitude + R_EARTH;
  // ISS から太陽への光線が地球に最も近づく所の高度 [m]
  const limbHeight = elevation < 0 ? r * Math.sqrt(Math.max(0, 1 - elevation * elevation)) - R_EARTH : altitude;
  // 見える地表の端までの地心角の正弦が幅。真下と両端で日照が異なる範囲では、
  // 太陽高度の正弦がこの幅で一様に分布すると近似し、正の部分の平均を取る。
  const area = Math.min(1, R_EARTH * R_EARTH / (r * r)), width = Math.sqrt(Math.max(0, 1 - area));
  const daySide = elevation >= width ? elevation : elevation <= -width ? 0 : (elevation + width) ** 2 / (4 * width);
  const earthLight = area * daySide;
  if (inside) {
    const sunDir = _b.set(rightS.dot(sunDirS), fwdS.dot(sunDirS), elevation);
    cupola.setEarthLight(daySide, { earthLight, sunDir, sunLight, limbHeight });
    inner.update(realDt, time, { earthLight });
  }
  // 地球の夜側の街明かりと大気光。外から見る時だけ、機体の輪郭が読める強さに持ち上げる。
  // 地球照が増すにつれて夜光を引く。合計は太陽高度に対して単調に増える。
  const night = cam === 'chase' ? Math.max(0, 1 - daySide / 0.25) ** 2 : 0;
  // 影を作る範囲: キューポラの中は目のまわりだけ（窓枠の影）。モジュールの中からは、窓の外の機体が入る広さ
  lighting.update({
    sunDir: sunDirS, sunLight, limbHeight, earthDir: earthDirS, earthLight: earthLight + 0.10 * area * night, ambient: 0,
    center: inside ? _a.set(0, 0, 0) : _a.copy(station.focus).applyQuaternion(attitude), radius: inCupola ? 4 : inside ? 14 : station.radius,
  });
  // 食の中だけ太陽の平行光を月に回す。月の出入りは ISS から判定し、月明かりの影は省く。
  if (cam === 'chase' && sunLight === 0) {
    const moon = _b.subVectors(bodies.position(MOON), craftS);
    const length = moon.length();
    if (length > 0) {
      moon.divideScalar(length);
      const visible = THREE.MathUtils.smoothstep(moon.dot(upS) + Math.sqrt(Math.max(0, 1 - area)), 0, 0.01);
      const fade = THREE.MathUtils.smoothstep(-limbHeight, 30000, 90000);
      if (visible > 0) {
        const { sun } = lighting;
        sun.position.copy(sun.target.position).addScaledVector(moon, station.radius * 4);
        const light = bodies.moonLight;
        sun.color.setRGB(0.85 * light.x, 0.91 * light.y, light.z);
        sun.intensity = 3 * visible * fade;
      }
    }
  }

  view.hideLabels = inside;

  // ---- 軌道の線（前後 半周ずつ。慣性系での道筋）と、遠くから見た時の機体の印 ----
  const far = overview || chase.dist > 4000;
  const lines = !inside && settings.trails;
  if (lines) rebuildOrbit();
  for (const l of [pastLine, aheadLine]) { l.position.copy(craftS); l.visible = lines; }
  marker.position.copy(craftS);
  marker.visible = far;
  if (far && settings.labels) labels.place(craftLabel, craftS, camera, engine.width, engine.height, 10, 1); else labels.hide(craftLabel);
  // 観測地点（「地表」タブで選んだ場所）の名前を、地表に出す。地球の向こう側にある時は出さない。
  // キューポラの中でも出す（上空を通る時に、どこがその場所かが分かるように。窓枠に重なることはある）。
  // モジュールの中では出さない（壁の向こうの地表の名前が、手前に浮いて見える）
  if (settings.labels && (!inside || inCupola)) {
    surfaceDirection(earthMatrix(sys.t, _M), S.lat, S.lon, _v3);
    const earthPos = bodies.position(EARTH), R = bodies.radius[EARTH];
    _b.set(_v3[0], _v3[2], -_v3[1]);
    const seen = _c.subVectors(camera.position, earthPos).dot(_b) > R * 1.0005;
    if (seen) labels.place(placeLabel, _c.copy(earthPos).addScaledVector(_b, R), camera, engine.width, engine.height, 4, 0.9);
    else labels.hide(placeLabel);
  } else labels.hide(placeLabel);

  // ---- 計器 ----
  telemetryTimer -= realDt;
  if (telemetryTimer <= 0) { telemetryTimer = 0.2; updateHud(); }
}

// 軌道の線の点を打つ時刻: 機体の時刻から ± ORBIT_OFFS[j] 秒（0.02 秒から、5% ずつ間隔を広げて半周まで）。
// 近くほど細かいので、数十 m まで寄っても折れ線に見えない。頂点は「機体からの相対位置」で持つ
// （地球からの位置のままだと、GPU の単精度の計算で線が機体から外れて跳ね回る。js/mission/view.js の rebuildPath と同じ）
const ORBIT_OFFS = [];
for (let j = 0, s = 0; s < PERIOD / 2; j++) { s = 0.02 * (Math.pow(1.05, j) - 1) / 0.05; ORBIT_OFFS.push(Math.min(s, PERIOD / 2)); }
let orbitBuiltT = NaN;
function rebuildOrbit() {
  const t = sys.t;
  if (t === orbitBuiltT) return;
  orbitBuiltT = t;
  const a = orbitAttr.array, n = ORBIT_OFFS.length;
  // 並び: 半周前 … 機体 … 半周先（早送りで移っている間は、線も止めたまま）
  if (S.jump) return;
  for (let i = 0; i < 2 * n - 1; i++) {
    const j = i - (n - 1);
    mod.issStateAt(t + Math.sign(j) * ORBIT_OFFS[Math.abs(j)], _ys);
    a[i * 3] = (_ys[0] - y[0]) * M2U; a[i * 3 + 1] = (_ys[2] - y[2]) * M2U; a[i * 3 + 2] = -(_ys[1] - y[1]) * M2U;
  }
  orbitAttr.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// 船内の移動
// ---------------------------------------------------------------------------
// 目は、決まった道筋（モジュールの軸と、ハッチをくぐる線。線分の集まり）の上だけを動く。進む向きは、見ている向きで決める:
// いまいる線分の 2 つの向きのうち、視線に近い方へ進む。線分の端（分かれ道）では、そこから出ている線分のうち、
// 視線にいちばん近いものへ乗り移る。真横を見ている時は、進まない（壁へは入れない）
const _look = new THREE.Vector3(), _out = new THREE.Vector3();
const TURN_MIN = 0.3;                // 進める向きと認める、視線との向きの近さ（内積。約 73° より内側）
// 船内でクリックした所へ進んでいる時の行き方（js/mission/issRoute.js）。W・S などを押すと、その場でやめる
let route = null;
let press = null, click = null;      // 押している途中の場所と、次のコマで判定するクリック（画面の px）
const ROUTE_MIN = 0.4;               // これより近い所 [m] は、動かない（すぐ横の壁を押しただけ）
const _ray = new THREE.Raycaster();
/**
 * 画面の点（左上からの px）に見えている所の、いちばん近くまで、道筋をたどって進み始める。窓を押したら、その窓の前へ。
 * カメラと機体の置き場所が、いまの目の位置に揃った後（update の中）で呼ぶ
 */
function walkTo(px, py) {
  // 近景・船内のシーンは、目が原点（update）。投影の行列から、その点を通る向きを作る
  const P = camera.projectionMatrix.elements;
  const nx = px / engine.width * 2 - 1, ny = 1 - py / engine.height * 2;
  _ray.ray.origin.set(0, 0, 0);
  _ray.ray.direction.set((nx + P[8]) / P[0], (ny + P[9]) / P[5], -1).normalize().applyQuaternion(camera.quaternion);
  inner.group.updateMatrixWorld(true);
  cupola.group.updateMatrixWorld(true);
  const hit = _ray.intersectObjects([inner.group, cupola.group], true)[0];
  if (!hit) return;
  const to = nearestOnRails(rails, hit.point.applyQuaternion(_q.copy(attitude).invert()).add(eyeM));
  if (!route && !(findRoute(rails, walk, to)?.length >= ROUTE_MIN)) return;
  route = goTo(rails, { seg: walk.seg, s: walk.s }, to, route);
  walk.v = 0;
}
/** 進む（+1）・下がる（−1）・止まる（0）の入力。進む・下がるを押したら、クリックした所への移動はその場でやめる */
function setWalk(input, fast = false) {
  walk.input = input;
  if (input) { walk.fast = fast; route = press = click = null; }
}
function stepWalk(dt) {
  if (route) {
    const done = stepRoute(rails, route, dt);
    walk.seg = route.seg; walk.s = route.s;
    if (done) route = null;
    placeEye();
    return;
  }
  const target = walk.input * (walk.fast ? WALK_FAST : WALK_SPEED);
  walk.v += (target - walk.v) * Math.min(1, dt * 7);
  if (Math.abs(walk.v) < 0.004) { walk.v = 0; return; }
  // 視線（機体の座標）。下がる時は、その反対を「進む向き」とする
  _look.set(0, 0, -1).applyQuaternion(camera.quaternion).applyQuaternion(_q.copy(attitude).invert());
  if (walk.v < 0) _look.negate();
  let rem = Math.abs(walk.v) * dt;
  for (let it = 0; it < 4 && rem > 1e-6; it++) {
    let r = rails[walk.seg], sgn;
    const atA = walk.s <= 1e-6, atB = walk.s >= r.len - 1e-6;
    if (atA || atB) {
      // 分かれ道: ここから出ている線分のうち、視線にいちばん近いものへ
      const v = atA ? r.a : r.b;
      let best = -1, bestEnd = 0, bestDot = TURN_MIN;
      for (let k = 0; k < rails.length; k++) {
        for (let end = 0; end < 2; end++) {
          const q = rails[k];
          if ((end ? q.b : q.a).distanceToSquared(v) > 1e-6) continue;
          const d = _out.copy(q.dir).multiplyScalar(end ? -1 : 1).dot(_look);
          if (d > bestDot) { bestDot = d; best = k; bestEnd = end; }
        }
      }
      if (best < 0) { walk.v = 0; break; }
      walk.seg = best; r = rails[best];
      walk.s = bestEnd ? r.len : 0;
      sgn = bestEnd ? -1 : 1;
    } else {
      const d = r.dir.dot(_look);
      if (Math.abs(d) < TURN_MIN) { walk.v = 0; break; }
      sgn = d > 0 ? 1 : -1;
    }
    const room = sgn > 0 ? r.len - walk.s : walk.s, step = Math.min(rem, room);
    walk.s += sgn * step;
    rem -= step;
  }
  placeEye();
}
function placeEye() {
  const r = rails[walk.seg];
  eyeM.copy(r.a).addScaledVector(r.dir, walk.s);
}
/** その場で止まる（視点を変えた・別の場所へ移った時） */
function stopWalk() { walk.input = 0; walk.v = 0; route = press = click = null; }
/** 目を、点 p にいちばん近い道筋の上の点へ置く */
function snapToRail(p) {
  const n = nearestOnRails(rails, p);
  walk.seg = n.seg; walk.s = n.s;
  walk.v = 0; route = press = click = null;
  placeEye();
}
/** 船内の場所（places の id）へ移る。向きと画角も、その場所の既定に合わせる */
function goPlace(id) {
  const p = places.find(x => x.id === id) ?? places[0];
  snapToRail(p.eye);
  head.az = p.az; head.tilt = p.tilt; head.fov = HEAD_FOV;
  markPlace();
}
/**
 * いまいる場所。一覧の選択表示と、計器に使う。範囲（zone）を持つ場所は、目がその中にいる時だけ選ぶ
 * （分かれ道のそばでは、代表点への距離だけで選ぶと、隣の部屋の名前になることがある）。ほかは、目にいちばん近い場所
 */
function currentPlace() {
  const inZone = places.find(p => p.zone?.containsPoint(eyeM));
  if (inZone) return inZone;
  let best = places[0], bd = Infinity;
  for (const p of places) {
    if (p.zone) continue;
    const d = p.eye.distanceToSquared(eyeM);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
function markPlace() {
  const id = currentPlace().id;
  for (const b of $('issPlaces').children) b.classList.toggle('active', b.dataset.place === id);
}

// ---------------------------------------------------------------------------
// 出来事の探索（その場で計算する）: 地球の影の出入り、観測地点の上空
// ---------------------------------------------------------------------------
const lit = t => { mod.issStateAt(t, _ys); return mod.sunlight(_ys, sunEcl); };
/**
 * t0 より後で、最初に地球の影へ出入りする時刻。太陽の向きは、いまの向きで代表させる（数時間では 0.1° ほどしか動かない）。
 * @param {'rise'|'set'|null} kind 探す向き（null ならどちらでも）
 * @returns {{t:number, kind:'rise'|'set'}|null} 2 周ぶん探して無ければ null（軌道の全周に日が当たっている時期）
 */
function nextShadowEvent(t0, kind = null) {
  const STEP = 10;
  let prev = lit(t0) >= 0.5;
  for (let t = t0 + STEP; t <= t0 + 2 * PERIOD; t += STEP) {
    const cur = lit(t) >= 0.5;
    if (cur !== prev && (!kind || kind === (cur ? 'rise' : 'set'))) {
      let lo = t - STEP, hi = t;
      for (let k = 0; k < 12; k++) { const mid = (lo + hi) / 2; if ((lit(mid) >= 0.5) === cur) hi = mid; else lo = mid; }
      return { t: hi, kind: cur ? 'rise' : 'set' };
    }
    prev = cur;
  }
  return null;
}
/**
 * 直下点と、地点（緯度・経度 [度]）の間の、地表に沿った距離 [m]。直下点の緯度も地図の緯度（楕円体の法線の角）で測る
 * （地心から測った緯度のまま比べると、中緯度で 約 20 km ずれる。計器・地表モードの ISS と同じ測り方）
 */
function groundDistance(t, lat, lon) {
  mod.issStateAt(t, _ys);
  const g = mod.geodetic(t, _ys);
  const c = Math.sin(lat * DEG) * Math.sin(g.lat * DEG)
    + Math.cos(lat * DEG) * Math.cos(g.lat * DEG) * Math.cos((lon - g.lon) * DEG);
  return Math.acos(Math.max(-1, Math.min(1, c))) * R_EARTH;
}
const PASS_RADIUS = 300e3;           // 「上空を通る」と数える、直下点までの距離 [m]（地上から見て、高さ 約 50° より上を通る）
const PASS_DAYS = 14;
/** t0 より後で、直下点が地点から PASS_RADIUS 以内を通る、最初の時刻（いちばん近づく時）と、その距離 */
function nextPass(t0, lat, lon) {
  const STEP = 20;
  let d0 = groundDistance(t0, lat, lon), d1 = groundDistance(t0 + STEP, lat, lon);
  for (let t = t0 + 2 * STEP; t <= t0 + PASS_DAYS * DAY; t += STEP) {
    const d2 = groundDistance(t, lat, lon);
    if (d1 < PASS_RADIUS * 1.4 && d1 <= d0 && d1 <= d2) {
      // いちばん近づく時を、3 分割で詰める
      let lo = t - 2 * STEP, hi = t;
      for (let k = 0; k < 24; k++) {
        const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
        if (groundDistance(m1, lat, lon) < groundDistance(m2, lat, lon)) hi = m2; else lo = m1;
      }
      const tc = (lo + hi) / 2, d = groundDistance(tc, lat, lon);
      if (d < PASS_RADIUS) return { t: tc, distance: d };
    }
    d0 = d1; d1 = d2;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 計器
// ---------------------------------------------------------------------------
const pad2 = n => String(Math.floor(n)).padStart(2, '0');
const fmtLatLon = (lat, lon) => `${lat >= 0 ? '北緯' : '南緯'} ${Math.abs(lat).toFixed(1)}°　${lon >= 0 ? '東経' : '西経'} ${Math.abs(lon).toFixed(1)}°`;
// 日付だけの表示（データの区切りは 0 時 TDB で、UTC では前の日の 23:58:51 になるので、1 時間ずらして読む）
const fmtDay = t => new Date(simToUnixMs(t) + 3600e3).toISOString().slice(0, 10);
function updateHud() {
  const t = sys.t;
  const info = mod.issInfo(t, sunEcl);
  $('issPlace').textContent = fmtLatLon(info.lat, info.lon);
  const rows = [];
  const row = (k, v) => rows.push(`<dt>${k}</dt><dd>${v}</dd>`);
  row('高度', `${(info.altitude / 1000).toFixed(1)} km`);
  row('速さ', `${(info.speed / 1000).toFixed(2)} km/s（時速 ${(Math.round(info.speed * 3.6 / 100) * 100).toLocaleString()} km）`);
  row('1 周', `約 ${Math.round(info.period / 60)} 分`);
  // 地球の影の出入り（次の 1 回を覚えておき、過ぎたら探し直す）
  if (!S.jump) {
    if (!shadowEvent || !(t >= shadowEvent.from && (shadowEvent.t === null || t < shadowEvent.t))) {
      const e = nextShadowEvent(t);
      shadowEvent = { from: t, t: e ? e.t : null, kind: e?.kind ?? null, until: t + PERIOD / 4 };
    } else if (shadowEvent.t === null && t > shadowEvent.until) shadowEvent = null;
  }
  const sunlit = info.sunlit >= 0.5;
  let light = sunlit ? '日なた' : '地球の影';
  if (shadowEvent?.t != null && !S.jump) {
    const s = Math.max(0, shadowEvent.t - t);
    light += ` ・ ${shadowEvent.kind === 'rise' ? '日の出' : '日の入り'}まで ${Math.floor(s / 60)}:${pad2(s % 60)}`;
  }
  row('日照', light);
  const R = mod.ISS_RANGE;
  row('軌道', !info.inRange ? '目安（データの範囲の外）' : info.predicted ? '予報' : '実績');
  $('issTelemetry').innerHTML = rows.join('');
  if (cam === 'inside') markPlace();
  $('issNote').textContent = !info.inRange
    ? `この日時は、軌道のデータの範囲（${fmtDay(R.start)} 〜 ${fmtDay(R.end)}）の外です。高度と軌道の傾きはそれらしいですが、軌道の上のどこにいるかは目安です。`
    : info.predicted ? `軌道のデータを作った日（${fmtDay(R.predictedFrom)}）より先の予報です。先の日付ほど、実際の位置とのずれが大きくなります。`
      : '';
  const name = placeName();
  if (placeLabel.el.textContent !== name) placeLabel.el.textContent = name;
  if ($('issPassName').textContent !== name) $('issPassName').textContent = name;
}

// ---------------------------------------------------------------------------
// 始める・終える・出来事へ移る
// ---------------------------------------------------------------------------
function build3d() {
  station = mod.createIss();
  cupola = mod.createCupola({ open: true });       // 背中の側は、トランクウィリティへ続く開口
  cupola.group.visible = false;
  lighting = createLocalLighting({ earthHemisphere: true });
  // タッチ端末（スマホ・タブレット）では影を切る（描画が倍近く重くなるため）
  if (coarse) lighting.setShadows(false);
  localScene.add(station.group, cupola.group, lighting.group);
  // モジュールの中には外の直射光を当てないので、船内のシーンに置く。
  inner = mod.createStationInterior();
  engine.innerScene.add(inner.group);
  rails = inner.rails.map(r => ({ a: r.a.clone(), b: r.b.clone(), len: r.a.distanceTo(r.b), dir: r.b.clone().sub(r.a).normalize() }));
  places = inner.places;
  for (const p of places) {
    const b = document.createElement('button');
    b.dataset.place = p.id;
    b.textContent = p.name;
    b.addEventListener('click', () => goPlace(p.id));
    $('issPlaces').appendChild(b);
  }
  goPlace('cupola');

  // 軌道の線: 通った側は明るく、これから通る側は淡く。2 本の線は同じ頂点を使い、描く範囲だけが違う
  const n = ORBIT_OFFS.length;
  orbitAttr = new THREE.BufferAttribute(new Float32Array((2 * n - 1) * 3), 3);
  orbitAttr.setUsage(THREE.DynamicDrawUsage);
  const mk = (color, opacity, first, count) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', orbitAttr);
    g.setDrawRange(first, count);
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
    line.frustumCulled = false;
    line.visible = false;
    engine.scene.add(line);
    return line;
  };
  pastLine = mk(0xffc266, 0.9, 0, n);
  aheadLine = mk(0x5f7896, 0.6, n - 1, n);
  // 遠くから見た時の機体の印（画面上で一定の大きさの光点）
  marker = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3)),
    new THREE.PointsMaterial({ color: new THREE.Color(3, 2.2, 1.2), size: 7, sizeAttenuation: false, depthTest: false, transparent: true }));
  marker.frustumCulled = false;
  marker.visible = false;
  engine.scene.add(marker);
  craftLabel = labels.add('ISS', 'craft', () => (cam === 'orbit' ? enterFromOverview() : setCam('chase')));
  placeLabel = labels.add(placeName(), 'compass', null);
}

/**
 * @param {'chase'|'inside'|'orbit'} name
 * @param {{glide?: boolean}} [o] glide: 「外から」を引ききった所から、今の絵のまま続けて軌道全体へ移る
 */
function setCam(name, o = {}) {
  cam = name;
  for (const b of $('issCams').querySelectorAll('button')) b.classList.toggle('active', b.dataset.cam === name);
  $('issInside').classList.toggle('hidden', name !== 'inside');
  $('iss').classList.toggle('inside', name === 'inside');      // 狭い画面では、船内の間は外の位置の数値を隠す（css）
  stopWalk();
  if (!active) return;
  glideIn.cancel();
  view.controlsCamera = name !== 'orbit';
  controls.enabled = name === 'orbit';
  if (name === 'orbit') {
    // 地球を中心に、軌道の輪が収まる距離から。ISS のいる側の、軌道面から少し外れた向きから見る
    // glide: カメラはその場から、注視点を ISS から地球へ、画面の上を黄道の北へ寄せながら、同じ構図へ移る
    // （移る間のホイールは、着く距離に効く。js/app.js の setFocus の glide）
    const target = o.glide ? new THREE.Vector3().copy(craftS).addScaledVector(_b.copy(station.focus).applyQuaternion(attitude), M2U) : null;
    if (!o.glide) camera.up.set(0, 1, 0);
    setFov(50);
    camera.near = 0.001; camera.updateProjectionMatrix();
    bodies.place(sys);
    compute(true);
    if (o.glide) {
      // 着く所: 今のカメラの方位のまま、地球の中心からの距離を GLIDE_OUT 倍に（縮尺を一気に変えない。その先は、ホイールで引く）
      const from = camera.position.clone().sub(bodies.position(EARTH));
      app.setFocus('body', EARTH, { from: from.clone().normalize(), dist: from.length() * GLIDE_OUT, dur: 1.6, glide: { target } });
    } else {
      const from = _a.copy(upS).addScaledVector(rightS, -0.55).addScaledVector(fwdS, -0.25);
      app.setFocus('body', EARTH, { from, dist: bodies.radius[EARTH] * 4.4, quick: true });
    }
  } else {
    S.focus = null; app.cancelFly();      // 軌道へ移る途中で戻った時、移動の演出を残さない
    app.hooks.onFocus();
  }
}

/** 出来事へ移る: 'now'（現在）・'rise'（次の日の出）・'set'（次の日の入り）・'pass'（観測地点の上空） */
function go(what) {
  glideIn.cancel();      // 寄る途中で時刻を飛ばしたら、前の構図からの補間を残さない
  if (what === 'now') {
    const now = app.nowSim(), R = mod.ISS_RANGE;
    app.jumpTo(now, { instant: true });
    app.setSpeedLog(SPEED_REAL);
    app.setRunning(true, 1);
    if (now > R.end) toast(`軌道のデータは ${fmtDay(R.end)} までです。現在の位置は目安です`, 6000);
    return;
  }
  compute(true);
  if (what === 'rise' || what === 'set') {
    const e = nextShadowEvent(sys.t + 5, what);
    if (!e) { toast('いまは、軌道の全周に日が当たっている時期です（太陽が軌道面から大きく外れる、年に数回の時期）', 7000); return; }
    // 太陽が地球の縁にかかる 40 秒前から、キューポラで太陽の出る（沈む）向きを見る
    app.jumpTo(e.t - 40, { instant: true });
    app.setSpeedLog(SPEED_REAL);
    app.setRunning(true, 1);
    bodies.place(sys);
    compute(true);
    setCam('inside');
    goPlace('cupola');
    head.az = Math.atan2(sunDirS.dot(rightS), sunDirS.dot(fwdS));
    head.tilt = 1.08; head.fov = 60;
  } else if (what === 'pass') {
    const name = placeName();
    if (Math.abs(S.lat) > 51.9 + PASS_RADIUS / R_EARTH / DEG) {
      toast(`ISS の軌道の傾きは 51.6° なので、緯度の高い ${name} の上空は通りません`, 6000);
      return;
    }
    const p = nextPass(sys.t + 60, S.lat, S.lon);
    if (!p) { toast(`${PASS_DAYS} 日先まで探しましたが、${name} の上空（${PASS_RADIUS / 1000} km 以内）を通る時が見つかりませんでした`, 6000); return; }
    // いちばん近づく 70 秒前（約 540 km 手前）から、キューポラで進む先を見下ろす
    app.jumpTo(p.t - 70, { instant: true });
    app.setSpeedLog(SPEED_REAL);
    app.setRunning(true, 1);
    setCam('inside');
    goPlace('cupola');
    head.az = 0; head.tilt = 0.75; head.fov = HEAD_FOV;
    toast(`${name} から ${Math.round(p.distance / 1000)} km の所を通ります（70 秒後）`, 6000);
  }
  shadowEvent = null;
}

function activate(o = {}) {
  if (!active) {
    if (S.mission && S.mission !== view) S.mission.close();
    if (S.surface) app.setSurface(false);
    if (S.galaxy) app.setGalaxyScale(false);
    app.cancelApproach();
    saved = { real: settings.real, speedLog: S.speedLog, fov: camera.fov };
    if (!station) build3d();
    setLamp(o.lamp !== '0', true);
    active = true;
    haveState = false; lastT = NaN; shadowEvent = null;
    S.mission = view;
    S.focus = null; app.hooks.onFocus();
    // 実スケールに固定する（誇張した大きさだと、地球が軌道より大きくなる。スイッチは、終えるまで押せなくする）
    app.setSetting('real', true);
    app.hooks.onSurface();
    lighting.group.visible = true;
    // 地球の画像を 8K にする（高度 400 km からは、2K の画像では海岸線がにじむ）。スマホ・タブレットでは、読み込む量と
    // メモリーを考えて、そのまま（「高画質」のスイッチで選べる）
    if (!coarse) bodies.setEarthDetail(true);
    $('iss').classList.remove('hidden');
    selectTab('mission');
    const R = mod.ISS_RANGE;
    $('issData').textContent = `軌道のデータ: ${fmtDay(R.start)} 〜 ${fmtDay(R.end)}（${fmtDay(R.predictedFrom)} より先は予報）`;
  }
  collapseIfNarrow();        // 狭い画面では、下のシートを畳んで絵を見せる
  // 日時: 指定があればそこへ。無ければ、いまの日時のまま（軌道のデータの範囲の外なら、現在へ移る）
  const R = mod.ISS_RANGE;
  if (o.t != null) app.jumpTo(o.t, { instant: true });
  else if (!o.keepTime && !(sys.t >= R.start && sys.t <= R.end)) {
    const now = app.nowSim();
    app.jumpTo(now >= R.start && now <= R.end ? now : R.predictedFrom, { instant: true });
    toast(`軌道のデータのある範囲（${fmtDay(R.start)} 〜 ${fmtDay(R.end)}）へ移りました`, 6000);
  }
  // 速さ: 共有リンクの指定があれば、ISS の上限（MAX_SPEED_LOG）の中で戻す。無ければ実時間
  app.setSpeedLog(o.speedLog != null ? Math.min(MAX_SPEED_LOG, o.speedLog) : SPEED_REAL);
  app.setRunning(!o.pause, 1);
  bodies.place(sys);
  compute(true);
  // 'cupola' は、船内がキューポラだけだった時の呼び名（古い共有リンク）
  setCam(o.cam === 'cupola' ? 'inside' : ['chase', 'inside', 'orbit'].includes(o.cam) ? o.cam : 'chase');
  if (o.cam === 'cupola') goPlace('cupola');
  if (o.go) go(o.go);
}

function close() {
  if (!active) return;
  active = false;
  S.mission = null;
  engine.localActive = false;
  engine.innerActive = false;
  stopWalk();
  // 近景のシーンは、地表モードの地面とアルテミス II も使うので、隠しておく
  for (const o of [station, cupola, lighting]) o.group.visible = false;
  for (const o of [pastLine, aheadLine, marker]) o.visible = false;
  labels.hide(craftLabel); labels.hide(placeLabel);
  bodies.setEarthDetail(false);
  $('iss').classList.add('hidden');
  controls.enabled = true;
  camera.up.set(0, 1, 0);
  camera.fov = saved.fov; camera.near = 0.001; camera.updateProjectionMatrix();
  S.focus = null; app.hooks.onFocus();
  app.setSetting('real', saved.real);
  app.hooks.onSurface();
  app.setSpeedLog(saved.speedLog);
  app.resetView(true);
}

/** データとモデルを読んでから（まだなら）、ISS の表示を始める。o: { t, cam, pause, go, keepTime, lamp } */
async function start(o = {}) {
  if (!mod) {
    $('issStart').disabled = true;
    toast('ISS の軌道のデータを読み込んでいます…', 4000);
    try { await load(); } catch (e) {
      console.error(e);
      toast('ISS のデータを読み込めませんでした', 6000);
      loading = null;
      return;
    } finally { $('issStart').disabled = false; }
  }
  activate(o);
}

/** アプリに渡す窓口（js/app.js のメインループが呼ぶ。形は js/mission/view.js の view と同じ） */
const view = {
  controlsCamera: true, hideLabels: false, sky: null,
  beforeStep() { if (S.speedLog > MAX_SPEED_LOG) app.setSpeedLog(MAX_SPEED_LOG); },
  updateCamera, update, close,
  /** カメラを手放す（天体の名前を押して注目した時に、js/app.js の setFocus が呼ぶ）。ISS の表示は続く */
  freeCamera() {
    cam = 'orbit';
    for (const b of $('issCams').querySelectorAll('button')) b.classList.toggle('active', b.dataset.cam === 'orbit');
    $('issInside').classList.add('hidden');
    $('iss').classList.remove('inside');
    stopWalk();
    view.controlsCamera = false;
    controls.enabled = true;
    camera.up.set(0, 1, 0);
    setFov(50);
    camera.near = 0.001; camera.updateProjectionMatrix();
  },
  /** 視点を 1 つの軸のまわりだけ回す（画面のつまみ・矢印キーから。js/app.js の rotateView が呼ぶ） */
  rotate(dAz, dEl) {
    if (cam === 'chase') {
      chase.az += dAz;
      chase.el = Math.max(-1.45, Math.min(1.45, chase.el + dEl));
    } else {
      head.az += dAz;
      head.tilt = Math.max(0, Math.min(TILT_MAX, head.tilt + dEl));
    }
  },
  /** いまの視点の向き（js/app.js の viewAngles と同じ形） */
  angles() {
    return cam === 'chase' ? { theta: chase.az, phi: Math.PI / 2 - chase.el, el: chase.el }
      : { theta: -head.az, phi: Math.PI - head.tilt, el: head.tilt - Math.PI / 2 };
  },
  /** 共有リンクに、ISS の表示と視点を載せる（js/ui/panel.js が呼ぶ。読むのは下の initIss） */
  share(qp) {
    qp.set('iss', '1');
    qp.set('icam', cam);
    if (cam === 'chase') { qp.set('iaz', chase.az.toFixed(2)); qp.set('iel', chase.el.toFixed(2)); qp.set('izoom', chase.dist.toFixed(0)); }
    else if (cam === 'inside') {
      qp.set('iaz', head.az.toFixed(2)); qp.set('iel', head.tilt.toFixed(2)); qp.set('izoom', head.fov.toFixed(0));
      qp.set('ieye', [eyeM.x, eyeM.y, eyeM.z].map(v => v.toFixed(2)).join(','));
      if (!cabinLamp) qp.set('ilamp', '0');
    }
  },
  /** 右下の一言（いまの視点でできる操作。js/ui/panel.js が読む） */
  hint() {
    return cam === 'inside' ? 'クリックした所へ進む ・ ドラッグで見回す' : null;
  },
};
/** 船内で、真下から見上げられる角度の上限（真上の少し手前まで） */
const TILT_MAX = Math.PI - 0.12;
const DIST_MIN = 25, DIST_MAX = 3e5;
// 引ききった所からさらに引いて「軌道全体」へ移る時に止まる距離（地球の中心からのカメラの距離の倍率）。縮尺を一気に変えない
const GLIDE_OUT = 1.3;
// 共有リンクから戻す「外から」の距離の上限 [m]。「軌道」から寄ってきた途中は、操作の上限 DIST_MAX より遠いことがある
const DIST_SHARE_MAX = 1e8;

// ---------------------------------------------------------------------------
// 画面の部品とのつなぎ
// ---------------------------------------------------------------------------
export function initIss() {
  $('issStart').addEventListener('click', () => start());
  $('issClose').addEventListener('click', close);
  $('issLamp').addEventListener('change', e => setLamp(e.target.checked));
  for (const b of $('issCams').querySelectorAll('button')) b.addEventListener('click', () => setCam(b.dataset.cam));
  for (const b of $('issSteps').querySelectorAll('button')) b.addEventListener('click', () => start({ go: b.dataset.go, keepTime: true }));

  // 船内の移動: W・S のキーか、「進む」「下がる」のボタンを押している間だけ動く（離すと止まる）
  const walking = () => active && cam === 'inside';
  const typing = t => t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox'));
  window.addEventListener('keydown', e => {
    if (!walking() || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'w' || k === 's') { setWalk(k === 'w' ? 1 : -1, e.shiftKey); e.preventDefault(); }
  });
  window.addEventListener('keyup', e => {
    const k = e.key.toLowerCase();
    if (k === 'w' || k === 's') walk.input = 0;
  });
  window.addEventListener('blur', () => { walk.input = 0; });
  for (const b of $('issWalk').querySelectorAll('button')) {
    const stop = () => { walk.input = 0; };
    b.addEventListener('pointerdown', e => { if (!walking()) return; setWalk(Number(b.dataset.walk), e.shiftKey); b.setPointerCapture(e.pointerId); });
    b.addEventListener('pointerup', stop);
    b.addEventListener('pointercancel', stop);
    b.addEventListener('lostpointercapture', stop);
  }

  // 視点の操作（外から: ドラッグで回す・ホイールで距離。船内: ドラッグで見回す・ホイールで画角）
  const cv = engine.renderer.domElement;
  // 「軌道全体」で、ISS を指して寄ったら「外から」へ（js/mission/glideIn.js）
  // 2 本指で寄った時は、置いている指を、下の「外から」の操作へ引き継ぐ（指を離さずに、続けて寄れる）
  watchPointAndZoom(cv, () => active && cam === 'orbit', () => craftS, camera, touches => {
    enterFromOverview();
    for (const t of touches) pointers.set(t.id, { x: t.x, y: t.y });
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  const pointers = new Map();
  let lastX = 0, lastY = 0, pinch = 0;
  // 船内で、動かさずに短く押した時（クリック・タップ）だけ、そこへ進む（判定は次のコマの update で）
  const moved = e => Math.hypot(e.clientX - press.x, e.clientY - press.y) > (coarse ? 10 : 5);
  const using = () => active && cam !== 'orbit';
  cv.addEventListener('pointerdown', e => {
    if (!using()) return;
    press = pointers.size === 0 && e.button === 0 && walking() ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cv.setPointerCapture(e.pointerId);
    lastX = e.clientX; lastY = e.clientY;
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  const zoom = f => {
    if (cam === 'chase') {
      // 引ききった所からさらに引いたら、軌道全体へ続けて移る
      if (f > 1 && chase.dist >= DIST_MAX * 0.999) { setCam('orbit', { glide: true }); return; }
      chase.dist = Math.max(DIST_MIN, Math.min(Math.max(DIST_MAX, chase.dist), chase.dist * f));
    } else head.fov = Math.max(12, Math.min(95, head.fov * f));
  };
  cv.addEventListener('pointermove', e => {
    if (!using()) return;
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (press && moved(e)) press = null;
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0 && d > 0) zoom(pinch / d);
      pinch = d;
      return;
    }
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    if (cam === 'chase') {
      chase.az -= dx * 0.006;
      chase.el = Math.max(-1.45, Math.min(1.45, chase.el + dy * 0.006));
    } else {
      // 景色をつかんで動かす向き。真下に近いほど、左右のドラッグは「その場で回る」動きになる
      const k = (head.fov * DEG) / engine.height;
      head.az -= dx * k / Math.max(0.35, Math.sin(head.tilt));
      head.tilt = Math.max(0, Math.min(TILT_MAX, head.tilt + dy * k));
    }
  });
  const end = e => {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) { const [p] = pointers.values(); lastX = p.x; lastY = p.y; }
    pinch = 0;
  };
  cv.addEventListener('pointerup', e => {
    end(e);
    if (press && walking() && !moved(e) && e.timeStamp - press.t < 500) {
      const r = cv.getBoundingClientRect();
      click = { x: press.x - r.left, y: press.y - r.top };
    }
    press = null;
  });
  for (const type of ['pointercancel', 'lostpointercapture']) cv.addEventListener(type, e => { end(e); press = null; });
  cv.addEventListener('wheel', e => {
    if (!using()) return;
    e.preventDefault();
    zoom(Math.exp(Math.sign(e.deltaY) * 0.12));
  }, { passive: false });

  setCam('chase');
  // 共有リンク・確認用: iss=1 で、ISS の表示から始める。t=日時（無ければ現在）、icam=視点、iaz・iel・izoom=視点の向きと寄り、
  // ieye=x,y,z（船内の目の位置。機体の座標 [m]）か iplace=場所の名前、igo=rise / set / pass（その出来事へ移る）、
  // ilamp=0（船内灯を消す）、play=1（止めずに進める）。値は、数・決まった候補としてだけ読む
  const qp = new URLSearchParams(location.search);
  if (qp.get('iss') === '1') {
    const num = (k, lo, hi) => { const v = parseFloat(qp.get(k)); return qp.has(k) && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null; };
    const tMs = qp.has('t') ? Date.parse(qp.get('t')) : NaN;
    const t = Number.isFinite(tMs) && Math.abs(unixMsToSim(tMs)) < 200 * YEAR ? unixMsToSim(tMs) : app.nowSim();
    const goTo = ['rise', 'set', 'pass'].includes(qp.get('igo')) ? qp.get('igo') : null;
    // 速さ（speed）は js/ui/panel.js が範囲を切って S.speedLog に入れてある
    start({ t, speedLog: qp.has('speed') ? S.speedLog : null, cam: qp.get('icam'), lamp: qp.get('ilamp'), pause: qp.has('t') && qp.get('play') !== '1' && !goTo, go: goTo }).then(() => {
      if (!active) return;
      const az = num('iaz', -1e3, 1e3), el = num('iel', -1.45, TILT_MAX), z = num('izoom', 12, DIST_SHARE_MAX);
      if (cam === 'chase') {
        if (az != null) chase.az = az;
        if (el != null) chase.el = Math.min(1.45, el);
        if (z != null) chase.dist = Math.max(DIST_MIN, z);
      } else if (cam === 'inside') {
        // 目の位置（機体の座標）。道筋の上の、いちばん近い点へ寄せる
        const eye = (qp.get('ieye') ?? '').split(',').map(Number);
        if (eye.length === 3 && eye.every(v => Number.isFinite(v) && Math.abs(v) < 200)) { snapToRail(_c.set(eye[0], eye[1], eye[2])); markPlace(); }
        const place = qp.get('iplace');
        if (place && places.some(p => p.id === place)) goPlace(place);
        if (az != null) head.az = az;
        if (el != null) head.tilt = Math.max(0, el);
        if (z != null) head.fov = Math.min(95, z);
      } else if (cam === 'orbit') {
        // 「軌道」は自由な視点: 注目している天体と構図を、URL から戻す
        applySharedView(qp);
      }
      if (qp.get('ipause') === '1') app.setRunning(false);
    });
  }
  return {
    start, close, setCam, go, goPlace,
    get active() { return active; }, get camera() { return cam; },
    /** 確認用: 機体の位置（宇宙のシーンの座標） */
    get craftPosition() { return craftS; },
    /** 船内の、いまいる場所の名前と、目の位置（機体の座標 [m]）。確認用 */
    get place() { return inner && cam === 'inside' ? currentPlace().id : null; },
    get eye() { return [eyeM.x, eyeM.y, eyeM.z].map(v => Math.round(v * 100) / 100); },
    /** 確認用: 丸めない目の位置 [m]。歩いている間はコマごとに変わる（tools/e2e.mjs が、止まるのを待つのに使う） */
    get eyeExact() { return [eyeM.x, eyeM.y, eyeM.z]; },
    /** 確認用: 進む（+1）・下がる（−1）・止まる（0）の入力を入れる */
    walk(input) { setWalk(Math.sign(input)); },
  };
}
