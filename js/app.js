// アプリの中心: 物理の系・描画の部品・時間の進め方・カメラ（注目・地表モード）・現象の探索をまとめる。
// 画面の部品（js/ui/panel.js）は、ここが公開する関数と状態だけを使う。

import { Engine, THREE } from './render/engine.js';
import { Bodies } from './render/planets.js';
import { StarField } from './render/stars.js';
import { MilkyWay } from './render/milkyway.js';
import { SkyDome } from './render/sky.js';
import { SurfaceGround, GROUND_HORIZON_DIP, EYE_HEIGHT } from './render/ground.js';
import { CometVisuals } from './render/comets.js';
import { Trails, GALAXY_DIR } from './render/trails.js';
import { SUN_GALACTIC_MOTION, ECLIPTIC_TILT_DEG } from './sim/galaxy.js';
import { GalaxyView } from './render/galaxyView.js';
import { Labels } from './render/labels.js';
import { vecToScene, sceneToVec, M2U } from './render/coords.js';
import { NBody, PHYS_DT } from './sim/nbody.js';
import { ALL_BODIES, BODIES, COMETS, N_VISIBLE, SUN, EARTH, MOON } from './sim/bodies.js';
import { YEAR, DAY, DEG, AU, unixMsToSim } from './sim/constants.js';
import { earthMatrix, localFrame, directionToLatLon } from './sim/orientation.js';
import {
  OBS_EYE, searchAlignment, searchSolarEclipse, searchLunarEclipse, solarEclipseInfo, sunVisibleFraction, lunarEclipseInfo,
} from './sim/events.js';
import { $, toast, fmtDateJST } from './ui/dom.js';

// ---------------------------------------------------------------------------
// 部品
// ---------------------------------------------------------------------------
export const engine = new Engine($('stage'));
const { scene, camera, controls } = engine;

export const sys = new NBody(ALL_BODIES, COMETS);
sys.particleSources = N_VISIBLE;

export const bodies = new Bodies(engine);
export const stars = new StarField(scene, engine.renderer);
export const milkyway = new MilkyWay();
scene.add(milkyway.mesh);
export const sky = new SkyDome();
sky.mesh.visible = false;
scene.add(sky.mesh);
/** 地表モードの足元の地面（近景のシーンに置く。メートル単位） */
export const ground = new SurfaceGround();
engine.localScene.add(ground.mesh);
export const cometVis = new CometVisuals(scene, COMETS);
export const trails = new Trails(scene);
export const labels = new Labels($('labels'));

/** 既定の速さ: 1 秒 = 1 か月（地球が 12 秒で 1 周する。内惑星は目で追え、外惑星も動きが分かる） */
export const DEFAULT_SPEED_LOG = Math.log10(1 / 12);

/** 再生・視点の状態 */
export const S = {
  running: true,
  dir: 1,                    // 1 = 順方向、-1 = 逆再生
  speedLog: DEFAULT_SPEED_LOG, // log10(1 秒あたりに進む年数)
  jump: null,                // 移動中: { target, onArrive }
  focus: null,               // 注目: { type: 'body' | 'comet', i }
  surface: false,            // 地表モード
  lat: 35.68, lon: 139.77,   // 観測地点（既定は東京）
  yaw: 180 * DEG, pitch: 25 * DEG, fov: 70,   // 地表モードの視線（yaw は北から東回りの方位）
  lagging: false,            // 計算が追いつかず、指定の速さより遅く進んでいる
  search: null,              // 探索中のジェネレーター
  galaxy: null,              // 銀河スケールの表示（GalaxyView）。出している間だけ入る
};
/** 表示の設定（トグル） */
export const settings = {
  trails: true, labels: true, real: false, hiRes: false, stars: true, milkyway: true,
  constLines: false, asterisms: false, comets: true, galaxy: false,
  sky: true,                 // 地表モードで、大気（空の色・星のまたたき）を描く
};
/** 画面の部品が登録する、状態が変わった時の知らせ先 */
export const hooks = {
  onSettings: () => {}, onPlayState: () => {}, onFocus: () => {}, onSurface: () => {}, onSearch: () => {},
  onGalaxy: () => {},        // 銀河スケールの表示に入った・出た
  galaxyKey: null,           // 銀河スケールの表示の間のキー操作（処理したら true を返す）
};

const DEFAULT_CAM = new THREE.Vector3(0, 170, 360);      // 土星の軌道の手前までが入る距離
camera.position.copy(DEFAULT_CAM);
/** 地表モードで速すぎると空が回って目が回るので、入る時にここまで下げる（1 時間/秒） */
const SURFACE_MAX_SPEED_LOG = Math.log10(1 / (365.25 * 24));
/** 1 フレームに物理の計算へ使う時間の上限 [ms] */
const PHYS_BUDGET_MS = 11;

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------
export function setSetting(key, value) {
  if (settings[key] === value) return;
  settings[key] = value;
  applySetting(key);
  hooks.onSettings(key);
}
function applySetting(key) {
  const v = settings[key];
  switch (key) {
    case 'trails': trails.setVisible(v); break;
    case 'real':
      bodies.setRealScale(v);
      trails.setMoonVisible(v);
      // 大きさが変わったので、注目中ならその天体に合った距離へ、そうでなければ既定の視点へ
      if (!S.surface) { if (S.focus) setFocus(S.focus.type, S.focus.i, { quick: true }); else resetView(true); }
      break;
    case 'hiRes':
      if (v) $('hiResNote').textContent = '8K の画像を読み込み中…';
      $('hiResNote').classList.toggle('hidden', !v);
      bodies.setHiRes(v).then(ok => {
        if (!settings.hiRes) return;
        $('hiResNote').textContent = ok ? '' : '8K の画像を読み込めませんでした';
        $('hiResNote').classList.toggle('hidden', ok);
      });
      break;
    case 'stars': stars.setVisible(v); break;
    case 'milkyway': break;      // 毎コマの明るさの更新（frame）が、この設定を見て表示・非表示を決める
    case 'constLines': stars.constellations.visible = v; break;
    case 'asterisms': stars.asterisms.visible = v; break;
    case 'comets': trails.setCometsVisible(v); if (!v && S.focus?.type === 'comet') clearFocus(); break;
    case 'galaxy':
      trails.setGalaxy(v);
      if (v && S.galaxy) setGalaxyScale(false);       // らせんは太陽系の縮尺の絵なので、そちらへ戻る
      if (v && !S.surface && !S.mission && frames > 0) {
        // 進行方向を横から、波が何周ぶんか入る距離まで引いて見る
        if (!settings.trails) setSetting('trails', true);
        S.focus = null; hooks.onFocus();
        const side = new THREE.Vector3().crossVectors(GALAXY_DIR, _yUp).normalize();
        // 注視点は、太陽の後ろ（通ってきた側）へずらす。軌跡が画面の中央を横切るように
        startFly(side.multiplyScalar(6000).addScaledVector(_yUp, 600), 1.6, GALAXY_DIR.clone().multiplyScalar(-2800));
        const perYearAU = SUN_GALACTIC_MOTION.speed * 1000 * YEAR / AU;
        toast(`太陽系は銀河の中を秒速 約 ${Math.round(SUN_GALACTIC_MOTION.speed)} km で進む。地球が 1 周する間に 約 ${Math.round(perYearAU)} AU。`
          + `惑星の軌跡は、進行方向に引き伸ばされたゆるい波になる（黄道面は進行方向に対して 約 ${Math.round(ECLIPTIC_TILT_DEG)}° 傾いている）`, 12000);
      } else if (!v && frames > 0 && !S.surface && !S.mission) {
        resetView();
      }
      break;
  }
}

