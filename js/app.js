// アプリの中心: 物理の系・描画の部品・時間の進め方・カメラ（注目・地表モード）・現象の探索をまとめる。
// 画面の部品（js/ui/panel.js）は、ここが公開する関数と状態だけを使う。

import { Engine, THREE } from './render/engine.js';
import { Bodies, airShell } from './render/planets.js';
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
  clouds: true,              // 地球の雲
  galaxyArrow: true,         // 銀河公転の軌跡を出している時の、進む向きの矢印と名前
  issSky: false,             // 地表モードの空に、ISS を光の点として出す（js/mission/issSky.js。使う時に軌道のデータを読む）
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
    case 'clouds': bodies.setClouds(v); break;
    case 'galaxyArrow': break;   // 毎コマのラベルの更新（updateLabels）が、この設定を見る
    case 'issSky': break;        // 毎コマ、js/mission/issSky.js（beforeRender）が、この設定を見る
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
  cancelApproach();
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
    // 1 ステップの上限。重力を強くする実験の間は、公転が速くなるぶん（周期 ∝ 1/√GM）縮める
    const maxDt = PHYS_DT / Math.sqrt(Math.max(1, sys.gMul * sys.sunMul));
    const steps = Math.ceil(Math.abs(adv) / maxDt);
    const dt = adv / steps;
    // 軌跡の基準の原点を、このフレームの基準へ寄せる（注目中はその天体へ）
    if (trails.visible) {
      if (S.focus?.type === 'body') trails.rebase(trails.worldOf(sys.p, S.focus.i, _w1));
      else trails.rebase(trails.galaxy ? trails.galaxyDisp : _zero, 200);
    }
    // 時刻を飛ばしている間・時間を巻き戻している間・とても速い再生の間は、軌跡に点を足さない。巻き戻しで足すと、
    // 天体の「これから進む側」に線が残り（銀河公転の表示では、らせんが進行方向の前へ伸びる）、速い再生では点がまばらで
    // 折れ線になる。代わりに、毎コマ、いまの位置から過去へ遡った道筋で埋め直す（trails.fill。frame の中で呼ぶ）
    const refill = adv < 0 || !!S.jump || steps * maxDt > 12.8 * DAY;   // 1 コマに 12.8 日より多く進む時
    if (refill) trails.needFill = true;
    // このフレームで点を打つ回数（1 ステップ（最大 0.2 日）ごとに 1 点、早送りでも 64 回まで。ステップ全体へ等間隔に配る。
    // 月は 1 周 27.3 日なので、1 周に 約 140 点）
    const plots = trails.visible && !refill ? Math.min(steps, 64) : 0;
    let plotted = 0, done = 0;
    const t0 = performance.now();
    for (let k = 0; k < steps; k++) {
      sys.step(dt);
      trails.advanceGalaxy(dt / YEAR);
      done++;
      if (plotted < plots && (k + 1) >= Math.round((plotted + 1) * steps / plots)) { plotted++; trails.plot(sys); }
      // 計算が重い時は、このフレームはここまで（画面を止めない）
      if ((k & 3) === 3 && performance.now() - t0 > PHYS_BUDGET_MS) break;
    }
    if (done < steps) {
      S.lagging = true;
      arriving = null;
      if (!refill) trails.plot(sys);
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
const _qUp = new THREE.Quaternion(), _qId = new THREE.Quaternion(), _qGlide = new THREE.Quaternion(), _mGlide = new THREE.Matrix4();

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
  // glide の途中で別の移動に変わった時: glide は向きを注視点と別に補間しているので、注視点を今の視線の上へ置き直してから
  // 始める（そのままだと、次の移動の最初のコマで視線が跳ねる）
  if (fly?.glide) {
    const d = camera.position.distanceTo(controls.target);
    _w2.set(0, 0, -1).applyQuaternion(camera.quaternion);   // 今の視線の向き
    controls.target.copy(camera.position).addScaledVector(_w2, d);
  }
  const center = focusPosition(_w1) ?? _zero;
  fly = {
    t: 0, dur,
    fromOff: camera.position.clone().sub(controls.target),
    toOff: toOffset.clone(),
    fromTgt: controls.target.clone().sub(center),
    toTgt: toTarget.clone(),        // 注視点を、中心（注目中の対象か原点）からずらして止める量
    // 画面の上が自由な視点の上（黄道の北）でない時（ミッションの視点から移る時、その途中で別の移動に変わった時）は、移る間に戻す
    fromUp: camera.up.distanceToSquared(_yUp) > 1e-12 ? camera.up.clone().normalize() : null,
  };
  controls.enabled = false;
}

/**
 * 対象に注目する（中心にして追う）。視線の向きは今のまま、距離だけ対象の大きさに合わせる。
 * @param {'body'|'comet'} type @param {number} i
 * @param {{quick?:boolean, from?:THREE.Vector3, dist?:number, dur?:number, glide?:{target:THREE.Vector3}}} [o]
 *   from: 対象から見たカメラの向き（描画の座標）、dur: 視点の移動にかける秒数、
 *   glide: ミッションの視点から、今の絵のまま続けて移る（target = それまで見ていた点）。
 *   カメラの位置はそのまま、注視点と画面の上を移る先へ寄せ、移る間のホイールは着く距離に効かせる
 */