// ---------------------------------------------------------------------------
// 時間
// ---------------------------------------------------------------------------
export function setSpeedLog(v) {
  S.speedLog = Math.max(-7.5, Math.min(2, v));
  hooks.onPlayState();
}
export function setRunning(on, dir = S.dir) {
  S.running = on; S.dir = dir;
  if (on) S.jump = null;
  hooks.onPlayState();
}
export function togglePlay() {
  // 表示どおりに動く: 順再生中なら一時停止、それ以外（停止中・逆再生中）なら順方向で再生
  if (S.running && S.dir === 1 && !S.jump) setRunning(false);
  else setRunning(true, 1);
}
export function toggleReverse() {
  if (S.running && S.dir === -1 && !S.jump) setRunning(false);
  else setRunning(true, -1);
}
export const nowSim = () => unixMsToSim(Date.now());

/**
 * 指定の時刻へ移る。既定では、途中の動きを見せながら早送り（過去なら逆回し）する。
 * @param {number|(() => number)} target シミュレーション秒（関数なら、動き続ける目標。「現在」など）
 * @param {{instant?:boolean, onArrive?:() => void}} [o] instant: 途中を見せずにすぐ移る
 */
export function jumpTo(target, o = {}) {
  if (S.galaxy) setGalaxyScale(false);
  trails.clear();
  if (o.instant) {
    sys.advanceTo(typeof target === 'function' ? target() : target, PHYS_DT);
    bodies.place(sys);
    S.jump = null;
    o.onArrive?.();
    hooks.onPlayState();
    return;
  }
  S.jump = { target, onArrive: o.onArrive };
  hooks.onPlayState();
}
/** 現在の日時へ早送りして、実時間で進める */
export function goNow() {
  jumpTo(nowSim, { onArrive: () => { S.dir = 1; S.running = true; setSpeedLog(Math.log10(1 / YEAR)); } });
}
/** 元期（2000-01-01）の初期状態へ戻す */
export function resetAll() {
  if (S.mission) S.mission.close();
  if (S.galaxy) setGalaxyScale(false);
  sys.reset();
  S.jump = null; S.search = null;
  trails.clear();
  if (!S.surface) { S.focus = null; hooks.onFocus(); resetView(true); }
  hooks.onPlayState(); hooks.onSearch(null);
}

function stepSimulation(realDt) {
  let adv = 0, arriving = null;
  if (S.jump) {
    const target = typeof S.jump.target === 'function' ? S.jump.target() : S.jump.target;
    const rem = target - sys.t, absRem = Math.abs(rem);
    // 残りに比例した速さで詰める（遠い時は速く、近づくとなめらかに減速）。下限は 2 年/秒
    const want = Math.min(absRem, Math.max(absRem * Math.min(1, realDt * 3), 2 * YEAR * realDt));
    adv = Math.sign(rem) * want;
    if (want >= absRem) arriving = S.jump;
  } else if (S.running) {
    adv = realDt * Math.pow(10, S.speedLog) * YEAR * S.dir;
  }
  S.lagging = false;
  if (adv !== 0) {
    const steps = Math.ceil(Math.abs(adv) / PHYS_DT);
    const dt = adv / steps;
    // 軌跡の基準の原点を、このフレームの基準へ寄せる（注目中はその天体へ）
    if (trails.visible) {
      if (S.focus?.type === 'body') trails.rebase(trails.worldOf(sys.p, S.focus.i, _w1));
      else trails.rebase(trails.galaxy ? trails.galaxyDisp : _zero, 200);
    }
    // このフレームで点を打つ回数（早送りでも 64 回まで。ステップ全体へ等間隔に配る）
    const plots = trails.visible ? Math.min(Math.ceil(steps / 4), 64) : 0;
    let plotted = 0, done = 0;
    const t0 = performance.now();
    for (let k = 0; k < steps; k++) {
      sys.step(dt);
      trails.advanceGalaxy(dt / YEAR);
      done++;
      if (plotted < plots && (k + 1) >= Math.round((plotted + 1) * steps / plots)) { plotted++; trails.plot(sys); }
      // 計算が重い時は、このフレームはここまで（画面を止めない）
      if ((k & 15) === 15 && performance.now() - t0 > PHYS_BUDGET_MS) break;
    }
    if (done < steps) {
      S.lagging = true;
      arriving = null;
      trails.plot(sys);
    }
  }
  if (arriving) {
    sys.t = typeof arriving.target === 'function' ? arriving.target() : arriving.target;
    S.jump = null;
    arriving.onArrive?.();
    hooks.onPlayState();
  }
}

// ---------------------------------------------------------------------------
// カメラ: 注目（天体・彗星を中心にして追う）
// ---------------------------------------------------------------------------
const _zero = new THREE.Vector3(), _yUp = new THREE.Vector3(0, 1, 0);
const _w1 = new THREE.Vector3(), _w2 = new THREE.Vector3(), _w3 = new THREE.Vector3();
const focusPrev = new THREE.Vector3();
let fly = null;      // 視点の移動の演出: { t, dur, fromOff, toOff, fromTgt }

/** 注目している対象の描画の位置（無ければ null） */
export function focusPosition(out) {
  if (!S.focus) return null;
  if (S.focus.type === 'body') return out.copy(bodies.position(S.focus.i));
  if (S.focus.type === 'comet') return cometVis.position(S.focus.i, out);
  return null;
}
/** その対象が程よく収まるカメラの距離 */
function focusDistance(f) {
  // 彗星は、尾（長さ 0.3〜0.5 AU）の全体が入る距離から見る（近すぎると、頭の光で画面が白く飛ぶ）
  if (f.type === 'comet') return 42;
  return Math.max(bodies.radius[f.i] * (f.i === SUN ? 5 : 4.2), 1e-5);
}
function startFly(toOffset, dur, toTarget = _zero) {
  const center = focusPosition(_w1) ?? _zero;
  fly = {
    t: 0, dur,
    fromOff: camera.position.clone().sub(controls.target),
    toOff: toOffset.clone(),
    fromTgt: controls.target.clone().sub(center),
    toTgt: toTarget.clone(),        // 注視点を、中心（注目中の対象か原点）からずらして止める量
  };
  controls.enabled = false;
}

/**
 * 対象に注目する（中心にして追う）。視線の向きは今のまま、距離だけ対象の大きさに合わせる。
 * @param {'body'|'comet'} type @param {number} i
 * @param {{quick?:boolean, from?:THREE.Vector3, dist?:number, dur?:number}} [o] from: 対象から見たカメラの向き（描画の座標）、
 *   dur: 視点の移動にかける秒数
 */
export function setFocus(type, i, o = {}) {
  if (S.surface) return;
  if (S.galaxy) setGalaxyScale(false);
  // ミッションの表示がカメラを握っている間（機体を追う・機内）に天体へ注目したら、ミッションの表示を終える
  if (S.mission?.controlsCamera) S.mission.close();
  S.focus = { type, i };
  bodies.place(sys);       // 時刻を飛ばした直後でも、今の位置で計算する
  const dist = o.dist ?? focusDistance(S.focus);
  const center = focusPosition(_w1);
  let dir = o.from ? o.from.clone() : camera.position.clone().sub(controls.target);
  // 遠くから寄る時は、太陽に照らされた側が見える向きから近づく（今の視線のまま寄ると、夜の側に出ることがある）
  if (!o.from && type === 'body' && i !== SUN && camera.position.distanceTo(center) > dist * 12) {
    const toSun = bodies.position(SUN).clone().sub(center).normalize();
    const side = new THREE.Vector3().crossVectors(toSun, _yUp).normalize();
    dir = toSun.multiplyScalar(0.8).addScaledVector(side, 0.52).addScaledVector(_yUp, 0.3);
  }
  // 彗星は、軌道面をほぼ正面から見る向きにする（塵の尾の曲がりと、まっすぐなイオンの尾の違いが分かる）。
  // 軌道面の法線（角運動量の向き）のうち、黄道の北の側を選ぶ
  if (!o.from && type === 'comet') {
    const k = i * 3;
    const rx = sys.pp[k] - sys.p[0], ry = sys.pp[k + 1] - sys.p[1], rz = sys.pp[k + 2] - sys.p[2];
    const vx = sys.pv[k] - sys.v[0], vy = sys.pv[k + 1] - sys.v[1], vz = sys.pv[k + 2] - sys.v[2];
    const h = [ry * vz - rz * vy, rz * vx - rx * vz, rx * vy - ry * vx];
    vecToScene(h, _w2).normalize();
    if (_w2.y < 0) _w2.negate();
    vecToScene([rx, ry, rz], _w3).normalize();
    dir = _w2.clone().addScaledVector(_w3, 0.3);        // 少しだけ太陽の反対側へ回って、尾を手前へ流す
  }
  if (dir.lengthSq() < 1e-12) dir.set(0, 0.5, 1);
  dir.normalize();
  startFly(dir.multiplyScalar(dist), o.quick ? 0.01 : o.dur ?? 0.9);
  controls.minDistance = type === 'body' ? bodies.radius[i] * 1.15 : 0.05;
  focusPosition(focusPrev);
  hooks.onFocus();
}
export function clearFocus() {
  if (!S.focus) return;
  S.focus = null;
  resetView();
  hooks.onFocus();
}
export function toggleFocus(type, i) {
  if (S.focus && S.focus.type === type && S.focus.i === i) clearFocus();
  else setFocus(type, i);
}
/** 既定の視点（太陽系の全体）へ戻す */
export function resetView(quick = false) {
  controls.minDistance = 0;
  startFly(DEFAULT_CAM, quick ? 0.01 : 0.9);
}

function updateCamera(realDt) {
  if (arriving) { updateArriving(realDt); if (!S.surface) return; }
  if (S.surface) { updateSurfaceCamera(); return; }
  const center = focusPosition(_w1) ?? _zero;
  if (fly) {
    fly.t = Math.min(1, fly.t + realDt / fly.dur);
    const e = 1 - Math.pow(1 - fly.t, 3);     // 終わりにかけて減速
    // 距離は対数で補間する（桁の違う距離の間を、同じ調子で寄る）
    const l0 = fly.fromOff.length(), l1 = fly.toOff.length();
    _w2.copy(fly.fromOff).normalize().lerp(_w3.copy(fly.toOff).normalize(), e).normalize()
      .multiplyScalar(Math.exp(Math.log(l0) + (Math.log(l1) - Math.log(l0)) * e));
    controls.target.copy(center).addScaledVector(fly.fromTgt, 1 - e).addScaledVector(fly.toTgt, e);
    camera.position.copy(controls.target).add(_w2);
    camera.lookAt(controls.target);          // 移動の間も、注視点を見続ける
    if (fly.t >= 1) { fly = null; controls.enabled = true; }
    focusPrev.copy(center);
  } else if (S.focus) {
    // 対象が動いたぶん、注視点とカメラを平行移動する（距離・角度は保たれ、回転・ズームの操作もそのまま効く）
    _w2.subVectors(center, focusPrev);
    controls.target.add(_w2);
    camera.position.add(_w2);
    focusPrev.copy(center);
  }
  if (!fly) controls.update();
  // 手前の描画範囲を、注視点までの距離に合わせる（極小の天体に寄れるように）
  const d = camera.position.distanceTo(controls.target);
  const near = Math.max(1e-8, Math.min(0.05, d * 0.002));
  if (Math.abs(camera.near - near) > near * 0.2) { camera.near = near; camera.updateProjectionMatrix(); }
}

// ---------------------------------------------------------------------------
// 視点を 1 つの軸のまわりだけ回す（画面のつまみ・矢印キーから。ドラッグだと左右と上下が一緒に動いて合わせにくい）
// ---------------------------------------------------------------------------
const _sph = new THREE.Spherical();
/**
 * 視点を回す。dAz: 左右 [rad]、dEl: 上下 [rad]（正で、見下ろす側へ。地表・機内では見上げる側へ）。
 * どの場面（宇宙・地表・ミッション・銀河）でも同じ呼び方で使える
 */
export function rotateView(dAz, dEl) {
  if (S.surface) {
    S.yaw += dAz;
    S.pitch = Math.max(-0.5, Math.min(Math.PI / 2 - 0.001, S.pitch + dEl));
    return;
  }
  if (S.mission?.controlsCamera) { S.mission.rotate?.(dAz, dEl); return; }
  if (!S.galaxy && fly) return;                       // 視点の移動の演出の間は触らない
  const cam = S.galaxy ? S.galaxy.camera : camera, ctl = S.galaxy ? S.galaxy.controls : controls;
  _sph.setFromVector3(_w1.subVectors(cam.position, ctl.target));
  _sph.theta += dAz;
  _sph.phi = Math.max(0.02, Math.min(Math.PI - 0.02, _sph.phi - dEl));
  cam.position.copy(ctl.target).add(_w1.setFromSpherical(_sph));
  cam.lookAt(ctl.target);
}
/**
 * いまの視点の向き。theta: 基準の面（黄道面・地平面・銀河面）の中での向き、phi: 面の北極から測った角（0 = 真上から、
 * π/2 = 真横から）、el: 上下の角（つまみの「上」「横」が目標にする値）、kind: 場面
 */
export function viewAngles() {
  if (S.surface) return { theta: -S.yaw, phi: Math.PI / 2 + S.pitch, el: S.pitch, kind: 'surface' };
  if (S.mission?.controlsCamera && S.mission.angles) return { ...S.mission.angles(), kind: 'mission' };
  const cam = S.galaxy ? S.galaxy.camera : camera, ctl = S.galaxy ? S.galaxy.controls : controls;
  _sph.setFromVector3(_w1.subVectors(cam.position, ctl.target));
  return { theta: _sph.theta, phi: _sph.phi, el: Math.PI / 2 - _sph.phi, kind: S.galaxy ? 'galaxy' : 'space' };
}