export function setFocus(type, i, o = {}) {
  if (S.surface) return;
  if (S.galaxy) setGalaxyScale(false);
  if (approach) cancelApproach();
  // ミッションの表示がカメラを握っている間（機体を追う・機内）に天体へ注目したら、ミッションは続けたまま、
  // カメラだけを手放してもらう（機体の印と軌道の線は出たまま。「外から」を押せば機体へ戻る）
  const fromMission = !!S.mission?.controlsCamera;
  if (fromMission) S.mission.freeCamera();
  S.focus = { type, i };
  bodies.place(sys);       // 時刻を飛ばした直後でも、今の位置で計算する
  const dist = o.dist ?? focusDistance(S.focus);
  const center = focusPosition(_w1);
  let dir = o.from ? o.from.clone() : camera.position.clone().sub(controls.target);
  // 遠くから寄る時は、太陽に照らされた側が見える向きから近づく（今の視線のまま寄ると、夜の側に出ることがある）
  // （ミッションの視点から移る時も同じ: それまでのカメラは機体のそばにいて、向きに意味が無い）
  if (!o.from && type === 'body' && i !== SUN && (fromMission || camera.position.distanceTo(center) > dist * 12)) {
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
  // 地球は、降下帯の上の端までを OrbitControls が受け持つ（その内側は、ホイールで降下帯を昇り降りする）。
  // ミッションの間は降下帯へ入らない（ホイールの処理）ので、ほかの天体と同じく表面のすぐ外まで寄れる
  // （ISS の「外から」を引ききった所は地球から 7,000 km ほどで、降下帯の上の端 約 14,000 km より内側）
  const minDist = type !== 'body' ? 0.05 : bodies.radius[i] * (i === EARTH && !S.mission ? AP_TOP * 0.99 : 1.15);
  if (o.glide) {
    controls.target.copy(o.glide.target);           // 移る前の構図（カメラの位置と注視点）から始める
    const d = Math.max(dist, minDist * 1.1);
    startFly(dir.multiplyScalar(d), o.dur ?? 1.2);
    fly.glide = camera.position.clone().sub(center);   // 始めのカメラの位置（対象の中心から）
    fly.q0 = camera.quaternion.clone();                // 始めのカメラの向き
    // ホイールで寄り引きできる、着く距離の範囲（寄っても降下帯より内へは着かせない。引きすぎて見失わない）
    fly.wheel = [minDist * 1.05, d * 10];
  } else startFly(dir.multiplyScalar(dist), o.quick ? 0.01 : o.dur ?? 0.9);
  controls.minDistance = minDist;
  focusPosition(focusPrev);
  hooks.onFocus();
}
/** 視点の移動の演出を、途中でやめる（ミッションの表示が、カメラを握り直す時に呼ぶ。カメラの向きと操作の可否は、握る側が決める） */
export function cancelFly() { fly = null; }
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
/**
 * 宇宙の視点の、いまの構図（共有リンクに載せる）: off = 注視点から見たカメラの位置、tgt = 注目している対象
 * （無ければ原点）から見た注視点の位置。どちらも描画の座標
 */
export function viewPose() {
  const center = focusPosition(_w1) ?? _zero;
  const off = camera.position.clone().sub(controls.target), tgt = controls.target.clone().sub(center);
  return { off: [off.x, off.y, off.z], tgt: [tgt.x, tgt.y, tgt.z] };
}
/** 宇宙の視点を、その構図にする（viewPose の逆。注目を決めた後に呼ぶ） */
export function setViewPose(off, tgt = [0, 0, 0]) {
  if (S.surface || approach || S.galaxy) return;
  startFly(new THREE.Vector3(off[0], off[1], off[2]), 0.01, new THREE.Vector3(tgt[0], tgt[1], tgt[2]));
}
/** 既定の視点（太陽系の全体）へ戻す */
export function resetView(quick = false) {
  controls.minDistance = 0;
  startFly(DEFAULT_CAM, quick ? 0.01 : 0.9);
}

function updateCamera(realDt) {
  // 降下帯の中: 着いたら（地表モードか、地球に注目した視点へ渡したら）、そのままそちらの処理へ続く
  if (approach) { updateApproach(realDt); if (approach) return; }
  if (S.surface) { updateSurfaceCamera(); return; }
  const center = focusPosition(_w1) ?? _zero;
  if (fly) {
    fly.t = Math.min(1, fly.t + realDt / fly.dur);
    const e = 1 - Math.pow(1 - fly.t, 3);     // 終わりにかけて減速
    controls.target.copy(center).addScaledVector(fly.fromTgt, 1 - e).addScaledVector(fly.toTgt, e);
    // 画面の上も、移る前の向きから、自由な視点の上（黄道の北）へ少しずつ回す
    if (fly.fromUp) camera.up.copy(fly.fromUp).applyQuaternion(_qUp.setFromUnitVectors(fly.fromUp, _yUp).slerp(_qId, 1 - e)).normalize();
    if (fly.glide) {
      // glide: カメラの位置は、注目する対象（地球）の中心から見た向きと距離で補間する。注視点だけを補間して
      // カメラをそこからの相対で置くと、注視点が機体から地球の中心へ近づく途中で、カメラが地球の中へ入る。
      // 距離は対数で、向きは回転で（正反対でも長さ 0 を通らない）。地心距離は、始めと着く所の小さい方より内へ入らない
      const r0 = fly.glide.length(), r1 = _w3.copy(fly.toOff).add(fly.toTgt).length();
      _w2.copy(fly.glide).divideScalar(r0);                 // 始めの向き（単位）
      _w3.divideScalar(r1);                                 // 着く向き（単位）
      _qUp.setFromUnitVectors(_w2, _w3).slerp(_qId, 1 - e);
      _w2.applyQuaternion(_qUp).multiplyScalar(Math.exp(Math.log(r0) + (Math.log(r1) - Math.log(r0)) * e));
      camera.position.copy(center).add(_w2);
      // カメラの向きも、始めの向きから着いた所の向き（着く位置から地球を見る。上は黄道の北）へ回して補間する。
      // 動く注視点を見続けると、カメラと注視点がすれ違う時（ISS を下から見ていた時など）に視線が反転する
      _w3.copy(center).add(fly.toOff).add(fly.toTgt);
      _qGlide.setFromRotationMatrix(_mGlide.lookAt(_w3, _w2.copy(center).add(fly.toTgt), _yUp));
      camera.quaternion.slerpQuaternions(fly.q0, _qGlide, e);
    } else {
      // 距離は対数で補間する（桁の違う距離の間を、同じ調子で寄る）
      const l0 = fly.fromOff.length(), l1 = fly.toOff.length();
      _w2.copy(fly.fromOff).normalize().lerp(_w3.copy(fly.toOff).normalize(), e).normalize()
        .multiplyScalar(Math.exp(Math.log(l0) + (Math.log(l1) - Math.log(l0)) * e));
      camera.position.copy(controls.target).add(_w2);
      camera.lookAt(controls.target);          // 移動の間も、注視点を見続ける
    }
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
  if (approach) { approach.yaw += dAz; return; }        // 降下帯: 着いた時に向く方位だけを変える（上下は高さで決まる）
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
  if (approach) {
    const el = -Math.PI / 2 + (approach.pitch + Math.PI / 2) * apTilt(apHeight(approach.z));
    return { theta: -approach.yaw, phi: Math.PI / 2 + el, el, kind: 'surface' };
  }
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
/** 地球の昼・夜の画像（読めていない方は null。planets.js の earthImages） */
const earthImages = () => bodies.earthImages();
function placeGround() {
  // 観測地点のまわりの画像を読む（地点が変わった時だけ。近くへの移動なら、読み直さずに位置だけずらす）
  groundPending = !ground.setPlace(S.lat, S.lon, earthImages());
  sky.setCity(ground.cityProfile, ground.cityNear);
}
/**
 * 地表モードと、降下帯の低い所（3,000 km より下）では、地球の画像を 8K にする（ISS の表示と同じ。2K は 1 画素 約 20 km で、
 * 数百 km からは海岸線がにじむ。足元の地面の海と陸の境目も、8K なら 約 5 km の確かさになる）。
 * スマホ・タブレットでは、読み込む量とメモリーを考えて切り替えない（「高画質」のスイッチで選べる）。
 * ミッション・ISS の表示の間は、向こうが決めるので触らない。比べる相手は、いまの実際の状態（手元に覚えた値だと、
 * ミッションが閉じる時に外したのに気づかず、地表モードへ直に戻った時に 2K のままになる）
 */
const coarsePointer = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
function syncEarthDetail() {
  if (S.mission) return;
  const want = !coarsePointer && (S.surface || (!!approach && apHeight(approach.z) < 3e6));
  if (want !== !!bodies.earthDetail) bodies.setEarthDetail(want);
}
/** 地球の画像を読み終えた・高画質に切り替えた時は、地面を読み直す（調べるのは 0.3 秒に 1 回。遅い端末でもコマ数によらず） */
let groundCheckT = 0;
function recheckGround(realDt) {
  groundCheckT += realDt;
  if (groundCheckT < 0.3) return;
  groundCheckT = 0;
  if (groundPending || ground.imagesChanged(earthImages())) placeGround();
}
/** 月の向き（描画の座標。観測者から）と、月明かりの強さ（太陽 = 1。宇宙から見た夜の地球と同じ見た目の持ち上げ込み） */
const moonDirS = new THREE.Vector3();
function moonlightNow() {
  moonDirS.subVectors(bodies.position(MOON), camera.position).normalize();
  return bodies.moonLight;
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
 * @param {{rise?:boolean}} [o] rise: 出る時に、その場からゆっくり上がって、いた地点を中心に地球を見下ろす視点へつなぐ
 *   （下の「降下帯」。省くと、太陽系全体の視点へすぐ戻る。ほかの場面へ移る前の片付けに使う）
 */
export function setSurface(on, o = {}) {
  if (S.surface === on) return;
  if (on && S.mission) S.mission.close();
  if (on && S.galaxy) setGalaxyScale(false);
  if (on) approach = null;        // 降下帯の途中で入った時は、その地点の地表モードになる
  S.surface = on;
  if (on) {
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
    // 降下帯のいちばん下（地表と同じ位置・同じ向き）から、上の端までゆっくり上がる。途中でホイールを回せば、そこからは手動
    approach = {
      z: 1, zTarget: 0, v: 0, speed: AP_AUTO_SPEED, yaw: S.yaw, pitch: S.pitch,
      fovLow: S.fov, fovHigh: fovBeforeSurface, wasReal: realBeforeSurface,
    };
    S.focus = { type: 'body', i: EARTH };
  } else {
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

// ---------------------------------------------------------------------------
// 降下帯: 地球を見下ろす視点と地表モードの間を、ホイールで連続に昇り降りする
// ---------------------------------------------------------------------------
// 以前は、寄りきる・引ききるのを合図に、決まった速さの自動の移動（約 2.6 秒）で切り替えていた。急に加速して見え、
// 途中で止めることも、降りる地点を直すこともできなかった（ユーザーの指摘、2026-12-14:「ギュンと加速して酔いそう。
// 狙いを外しそう。自分でズームできる範囲を広げてほしい」）。そこで、地球のそば（中心から半径の AP_TOP 倍より内側）は
// 1 本の「降下帯」にして、その中の位置 z（0 = 上の端、1 = 地表）を、ホイールで動かす。
//   - 高さは z の指数関数（上の端の約 7,600 km から、地表の目の高さ 12 m まで）。ホイール 1 目盛りで高さが同じ割合だけ
//     変わるので、どの高さでも同じ手ごたえで昇り降りできる。途中で止められ、いつでも逆へ戻せる。
//   - 視線は、上空では真下（地球の中心）。低くなるにつれて、着いた時の向き（水平の少し上）へ少しずつ起きる。
//     画角も一緒に変える。高さで決まるので、止めればその向きで止まる（視線が飛ぶ瞬間が無い）。
//   - ドラッグは、地面をつかんで動かす（真下の地点 = 降りる地点が動く）。高度が低いほど細かく動く。
//   - z が 1 に着いたら地表モード、0 を越えたら地球に注目した視点（OrbitControls）へ、同じ位置・同じ向きで渡す。
//   - スイッチ・G・Esc で地表モードを出る時も、ここをゆっくり（AP_AUTO_SPEED）上がる。途中でホイールを回せば手動になる。
/** 降下帯の上の端: 地球の中心からの距離が、地球半径のこの倍数 */
const AP_TOP = 2.2;
/** ホイール 1 目盛りで動く量（降下帯の全体が 1） */
const AP_NOTCH = 1 / 28;
/** z の動く速さの上限 [1/秒]: ホイールに付いて行く時と、自動で昇り降りする時 */
const AP_WHEEL_SPEED = 1.4, AP_AUTO_SPEED = 0.2;
/** 降下帯にいる間の状態（いなければ null）: { z, zTarget, v, speed, yaw, pitch, fovLow, fovHigh, wasReal } */
let approach = null;
/**
 * 画面に触れている指・押しているボタン（ポインターの id）。降下帯の上の端を指を置いたまま抜けた時は、指が全部離れるまで
 * OrbitControls を止めておく（holdOrbit）。OrbitControls は、止めている間の指の動きを知らないので、古い位置から跳ぶ
 */
const activePointers = new Set();
let holdOrbit = false;
/**
 * 指を待つのをやめる。宇宙の視点で地球を見ているままなら、OrbitControls を戻す（ほかの表示へ移っていたら、
 * その表示が操作の可否を決めるので触らない）
 */
function releaseHold() {
  if (!holdOrbit) return;
  holdOrbit = false;
  if (!approach && !S.surface && !S.mission && !S.galaxy) controls.enabled = true;
}
/**
 * OrbitControls の減衰で残っている動き（回転・平行移動・寄り引き）を捨てる。降下帯へ入る・出る時に使う
 * （誇張表示の大きさで残った平行移動が、実スケールに切り替えた後に効くと、地球が画面の外へ流れる）。
 * 同梱の版（vendor/three）の内部の値を直に触る。版を上げた時は、名前が変わっていないかを確かめる
 */
function stopOrbitInertia() {
  controls._sphericalDelta?.set(0, 0, 0);
  controls._panOffset?.set(0, 0, 0);
  if ('_scale' in controls) controls._scale = 1;
}
const _q0 = new THREE.Quaternion(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m4 = new THREE.Matrix4();
/** 地球の半径 [m]（実スケールの描画の半径から）と、地表モードの時の宇宙のカメラの高度 [m] */
const earthRadiusM = () => bodies.radius[EARTH] / M2U;
const surfaceCamAlt = () => earthRadiusM() * (OBS_EYE - 1);
/** 降下帯のいちばん上での、目の高さ [m] */
const apTopHeight = () => (AP_TOP - 1) * earthRadiusM() - surfaceCamAlt() + EYE_HEIGHT;
/** z → 目の高さ [m]、その逆 */
const apHeight = z => EYE_HEIGHT * Math.pow(apTopHeight() / EYE_HEIGHT, 1 - Math.max(0, Math.min(1, z)));
const apZ = h => 1 - Math.log(Math.max(h, EYE_HEIGHT) / EYE_HEIGHT) / Math.log(apTopHeight() / EYE_HEIGHT);
/** 目の高さ → 視線をどれだけ起こすか（0 = 真下、1 = 着いた時の向き）。400 km より下で、少しずつ起こす */
function apTilt(h) {
  const u = Math.max(0, Math.min(1, Math.log(4e5 / Math.max(h, EYE_HEIGHT)) / Math.log(4e5 / EYE_HEIGHT)));
  return u * u * (3 - 2 * u);
}
export const inApproach = () => !!approach;
/** 確認用: 降下帯の中の位置（いなければ null） */
// roll: 画面の左右の向きが、地平面からどれだけ傾いているか [度]（地平線の傾き）
export const approachState = () => (approach ? {
  z: approach.z, zTarget: approach.zTarget, height: apHeight(approach.z), yaw: approach.yaw,
  // spin: 真下を見る時に、黄道の北から正面の方位まで画面を回す角 [度]。前のコマから続けるので、±180° を越えうる
  spin: approach.roll === undefined ? null : approach.roll / DEG,
  roll: Math.asin(Math.max(-1, Math.min(1, _w4.set(1, 0, 0).applyQuaternion(camera.quaternion).dot(upS)))) / DEG,
} : null);
const _w4 = new THREE.Vector3(), _w5 = new THREE.Vector3(), _w6 = new THREE.Vector3();
/**
 * 降下帯の途中から始める（共有リンク用）: 緯度・経度 [度] の地点の上の、位置 z（0 = 上の端、1 = 地表）。
 * yaw は、降りきった時に正面になる方位 [rad]。spin は、画面を回す角 [rad]（approachState の spin。省くと、方位から
 * ±180° の中で決める。何周か回した後の構図は、これが無いと、真下を見て画面を回している高さで、違う向きになる）
 */
export function enterApproachAt(lat, lon, z, yaw = 0, spin = null) {
  if (S.surface || S.mission || S.galaxy) return;
  approach = null;
  bodies.place(sys);
  setObserver(lat, lon);
  placeGround();
  const wasReal = settings.real, fovHigh = camera.fov;
  if (!wasReal) setSetting('real', true);
  fly = null;
  controls.enabled = false;
  S.focus = { type: 'body', i: EARTH };
  if (S.speedLog > SURFACE_MAX_SPEED_LOG) setSpeedLog(SURFACE_MAX_SPEED_LOG);
  const zz = Math.max(0.001, Math.min(0.999, z));
  approach = { z: zz, zTarget: zz, v: 0, speed: AP_WHEEL_SPEED, yaw, pitch: 0.18, fovLow: 70, fovHigh, wasReal };
  if (Number.isFinite(spin)) approach.roll = spin;      // 最初のコマで、これにいちばん近い周の角を選ぶ
  hooks.onFocus();
}

/** 地球に注目した視点から、降下帯へ入る（カメラの真下の地点が、降りる地点になる） */
function enterApproachFromOrbit() {
  if (approach || S.surface || S.mission || S.galaxy) return;
  bodies.place(sys);
  const earth = bodies.position(EARTH);
  // 真下の地点（カメラの向きを、地球に固定した座標へ直して、緯度・経度にする）
  const d = sceneToVec(_w1.subVectors(camera.position, earth), [0, 0, 0]);
  const ll = directionToLatLon(earthMatrix(sys.t, _M), d);
  setObserver(ll.lat, ll.lon);
  placeGround();
  // 地表は実スケールで見る。誇張表示だったら、先に実スケールへ（地球の半径に対する距離の比を保つので、見かけの大きさは同じ）
  const wasReal = settings.real, fovHigh = camera.fov;
  const ratio = camera.position.distanceTo(earth) / bodies.radius[EARTH];
  if (!wasReal) setSetting('real', true);
  fly = null;
  controls.enabled = false;
  stopOrbitInertia();
  S.focus = { type: 'body', i: EARTH };
  // 地点の真上に留まるので、速い再生のままだと、昼と夜がめまぐるしく入れ替わる。地表モードと同じ上限へ下げる
  if (S.speedLog > SURFACE_MAX_SPEED_LOG) {
    setSpeedLog(SURFACE_MAX_SPEED_LOG);
    toast('地表へ降りていくので、速さを 1 秒 = 1 時間 に下げました');
  }
  const h = (ratio - 1) * earthRadiusM() - surfaceCamAlt() + EYE_HEIGHT;
  // 着いた時の向き: 真下を見ている時の「画面の上」が、そのまま正面になる方位（視線を起こす動きが、ねじれない）
  updateLocalFrame();
  _w2.copy(_yUp).addScaledVector(upS, -_yUp.dot(upS));
  const yaw = _w2.lengthSq() > 1e-6 ? Math.atan2(_w2.dot(eastS), _w2.dot(northS)) : 0;
  const z = Math.max(0, Math.min(1, apZ(h)));
  approach = { z, zTarget: z, v: 0, speed: AP_WHEEL_SPEED, yaw, pitch: 0.18, fovLow: 70, fovHigh, wasReal };
  hooks.onFocus();
}
/**
 * 地球に寄った所から、真下の地点の地表へ降りる（ボタン・確認用。ふだんは、ホイールで降りる）。
 * @param {number} [zTarget=1] どこまで降りるか（1 = 地表。途中で止める時は 0〜1）
 */
export function descendToSurface(zTarget = 1) {
  enterApproachFromOrbit();
  if (!approach) return;
  approach.zTarget = Math.max(0, Math.min(1, zTarget));
  approach.speed = AP_AUTO_SPEED;
}
/** 降下帯を、ほかの場面へ移る前に片付ける（地球に注目した視点へ戻す） */
export function cancelApproach() {
  if (approach) approachToOrbit(false);
}
/** hold: 指を置いたまま抜けた時に、指が離れるまで OrbitControls を止めるか（ほかの表示へ移る片付けの時は止めない） */
function approachToOrbit(hold) {
  const a = approach, earth = bodies.position(EARTH);
  approach = null;
  // 降下帯のいちばん上（z = 0 の高さ）にぴったり置く。抜けた時の z は、最後のコマの歩幅で 0〜0.0005 の間に散るので、
  // そのままだと、着いた後の距離が、コマの速さ（端末の速さ・負荷）で少しずつ違ってくる
  camera.position.copy(earth).addScaledVector(upS, bodies.radius[EARTH] + (surfaceCamAlt() + apHeight(0) - EYE_HEIGHT) * M2U);
  sky.mesh.visible = false; ground.mesh.visible = false; engine.localActive = false;
  camera.up.set(0, 1, 0);
  camera.fov = a.fovHigh; camera.near = 0.001; camera.updateProjectionMatrix();
  controls.target.copy(earth);
  camera.lookAt(earth);
  S.focus = { type: 'body', i: EARTH };
  focusPosition(focusPrev);
  controls.minDistance = bodies.radius[EARTH] * AP_TOP * 0.99;
  stopOrbitInertia();
  // 指を置いたまま抜けた時は、指が全部離れてから OrbitControls に渡す（下の pointerup）
  holdOrbit = hold && activePointers.size > 0;
  controls.enabled = !holdOrbit;
  fly = null;
  hooks.onFocus(); hooks.onSurface();
}
function approachToSurface() {
  const a = approach;
  approach = null;
  setSurface(true);
  // 地表モードは、降下帯のいちばん下と同じ位置・同じ向きから始まる
  realBeforeSurface = a.wasReal; fovBeforeSurface = a.fovHigh;
  groundOpacity = 1;
  S.yaw = a.yaw; S.pitch = a.pitch; S.fov = a.fovLow;
}
/** 降下帯の中のカメラ（毎コマ） */
function updateApproach(realDt) {
  const a = approach;
  // z を zTarget へ。速さに上限を付け、動き出しと止まり際はなめらかに（急に加速しない）
  const want = Math.max(-a.speed, Math.min(a.speed, (a.zTarget - a.z) * 5));
  a.v += (want - a.v) * Math.min(1, realDt * 7);
  a.z += a.v * realDt;
  if (Math.abs(a.zTarget - a.z) < 2e-4 && Math.abs(a.v) < 0.01) { a.z = a.zTarget; a.v = 0; }
  if (a.zTarget >= 1 && a.z >= 0.9995) { approachToSurface(); return; }
  if (a.zTarget <= 0 && a.z <= 0.0005) { approachToOrbit(true); return; }
  a.z = Math.max(0, Math.min(1, a.z));

  updateLocalFrame();
  const earth = bodies.position(EARTH);
  const h = apHeight(a.z), alt = surfaceCamAlt() + h - EYE_HEIGHT;       // 宇宙のカメラの高度 [m]
  camera.position.copy(earth).addScaledVector(upS, bodies.radius[EARTH] + alt * M2U);
  // 向き: 真下（地球の中心）から、着いた時の向きへ。真下を見る時の画面の上は、上の端では黄道の北（地球に注目した視点と
  // 同じ）、400 km より下では着いた時の正面の方位。その間（真下を見ている高さ）で、画面を回して合わせておく。
  // 一度に補間すると、地表から南などを向いて上がる時に、視線を起こしている途中の高さで地平線が傾いていた
  // 回す角は、黄道の北から正面の方位まで、真下を見る軸のまわりに測り、前のコマから続くように 360° の重なりを選ぶ
  // （最短の回転で補間すると、正面と黄道の北がちょうど反対の向きをまたいだ時に、画面が 180° 回る）
  _w1.set(0, 0, 0).addScaledVector(northS, Math.cos(a.yaw)).addScaledVector(eastS, Math.sin(a.yaw));     // 正面の方位
  _w4.subVectors(earth, camera.position).normalize();                                                    // 真下
  _q2.setFromRotationMatrix(_m4.lookAt(camera.position, earth, _yUp));
  _w5.set(0, 1, 0).applyQuaternion(_q2);                                    // 真下を見る時の画面の上（黄道の北の側）
  let roll = Math.atan2(_w6.crossVectors(_w5, _w1).dot(_w4), _w5.dot(_w1));
  if (a.roll !== undefined) roll += 2 * Math.PI * Math.round((a.roll - roll) / (2 * Math.PI));
  a.roll = roll;
  const r = Math.max(0, Math.min(1, Math.log(Math.max(h, 4e5) / 4e5) / Math.log(apTopHeight() / 4e5)));
  _q0.setFromAxisAngle(_w4, roll * (1 - r * r * (3 - 2 * r))).multiply(_q2);
  const cp = Math.cos(a.pitch);
  _w2.set(0, 0, 0).addScaledVector(northS, cp * Math.cos(a.yaw)).addScaledVector(eastS, cp * Math.sin(a.yaw)).addScaledVector(upS, Math.sin(a.pitch));
  _q1.setFromRotationMatrix(_m4.lookAt(camera.position, _w3.copy(camera.position).add(_w2), upS));
  const g = apTilt(h);
  camera.quaternion.slerpQuaternions(_q0, _q1, g);
  camera.fov = a.fovHigh + (a.fovLow - a.fovHigh) * g;
  camera.near = Math.max(1e-9, Math.min(0.001, alt * M2U * 0.3));
  camera.updateProjectionMatrix();
}
/** 降下帯でのドラッグ: 地面をつかんで動かす（真下の地点が動く）。dx・dy は画面の画素 */
function panApproach(dx, dy) {
  const a = approach, R = earthRadiusM();
  const alt = Math.min(surfaceCamAlt() + apHeight(a.z) - EYE_HEIGHT, R * 0.9);
  const span = 2 * Math.tan(camera.fov * DEG / 2) * alt / engine.height;        // 真下の地面の、1 画素ぶんの長さ [m]
  // 画面の右・上の向きを、地面（東・北）の成分に直す
  _w1.set(1, 0, 0).applyQuaternion(camera.quaternion);
  _w2.set(0, 1, 0).applyQuaternion(camera.quaternion);
  const east = -(dx * _w1.dot(eastS) - dy * _w2.dot(eastS)) * span;
  const north = -(dx * _w1.dot(northS) - dy * _w2.dot(northS)) * span;
  setObserver(S.lat + north / R / DEG, S.lon + east / (R * Math.max(0.05, Math.cos(S.lat * DEG))) / DEG);
  placeGround();
}
/** 地表と宇宙の間を移っている時の、足元の地面と空を、目の高さ h [m] に合わせて描く。戻り値は星を絞る量 */
function drawTransit(time, h, sky0) {
  sunDirS.subVectors(bodies.position(SUN), camera.position).normalize();
  const density = sky0 * Math.exp(-(h - EYE_HEIGHT) / 9000);
  const moonLight = moonlightNow();
  sky.mesh.visible = density > 0.002;
  sky.update({
    cameraPos: camera.position, up: upS, sunDir: sunDirS, sunVisible: 1, density,
    radius: bodies.radius[EARTH] * 12, horizonDip: Math.acos(6371e3 / (6371e3 + h)),
    moonDir: moonDirS, moonLight, north: northS, east: eastS, city: true,
  });
  engine.localActive = true;
  engine.localCamera.position.set(0, 0, 0);
  const f = Math.max(0, Math.min(1, (h - 3000) / 60000));
  ground.update({
    east: eastS, up: upS, north: northS, sunDir: sunDirS, horizonColor: sky.horizonColor,
    sunVisible: 1, haze: sky0, opacity: 1 - f * f * (3 - 2 * f), time, height: h, moonDir: moonDirS, moonLight,
  });
  return sky.starDim;
}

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

/**
 * 探索を始める（ジェネレーターを、1 コマに 12 ms ずつ進める。進み具合は再生バーに出る）。
 * 日食などのほかに、地表から見える ISS の通過（js/mission/issSky.js）にも使う。探索中なら何もしない
 */
export function runSearch(name, gen, onDone) { startSearch(name, gen, onDone); }
function startSearch(name, gen, onDone) {
  if (S.search) return;
  if (S.mission) S.mission.close();
  if (S.galaxy) setGalaxyScale(false);
  cancelApproach();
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
  // 宇宙の視点で地球に注目している時: 2 本指を広げて、降下帯の上の端まで寄りきったら、降下帯へ入る（ホイールと同じ）。
  // それまでの寄り引きは OrbitControls が受け持つので、ここでは指の位置を見るだけにする
  const orbitPinchable = () => !S.surface && !approach && !S.mission && !S.galaxy && !fly
    && S.focus?.type === 'body' && S.focus.i === EARTH;
  /** 指の間隔の比（広げると 1 より大きい） → 降下帯の位置の動き。間隔が 2 倍で、全体の 約 1/4 */
  const PINCH_Z = 0.35;
  // つついた判定は、1 本の指（ボタン）だけで押して離した時に限る（ピンチの後に指を離した時を、つついたと取らない）
  let tapOK = true;
  // 指が離れたのは、画面のどこでも拾う（キャンバスの外で離しても、触れている指の数がずれないように）
  const release = e => {
    activePointers.delete(e.pointerId);
    if (activePointers.size === 0) releaseHold();
  };
  addEventListener('pointerup', release, true);
  addEventListener('pointercancel', release, true);
  cv.addEventListener('pointerdown', e => {
    downX = e.clientX; downY = e.clientY; downT = performance.now();
    tapOK = activePointers.size === 0;
    activePointers.add(e.pointerId);
    if (!S.surface && !approach) {
      if (e.pointerType === 'touch' && orbitPinchable()) {
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        // 1 本の指のまま降下帯へ入った時（降りるボタンなど）、最初のドラッグがこの位置から測られるように
        if (pointers.size === 1) { lastX = e.clientX; lastY = e.clientY; }
        else if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
      }
      return;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cv.setPointerCapture(e.pointerId);
    if (pointers.size === 1) { lastX = e.clientX; lastY = e.clientY; }
    else if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  cv.addEventListener('pointermove', e => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    // 2 本指の間隔と、前の間隔との比（広げると 1 より大きい）
    let spread = 1;
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch > 0 && d > 0) spread = d / pinch;
      pinch = d;
    }
    if (!S.surface && !approach) {
      if (pointers.size === 1) { lastX = e.clientX; lastY = e.clientY; }
      // 地球に寄りきった所で、さらに広げたら、降下帯へ入る
      if (spread > 1 && orbitPinchable()
        && camera.position.distanceTo(controls.target) <= bodies.radius[EARTH] * AP_TOP * 1.02) {
        enterApproachFromOrbit();
        if (approach) {
          approach.zTarget = Math.min(1.02, approach.z + Math.log(spread) * PINCH_Z);
          approach.speed = AP_WHEEL_SPEED;
        }
      }
      return;
    }
    if (approach) {
      if (pointers.size >= 2) {
        // 2 本指: 広げると降りる、つまむと昇る（ホイールと同じく、行き過ぎた先は地表モード・地球の視点へ渡す合図）
        approach.zTarget = Math.max(-0.02, Math.min(1.02, approach.zTarget + Math.log(spread) * PINCH_Z));
        approach.speed = AP_WHEEL_SPEED;
        return;
      }
      // 降下帯: 地面をつかんで動かす（降りる地点が動く）
      panApproach(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX; lastY = e.clientY;
      return;
    }
    if (pointers.size >= 2) {
      // 2 本指: 指の間隔で画角を変える（広げる = 望遠）。広角の端でさらにつまむと、降下帯を上がる（ホイールと同じ）
      if (spread < 1 && S.fov >= 109.9) {
        setSurface(false, { rise: true });
        if (approach) {
          approach.zTarget = 1 + Math.log(spread) * PINCH_Z;
          approach.speed = AP_WHEEL_SPEED;
        }
        return;
      }
      S.fov = Math.max(1.5, Math.min(110, S.fov / spread));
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
    if (S.surface || S.mission || S.galaxy || approach || !tapOK) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5 || performance.now() - downT > 500) return;
    const hit = pick(e.clientX, e.clientY);
    if (hit) setFocus(hit.type, hit.i);
  });
  cv.addEventListener('pointercancel', end);
  // ホイール: 降下帯の中では昇り降り。地表モードでは画角（引ききった先は、降下帯を上がる）。
  // 地球に注目している時は、降下帯の上の端より内側へ寄ろうとしたら、降下帯へ入る
  const notch = e => -Math.sign(e.deltaY) * AP_NOTCH * Math.max(0.25, Math.min(2, Math.abs(e.deltaY) / 100));
  cv.addEventListener('wheel', e => {
    if (approach) {
      e.preventDefault();
      // 行き過ぎた先（1 より少し上・0 より少し下）を許すのは、地表モード・地球の視点へ渡す合図にするため
      approach.zTarget = Math.max(-0.02, Math.min(1.02, approach.zTarget + notch(e)));
      approach.speed = AP_WHEEL_SPEED;
      return;
    }
    if (S.surface) {
      e.preventDefault();
      if (e.deltaY > 0 && S.fov >= 109.9) {
        setSurface(false, { rise: true });
        approach.zTarget = 1 + notch(e);
        approach.speed = AP_WHEEL_SPEED;
        return;
      }
      S.fov = Math.max(1.5, Math.min(110, S.fov * Math.exp(Math.sign(e.deltaY) * 0.1)));
      return;
    }
    // ミッションの視点から続けて移る間（glide）は、ホイールを着く距離に効かせる（引き続けた手が止まらない）
    if (fly?.wheel) {
      e.preventDefault();
      // 1 回の量は、回した量に合わせる（行単位の機器は 1 行 = 約 33 画素。トラックパッドの細かい入力で跳ねない）
      const px = Math.abs(e.deltaY) * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 800 : 1);
      const [lo, hi] = fly.wheel;
      fly.toOff.multiplyScalar(Math.exp(Math.sign(e.deltaY) * 0.12 * Math.min(2, px / 100)));
      fly.toOff.setLength(Math.max(lo, Math.min(hi, fly.toOff.length())));
      return;
    }
    if (S.mission || S.galaxy || fly || e.deltaY >= 0) return;
    if (S.focus?.type === 'body' && S.focus.i === EARTH
      && camera.position.distanceTo(controls.target) <= bodies.radius[EARTH] * AP_TOP * 1.02) {
      enterApproachFromOrbit();
      if (approach) approach.zTarget = Math.min(1.02, approach.z + notch(e));
    }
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
    cancelApproach();
    // 指を待って OrbitControls を止めている時は、止めたことを銀河の表示に「元の状態」として覚えさせない
    if (holdOrbit) { holdOrbit = false; controls.enabled = true; }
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
/** 進む向きの矢印を出しているか（確認用） */
export const galaxyArrowVisible = () => galaxyArrow.visible;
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
  const blockers = S.surface ? null : bodies;   // 地表では従来どおり地平線で判定する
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
    labels.place(item, pos, camera, w, h, rpx + 4, op, blockers);
    item.el.classList.toggle('active', S.focus?.type === 'body' && S.focus.i === i);
  }
  for (let q = 0; q < COMETS.length; q++) {
    const item = cometLabels[q];
    const focused = S.focus?.type === 'comet' && S.focus.i === q;
    // 彗星の名前は、ふだんは、太陽に近づいて光っている時だけ出す。銀河公転の軌跡を出している間は、遠くにいる彗星にも
    // 淡く出す（どの彗星も長い軌跡を引くので、名前が無いと、何の線か分からない）
    const dormant = cometVis.activity(q) < 0.03 && !focused;
    if (!settings.labels || !settings.comets || (dormant && !settings.galaxy) || S.mission?.hideLabels
      || (S.surface && belowHorizon(cometVis.position(q, _w1)))) { labels.hide(item); continue; }
    labels.place(item, cometVis.position(q, _w1), camera, w, h, 10, dormant ? 0.55 : 0.9, blockers);
    item.el.classList.toggle('active', focused);
  }
  // 銀河公転の軌跡を出している時: 太陽系が進む向きの目印
  // （「進む向きの矢印」のスイッチで、矢印と名前をまとめて消せる。名前だけなら「天体名」でも消える）
  galaxyArrow.visible = settings.galaxy && settings.galaxyArrow && !S.surface && !S.mission;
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
/** ミッションの表示の部品。アルテミス II（js/mission/view.js）か ISS（js/mission/issView.js）が、出している間だけ入れる */
S.mission = null;
/** 毎フレームの最後に呼ぶもの（画面の部品の更新など） */
export const tickers = [];
/** 毎フレーム、カメラとラベルを決めた後、描く直前に呼ぶもの（カメラに合わせて置く物。地表から見上げた ISS など） */
export const beforeRender = [];

let last = performance.now();
let skyDensity = 1;          // 地表モードの大気の濃さ（設定「大気」で 1 ⇄ 0）
const sunDirS = new THREE.Vector3();
let frames = 0;

// 絵の中心を、パネルやカードに隠れていない領域の中央へずらす（左にパネルがあると、注目した天体が
// 画面の中央ではなく、空いている所の中央に来る）。投影をずらすだけなので、ラベルもつつく判定もそのまま合う
// 縦も同じ: 下の再生バーのぶん、中心を少し上へ寄せる
// 寄る速さと、パネルの位置を読み直す間隔は、コマ数ではなく経過時間で決める（以前は 1 コマに 14 % ずつ・15 コマごとで、
// 画面の書き換えの速さ（60 Hz・144 Hz）で寄る速さが変わり、コマの遅い画面の確認では、寄りきる前に撮っていた）。
// 値は 60 コマ/秒の時に前と同じになるように選んだ: 1 秒に 9（1 コマ 1/60 秒で 14 %）、0.25 秒ごと
let viewShift = 0, viewShiftTarget = 0, viewShiftY = 0, viewShiftYTarget = 0, viewShiftW = 0, viewShiftH = 0, viewShiftAge = Infinity;
const VIEW_SHIFT_RATE = 9, VIEW_SHIFT_RECHECK = 0.25;
function updateViewShift(realDt) {
  const w = engine.width, h = engine.height;
  viewShiftAge += realDt;
  if (viewShiftAge >= VIEW_SHIFT_RECHECK) {
    viewShiftAge = 0;
    let left = 0, right = 0, bottom = 0;
    if (w >= 900) {
      const p = $('panel').getBoundingClientRect();
      if (p.width > 0 && p.height > 200) left = p.right;
      for (const id of ['info', 'mission', 'iss']) {
        const r = $(id).getBoundingClientRect();
        if (r.width > 0) right = Math.max(right, w - r.left);
      }
      for (const id of ['transport', 'galaxyBar']) {
        const r = $(id).getBoundingClientRect();
        if (r.height > 0) bottom = Math.max(bottom, h - r.top);
      }
    }
    // 地表モードでは、左右には寄せない（絵の中心 = 画面のまん中）。見回す視点なので、注目している物がパネルに
    // 隠れる心配が無く、上の方位の帯の印（視線の方位）を、画面のまん中に置ける
    viewShiftTarget = S.surface ? 0 : (left - right) / 2;
    viewShiftYTarget = bottom / 2;
  }
  const d = viewShiftTarget - viewShift, dy = viewShiftYTarget - viewShiftY;
  // 着いたら（0.5 画素より近づいたら）、目標にぴったり合わせて止まる（手前で止めると、着くまでのコマ数で端数が残る）
  if (viewShift === viewShiftTarget && viewShiftY === viewShiftYTarget && w === viewShiftW && h === viewShiftH) return;
  const k = 1 - Math.exp(-VIEW_SHIFT_RATE * realDt);
  viewShift = Math.abs(d) < 0.5 ? viewShiftTarget : viewShift + d * k;
  viewShiftY = Math.abs(dy) < 0.5 ? viewShiftYTarget : viewShiftY + dy * k;
  viewShiftW = w; viewShiftH = h;
  for (const cam of [camera, engine.localCamera]) cam.setViewOffset(w, h, -viewShift, viewShiftY, w, h);
}

// 確認用: 揺らぎ用の時刻を止める値（tools/e2e.mjs が、ページの読み込みの前に入れる。ふだんは無い）
const STILL_CLOCK = Number.isFinite(globalThis.__e2eStillClock) ? globalThis.__e2eStillClock : null;
// 確認用: 1 コマに進める時間を決まった値にする（同じく e2e が入れる）。ソフトウェア描画のコマはほとんど 0.1 秒の上限を超えるが、
// 軽い場面のコマだけ壁時計の時間になり、歩く・寄るといった動きの止まる所が、撮るたびにずれていた（iss-walk で 約 12 % の画素）
const FIXED_DT = Number.isFinite(globalThis.__e2eFixedDt) ? globalThis.__e2eFixedDt : null;
function frame(now) {
  requestAnimationFrame(frame);
  // 経過時間は 0〜0.1 秒に収める。上限は、タブに戻った直後に飛びすぎないように。下限は、最初のコマで負になることが
  // あるため（コマの時刻 now は「そのコマが始まった時刻」で、起動の処理が長いと、直前に読んだ時刻より前になる。
  // 負のままだと、視点の移動の計算が範囲の外へ出て、カメラの位置が 1 コマだけ NaN になる）
  const realDt = FIXED_DT ?? Math.max(0, Math.min((now - last) / 1000, 0.1));
  last = now;
  // 揺らぎ用の時刻（太陽の粒・コロナ、星のまたたき、噴射やプラズマのゆらぎ、海の揺れの位相）。経過時間には使わない。
  // 画面の確認（tools/e2e.mjs）だけは、決まった値に止める: 止めた場面の絵が変わらなくなり、落ち着いたら撮れる。毎回同じ絵にもなる
  const time = STILL_CLOCK ?? now / 1000;
  engine.resize();
  updateViewShift(realDt);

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
  const beforeStep = sys.t;   // 探索で移った分を除き、このコマで進めた秒数だけを渡す
  stepSimulation(realDt);
  const simDt = sys.t - beforeStep;

  bodies.place(sys);
  if (S.mission && S.mission.controlsCamera) S.mission.updateCamera(realDt, time);
  else updateCamera(realDt);
  camera.updateMatrixWorld();
  bodies.update(sys, camera, {
    time, earthAir: S.surface ? 0 : S.mission ? S.mission.earthAir ?? 1 : approach ? airShell(apHeight(approach.z)) : 1,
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
    // 地平線は、足元の地面（目の高さ 12 m）のもの。宇宙のシーンのカメラは、地球の面に潜らないように少し上
    // （OBS_EYE）に置いてあるが、その高さから見える丸い地球は、地面が覆い隠す
    // 月明かりの空と、街の灯りのかすみも、ここで描く
    const moonLight = moonlightNow();
    sky.update({
      cameraPos: camera.position, up: upS, sunDir: sunDirS, sunVisible: vis, density: skyDensity,
      radius: bodies.radius[EARTH] * 12, horizonDip: GROUND_HORIZON_DIP,
      moonDir: moonDirS, moonLight, north: northS, east: eastS, city: true,
    });
    starDim = sky.starDim; twinkle = skyDensity;        // 星のまたたきも大気のせいなので、一緒に消える
    // 足元の地面
    recheckGround(realDt);
    groundOpacity = Math.min(1, groundOpacity + realDt * 1.5);
    engine.localCamera.position.set(0, 0, 0);
    ground.update({
      east: eastS, up: upS, north: northS, sunDir: sunDirS, horizonColor: sky.horizonColor,
      sunVisible: vis, haze: skyDensity, opacity: groundOpacity, time, moonDir: moonDirS, moonLight,
    });
  } else if (S.mission?.sky) {
    starDim = S.mission.sky.starDim;
  } else if (approach) {
    // 降下帯: 150 km より下では、足元の地面と空を高さに合わせて描く。それより上は、宇宙から見た地球の絵だけ
    const h = apHeight(approach.z);
    if (h < 1.5e5) recheckGround(realDt);
    if (h < 1.5e5) starDim = drawTransit(time, h, settings.sky ? 1 : 0);
    else if (engine.localActive) { sky.mesh.visible = false; ground.mesh.visible = false; engine.localActive = false; }
  }
  syncEarthDetail();
  const moonContrast = sky.mesh.visible ? sky.moonContrast : 1;
  stars.update(sys.t / YEAR, { dim: starDim, moonContrast, fov: camera.fov, twinkle, time });
  // 「天の川」のスイッチが切れている時は 0（setBrightness は、明るさから表示・非表示も決める。
  // スイッチの側で表示だけを切っても、ここで毎コマ出し直されてしまう）
  // 面で光る天の川は、点の星より月明かりに埋もれやすい（指数は見た目の値）
  milkyway.setBrightness(settings.milkyway ? (1 - starDim) * (1 - starDim) * stars.brightness / 1.3 * moonContrast ** 3 : 0);
  cometVis.update(sys, camera, {
    visible: settings.comets, time, pixelRatio: engine.renderer.getPixelRatio(), viewportHeight: engine.height, fov: camera.fov,
    real: settings.real,
  });
  // 地表から見上げた空にも、惑星・彗星の軌跡を描く（公転面が空のどこを通るかが分かる。「軌跡」のスイッチで消せる）。
  // 地球と月の軌跡だけは、地表の近くでは描かない（足元の地球が通ってきた道筋で、地面の下から伸びる筋にしか見えない）。
  // 昼の空では、星と同じように、空の明るさに沈める。
  // ミッションの間は描かない（「軌跡」のスイッチは、ミッションの軌道の線を切り替える。惑星の軌跡と重なって紛らわしい）
  trails.group.visible = !S.mission;
  trails.setHomeHidden(S.surface || (!!approach && apHeight(approach.z) < 1.5e5));
  trails.setFade((1 - starDim) * (1 - starDim));
  // 時刻を飛ばした後・巻き戻しの間は、軌跡を、いまの位置から過去へ遡った道筋で埋め直す
  if (trails.needFill && trails.group.visible) trails.fill(sys);
  trails.finish();
  updateLabels();
  for (const f of beforeRender) f(realDt, time, simDt);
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