// ---------------------------------------------------------------------------
// 地表モード（地球の地表から空を見上げる）
// ---------------------------------------------------------------------------
const _M = new Float64Array(9);
const _up = [0, 0, 0], _east = [0, 0, 0], _north = [0, 0, 0];
const upS = new THREE.Vector3(), eastS = new THREE.Vector3(), northS = new THREE.Vector3();
let realBeforeSurface = false, fovBeforeSurface = 50;
// 足元の地面: 濃さ（入った時に 0 から上げて、宇宙から見た地球の絵となめらかに入れ替える）と、
// 色を決め直す必要があるか（地球のテクスチャを読み終える前は決められないので、読めるまで試す）
let groundOpacity = 0, groundPending = false;
/** 地表から宇宙へ上がる途中か（setSurface(false, { rise: true })）: { alt0, fov0, fov1, sky0 } */
let leaving = null;
function placeGround() {
  const c = bodies.sampleEarthColor(S.lat, S.lon);
  ground.setPlace(S.lat, S.lon, c);
  groundPending = !c;
}

function updateLocalFrame() {
  earthMatrix(sys.t, _M);
  localFrame(_M, S.lat, S.lon, _up, _east, _north);
  vecToScene(_up, upS); vecToScene(_east, eastS); vecToScene(_north, northS);
}
function updateSurfaceCamera() {
  updateLocalFrame();
  camera.position.copy(bodies.position(EARTH)).addScaledVector(upS, bodies.radius[EARTH] * OBS_EYE);
  const cp = Math.cos(S.pitch);
  _w2.set(0, 0, 0).addScaledVector(northS, cp * Math.cos(S.yaw)).addScaledVector(eastS, cp * Math.sin(S.yaw)).addScaledVector(upS, Math.sin(S.pitch));
  camera.up.copy(upS);
  camera.lookAt(_w3.copy(camera.position).add(_w2));
  if (camera.fov !== S.fov || camera.near !== 1e-8) { camera.fov = S.fov; camera.near = 1e-8; camera.updateProjectionMatrix(); }
}
/**
 * 地表モードに入る・出る。
 * @param {boolean} on
 * @param {{rise?:boolean}} [o] rise: 出る時に、その場から真上へ上がって、いた地点を中心に地球を見下ろす視点へつなぐ
 *   （省くと、太陽系全体の視点へすぐ戻る。ほかの場面へ移る前の片付けに使う）
 */
export function setSurface(on, o = {}) {
  if (S.surface === on) return;
  if (on && S.mission) S.mission.close();
  if (on && S.galaxy) setGalaxyScale(false);
  S.surface = on;
  if (on) {
    leaving = null;
    S.focus = null; fly = null;
    controls.enabled = false;
    realBeforeSurface = settings.real;
    fovBeforeSurface = camera.fov;
    // 地表からの見え方は実スケールが正しい（誇張した大きさだと、月や太陽が巨大に映る）
    setSetting('real', true);
    if (S.speedLog > SURFACE_MAX_SPEED_LOG) {
      setSpeedLog(SURFACE_MAX_SPEED_LOG);
      toast('空が回りすぎないよう、速さを 1 秒 = 1 時間 に下げました');
    }
    skyDensity = settings.sky ? 1 : 0;
    sky.mesh.visible = settings.sky;
    placeGround();
    groundOpacity = 0;
    engine.localActive = true;
  } else if (o.rise) {
    // その場から真上へ上がって、いた地点を中心に地球を見下ろす視点へつなぐ。上がる間は、足元の地面と空を、
    // 高さに応じて薄くしていく（下の frame の leaving）。大きさは実スケールのまま（戻すと地球の大きさが飛ぶ）
    updateLocalFrame();
    const earth = bodies.position(EARTH);
    controls.enabled = true;
    camera.up.set(0, 1, 0);
    camera.near = 0.001;
    camera.position.copy(earth).addScaledVector(upS, bodies.radius[EARTH] * OBS_EYE);
    controls.target.copy(earth);
    leaving = { alt0: bodies.radius[EARTH] * (OBS_EYE - 1) / M2U, fov0: S.fov, fov1: fovBeforeSurface, sky0: skyDensity };
    setFocus('body', EARTH, { from: upS.clone(), dist: bodies.radius[EARTH] * 4.2, dur: 2.6 });
  } else {
    leaving = null;
    sky.mesh.visible = false;
    ground.mesh.visible = false;
    engine.localActive = false;
    controls.enabled = true;
    camera.up.set(0, 1, 0);
    camera.fov = fovBeforeSurface; camera.near = 0.001; camera.updateProjectionMatrix();
    setSetting('real', realBeforeSurface);
    resetView(true);
  }
  hooks.onFocus(); hooks.onSurface();
}
/** 地表から宇宙へ上がる途中の、足元の地面と空（毎コマ。上がりきったら片付ける） */
function updateLeaving(time) {
  const earth = bodies.position(EARTH), R = bodies.radius[EARTH];
  const done = !fly || S.focus?.i !== EARTH || S.surface || S.mission || S.galaxy;
  // 目の高さ [m]: 地表モードの足元（EYE_HEIGHT）から、カメラが上がったぶんだけ高くなる
  const h = EYE_HEIGHT + Math.max(0, (camera.position.distanceTo(earth) - R) / M2U - leaving.alt0);
  const tidy = () => { if (!S.surface && !S.mission) { sky.mesh.visible = false; ground.mesh.visible = false; engine.localActive = false; } };
  if (done) {
    camera.fov = leaving.fov1; camera.updateProjectionMatrix();
    tidy();
    leaving = null;
    return 0;
  }
  // 画角は、上がりきるまでかけて、宇宙の視点の画角へなめらかに寄せる
  const k = fly.t * fly.t * (3 - 2 * fly.t);
  camera.fov = leaving.fov0 + (leaving.fov1 - leaving.fov0) * k;
  camera.updateProjectionMatrix();
  // 地面と空は、120 km まで上がったら消えている（その先は、宇宙から見た地球の絵だけ）
  if (h > 1.2e5) { tidy(); return 0; }
  return drawTransit(time, h, leaving.sky0);
}
/** 地表と宇宙の間を移っている時の、足元の地面と空を、目の高さ h [m] に合わせて描く。戻り値は星を絞る量 */
function drawTransit(time, h, sky0) {
  sunDirS.subVectors(bodies.position(SUN), camera.position).normalize();
  const density = sky0 * Math.exp(-(h - EYE_HEIGHT) / 9000);
  sky.mesh.visible = density > 0.002;
  sky.update({
    cameraPos: camera.position, up: upS, sunDir: sunDirS, sunVisible: 1, density,
    radius: bodies.radius[EARTH] * 12, horizonDip: Math.acos(6371e3 / (6371e3 + h)),
  });
  engine.localActive = true;
  engine.localCamera.position.set(0, 0, 0);
  const f = Math.max(0, Math.min(1, (h - 3000) / 60000));
  ground.update({
    east: eastS, up: upS, north: northS, sunDir: sunDirS, horizonColor: sky.horizonColor,
    sunVisible: 1, haze: sky0, opacity: 1 - f * f * (3 - 2 * f), time, height: h,
  });
  return sky.starDim;
}

/**
 * 地球に寄りきった所から、真下の地点の地表モードへ降りる（setSurface(false, { rise: true }) の逆）。
 * 真下の地点を観測地点にして、カメラを地球の中心へ向けたまま、地表モードの目の高さまで下ろす。降りる間は、
 * 足元の地面と空を、高さに応じて濃くしていく。着いたら地表モードに入り、視線を下から水平の少し上へ起こす。
 */
let arriving = null;      // { t, dur, d0, fov0 }
export function descendToSurface() {
  if (S.surface || S.mission || S.galaxy || arriving) return;
  bodies.place(sys);
  const earth = bodies.position(EARTH);
  // 真下の地点（カメラの向きを、地球に固定した座標へ直して、緯度・経度にする）
  const d = sceneToVec(_w1.subVectors(camera.position, earth), [0, 0, 0]);
  const ll = directionToLatLon(earthMatrix(sys.t, _M), d);
  setObserver(ll.lat, ll.lon);
  placeGround();
  // 地表は実スケールで見る。誇張表示だったら、先に実スケールへ。地球の半径に対する距離の比を保つので、見かけの大きさは変わらない
  const wasReal = settings.real;
  const ratio = camera.position.distanceTo(earth) / bodies.radius[EARTH];
  if (!wasReal) setSetting('real', true);
  fly = null;
  controls.enabled = false;
  S.focus = null; hooks.onFocus();
  arriving = { t: 0, dur: 2.6, d0: ratio * bodies.radius[EARTH], fov0: camera.fov, wasReal };
}
function updateArriving(realDt) {
  const a = arriving;
  a.t = Math.min(1, a.t + realDt / a.dur);
  const e = a.t * a.t * (3 - 2 * a.t);
  updateLocalFrame();
  const earth = bodies.position(EARTH), d1 = bodies.radius[EARTH] * OBS_EYE;
  // 距離は対数で縮める（どの高さも、同じ調子で通り過ぎる）
  const dist = Math.exp(Math.log(a.d0) + (Math.log(d1) - Math.log(a.d0)) * e);
  camera.position.copy(earth).addScaledVector(upS, dist);
  camera.up.set(0, 1, 0);
  camera.lookAt(earth);
  camera.fov = a.fov0 + (70 - a.fov0) * e;
  camera.near = Math.max(1e-8, Math.min(0.001, (dist - bodies.radius[EARTH]) * 0.2));
  camera.updateProjectionMatrix();
  if (a.t >= 1) {
    arriving = null;
    // 地表モードへ。視線は、いちばん下向きから始めて、水平の少し上へ起こす（frame の tiltUp）
    setSurface(true);
    realBeforeSurface = a.wasReal;
    fovBeforeSurface = a.fov0;
    groundOpacity = 1;
    S.fov = 70; S.pitch = -0.5;
    tiltUp = true;
  }
}
/** 地表へ着いた直後に、視線を起こしている途中か（ドラッグしたら、やめる） */
let tiltUp = false;
export function setObserver(lat, lon) {
  S.lat = Math.max(-90, Math.min(90, lat)); S.lon = ((lon + 540) % 360) - 180;
  if (S.surface) placeGround();
  hooks.onSurface();
}
/** 地表モードで、天体（太陽・月など）の方を向く。地平線の下なら false */
export function lookAtBody(i, fov) {
  // 先に今の時刻の位置へ置き直す（移動の直後は、前のコマの位置が残っている。
  // 観測者だけ古い位置で計算すると、向きが大きく外れる）
  bodies.place(sys);
  updateLocalFrame();
  const obs = _w1.copy(bodies.position(EARTH)).addScaledVector(upS, bodies.radius[EARTH] * OBS_EYE);
  const d = _w2.subVectors(bodies.position(i), obs).normalize();
  S.yaw = Math.atan2(d.dot(eastS), d.dot(northS));
  S.pitch = Math.asin(Math.max(-1, Math.min(1, d.dot(upS))));
  if (fov) S.fov = fov;
  return S.pitch > -0.1;
}
/** 地表モードで、方位（北から東回り [度]）と高度 [度] を向く */
export function lookAtAzAlt(azDeg, altDeg, fov) {
  S.yaw = azDeg * DEG; S.pitch = altDeg * DEG;
  if (fov) S.fov = fov;
}
/** 観測地点から見た天体の方位・高度 [度] */
export function azAltOf(i) {
  updateLocalFrame();
  const obs = _w1.copy(bodies.position(EARTH)).addScaledVector(upS, bodies.radius[EARTH] * OBS_EYE);
  const d = _w2.subVectors(bodies.position(i), obs).normalize();
  return { az: ((Math.atan2(d.dot(eastS), d.dot(northS)) / DEG) + 360) % 360, alt: Math.asin(Math.max(-1, Math.min(1, d.dot(upS)))) / DEG };
}

// ---------------------------------------------------------------------------
// 現象の探索（計算して探し、その瞬間へ移る）
// ---------------------------------------------------------------------------
const KIND_JA = { total: '皆既', annular: '金環', partial: '部分', penumbral: '半影' };

function startSearch(name, gen, onDone) {
  if (S.search) return;
  if (S.mission) S.mission.close();
  if (S.galaxy) setGalaxyScale(false);
  S.search = { name, gen, onDone };
  hooks.onSearch(0);
}
function tickSearch() {
  if (!S.search) return;
  const t0 = performance.now();
  let r;
  do { r = S.search.gen.next(); } while (!r.done && performance.now() - t0 < 12);
  if (r.done) {
    const { onDone } = S.search;
    S.search = null;
    hooks.onSearch(null);
    onDone(r.value);
  } else {
    hooks.onSearch(r.value);
  }
}

/** 次（dir = -1 なら前）の、観測地点から見える日食へ */
export function goSolarEclipse(dir = 1) {
  startSearch('solar', searchSolarEclipse(sys, S.lat, S.lon, { dir }), r => {
    if (!r) { toast(`${dir > 0 ? '今後' : '過去'} 20 年では、この地点から見える日食が見つかりません`, 5000); return; }
    setSurface(true);
    jumpTo(r.t, { onArrive: () => {
      setRunning(false);
      lookAtBody(SUN, 5);
      const d = fmtDateJST(r.t);
      toast(`${KIND_JA[r.kind]}日食　${d.short} JST（最大食・食分 ${r.magnitude.toFixed(2)}）`, 9000);
    } });
  });
}
/** 次（前）の月食へ */
export function goLunarEclipse(dir = 1) {
  startSearch('lunar', searchLunarEclipse(sys, { dir }), r => {
    if (!r) { toast('10 年以内に月食が見つかりません', 5000); return; }
    jumpTo(r.t, { onArrive: () => {
      setRunning(false);
      const d = fmtDateJST(r.t);
      const msg = `${KIND_JA[r.kind]}月食　${d.short} JST（食の最大・食分 ${r.magnitude.toFixed(2)}）`;
      if (S.surface && lookAtBody(MOON, 3)) { toast(msg, 9000); return; }
      // 宇宙から: 月に寄り、地球の側（影の来る側）から見る
      if (S.surface) setSurface(false);
      setSetting('real', true);
      bodies.place(sys);
      const from = bodies.position(EARTH).clone().sub(bodies.position(MOON));
      setFocus('body', MOON, { from, quick: true });
      toast(msg, 9000);
    } });
  });
}
/** 次（前）の惑星直列へ */
export function goAlignment(dir = 1) {
  startSearch('align', searchAlignment(sys, { dir }), r => {
    if (!r) { toast('300 年以内に惑星直列が見つかりません', 5000); return; }
    if (S.surface) setSurface(false);
    S.focus = null; hooks.onFocus();
    resetView();
    jumpTo(r.t, { onArrive: () => {
      setRunning(false);
      toast(`惑星直列　${fmtDateJST(r.t).date}（全惑星が ${Math.round(r.spread / DEG)}° の弧に集合）`, 9000);
    } });
  });
}
/** 彗星の見ごろへ移って、注目する */
export function goComet(q) {
  const c = COMETS[q];
  if (S.mission) S.mission.close();
  if (S.surface) setSurface(false);
  setSetting('comets', true);
  jumpTo(unixMsToSim(Date.parse(c.showAt)), { onArrive: () => {
    setRunning(true, 1);
    if (S.speedLog > Math.log10(3 / 365.25)) setSpeedLog(Math.log10(1 / 365.25));
    setFocus('comet', q);
    toast(`${c.name}（${c.en}）　${c.note}`, 8000);
  } });
}

// ---------------------------------------------------------------------------
// 絵をつついて注目する
// ---------------------------------------------------------------------------
const _proj = new THREE.Vector3();
function pick(clientX, clientY) {
  const w = engine.width, h = engine.height;
  let best = null, bestDist = Infinity;
  const test = (pos, radiusPx, type, i) => {
    _proj.copy(pos).project(camera);
    if (_proj.z > 1 || _proj.z < -1) return;
    const x = (_proj.x * 0.5 + 0.5) * w, y = (-_proj.y * 0.5 + 0.5) * h;
    if (Math.hypot(x - clientX, y - clientY) > radiusPx) return;
    const d = pos.distanceTo(camera.position);
    if (d < bestDist) { bestDist = d; best = { type, i }; }
  };
  for (let i = 0; i < N_VISIBLE; i++) {
    const pos = bodies.position(i);
    test(pos, Math.max(14, Labels.screenRadius(pos, bodies.radius[i], camera, h)), 'body', i);
  }
  if (settings.comets) for (let q = 0; q < COMETS.length; q++) if (cometVis.activity(q) > 0.03) test(cometVis.position(q, _w1), 16, 'comet', q);
  return best;
}
{
  // ドラッグ（視点の回転）と区別するため、押してからほとんど動かずに離した時だけ「つついた」とみなす
  const cv = engine.renderer.domElement;
  let downX = 0, downY = 0, downT = 0;
  const pointers = new Map();
  let lastX = 0, lastY = 0, pinch = 0;
  cv.addEventListener('pointerdown', e => {
    downX = e.clientX; downY = e.clientY; downT = performance.now();
    if (!S.surface) return;
    tiltUp = false;          // 自分で見回し始めたら、着いた直後の視線の起こしはやめる
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cv.setPointerCapture(e.pointerId);
    if (pointers.size === 1) { lastX = e.clientX; lastY = e.clientY; }
    else if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  cv.addEventListener('pointermove', e => {
    if (!S.surface) return;
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size >= 2) {
      // 2 本指: 指の間隔で画角を変える（広げる = 望遠）
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0 && d > 0) S.fov = Math.max(1.5, Math.min(110, S.fov * pinch / d));
      pinch = d;
      return;
    }
    // 空をつかんで動かす感覚: 右へ引くと左を向く
    const k = (S.fov * DEG) / engine.height;
    S.yaw -= (e.clientX - lastX) * k;
    S.pitch = Math.max(-0.5, Math.min(Math.PI / 2 - 0.001, S.pitch + (e.clientY - lastY) * k));
    lastX = e.clientX; lastY = e.clientY;
  });
  const end = e => {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) { const [p] = pointers.values(); lastX = p.x; lastY = p.y; }
    pinch = 0;
  };
  cv.addEventListener('pointerup', e => {
    end(e);
    if (S.surface || S.mission || S.galaxy) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5 || performance.now() - downT > 500) return;
    const hit = pick(e.clientX, e.clientY);
    if (hit) setFocus(hit.type, hit.i);
  });
  cv.addEventListener('pointercancel', end);
  // 地球に注目して、いちばん近くまで寄った後も、さらに寄ろうとしたら、真下の地点の地表へ降りる
  let wheelIn = 0;
  cv.addEventListener('wheel', e => {
    if (S.surface || S.mission || S.galaxy || arriving || fly) return;
    if (!(S.focus?.type === 'body' && S.focus.i === EARTH) || e.deltaY >= 0) { wheelIn = 0; return; }
    if (camera.position.distanceTo(controls.target) > controls.minDistance * 1.03) { wheelIn = 0; return; }
    if (++wheelIn >= 3) { wheelIn = 0; descendToSurface(); }
  }, { passive: true });
  let wheelOut = 0;
  cv.addEventListener('wheel', e => {
    if (!S.surface) return;
    e.preventDefault();
    // いちばん広い画角まで引いた後も、さらに引こうとしたら、その場から宇宙へ上がる（地球を見下ろす視点へつなぐ）
    if (e.deltaY > 0 && S.fov >= 109.9) {
      if (++wheelOut >= 3) { wheelOut = 0; setSurface(false, { rise: true }); }
      return;
    }
    wheelOut = 0;
    S.fov = Math.max(1.5, Math.min(110, S.fov * Math.exp(Math.sign(e.deltaY) * 0.1)));
  }, { passive: false });
}

// ---------------------------------------------------------------------------
// 銀河スケールの表示（太陽系の大きさを近くの星・天の川銀河と比べる、太陽の銀河軌道を見る）
// ---------------------------------------------------------------------------
let galaxyView = null;
/**
 * 銀河スケールの表示に入る・出る。入っている間は、太陽系の時間を止め、描くシーンとカメラを GalaxyView のものに替える
 * （時間は GalaxyView が自分の時計（百万年の単位）で持つ）。絵は最初に入った時に作る。
 */
export function setGalaxyScale(on) {
  if (!!S.galaxy === on) return;
  if (on) {
    if (S.mission) S.mission.close();
    if (S.surface) setSurface(false);
    if (S.focus) { S.focus = null; hooks.onFocus(); }
    galaxyView ??= new GalaxyView(engine);
    galaxyView.setActive(true);
    engine.resize();
    galaxyView.update(0);          // 画面の縦横比をカメラに渡す（この後に決める視点と縮尺が、それを使う）
    S.galaxy = galaxyView;
  } else {
    galaxyView.setActive(false);
    S.galaxy = null;
  }
  document.body.classList.toggle('galaxy-mode', on);
  hooks.onGalaxy();
}

// ---------------------------------------------------------------------------
// ラベル
// ---------------------------------------------------------------------------
const bodyLabels = BODIES.map((b, i) => labels.add(b.name, '', () => (S.surface ? null : toggleFocus('body', i))));
const cometLabels = COMETS.map((c, q) => labels.add(c.name, 'comet', () => (S.surface ? null : toggleFocus('comet', q))));
const compassLabels = ['北', '東', '南', '西'].map(t => labels.add(t, 'compass', null));
// 銀河公転の軌跡を出している時の、進む向きの矢印（太陽から、実際の向きへ引く線。名前は矢印の先に置く。
// 文字の「→」を名前に付けると、画面の上のその向きへ進むように読めてしまう）
const galaxyDirLabel = labels.add('太陽系が進む向き（はくちょう座の方向）', 'compass', null);
const GALAXY_ARROW_LEN = 1400;
const galaxyArrow = new THREE.LineSegments(
  new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(18), 3)),
  new THREE.LineBasicMaterial({ color: 0xffe0a0, transparent: true, opacity: 0.85, depthWrite: false }));
galaxyArrow.frustumCulled = false;
galaxyArrow.visible = false;
scene.add(galaxyArrow);
function updateGalaxyArrow() {
  const a = galaxyArrow.geometry.attributes.position.array;
  const sun = bodies.position(SUN);
  const tip = _w1.copy(sun).addScaledVector(GALAXY_DIR, GALAXY_ARROW_LEN);
  // 矢じりは、カメラから見て開いて見える向きに広げる
  const side = _w2.subVectors(camera.position, tip).cross(GALAXY_DIR).normalize();
  const h = GALAXY_ARROW_LEN * 0.06;
  const put = (k, v) => { a[k * 3] = v.x; a[k * 3 + 1] = v.y; a[k * 3 + 2] = v.z; };
  put(0, _w3.copy(sun).addScaledVector(GALAXY_DIR, GALAXY_ARROW_LEN * 0.08)); put(1, tip);
  put(2, tip); put(3, _w3.copy(tip).addScaledVector(GALAXY_DIR, -h).addScaledVector(side, h * 0.45));
  put(4, tip); put(5, _w3.copy(tip).addScaledVector(GALAXY_DIR, -h).addScaledVector(side, -h * 0.45));
  galaxyArrow.geometry.attributes.position.needsUpdate = true;
}
const _order = new Array(N_VISIBLE);

/** 地表モードで、その位置（描画の座標）が地平線の下か */
function belowHorizon(pos) {
  _w3.subVectors(pos, camera.position);
  return _w3.dot(upS) < -0.004 * _w3.length();
}
function updateLabels() {
  const w = engine.width, h = engine.height;
  camera.updateMatrixWorld();
  labels.begin();
  // 注目している天体を先に置く（重なった時に優先される）
  const order = _order;
  for (let i = 0; i < N_VISIBLE; i++) order[i] = i;
  if (S.focus?.type === 'body') { order[0] = S.focus.i; for (let i = 1, k = 0; i < N_VISIBLE; i++, k++) { if (k === S.focus.i) k++; order[i] = k; } }
  for (let n = 0; n < N_VISIBLE; n++) {
    const i = order[n];
    const item = bodyLabels[i];
    if (!settings.labels || (S.surface && i === EARTH) || S.mission?.hideLabels) { labels.hide(item); continue; }
    const pos = bodies.position(i);
    // 地表モード: 地平線の下にある天体の名前は出さない（地面に隠れている）
    if (S.surface && belowHorizon(pos)) { labels.hide(item); continue; }
    const rpx = Labels.screenRadius(pos, bodies.radius[i], camera, h);
    // 画面いっぱいに寄った天体の名前は、じゃまなので出さない
    if (rpx > h * 0.3) { labels.hide(item); continue; }
    // 実スケールの全体ビューでは、月の名前が地球に重なるので、寄るまで出さない
    if (i === MOON && settings.real && !S.surface) {
      const sep = Labels.screenRadius(pos, pos.distanceTo(bodies.position(EARTH)), camera, h);
      if (sep < 24) { labels.hide(item); continue; }
    }
    const dist = pos.distanceTo(camera.position);
    const op = Math.max(0.3, Math.min(1, 1 - (dist - 400) / 3000));
    labels.place(item, pos, camera, w, h, rpx + 4, op);
    item.el.classList.toggle('active', S.focus?.type === 'body' && S.focus.i === i);
  }
  for (let q = 0; q < COMETS.length; q++) {
    const item = cometLabels[q];
    const focused = S.focus?.type === 'comet' && S.focus.i === q;
    if (!settings.labels || !settings.comets || (cometVis.activity(q) < 0.03 && !focused) || S.mission?.hideLabels
      || (S.surface && belowHorizon(cometVis.position(q, _w1)))) { labels.hide(item); continue; }
    labels.place(item, cometVis.position(q, _w1), camera, w, h, 10, 0.9);
    item.el.classList.toggle('active', focused);
  }
  // 銀河公転の軌跡を出している時: 太陽系が進む向きの目印
  galaxyArrow.visible = settings.galaxy && !S.surface && !S.mission;
  if (galaxyArrow.visible) updateGalaxyArrow();
  if (galaxyArrow.visible && settings.labels) {
    labels.place(galaxyDirLabel, _w1.copy(bodies.position(SUN)).addScaledVector(GALAXY_DIR, GALAXY_ARROW_LEN * 1.03), camera, w, h, 6, 0.9);
  } else {
    labels.hide(galaxyDirLabel);
  }
  // 方位（地表モードだけ）: 地平線の少し上に 北・東・南・西
  for (let k = 0; k < 4; k++) {
    if (!S.surface || !settings.labels) { labels.hide(compassLabels[k]); continue; }
    const a = k * Math.PI / 2;
    _w1.copy(camera.position).addScaledVector(northS, Math.cos(a)).addScaledVector(eastS, Math.sin(a)).addScaledVector(upS, -0.06);
    labels.place(compassLabels[k], _w1, camera, w, h, 0, 0.9);
  }
}

// ---------------------------------------------------------------------------
// メインループ
// ---------------------------------------------------------------------------
/** ミッション（アルテミス II）の部品。js/mission/view.js が入れる */
S.mission = null;
/** 毎フレームの最後に呼ぶもの（画面の部品の更新など） */
export const tickers = [];

let last = performance.now();
let skyDensity = 1;          // 地表モードの大気の濃さ（設定「大気」で 1 ⇄ 0）
const sunDirS = new THREE.Vector3();
let frames = 0;

// 絵の中心を、パネルやカードに隠れていない領域の中央へずらす（左にパネルがあると、注目した天体が
// 画面の中央ではなく、空いている所の中央に来る）。投影をずらすだけなので、ラベルもつつく判定もそのまま合う
// 縦も同じ: 下の再生バーのぶん、中心を少し上へ寄せる
let viewShift = 0, viewShiftTarget = 0, viewShiftY = 0, viewShiftYTarget = 0, viewShiftW = 0, viewShiftH = 0;
function updateViewShift() {
  const w = engine.width, h = engine.height;
  if (frames % 15 === 0) {
    let left = 0, right = 0, bottom = 0;
    if (w >= 900) {
      const p = $('panel').getBoundingClientRect();
      if (p.width > 0 && p.height > 200) left = p.right;
      for (const id of ['info', 'mission']) {
        const r = $(id).getBoundingClientRect();
        if (r.width > 0) right = Math.max(right, w - r.left);
      }
      for (const id of ['transport', 'galaxyBar']) {
        const r = $(id).getBoundingClientRect();
        if (r.height > 0) bottom = Math.max(bottom, h - r.top);
      }
    }
    viewShiftTarget = (left - right) / 2;
    viewShiftYTarget = bottom / 2;
  }
  const d = viewShiftTarget - viewShift, dy = viewShiftYTarget - viewShiftY;
  if (Math.abs(d) < 0.5 && Math.abs(dy) < 0.5 && w === viewShiftW && h === viewShiftH) return;
  viewShift = Math.abs(d) < 0.5 ? viewShiftTarget : viewShift + d * 0.14;
  viewShiftY = Math.abs(dy) < 0.5 ? viewShiftYTarget : viewShiftY + dy * 0.14;
  viewShiftW = w; viewShiftH = h;
  for (const cam of [camera, engine.localCamera]) cam.setViewOffset(w, h, -viewShift, viewShiftY, w, h);
}

function frame(now) {
  requestAnimationFrame(frame);
  // 経過時間は 0〜0.1 秒に収める。上限は、タブに戻った直後に飛びすぎないように。下限は、最初のコマで負になることが
  // あるため（コマの時刻 now は「そのコマが始まった時刻」で、起動の処理が長いと、直前に読んだ時刻より前になる。
  // 負のままだと、視点の移動の計算が範囲の外へ出て、カメラの位置が 1 コマだけ NaN になる）
  const realDt = Math.max(0, Math.min((now - last) / 1000, 0.1));
  last = now;
  const time = now / 1000;
  engine.resize();
  updateViewShift();

  // 銀河スケールの表示の間は、太陽系の時間・カメラ・ラベルを止めて、その表示だけを描く
  if (S.galaxy) {
    S.galaxy.camera.setViewOffset(engine.width, engine.height, -viewShift, viewShiftY, engine.width, engine.height);
    S.galaxy.update(realDt);
    engine.render();
    for (const f of tickers) f(realDt, time);
    countFrame();
    return;
  }

  tickSearch();
  if (S.mission) S.mission.beforeStep(realDt);
  // 地表と宇宙の間を移っている数秒は、時間を進めない（速い再生だと、移っている間に地球が回って、地点が中心から外れる）
  if (!leaving && !arriving) stepSimulation(realDt);

  bodies.place(sys);
  if (S.mission && S.mission.controlsCamera) S.mission.updateCamera(realDt);
  else updateCamera(realDt);
  camera.updateMatrixWorld();
  bodies.update(sys, camera, {
    time, hideEarthAtmosphere: S.surface || !!S.mission?.nearGround,
    // 地表とミッションの表示は、いまの太陽の見え方で調整してあるので、遠くの輝きは足さない
    sunGlare: !S.surface && !S.mission, viewportHeight: engine.height, pixelRatio: engine.renderer.getPixelRatio(),
  });
  if (S.mission) S.mission.update(realDt, time);

  // 地表モード: 空（大気の散乱）と、それに合わせた星の明るさ
  let starDim = 0, twinkle = 0;
  if (S.surface) {
    sunDirS.subVectors(bodies.position(SUN), camera.position).normalize();
    const vis = sunVisibleFraction(solarEclipseInfo(sys, S.lat, S.lon));
    // 「大気」を切ると、空の色を描かず、昼でも星が見える（空気の無い天体から見上げたような空）。
    // 切り替えは、大気の濃さを 0.3 秒ほどでなめらかに変える
    skyDensity += ((settings.sky ? 1 : 0) - skyDensity) * Math.min(1, realDt * 8);
    if (Math.abs((settings.sky ? 1 : 0) - skyDensity) < 0.003) skyDensity = settings.sky ? 1 : 0;
    sky.mesh.visible = skyDensity > 0;
    // 地平線は、足元の地面（目の高さ 12 m）のもの。宇宙のシーンのカメラは日食の判定と同じ高さ（OBS_EYE）に置いて
    // あるが、その高さから見える丸い地球は、地面が覆い隠す
    sky.update({
      cameraPos: camera.position, up: upS, sunDir: sunDirS, sunVisible: vis, density: skyDensity,
      radius: bodies.radius[EARTH] * 12, horizonDip: GROUND_HORIZON_DIP,
    });
    starDim = sky.starDim; twinkle = skyDensity;        // 星のまたたきも大気のせいなので、一緒に消える
    // 地表へ降りて来た直後は、視線を下向きから水平の少し上へ起こす
    if (tiltUp) {
      S.pitch += (0.3 - S.pitch) * Math.min(1, realDt * 2.2);
      if (Math.abs(S.pitch - 0.3) < 0.01) tiltUp = false;
    }
    // 足元の地面
    if (groundPending && frames % 20 === 0) placeGround();
    groundOpacity = Math.min(1, groundOpacity + realDt * 1.5);
    engine.localCamera.position.set(0, 0, 0);
    ground.update({
      east: eastS, up: upS, north: northS, sunDir: sunDirS, horizonColor: sky.horizonColor,
      sunVisible: vis, haze: skyDensity, opacity: groundOpacity, time,
    });
  } else if (S.mission?.sky) {
    starDim = S.mission.sky.starDim;
  } else if (leaving) {
    starDim = updateLeaving(time);
  } else if (arriving) {
    const alt = (camera.position.distanceTo(bodies.position(EARTH)) - bodies.radius[EARTH]) / M2U;
    const h = EYE_HEIGHT + Math.max(0, alt - bodies.radius[EARTH] * (OBS_EYE - 1) / M2U);
    if (h < 1.2e5) starDim = drawTransit(time, h, settings.sky ? 1 : 0);
  }
  stars.update(sys.t / YEAR, { dim: starDim, fov: camera.fov, twinkle, time });
  // 「天の川」のスイッチが切れている時は 0（setBrightness は、明るさから表示・非表示も決める。
  // スイッチの側で表示だけを切っても、ここで毎コマ出し直されてしまう）
  milkyway.setBrightness(settings.milkyway ? (1 - starDim) * (1 - starDim) * stars.brightness / 1.3 : 0);
  cometVis.update(sys, camera, {
    visible: settings.comets, time, pixelRatio: engine.renderer.getPixelRatio(), viewportHeight: engine.height, fov: camera.fov,
    real: settings.real,
  });
  // 地表から見上げた空に、軌跡の線は描かない（地球のそばを通る線が、空を横切る筋に見える）
  trails.group.visible = !S.surface;
  trails.finish();
  updateLabels();
  engine.render();
  for (const f of tickers) f(realDt, time);
  countFrame();
}
/** 描いたコマを数える。3 コマ描けたら、起動中の表示を消す（e2e も、この印を待つ） */
function countFrame() {
  if (++frames === 3) {
    document.documentElement.dataset.ready = '1';
    $('boot').classList.add('done');
  }
}

/** 起動（設定の反映が済んでから呼ぶ） */
export function start() {
  for (const key of Object.keys(settings)) applySetting(key);
  bodies.place(sys);
  requestAnimationFrame(frame);
}

export { lunarEclipseInfo, DAY, M2U };
