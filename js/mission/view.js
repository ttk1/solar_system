// アルテミス II の再現の「見せる側」: 機体と発射台の配置、カメラ（外から・パイロット・軌道全体）、計器、出来事への移動。
// 軌道そのものは js/mission/artemis2.js が計算する（ここは、時刻 → 状態を引いて描くだけ）。
//
// 機体は「近景のシーン」（メートル単位、原点は機体。js/render/engine.js）に置く。近景のシーンの軸は宇宙のシーンと
// 同じ向きなので、姿勢や太陽の向きは宇宙のシーンの座標のまま使える。

import * as app from '../app.js';
import { engine, sys, bodies, S, settings, sky, labels } from '../app.js';
import * as Models from './models.js';
import { buildMission, phaseAt, missionEvents, padState, flyDebris, R_EARTH, T0, EVENTS, PAD, PROX } from './artemis2.js';
import { THREE } from '../render/engine.js';
import { vecToScene, M2U, U2M } from '../render/coords.js';
import { airShell } from '../render/planets.js';
import { track } from '../render/busy.js';
import { Plasma, plasmaLevel, entryHeat, EsmGlow, descentTime } from './plasma.js';
import { createGlideIn, watchPointAndZoom } from './glideIn.js';
import { entryAttitude, recoveryAzimuth, bankAt } from './entryAttitude.js';
import { EARTH, MOON, SUN, BODIES } from '../sim/bodies.js';
import { YEAR, unixMsToSim } from '../sim/constants.js';
import { earthMatrix, earthPole, localFrame } from '../sim/orientation.js';
import { $, toast, fmtDist } from '../ui/dom.js';
import { selectTab, collapseIfNarrow, applySharedView } from '../ui/panel.js';

const { camera, controls, localScene, localCamera } = engine;
const MU_E = BODIES[EARTH].gm, MU_M = BODIES[MOON].gm;
const R_MOON = BODIES[MOON].radiusKm * 1000;
const SPEED_REAL = Math.log10(1 / YEAR);
const speedOf = secondsPerSecond => Math.log10(secondsPerSecond / YEAR);

// ---------------------------------------------------------------------------
// 状態
// ---------------------------------------------------------------------------
let mission = null;          // 計算済みの軌道（Mission）
let heatAt = () => 0;        // 再突入で受けた熱の、時刻までの割合（外装の焼け。js/mission/plasma.js の entryHeat）
let events = [];
let building = null;         // 計算中のジェネレーター
let active = false;
let cam = 'chase';           // 'chase'（外から）| 'pilot'（機内）| 'orbit'（軌道全体）
let look = 'auto';           // パイロット視点の窓の向き: 'auto' | 'forward' | 'earth' | 'moon'
let cabinLamp = true;        // 機内灯（消すと、窓の外と表示装置の光が引き立つ）
// 機内の目の位置: 'seat'（席）か 'window'（窓のそば）。窓のそばから見るのは、望遠で見せる場面（地球の入り・出）だけで、
// 場面が決める。ズームに連動させてはいけない: 目の位置だけが窓の前へ飛ぶので、窓の中心から外れた向きを
// 見ていると、同じ向きの先が壁になる（ズームを 1 段進めたら真っ黒になる、という不具合になった）。
// 視点・窓の向きを選び直した時と、広い画角へ戻した時は、席へ戻す
let eye = 'seat';
let saved = null;            // 始める前の設定（終える時に戻す）
let urlOpts = null;          // 確認用の URL の指定（始めた時に 1 回だけ使う）

// 機体・発射台・機内・光（始めた時に作る）
let vehicle = null, site = null, cockpit = null, lighting = null, fallbackSun = null, plasma = null;
let pathLine = null, doneLine = null, moonLine = null, marker = null, craftLabel = null;

// このフレームの機体の状態
const y = new Float64Array(6);                 // 地心の位置・速度 [m, m/s]（黄道 J2000）
const craftS = new THREE.Vector3();            // 宇宙のシーンでの位置
const noseS = new THREE.Vector3(0, 1, 0);      // 機首の向き（宇宙のシーンの軸）
const upS = new THREE.Vector3(), eastS = new THREE.Vector3(), northS = new THREE.Vector3();
const sunDirS = new THREE.Vector3(), earthDirS = new THREE.Vector3(), moonDirS = new THREE.Vector3();
const attitude = new THREE.Quaternion();       // 機体の姿勢（今）
const attitudeTarget = new THREE.Quaternion();
let phase = null, altitude = 0, prevT = NaN, config = '', lastComputedT = NaN;
let telemetryTimer = 0;

// カメラの操作量
const chase = { az: 0.6, el: 0.12, dist: 300, userDist: false };
// 機内の視線の既定: 少し下を向いた広めの画角（上半分に窓、下に計器盤が入る。席からの見え方に近い）。
// 窓の正面（pitch = 0）は窓の中心で、計器盤は その下 約 48° にある（js/mission/cockpit.js の配置）
const HEAD_FOV = 78, HEAD_PITCH = -0.3;
const head = { yaw: 0, pitch: HEAD_PITCH, fov: HEAD_FOV };
const frameQ = new THREE.Quaternion();         // 外からのカメラの基準の向き（地球の近くは局所水平、遠くは黄道の系）
const baseQ = new THREE.Quaternion();          // 機内の基準の向き（窓の正面）
const cabinQ = new THREE.Quaternion();         // 基準に波の揺れを加えた向き。次のコマの追従には混ぜない

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const vAirS = new THREE.Vector3();             // 大気に対する速度 [m/s]（近景のシーンの座標。compute が決める）
const _pO = new THREE.Vector3(), _pU = new THREE.Vector3();
const _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3(), _e3 = new THREE.Vector3();
// パラシュートの束の向き（吊りひもの側。近景のシーンの座標。パラシュートが無い間は 0）と、束をその向きへ沿わせる回転（機体の座標で）
const chuteDirS = new THREE.Vector3(), chuteQ = new THREE.Quaternion();
const _Yaxis = new THREE.Vector3(0, 1, 0), _cq = new THREE.Vector3(), _qc = new THREE.Quaternion();
let recAz = null;            // パラシュートの下の水平な進む向きの方位（recoveryAzimuth。計算した再突入ごとに 1 回）
let bankShown = 0;           // 計器へ渡すバンク角 [rad]（再突入の間だけ。ほかは 0）
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion();
const _M = new Float64Array(9), _u = [0, 0, 0], _e = [0, 0, 0], _n = [0, 0, 0], _ps = new Float64Array(6);

const CHASE_DIST = { stack: 300, core: 260, coreNoLas: 240, upper: 90, orion: 34, cm: 18 };
// 「外から」の距離の上限 [m]。引ききってさらに引くと、今の絵のまま軌道全体の視点へ移り、地球からのカメラの距離の
// GLIDE_OUT 倍で止まる（縮尺を一気に変えない）。見下ろす角は GLIDE_EL 以上（そこから先は、地球を中心にしたズーム）。
const CHASE_MAX = 2e7, GLIDE_OUT = 1.3, GLIDE_EL = 20 * Math.PI / 180;
// 共有リンクから戻す「外から」の距離の上限 [m]。「軌道全体」から寄ってきた途中は、操作の上限 CHASE_MAX より遠いことがある
const CHASE_SHARE_MAX = 2e9;

// ---------------------------------------------------------------------------
// 機体の状態（位置・姿勢・光の向き）を、いまの時刻で計算する
// ---------------------------------------------------------------------------
function compute(force = false) {
  const t = sys.t;
  if (!force && t === lastComputedT) return;
  lastComputedT = t;
  mission.stateAt(t, y);
  const earthPos = bodies.position(EARTH);
  vecToScene(y, _a, M2U);
  craftS.copy(earthPos).add(_a);
  const r = Math.hypot(y[0], y[1], y[2]);
  altitude = r - R_EARTH;
  phase = phaseAt(mission, t);

  // その場の上（地心から外向き）・東・北
  upS.set(y[0], y[2], -y[1]).normalize();
  const pole = earthPole(t, _u);
  _b.set(pole[0], pole[2], -pole[1]);
  eastS.crossVectors(_b, upS);
  if (eastS.lengthSq() < 1e-12) eastS.set(1, 0, 0);
  eastS.normalize();
  northS.crossVectors(upS, eastS);

  sunDirS.subVectors(bodies.position(SUN), craftS).normalize();
  earthDirS.subVectors(earthPos, craftS).normalize();
  moonDirS.subVectors(bodies.position(MOON), craftS).normalize();

  // ---- 機首の向き ----
  const s = t - T0;
  // 大気（地面）に対する速度と、慣性の速度
  const w = 7.2921159e-5;
  const vax = y[3] - w * (pole[1] * y[2] - pole[2] * y[1]), vay = y[4] - w * (pole[2] * y[0] - pole[0] * y[2]), vaz = y[5] - w * (pole[0] * y[1] - pole[1] * y[0]);
  const vAir = _c.set(vax, vaz, -vay), vIn = _d.set(y[3], y[5], -y[4]);
  vAirS.copy(vAir);
  const nose = _a;
  let z = null;
  bankShown = 0;
  chuteDirS.set(0, 0, 0);
  if (phase.id === 'pad' || phase.id === 'ignition') nose.copy(upS);
  else if (phase.id === 'ascent') {
    // 離床の直後は真上、速度が付いたら大気に対する速度の向き
    const k = Math.min(1, Math.max(0, (s - 6) / 20));
    nose.copy(upS).multiplyScalar(1 - k).addScaledVector(vAir.clone().normalize(), k).normalize();
  } else if (t >= EVENTS.smSep + CM_RAISE) {
    // 再突入（サービスモジュールを切り離して CM_RAISE 秒の後から）〜着水の後（js/mission/entryAttitude.js）。窓のある側（下の z。外観の窓の方位
    // Models.WINDOW_AZ をそこへ向ける）を揚力の側に置く（どちらの側かは推定。docs/mission.md）
    const sp = mission.log.splash;
    const wet = phase.id === 'splash';
    if (!recAz || recAz.sp !== sp) recAz = { sp, ...recoveryAzimuth(mission) };
    const bank = bankAt(mission, t);
    if (phase.id === 'entry' && !(t >= sp?.drogueT)) bankShown = bank;
    const h = _e3.copy(eastS).multiplyScalar(recAz.e).addScaledVector(northS, recAz.n);
    const a = entryAttitude({
      t, vAir: vAir.toArray(), up: upS.toArray(), heading: h.toArray(), bank, wet,
      drogueT: sp?.drogueT ?? Infinity, mainT: sp?.mainT ?? Infinity, mainOpen: Models.MAIN_OPEN,
    });
    nose.fromArray(a.nose);
    z = _b.fromArray(a.z);
    if (a.chute) chuteDirS.fromArray(a.chute);
  } else if (phase.config === 'orion' && t >= EVENTS.icpsSep + PROX_FLIP && t < EVENTS.uss) {
    // ICPS のそばでの操縦の試験: 宙返りして、機首（ドッキングの側）を ICPS の目標へ向ける。回るのは ICPS の
    // 左右の軸（X）のまわりだけ（proxOffset の経路は、ICPS の Y・Z の面の中）
    const R = icpsFrame();
    const q = proxOffset(t, _e1).applyQuaternion(R).normalize();
    nose.copy(q).negate();
    const ax = _e2.set(1, 0, 0).applyQuaternion(R);
    z = _b.crossVectors(ax, nose);
  } else if (phase.id === 'arb') {
    // 遠地点上昇噴射: 進行方向から外向きに傾けて噴く（傾きは軌道計算が解いた値）
    const v = vIn.clone().normalize();
    const out = upS.clone().addScaledVector(v, -upS.dot(v)).normalize();
    nose.copy(v).multiplyScalar(Math.cos(mission.log.arbPitch)).addScaledVector(out, Math.sin(mission.log.arbPitch));
  } else {
    // 軌道上: 進行方向（ICPS とつながっている間・噴射の間は、推力の向き = ほぼ進行方向）
    nose.copy(vIn).normalize();
  }
  // ---- 単独飛行の間の姿勢（実際の運用に合わせる。出典と、分かっていない所は docs/mission.md の「機体の姿勢」）----
  //   巡航: 機体の後ろ（サービスモジュールのエンジンの側）を太陽へ向ける（tail-to-Sun。熱と電力のための基本の姿勢）
  //   月の観測の時間帯: 主な窓を月へ向ける（そのうえで、できるだけ後ろを太陽へ向けたままにする）
  //   噴射の間: 上のまま（推力の向き）
  // 姿勢の時系列データは公開されていないので、機首のまわりの回転の角度は分からない。ここでは、窓のある側（下の z）を
  // 黄道の北の側へ向けて、動かさない（勝手に回って見えないように）
  //   サービスモジュールの切り離しの SM_PREP 秒前から: 進行方向へ（切り離しの姿勢。推定）
  const burning = phase.thrust.esm > 0 || phase.thrust.icps > 0;
  const cruise = !z && t >= EVENTS.uss && t < EVENTS.smSep - SM_PREP && !burning;
  if (cruise && t >= EVENTS.obsStart && t < EVENTS.obsEnd) {
    // 窓の向き（機首から窓の側へ WINDOW_TILT 傾いた向き）を、月へ。機首は、月から WINDOW_TILT 離れた向きのうち、太陽の反対にいちばん近い向き
    const tilt = windowTilt();
    const p = _c.copy(sunDirS).negate().addScaledVector(moonDirS, sunDirS.dot(moonDirS));
    if (p.lengthSq() < 1e-8) p.set(0, 1, 0).addScaledVector(moonDirS, -moonDirS.y);
    p.normalize();
    nose.copy(moonDirS).multiplyScalar(Math.cos(tilt)).addScaledVector(p, Math.sin(tilt));
    z = _b.copy(moonDirS).multiplyScalar(Math.sin(tilt)).addScaledVector(p, -Math.cos(tilt));
  } else if (cruise) {
    nose.copy(sunDirS).negate();
    z = _b.set(0, 1, 0).addScaledVector(nose, -nose.y);
    if (z.lengthSq() < 1e-6) z.set(1, 0, 0).addScaledVector(nose, -nose.x);
  }
  noseS.copy(nose);
  if (!z) {
    // 地球のそば（上昇〜ICPS のそばでの運用）と再突入: z（窓のある側。SLS とつながっている間は機体の +Z）を、その場の上へ向ける
    z = _b.copy(upS).addScaledVector(noseS, -upS.dot(noseS));
    if (z.lengthSq() < 1e-6) z.copy(northS).multiplyScalar(-1).addScaledVector(noseS, northS.dot(noseS));   // 真上を向いている時は南を基準に
  }
  z.addScaledVector(noseS, -z.dot(noseS)).normalize();
  const x = _c.crossVectors(noseS, z).normalize();
  attitudeTarget.setFromRotationMatrix(_m4.makeBasis(x, noseS, z));
  // 上の z は「窓の側」として選んだ向き。Orion が単独で飛ぶ間は、実際の窓の方位（Models.WINDOW_AZ。+Z ではなく +X の近く）が
  // z へ向くよう、機体の軸のまわりに回す。SLS とつながっている間は回さない（発射台でハッチが塔の側を向く形のまま）
  if (phase.config === 'orion' || phase.config === 'cm') attitudeTarget.multiply(Q_WINDOW);
}
// 機体の座標で、窓の方位を +Z へ移す回転（機体の軸 = Y のまわり）
const Q_WINDOW = new THREE.Quaternion().setFromUnitVectors(
  new THREE.Vector3(Math.cos(Models.WINDOW_AZ), 0, Math.sin(Models.WINDOW_AZ)), new THREE.Vector3(0, 0, 1));

// ---------------------------------------------------------------------------
// カメラ
// ---------------------------------------------------------------------------
/** 回収中に窓から見せる向き（仰角・方位・切り替えは見立て）。真上を向く機首の水平成分は使わない */
function recoveryLook(sp, fwd) {
  // 減速用（軸から 0.1 rad、真上に近い）の間は高めに、主（0.21 rad）が出たら少し下げて見上げる
  const drogue = sys.t < sp.mainT, chutes = sys.t < sp.mainT + Models.MAIN_OPEN + 20;
  const el = (drogue ? 78 : chutes ? 70 : -8) * Math.PI / 180;
  if (chutes) fwd.copy(drogue ? vehicle.recovery.drogueAxis : vehicle.recovery.mainAxis).applyQuaternion(chuteQ).applyQuaternion(attitude);
  else if (sunDirS.dot(upS) > 0) fwd.copy(sunDirS);
  else fwd.copy(northS);
  fwd.addScaledVector(upS, -fwd.dot(upS));
  if (fwd.lengthSq() < 1e-8) fwd.copy(northS);
  fwd.normalize().multiplyScalar(Math.cos(el)).addScaledVector(upS, Math.sin(el));
}

/**
 * 指数で追いかける向き・長さを、見えない差まで寄ったら目標に合わせる（指数の追従は、いつまでも目標に着かない。止めた場面で
 * カメラが動き続けて、画面の確認（tools/e2e.mjs）が止まるのを待ちきれず、撮るたびに絵がわずかに違っていた）
 */
const SNAP_ANGLE = 1e-6;   // [rad]。100 m 先で 0.1 mm
function followQ(q, target, k) {
  if (q.angleTo(target) < SNAP_ANGLE) q.copy(target); else q.slerp(target, k);
}
function updateCamera(realDt, time = performance.now() / 1000) {
  compute();
  // 姿勢は、決まった速さ（シミュレーションの時間で 1 秒に SLEW_RATE まで）で向きを変える。巡航の姿勢と噴射・観測の姿勢の
  // 間は、実際の機体と同じく、ゆっくり回って移る（時刻を飛ばした直後は、すぐ合わせる。止めている間は回らない）
  const jumped = !(Math.abs(sys.t - prevT) < 30);
  // 再突入の間は、バンクの切り替え（15°/s。js/mission/artemis2.js の ENTRY_ROLL_RATE）に付いて行ける速さで回す
  // （着水で、傾いて吊られた姿勢から立つ時も同じ）
  const rate = phase.id === 'entry' || phase.id === 'splash' ? ENTRY_SLEW : SLEW_RATE;
  if (jumped) attitude.copy(attitudeTarget); else attitude.rotateTowards(attitudeTarget, Math.abs(sys.t - prevT) * rate);
  // パラシュートの束は、機体の傾き・揺れによらず、吊りひもの向きに沿わせる（js/mission/models.js の setRecovery へ渡す）
  if (chuteDirS.lengthSq() > 0) chuteQ.setFromUnitVectors(_Yaxis, _cq.copy(chuteDirS).applyQuaternion(_qc.copy(attitude).invert()));
  else chuteQ.identity();
  const focus = vehicle ? vehicle.focusY(phase.config) : 40;
  noseS.set(0, 1, 0).applyQuaternion(attitude);

  if (cam === 'chase') {
    const near = altitude < 3.0e6;
    chaseFrame(_q);
    if (jumped) frameQ.copy(_q); else followQ(frameQ, _q, Math.min(1, realDt * 0.8));
    // 形態に合った距離へ（ユーザーが自分で変えていない間だけ）
    const want = CHASE_DIST[phase.config] ?? 100;
    // （時刻を飛ばした時は、向きと同じく、すぐ合わせる）
    if (!chase.userDist) chase.dist = jumped || Math.abs(want - chase.dist) < 1e-4 ? want : chase.dist + (want - chase.dist) * Math.min(1, realDt * 1.5);
    // 地面より下へカメラを潜らせない（発射台の近くで、見下ろす角度を保つ）
    const ce = Math.cos(chase.el);
    const off = _a.set(Math.sin(chase.az) * ce, Math.sin(chase.el), Math.cos(chase.az) * ce).multiplyScalar(chase.dist).applyQuaternion(frameQ);
    if (near && altitude < 2000) {
      const h = altitude + focus * noseS.dot(upS) + off.dot(upS);      // カメラの高さ [m]
      if (h < -22) off.addScaledVector(upS, -22 - h);
    }
    // 近景のカメラ: 機体の原点から見た位置 [m]。宇宙のカメラは同じ場所
    localCamera.position.copy(noseS).multiplyScalar(focus).add(off);
    camera.position.copy(craftS).addScaledVector(localCamera.position, M2U);
    camera.up.set(0, 1, 0).applyQuaternion(frameQ);
    camera.lookAt(_b.copy(craftS).addScaledVector(noseS, focus * M2U));
    // 「軌道全体」から寄ってきた途中: 今の構図から、ここで置いた構図へ補間する（js/mission/glideIn.js。時刻を飛ばしたらやめる）
    if (jumped) glideIn.cancel();
    if (glideIn.apply(off, camera, realDt)) {
      localCamera.position.copy(noseS).multiplyScalar(focus).add(off);
      camera.position.copy(craftS).addScaledVector(localCamera.position, M2U);
    }
    setFov(50);
  } else if (cam === 'pilot') {
    // 窓の正面をどこへ向けるか
    let mode = look;
    const sp = mission.log.splash;
    const recovery = mode === 'auto' && sp && sys.t >= sp.drogueT;
    if (mode === 'auto' && !recovery) {
      const dMoon = bodies.position(MOON).distanceTo(craftS) * U2M;
      mode = phase.id === 'outbound' || phase.id === 'flyby' ? 'moon' : phase.id === 'return' ? 'earth' : dMoon < 6e7 ? 'moon' : 'horizon';
    }
    const fwd = _a;
    if (recovery) recoveryLook(sp, fwd);
    else if (mode === 'moon') fwd.copy(moonDirS);
    else if (mode === 'earth') fwd.copy(earthDirS);
    else if (mode === 'forward') fwd.copy(noseS);
    else {
      // 地平線を見下ろす向き: 進行方向から、地球の側へ 22° 下げる
      const horiz = _b.copy(noseS).addScaledVector(upS, -noseS.dot(upS));
      if (horiz.lengthSq() < 1e-6) horiz.copy(northS);
      horiz.normalize();
      fwd.copy(horiz).multiplyScalar(Math.cos(0.38)).addScaledVector(upS, -Math.sin(0.38));
      if (phase.id === 'pad' || phase.id === 'ignition' || (phase.id === 'ascent' && sys.t - T0 < 60)) fwd.copy(noseS);
    }
    fwd.normalize();
    // 機内の「上」: 地球の近くでは地球の反対（地平線が水平に見える）、遠くでは黄道の北。高度に応じて少しずつ混ぜる
    // （1 つの高度で切り替えると、そこを通る時に、視線の軸のまわりに機内ごと回って見える）
    const up = _b.set(0, 1, 0).lerp(upS, nearWeight(altitude));
    up.addScaledVector(fwd, -up.dot(fwd));
    if (up.lengthSq() < 1e-6) up.copy(northS);
    up.normalize();
    const right = _c.crossVectors(fwd, up).normalize();
    _q.setFromRotationMatrix(_m4.makeBasis(right, up, _d.copy(fwd).multiplyScalar(-1)));
    const follow = recovery ? 1 - Math.exp(-0.55 * realDt) : Math.min(1, realDt * 1.2);
    if (jumped) baseQ.copy(_q); else followQ(baseQ, _q, follow);
    cabinQ.copy(baseQ);
    if (sp && sys.t >= sp.t) {
      // update より先なので、外装の回転を読まず、同じ揺らぎ用の時刻（js/app.js の frame の time）から求める。
      // 機体の軸での傾きを近景の軸へ写し、窓と目を一緒に揺らす
      const rock = Models.rockAt(time);
      _q.setFromEuler(rock.rotation).premultiply(attitude).multiply(_qNear.copy(attitude).invert());
      cabinQ.premultiply(_q);
    }
    // 頭の向き（ドラッグで見回す）
    camera.quaternion.copy(cabinQ).multiply(_q.setFromEuler(new THREE.Euler(head.pitch, head.yaw, 0, 'YXZ')));
    camera.position.copy(craftS).addScaledVector(noseS, focus * M2U);
    localCamera.position.set(0, 0, 0);
    setFov(head.fov);
  }
  if (camera.near !== 1e-9) { camera.near = 1e-9; camera.updateProjectionMatrix(); }
}
/** 姿勢を変える速さの上限 [rad/秒]（シミュレーションの時間で。約 3°/秒。実機の値ではなく、見た目に無理のない速さ） */
const SLEW_RATE = 3 * Math.PI / 180;
const ENTRY_SLEW = 16 * Math.PI / 180;
// 機内の目から、耐熱シールドの中心の頂点までの、機軸に沿った隔たり [m]（仰向けの座席の背がシールドの側。目測の見立て）
const SHIELD_BELOW_EYE = 1.5;
/** サービスモジュールを切り離す何秒前に、切り離しの姿勢（進行方向）へ移り始めるか（推定） */
const SM_PREP = 180;
/**
 * サービスモジュールを切り離してから、耐熱シールドを再突入へ向けるまで [s]。NASA の再突入の実況
 * （https://www.nasa.gov/blogs/missions/2026/04/10/artemis-ii-flight-day-10-re-entry-live-updates/）で、切り離しは
 * 7:33 p.m. EDT、7:37 p.m. の項に「Orion performed the crew module raise burn, adjusting the spacecraft's orientation
 * to align its heat shield for re-entry」。時刻は、イベント表（docs/mission.md の H）の「Crew module raise burn」
 * 23:36 UTC（切り離しの 3 分後。実況の 7:37 は、済んだ後に載せた時刻と見る）。それまでは切り離しの姿勢のまま
 */
const CM_RAISE = 180;
/** ICPS から離れ始めてから、宙返りを始めるまで [s]（推定。機体どうしが十分に離れてから） */
const PROX_FLIP = 200;

/** 機首と、窓の正面の向きのなす角 [rad]（機内のモデルの配置から。js/mission/cockpit.js の noseAxis。寸法は写真からの目測） */
function windowTilt() {
  const n = cockpit?.noseAxis;
  return n ? Math.acos(Math.max(-1, Math.min(1, -n.z))) : 0.84;
}
const _qId = new THREE.Quaternion(), _qNear = new THREE.Quaternion();
/**
 * 「外から」のカメラの基準の向き（の目標）: 地球の近くでは局所水平（上 = 地心の反対）、遠くでは黄道の系。
 * 2 つの基準は、高度に応じて少しずつ混ぜる（nearWeight）。1 つの高度で切り替えると、そこを通る時に
 * カメラが機体のまわりを一気に回り込み、機体が進行方向の軸で回ったように見える
 * （slerpQuaternions は、受け手を先に 1 つ目の引数で上書きする。受け手と 2 つ目の引数を同じ入れ物にすると、
 * いつも 1 つ目の向きになる: 以前はそうなっていて、地球の近くでもカメラの上が黄道の北のままで、絵が倒れていた）
 */
function chaseFrame(out) {
  _qNear.setFromRotationMatrix(_m4.makeBasis(eastS, upS, _e1.copy(northS).multiplyScalar(-1)));
  return out.slerpQuaternions(_qId, _qNear, nearWeight(altitude));
}
const glideIn = createGlideIn();
/**
 * 「軌道全体」から、今の絵のまま続けて「外から」へ寄る（「軌道全体」で機体を指して寄った時、機体の名前を押した時）。
 * 着く所は、今のカメラの向きから見て、今の距離の 1 / GLIDE_OUT（「外から」の距離の上限より遠くても）
 */
function enterFromOverview() {
  const focus = vehicle ? vehicle.focusY(phase.config) : 40;
  const aim = _e2.copy(craftS).addScaledVector(noseS, focus * M2U);
  const rel = camera.position.clone().sub(aim).multiplyScalar(U2M);
  const q = camera.quaternion.clone();
  setCam('chase');
  chaseFrame(frameQ);
  const l = rel.clone().applyQuaternion(_q.copy(frameQ).invert()).normalize();
  chase.el = Math.max(-1.45, Math.min(1.45, Math.asin(Math.max(-1, Math.min(1, l.y)))));
  chase.az = Math.atan2(l.x, l.z);
  // 上限より遠くても、そこで止める（縮尺を一気に変えない）。その先は、ホイールで寄る（上限より外では、寄る向きにだけ動く）
  chase.dist = Math.max(6, rel.length() / GLIDE_OUT);
  chase.userDist = true;
  glideIn.start(rel, q);
}
/** 地球の近さ（1 = 近い、0 = 遠い）: 高度 3,000 km より下で 1、4 万 km より上で 0。間は、高度の対数でなめらかに移る */
function nearWeight(alt) {
  return 1 - smoothstep(Math.log(3.0e6), Math.log(4.0e7), Math.log(Math.max(alt, 1)));
}
function setFov(f) {
  if (camera.fov !== f) { camera.fov = f; camera.updateProjectionMatrix(); }
}

// ---------------------------------------------------------------------------
// 毎フレーム: 機体・発射台・光・軌道の線・計器
// ---------------------------------------------------------------------------
function update(realDt, time) {
  compute();
  const t = sys.t, s = t - T0;
  const dtSim = t - prevT;
  const playing = Number.isFinite(dtSim) && dtSim !== 0;
  const smooth = Number.isFinite(dtSim) && dtSim > 0 && dtSim < 30;

  // 形態の切り替えと、打ち上げ脱出システム・フェアリングの投棄の演出（ふつうに再生していて、その時刻をまたいだ時だけ。
  // 機体の座標で決まった動きをする js/mission/models.js の JETTISON）。ブースター・コア段・ICPS・サービスモジュールは、
  // 自分の軌道を持つ（placeDebris）
  if (smooth) {
    const crossed = e => prevT < e && t >= e;
    if (crossed(EVENTS.lasJettison)) { vehicle.jettison('las'); vehicle.jettison('fairings'); }
  }
  if (phase.config !== config) {
    config = phase.config;
    vehicle.setConfig(config);
    if (!smooth) vehicle.resetEffects();
  } else if (!smooth && Number.isFinite(dtSim) && dtSim !== 0) {
    vehicle.resetEffects();
  }
  prevT = t;

  // 大気の濃さ（噴射炎の広がり・空の色・光）
  const pressure = altitude > 120e3 ? 0 : Math.exp(-Math.max(0, altitude) / 7100);
  vehicle.setThrust(phase.thrust);
  // 切り離した部品とパドルの展開は、シミュレーションの時間で進める。実時間で進めると、速い再生（10 倍・60 倍）の時に、
  // 切り離した段が機体のそばにいつまでも付いて来るように見える（離れる速さが、時計に対して何十分の 1 になる）
  vehicle.update(smooth ? dtSim : 0, time, pressure);

  const inside = cam === 'pilot', overview = cam === 'orbit';
  engine.localActive = !overview;
  vehicle.group.visible = !inside && !overview;
  vehicle.group.quaternion.copy(attitude);
  placeDebris(inside, overview);
  // 再突入の後: パラシュート・浮き袋・焼けた外装・海面（js/mission/models.js の setRecovery。姿勢を決めた後に呼ぶ）
  const sp = mission.log.splash;
  // 目の高さ。遠くへ引いた時は、地球の丸みのぶん高くなる
  const camAlt = Math.max(0, _a.copy(upS).multiplyScalar(R_EARTH + altitude).add(localCamera.position).length() - R_EARTH);
  vehicle.setRecovery(sp && config === 'cm' ? {
    t, drogueT: sp.drogueT, mainT: sp.mainT, splashT: sp.t, burn: heatAt(t), altitude, camAlt, up: upS, sunDir: sunDirS,
    horizon: sky.horizonColor, time, inside, overview, chuteQ,
  } : null);
  // 再突入の光（js/mission/plasma.js）: 耐熱シールドの前に立ち、大気に対する速度の向きに沿って後ろへ尾を引く。
  // 機内からは、目の位置から機首と反対へ SHIELD_BELOW_EYE の所にシールドがあるとして置く（窓の外に光の膜と尾が見える）
  const pl = phase.id === 'entry' && !overview ? plasmaLevel(altitude, vAirS.length()) : 0;
  if (pl > 0) {
    _pU.copy(vAirS).normalize();
    if (inside) _pO.copy(noseS).multiplyScalar(-SHIELD_BELOW_EYE);
    else _pO.copy(noseS).multiplyScalar(vehicle.shieldY);
  }
  plasma.set(pl, _pO, _pU, time, inside);
  if (cockpit) {
    cockpit.group.visible = inside;
    cockpit.group.quaternion.copy(cabinQ);
    cockpit.setCovered(t < EVENTS.lasJettison);
    cockpit.setCabinLight?.(cabinLamp ? 1 : 0);
    // 目の位置（席か、窓のそば）。ズームでは変えない（下の eye の説明）
    cockpit.setViewpoint?.(eye);
    cockpit.update?.(realDt, time);          // 表示装置の描き直しは、一時停止中も続ける（止めると、値が入らないまま残る）
  }
  // 太陽電池パドルを太陽へ向ける（機首と太陽のなす角だけ回す）
  vehicle.setArrayRoll?.(Math.acos(Math.max(-1, Math.min(1, noseS.dot(sunDirS)))));

  // ---- 光: 太陽（地球の影に入ると消える）・地球照・空の光 ----
  const along = earthDirS.dot(sunDirS) * (altitude + R_EARTH);     // 太陽の方向へ測った、地心までの距離
  const miss = Math.sqrt(Math.max(0, (altitude + R_EARTH) ** 2 - along * along));
  const shadow = along > 0 ? 1 - smoothstep(R_EARTH * 0.995, R_EARTH * 1.01, miss) : 0;
  const daySide = Math.max(0, -earthDirS.dot(sunDirS));           // 真下の地球が、どれだけ昼か
  let sunLight = 1 - shadow;
  // 大気の中では、太陽が低いほど光が弱く赤い（空の色は SkyDome が持っている）
  const sunAlt = sunDirS.dot(upS);
  if (pressure > 0.01) sunLight *= 1 - pressure * (1 - smoothstep(-0.05, 0.25, sunAlt));
  const earthLight = Math.min(1, 1.2 * R_EARTH * R_EARTH / ((altitude + R_EARTH) ** 2)) * (0.15 + 0.85 * daySide);
  const ambient = pressure * smoothstep(-0.1, 0.2, sunAlt);
  // 影を作る範囲 [m]。少しずつ変えると影がちらつくので、段階ごとの決まった値で切り替える
  // （発射台では塔の影まで入る広さ、飛行中は機体だけ）
  const radius = inside ? 3.4 : config === 'cm' ? 5 : config === 'orion' ? 12 : config === 'upper' ? 16 : altitude < 400 ? 230 : 72;
  if (lighting) {
    lighting.update({
      sunDir: sunDirS, sunLight, earthDir: altitude < 5e7 ? earthDirS : null, earthLight, ambient,
      center: _a.copy(noseS).multiplyScalar(inside ? 0 : vehicle.focusY(config)), radius,
    });
  } else if (fallbackSun) {
    fallbackSun.position.copy(sunDirS);
    fallbackSun.intensity = 3 * sunLight;
  }

  // ---- 発射台と空（大気の中だけ） ----
  const lowAir = altitude < 130e3 && phase.id !== 'splash' && s < 1200;
  site.group.visible = lowAir && s < 600 && !overview;
  const inAir = camAlt < 140e3 && !overview;
  sky.mesh.visible = inAir;
  if (inAir) {
    sky.update({
      cameraPos: camera.position, up: upS, sunDir: sunDirS, sunVisible: 1,
      density: Math.exp(-camAlt / 9000), radius: bodies.radius[EARTH] * 12,
      horizonDip: Math.acos(R_EARTH / (R_EARTH + Math.max(camAlt, 2))),
    });
    view.sky = { starDim: sky.starDim };
  } else {
    view.sky = null;
  }
  if (site.group.visible) {
    // 発射台は地球と一緒に回る。機体から見た位置 [m] と、東・上・南の向き
    padState(t, _ps);
    site.group.position.set(_ps[0] - y[0], _ps[2] - y[2], -(_ps[1] - y[1]));
    earthMatrix(t, _M);
    localFrame(_M, PAD.lat, PAD.lon, _u, _e, _n);
    const e = _a.set(_e[0], _e[2], -_e[1]), u = _b.set(_u[0], _u[2], -_u[1]), so = _c.set(-_n[0], -_n[2], _n[1]);
    site.group.quaternion.setFromRotationMatrix(_m4.makeBasis(e, u, so));
    site.setAltitude(camAlt);
    site.setEnvironment({ horizonColor: sky.horizonColor, sunDir: sunDirS, daylight: smoothstep(-0.12, 0.15, sunDirS.dot(u)) });
    site.setExhaust(s < -6.4 ? 0 : Math.min(1, (s + 6.4) / 34), time);
  }
  // 天体名は「天体名」のスイッチに従う。機内だけは出さない（壁や計器盤の向こうにある天体の名前まで、手前に浮いて見える）
  view.hideLabels = inside;

  // ---- 軌道の線（地球に対する道筋）と、軌道全体の表示での機体の印 ----
  // 線の原点は機体（頂点は機体からの相対位置。rebuildPath）。機内からは線を見せない
  if (!inside) rebuildPath();
  // 絵の上では、いま見えている機体（Orion など）は、機体の原点（発射時の全体の根元）から機首の側へ数十 m 離れている。
  // 線がその絵を通るよう、同じだけずらす（軌道の計算の上では、意味のない差）
  _a.copy(craftS).addScaledVector(noseS, vehicle.focusY(config) * M2U);
  // ミッションの間は、「軌跡」のスイッチが、この軌道の線（機体の道筋と、月の道筋）を切り替える
  for (const l of [pathLine, doneLine, moonLine]) { l.position.copy(_a); l.visible = !inside && settings.trails; }
  marker.position.copy(craftS);
  marker.visible = overview;
  const far = !overview && chase.dist > 3e5;
  if ((overview || far) && settings.labels) labels.place(craftLabel, craftS, camera, engine.width, engine.height, 10, 1); else labels.hide(craftLabel);

  // ---- 計器 ----
  telemetryTimer -= realDt;
  if (telemetryTimer <= 0) { telemetryTimer = 0.2; updateHud(); }
}
function smoothstep(a, b, x) {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

// ---------------------------------------------------------------------------
// 切り離した物（固体ブースター・コア段・ICPS・サービスモジュール）
// ---------------------------------------------------------------------------
// 切り離した瞬間の状態から、自分の軌道を持たせる（重力と空気抵抗。js/mission/artemis2.js の flyDebris）。
// 位置は時刻だけで決まる（再生・出来事への移動・共有リンクのどれでも同じ所に出る）。形は機体の部品の複製。
// 表示の位置: 機体の絵の中心（focusY）を、ミッションの軌道の点とみなす。切り離した物の位置は
//   （その物の地心の位置 − ミッションの軌道の位置）＋（いまの機体の絵の中心）
// で、切り離した瞬間は、部品が付いていた場所にぴったり重なる。値の根拠と推定の線引きは docs/mission.md の「切り離した物」
const SRB_PUSH = 6;          // 分離用モーター（BSM）が押す加速度 [m/s²]、1 秒（推定。向きは「上と外へ」= AAS 25-122）
const DEBRIS_DEFS = [
  // part: 機体の部品の名前、ev: 切り離しの出来事、after: 切り離した後の機体の形態、air: 切り離しの時の機首が対気速度の向きか、
  // dv: 機首の向きに沿った切り離しの速さ [m/s]（負 = 後ろへ）、beta: 弾道係数 [kg/m²]、span: 計算する長さ [s]、
  // burn: これより低い高度では描かない（燃え尽き・分解。推定）、spin: 回る速さ [rad/s]（機体の軸ごと。推定）
  { part: 'srbL', ev: 'srbSep', after: 'core', air: true, out: -1, dv: 0, beta: 1000, span: 900, spin: [0.01, 0.03, 0.03] },
  { part: 'srbR', ev: 'srbSep', after: 'core', air: true, out: 1, dv: 0, beta: 1000, span: 900, spin: [-0.01, -0.03, -0.03] },
  { part: 'core', ev: 'coreSep', after: 'upper', dv: -1.0, beta: 200, span: 3 * 3600, burn: 70e3, spin: [0.004, 0.002, 0.003] },
  { part: 'icps', ev: 'icpsSep', after: 'orion', prox: true, beta: 100, span: 6 * 3600, spin: [0, 0, 0] },
  { part: 'esm', ev: 'smSep', after: 'cm', dv: -0.5, beta: 200, span: 3600, burn: 75e3, spin: [0.02, 0.008, 0.012] },
];
const DEBRIS_FAR = 300e3;    // これより遠い物は描かない [m]（画面の上では点にもならない）
const debris = DEBRIS_DEFS.map(def => ({ def, q: null, path: null, obj: null }));
let debrisGroup = null, esmGlow = null;
const _sy = new Float64Array(6), _sp = [0, 0, 0], _m4b = new THREE.Matrix4();
const _f1 = new THREE.Vector3(), _f2 = new THREE.Vector3(), _f3 = new THREE.Vector3(), _f4 = new THREE.Vector3();
const _qs = new THREE.Quaternion(), _eu = new THREE.Euler();

/**
 * 切り離しの時の機体の姿勢（宇宙のシーンの軸）: 機首は慣性の速度（air なら大気に対する速度）の向き、+Z はその場の上。
 * compute の、その時刻の姿勢と同じ決め方（打ち上げ中は対気速度、軌道上は進行方向）
 */
function sepFrame(t, air, out) {
  mission.stateAt(t, _sy);
  let vx = _sy[3], vy = _sy[4], vz = _sy[5];
  if (air) {
    const p = earthPole(t, _sp), w = 7.2921159e-5;
    vx -= w * (p[1] * _sy[2] - p[2] * _sy[1]); vy -= w * (p[2] * _sy[0] - p[0] * _sy[2]); vz -= w * (p[0] * _sy[1] - p[1] * _sy[0]);
  }
  const n = _f1.set(vx, vz, -vy).normalize();
  const up = _f2.set(_sy[0], _sy[2], -_sy[1]).normalize();
  const z = _f3.copy(up).addScaledVector(n, -up.dot(n)).normalize();
  const x = _f4.crossVectors(n, z).normalize();
  return out.setFromRotationMatrix(_m4b.makeBasis(x, n, z));
}
function icpsFrame() {
  const d = debris[3];
  return d.q ??= sepFrame(EVENTS.icpsSep, false, new THREE.Quaternion());
}

// ICPS のそばでの操縦の試験（NASA「Key Test Drive of Orion on NASA's Artemis II to Aid Future Missions」）:
// ばねで離れ、宙返りして ICPS へ向き、約 300 ft で止まる → ゆっくり約 30 ft まで寄る（ICPS の上端の目標）→ 止まって
// 操縦の確かめ → 側面の目標へ回って約 30 ft まで寄る → 確かめ → 離れる → 自動の離脱噴射。距離は資料の値、時刻の配分は推定。
// 経路は ICPS の軸（切り離しの時の姿勢のまま、向きを保つ）の Y・Z の面の中で、[時刻（切り離しからの秒）, 距離 r, 角 θ]
// （ICPS の中心から Orion の絵の中心まで。θ = 0 は ICPS の上端の側、90° は側面（+Z））。距離は、
// ICPS の中心から端まで（上端 8.5 m・側面 2.55 m）＋ 機体どうしのすき間 ＋ Orion の中心から機首まで（4.9 m）
const FT = 0.3048;
const PROX_KEYS = [
  [0, null, 0],                                   // 切り離しの瞬間（距離は機体の形から）
  [900, 8.5 + 300 * FT + 4.9, 0],                 // 約 300 ft まで離れて止まる
  [1300, 8.5 + 300 * FT + 4.9, 0],
  [PROX.near, 8.5 + 30 * FT + 4.9, 0],            // 上端の目標へ約 30 ft まで
  [3100, 8.5 + 30 * FT + 4.9, 0],
  [3700, 30, Math.PI / 2],                        // 側面へ回る
  [4300, 2.55 + 30 * FT + 4.9, Math.PI / 2],      // 側面の目標へ約 30 ft まで
  [4800, 2.55 + 30 * FT + 4.9, Math.PI / 2],
  [5100, 40, Math.PI / 2],                        // 離れる
];
/** 時刻 t の、ICPS の中心から見た Orion の絵の中心の位置（ICPS の軸で）[m] */
function proxOffset(t, out) {
  const k = (EVENTS.uss - EVENTS.icpsSep) / PROX.span;
  const s = Math.max(0, t - EVENTS.icpsSep) / k;
  const r0 = vehicle.focusY('orion') - vehicle.parts.icps.userData.rest.y;
  const key = j => [PROX_KEYS[j][0], PROX_KEYS[j][1] ?? r0, PROX_KEYS[j][2]];
  let j = 0;
  while (j < PROX_KEYS.length - 1 && s >= PROX_KEYS[j + 1][0]) j++;
  const [ta, ra, aa] = key(j);
  let r = ra, a = aa;
  if (j < PROX_KEYS.length - 1) {
    const [tb, rb, ab] = key(j + 1), f = smoothstep(ta, tb, s);
    r = ra + (rb - ra) * f; a = aa + (ab - aa) * f;
  }
  return out.set(0, r * Math.cos(a), r * Math.sin(a));
}

/** 切り離した物の軌道（初めて要る時に計算する） */
function debrisPath(d) {
  if (d.path) return d.path;
  const def = d.def, tSep = EVENTS[def.ev];
  const q = d.q ??= sepFrame(tSep, def.air, new THREE.Quaternion());
  const y0 = new Float64Array(6);
  const add = (v, o) => { y0[o] += v.x; y0[o + 1] -= v.z; y0[o + 2] += v.y; };      // シーンの軸 → 黄道
  let t0 = tSep, push = null;
  if (def.prox) {
    // 離脱噴射の時刻から: Orion の噴射の前の状態から、操縦の試験の最後の相対位置を引いた所（ICPS は試験の間、受け身の目標）
    t0 = EVENTS.uss;
    mission.stateAt(t0 - 1e-3, y0);
    add(proxOffset(t0, _f1).applyQuaternion(q).negate(), 0);
  } else {
    mission.stateAt(tSep, y0);
    add(_f1.copy(vehicle.parts[def.part].userData.rest).sub(_f2.set(0, vehicle.focusY(def.after), 0)).applyQuaternion(q), 0);
    add(_f1.set(0, def.dv, 0).applyQuaternion(q), 3);
    if (def.out) {
      // 分離用モーター: 機体の外（±X）と上（+Z）へ押す
      const p = _f1.set(def.out, 0, 1).normalize().multiplyScalar(SRB_PUSH).applyQuaternion(q);
      push = { acc: [p.x, -p.z, p.y], dur: 1 };
    }
  }
  d.path = flyDebris(mission.eph, t0, y0, { beta: def.beta, push, span: def.span });
  if (def.part === 'esm') d.burnTime = descentTime(d.path, def.burn);
  return d.path;
}

/** 部品の複製（形と材質は共有する）。噴射炎は消しておく */
function debrisObject(d) {
  if (d.obj) return d.obj;
  const o = vehicle.parts[d.def.part].clone(true);
  o.position.set(0, 0, 0); o.rotation.set(0, 0, 0);
  o.visible = true;
  o.traverse(c => { if (c.isSprite || c.material?.uniforms?.uIntensity) c.visible = false; });
  debrisGroup.add(o);
  return (d.obj = o);
}

/** 切り離した物を置く。inside（機内の視点）の時は、目（機体の絵の中心）を原点に */
function placeDebris(inside, overview) {
  const t = sys.t;
  debrisGroup.visible = !overview;
  esmGlow.group.visible = false;
  // 切り離しの時の姿勢を先に求めておく（sepFrame は下で使う作業用のベクトルを書き換える）
  for (const d of debris) d.q ??= sepFrame(EVENTS[d.def.ev], d.def.air, new THREE.Quaternion());
  const C = _f3.copy(noseS).multiplyScalar(vehicle.focusY(config));
  for (const d of debris) {
    const def = d.def, tSep = EVENTS[def.ev];
    let pos = null;
    if (!overview && t >= tSep) {
      if (def.prox && t < EVENTS.uss) {
        pos = proxOffset(t, _f4).applyQuaternion(icpsFrame()).negate().add(C);
      } else {
        const p = debrisPath(d);
        if (t <= p.tEnd) {
          p.stateAt(t, _sy);
          const alt = Math.hypot(_sy[0], _sy[1], _sy[2]) - R_EARTH;
          pos = _f4.set(_sy[0] - y[0], _sy[2] - y[2], -(_sy[1] - y[1])).add(C);
          if (def.part === 'esm') {
            if (pos.lengthSq() <= DEBRIS_FAR * DEBRIS_FAR) {
              const origin = _f1.copy(pos);
              if (inside) origin.sub(C);
              const velocity = _f2.set(_sy[3], _sy[5], -_sy[4]);
              esmGlow.set(origin, velocity, alt, t - d.burnTime, localCamera.position);
            }
            if (t >= d.burnTime) pos = null;
          } else if (def.burn && alt < def.burn && t > tSep + 60) pos = null;
        }
      }
      if (pos && pos.lengthSq() > DEBRIS_FAR * DEBRIS_FAR) pos = null;
    }
    if (!pos) { if (d.obj) d.obj.visible = false; continue; }
    const o = debrisObject(d);
    o.visible = true;
    o.position.copy(pos);
    if (inside) o.position.sub(C);
    const dt = t - tSep;
    o.quaternion.copy(d.q)
      .multiply(_qs.setFromEuler(_eu.set(def.spin[0] * dt, def.spin[1] * dt, def.spin[2] * dt)));
  }
}

// ---------------------------------------------------------------------------
// 計器
// ---------------------------------------------------------------------------
const pad2 = n => String(Math.floor(n)).padStart(2, '0');
function fmtMet(s) {
  const sign = s < 0 ? 'T−' : 'T+';
  const a = Math.abs(s), d = Math.floor(a / 86400);
  const hms = `${pad2((a % 86400) / 3600)}:${pad2((a % 3600) / 60)}:${pad2(a % 60)}`;
  return d > 0 ? `${sign}${d} 日 ${hms}` : `${sign}${hms}`;
}
/** 残り時間を短く（「1:57」「3 時間 12 分」「2 日 5 時間」） */
function fmtRemain(s) {
  if (s < 3600) return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
  if (s < 86400) return `${Math.floor(s / 3600)} 時間 ${Math.floor((s % 3600) / 60)} 分`;
  return `${Math.floor(s / 86400)} 日 ${Math.floor((s % 86400) / 3600)} 時間`;
}
const NOTE = {
  pad: '発射台 39B。打ち上げを待つ。',
  ignition: 'コア段の RS-25 エンジン 4 基に点火。',
  ascent: '2 本の固体ロケットブースターとコア段で上昇。機体は、質量 約 2,600 トン・推力 約 39 MN。',
  leo: '近地点が低い楕円軌道。遠地点で近地点を上げ、次の近地点で高軌道へ上がる。',
  prm: 'ICPS の噴射で、近地点を大気の外へ上げる。',
  arb: 'ICPS を約 20 分噴射して、遠地点を 7 万 km まで上げる。',
  heo: '地球を 23.5 時間で 1 周する高軌道。機器の点検と、ICPS のまわりでの操縦の試験を行う。',
  prb: 'Orion の主エンジンで近地点を上げる。',
  tli: 'Orion の主エンジンを約 6 分噴射して、月へ向かう軌道に乗る。',
  outbound: '月へ向かう 4 日間。速さは地球の重力でしだいに落ちる。機体は、後ろ（エンジンの側）を太陽へ向けて飛ぶ。',
  otc: '月への狙いを合わせる軌道修正（この計算で求めた量を噴射）。',
  flyby: '月の裏側を回る。エンジンは使わず、月の重力で向きを変えて地球へ戻る（自由帰還軌道）。',
  return: '地球へ戻る 4 日間。地球の重力で加速していく。機体は、後ろ（エンジンの側）を太陽へ向けて飛ぶ。',
  rtc: '大気圏への入り方を合わせる軌道修正。',
  entry: '秒速 11 km で大気圏へ。空気抵抗で減速し、パラシュートで降りる。',
  splash: '太平洋に着水。',
};
function updateHud() {
  const t = sys.t, s = t - T0;
  $('missionPhase').textContent = phase.name;
  $('missionMet').textContent = fmtMet(s);
  const r = Math.hypot(y[0], y[1], y[2]);
  const pole = earthPole(t, _u), w = 7.2921159e-5;
  const vGround = Math.hypot(y[3] - w * (pole[1] * y[2] - pole[2] * y[1]), y[4] - w * (pole[2] * y[0] - pole[0] * y[2]), y[5] - w * (pole[0] * y[1] - pole[1] * y[0]));
  const vIn = Math.hypot(y[3], y[4], y[5]);
  const dMoon = bodies.position(MOON).distanceTo(craftS) * U2M;
  // 体に感じる加速度: 速度の変化から重力（地球と月）を引いたもの
  const ya = new Float64Array(6), yb = new Float64Array(6);
  mission.stateAt(t - 0.5, ya); mission.stateAt(t + 0.5, yb);
  const m = [0, 0, 0];
  mission.eph.at(mission.eph.moon, t, m);
  const dm = Math.hypot(y[0] - m[0], y[1] - m[1], y[2] - m[2]);
  let g2 = 0;
  for (let k = 0; k < 3; k++) {
    const grav = -MU_E * y[k] / (r * r * r) - MU_M * (y[k] - m[k]) / (dm * dm * dm);
    g2 += (yb[3 + k] - ya[3 + k] - grav) ** 2;
  }
  let accelG = Math.sqrt(g2) / 9.80665;
  if (phase.id === 'pad' || phase.id === 'splash') accelG = 1;
  const low = altitude < 2e6;
  const rows = [];
  const row = (k, v) => rows.push(`<dt>${k}</dt><dd>${v}</dd>`);
  // 着水の後は、海面の高さと地球の形の差で数 m だけ負になる。「-0.0 km」と出さないよう、0 で切る
  row('高度', low ? `${(Math.max(0, altitude) / 1000).toFixed(altitude < 1e5 ? 1 : 0)} km` : fmtDist(altitude));
  row(low ? '対地速度' : '速さ', `${((low ? vGround : vIn) / 1000).toFixed(2)} km/s`);
  row('加速度', accelG < 0.005 ? '無重量' : `${accelG.toFixed(2)} G`);
  row('地球の中心から', fmtDist(r));
  row(dMoon < 8e7 ? '月面から' : '月まで', fmtDist(dMoon < 8e7 ? dMoon - R_MOON : dMoon));
  const next = events.find(e => e.t > t);
  if (next) row(`次: ${next.label}`, `あと ${fmtRemain(next.t - t)}`);
  $('missionTelemetry').innerHTML = rows.join('');
  $('missionNote').textContent = NOTE[phase.id] ?? '';
  // 出来事の一覧: いちばん最近に過ぎたものを選択表示
  let current = -1;
  events.forEach((e, i) => { if (e.t <= t) current = i; });
  [...$('missionSteps').children].forEach((b, i) => b.classList.toggle('active', i === current));
  // 機内の計器へも同じ値を渡す
  cockpit?.setTelemetry?.({
    met: s, phase: phase.name, phaseId: phase.id, altitude, speed: low ? vGround : vIn, accelG,
    earthDistance: r, moonDistance: dMoon, pitch: Math.asin(Math.max(-1, Math.min(1, noseS.dot(upS)))), yaw: 0, roll: bankShown,
    thrust: Math.max(phase.thrust.srb, phase.thrust.core, phase.thrust.icps, phase.thrust.esm),
  });
}

// ---------------------------------------------------------------------------
// 始める・終える・出来事へ移る
// ---------------------------------------------------------------------------
function build3d() {
  vehicle = Models.createLaunchVehicle();
  site = Models.createLaunchSite();
  cockpit = Models.createCockpit();
  cockpit.group.name = 'cockpit';
  cockpit.group.visible = false;
  debrisGroup = new THREE.Group();
  plasma = new Plasma();
  esmGlow = new EsmGlow();
  localScene.add(vehicle.group, vehicle.recovery.group, site.group, cockpit.group, debrisGroup, plasma.group, esmGlow.group);
  if (Models.createLocalLighting) {
    lighting = Models.createLocalLighting();
    localScene.add(lighting.group);
    // タッチ端末（スマホ・タブレット）では影を切る（描画が倍近く重くなるため）
    if (window.matchMedia('(pointer: coarse)').matches) lighting.setShadows?.(false);
  } else {
    fallbackSun = new THREE.DirectionalLight(0xfff4e6, 3);
    localScene.add(fallbackSun, new THREE.HemisphereLight(0xbfd4ff, 0x40382c, 0.25));
  }

  // 軌道の線: 地球に対する道筋。全体は淡く、通った所は明るく。頂点は毎コマ rebuildPath が
  // 「機体からの相対位置」で作り直す（理由は rebuildPath の説明）。2 本の線は同じ頂点を使い、描く範囲だけが違う
  pathAttr = new THREE.BufferAttribute(new Float32Array((mission.n + 2 * DENSE_N + 1) * 3), 3);
  pathAttr.setUsage(THREE.DynamicDrawUsage);
  moonAttr = new THREE.BufferAttribute(new Float32Array(mission.eph.n * 3), 3);
  moonAttr.setUsage(THREE.DynamicDrawUsage);
  const mk = (attr, color, opacity) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', attr);
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
    line.frustumCulled = false;
    engine.scene.add(line);
    return line;
  };
  pathLine = mk(pathAttr, 0x5f7896, 0.5);
  doneLine = mk(pathAttr, 0xffc266, 0.95);
  // 月の道筋（同じ期間）
  moonLine = mk(moonAttr, 0x8a8f99, 0.35);
  pathBuiltT = NaN;
  // 軌道全体の表示での機体の印（画面上で一定の大きさの光点）
  marker = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3)),
    new THREE.PointsMaterial({ color: new THREE.Color(3, 2.2, 1.2), size: 7, sizeAttenuation: false, depthTest: false, transparent: true }));
  marker.frustumCulled = false;
  engine.scene.add(marker);
  craftLabel = labels.add('オリオン', 'craft', () => (cam === 'orbit' ? enterFromOverview() : setCam('chase')));
}

// 機体のそばで軌道の線を細かく打ち直す時刻の並び: 機体の時刻から ± DENSE_OFFS[j] 秒（0.05 秒から、4% ずつ間隔を広げて
// 約 30 分先まで）。近くほど細かいので、数十 m まで寄っても折れ線に見えない
const DENSE_N = 186, DENSE_SPAN = 1800;
const DENSE_OFFS = Array.from({ length: DENSE_N + 1 }, (_, j) => 0.05 * (Math.pow(1.04, j) - 1) / 0.04);
let pathAttr = null, moonAttr = null, pathBuiltT = NaN;
const _ys = new Float64Array(6);
/**
 * 軌道の線の頂点を、機体からの相対位置で作り直す（時刻が変わったコマだけ）。
 *
 * 頂点を「地球からの位置」のまま持つと、GPU の単精度の計算で、地球から数万 km 離れた機体のそばでは数 km ぶんの
 * 丸め誤差が出る。機体を数十 m の距離から見ると、線が機体から大きく外れ、カメラが動くたびに誤差の出方が変わって
 * 線が跳ね回る。機体からの相対位置にすると、機体のそば（= カメラのそば）ほど値が小さく、誤差も小さい。
 * 線の置き場所（機体の位置）は倍精度で持つ。
 *
 * あわせて、機体の前後 30 分ぶんは、記録の点ではなく、補間した位置を細かく打つ（記録の点を直線で結ぶと、
 * 寄った時に折れ線に見え、弧のふくらみのぶん機体が線から外れる）。
 */
function rebuildPath() {
  const t = sys.t;
  if (t === pathBuiltT) return;
  pathBuiltT = t;
  const a = pathAttr.array, ox = y[0], oy = y[1], oz = y[2];
  let k = 0;
  const put = (px, py, pz) => { a[k++] = (px - ox) * M2U; a[k++] = (pz - oz) * M2U; a[k++] = -(py - oy) * M2U; };
  const T = mission.t, Y = mission.y, n = mission.n;
  const tc = Math.max(mission.tStart, Math.min(mission.tEnd, t));
  // 手前: 記録の点 → 細かい点 → 機体
  let i = 0;
  for (; i < n && T[i] < tc - DENSE_SPAN; i++) put(Y[i * 6], Y[i * 6 + 1], Y[i * 6 + 2]);
  for (let j = DENSE_N; j >= 1; j--) {
    const tt = tc - DENSE_OFFS[j];
    if (DENSE_OFFS[j] > DENSE_SPAN || tt <= mission.tStart) continue;
    mission.stateAt(tt, _ys); put(_ys[0], _ys[1], _ys[2]);
  }
  mission.stateAt(tc, _ys); put(_ys[0], _ys[1], _ys[2]);
  const done = k / 3;
  // 先: 細かい点 → 記録の点
  for (let j = 1; j <= DENSE_N; j++) {
    const tt = tc + DENSE_OFFS[j];
    if (DENSE_OFFS[j] > DENSE_SPAN || tt >= mission.tEnd) break;
    mission.stateAt(tt, _ys); put(_ys[0], _ys[1], _ys[2]);
  }
  while (i < n && T[i] <= tc + DENSE_SPAN) i++;
  for (; i < n; i++) put(Y[i * 6], Y[i * 6 + 1], Y[i * 6 + 2]);
  pathAttr.needsUpdate = true;
  pathLine.geometry.setDrawRange(0, k / 3);
  doneLine.geometry.setDrawRange(0, Math.max(2, done));

  // 月の道筋も、同じ原点（機体）からの相対位置で
  const m = moonAttr.array, eph = mission.eph;
  for (let q = 0; q < eph.n; q++) {
    m[q * 3] = (eph.moon[q * 6] - ox) * M2U; m[q * 3 + 1] = (eph.moon[q * 6 + 2] - oz) * M2U; m[q * 3 + 2] = -(eph.moon[q * 6 + 1] - oy) * M2U;
  }
  moonAttr.needsUpdate = true;
}

function setLinesVisible(on) {
  for (const o of [pathLine, doneLine, moonLine, marker]) if (o) o.visible = on;
}

/**
 * @param {'chase'|'pilot'|'orbit'} name
 * @param {{glide?: boolean}} [o] glide: 「外から」を引ききった所から、今の絵のまま続けて軌道全体へ移る
 */
function setCam(name, o = {}) {
  cam = name;
  for (const b of $('missionCams').querySelectorAll('button')) b.classList.toggle('active', b.dataset.cam === name);
  $('missionLook').classList.toggle('hidden', name !== 'pilot');
  $('missionLampRow').classList.toggle('hidden', name !== 'pilot');
  if (!active) return;
  glideIn.cancel();
  view.controlsCamera = name !== 'orbit';
  controls.enabled = name === 'orbit';
  if (name === 'orbit' && o.glide) {
    // カメラはその場から、注視点を機体から地球へ、画面の上を黄道の北へ寄せながら、少し引いた所へ移る。
    // 引き続ける手はそのまま地球を中心にした視点のズームになる（js/app.js の setFocus の glide）
    const focus = vehicle.focusY(phase.config);
    const target = new THREE.Vector3().copy(craftS).addScaledVector(noseS, focus * M2U);
    camera.near = 0.001; camera.updateProjectionMatrix();
    bodies.place(sys);
    // 着く所: 地球の中心からの距離が、今の GLIDE_OUT 倍（縮尺を一気に変えない。その先は、ホイールを回したぶんだけ引く）。
    // 向きは今のカメラの方位のまま、黄道面から GLIDE_EL 以上は見下ろす（月の近くから引くと、横から見た軌道が線に潰れるため）
    const from = camera.position.clone().sub(bodies.position(EARTH));
    const dist = from.length() * GLIDE_OUT;
    const dir = from.clone().normalize(), flat = Math.hypot(dir.x, dir.z);
    if (dir.y < Math.sin(GLIDE_EL) && flat > 1e-6) dir.set(dir.x / flat * Math.cos(GLIDE_EL), Math.sin(GLIDE_EL), dir.z / flat * Math.cos(GLIDE_EL));
    app.setFocus('body', EARTH, { from: dir, dist, dur: 1.6, glide: { target } });
  } else if (name === 'orbit') {
    // 地球を中心に、月の軌道が収まる距離から見下ろす
    camera.up.set(0, 1, 0);
    setFov(50);
    camera.near = 0.001; camera.updateProjectionMatrix();
    bodies.place(sys);
    const moonDist = bodies.position(MOON).distanceTo(bodies.position(EARTH));
    app.setFocus('body', EARTH, { from: new THREE.Vector3(0.25, 0.9, 0.35), dist: moonDist * 2.7, quick: true });
  } else {
    S.focus = null; app.cancelFly();      // 軌道全体へ移る途中で戻った時、移動の演出を残さない
    app.hooks.onFocus();
    chase.userDist = false;
    head.yaw = 0; head.pitch = HEAD_PITCH;
    eye = 'seat';
    prevT = NaN;       // 姿勢と基準の向きを、すぐ合わせる
  }
}
function setLamp(on) {
  cabinLamp = on;
  $('missionLamp').checked = on;
}
function setLook(name) {
  look = name;
  for (const b of $('missionLook').querySelectorAll('button')) b.classList.toggle('active', b.dataset.look === name);
  head.yaw = 0; head.pitch = HEAD_PITCH;
  eye = 'seat';
  if (head.fov < 45) head.fov = HEAD_FOV;      // 望遠のままだと、席からは窓枠の一部しか見えない
}

// 出来事ごとの、移る先（その何秒前へ）・速さ・視点
const STEP = {
  launch: { lead: 12, speed: SPEED_REAL, cam: 'chase', az: 0.9, el: 0.06 },
  srbSep: { lead: 12, speed: SPEED_REAL, cam: 'chase', az: 2.4, el: 0.25 },
  las: { lead: 8, speed: SPEED_REAL, cam: 'chase', az: 2.2, el: 0.2 },
  meco: { lead: 15, speed: SPEED_REAL, cam: 'chase', az: 2.2, el: 0.2 },
  arb: { lead: 20, speed: speedOf(10), cam: 'chase', az: 2.6, el: 0.25 },
  icpsSep: { lead: 15, speed: SPEED_REAL, cam: 'chase', az: 0.8, el: 0.3 },
  prox: { lead: 300, speed: speedOf(10), cam: 'chase', az: 0.8, el: 0.3 },
  tli: { lead: 20, speed: speedOf(10), cam: 'chase', az: 2.6, el: 0.2 },
  // 地球の入り・出: 地球の円盤（月の近くからは直径 約 2°）が月の縁を横切るのに 4 分ほどかかる。望遠で見る
  // 月の観測の場面は、機内灯を消して始める（実際の飛行でも、観測の間は機内を暗くしていた。docs/mission.md）
  earthset: { lead: 330, speed: speedOf(20), cam: 'pilot', look: 'earth', fov: 16, pitch: 0, lamp: false, eye: 'window' },
  flyby: { lead: 2400, speed: speedOf(60), cam: 'pilot', look: 'moon', lamp: false },
  earthrise: { lead: 50, speed: speedOf(20), cam: 'pilot', look: 'earth', fov: 16, pitch: 0, lamp: false, eye: 'window' },
  entry: { lead: 90, speed: speedOf(4), cam: 'chase', az: 0.5, el: 0.2 },
  bank: { lead: 20, speed: speedOf(2), cam: 'chase', az: 0.5, el: 0.2 },
  splash: { lead: 150, speed: speedOf(4), cam: 'chase', az: 0.6, el: 0.15 },
};
function goEvent(id) {
  const e = events.find(x => x.id === id), st = STEP[id];
  if (!e || !st) return;
  app.jumpTo(e.t - st.lead, { instant: true });
  app.setSpeedLog(st.speed);
  app.setRunning(true, 1);
  if (st.az !== undefined) { chase.az = st.az; chase.el = st.el; }
  setCam(st.cam);
  setLook(st.look ?? 'auto');
  head.fov = st.fov ?? HEAD_FOV;
  head.pitch = st.pitch ?? HEAD_PITCH;
  eye = st.eye ?? 'seat';
  setLamp(st.lamp ?? true);
  prevT = NaN;
}

function activate(eventId) {
  // 狭い画面では、場面を選んだら、下のシートを畳んで絵を見せる
  if (active) { goEvent(eventId); collapseIfNarrow(); return; }
  if (S.mission && S.mission !== view) S.mission.close();      // ISS の表示（js/mission/issView.js）を出していたら、終える
  if (S.surface) app.setSurface(false);
  if (S.galaxy) app.setGalaxyScale(false);
  app.cancelApproach();
  saved = { real: settings.real, speedLog: S.speedLog, fov: camera.fov };
  if (!vehicle) build3d();
  // 近景の光は、出している間だけ点ける（近景のシーンは ISS の表示も使い、そちらも自分の光を持つ）
  (lighting?.group ?? fallbackSun).visible = true;
  active = true;
  S.mission = view;
  S.focus = null; app.hooks.onFocus();
  // 実スケールに固定する（誇張した大きさだと、地球と月が機体に対して巨大になる。スイッチは、終えるまで押せなくする）。
  // 惑星の軌跡は、ミッションの間は描かない（js/app.js の frame。地球のそばでは長い筋になるだけ）
  app.setSetting('real', true);
  app.hooks.onSurface();
  // 地球の画像を 8K にする（打ち上げ・地球を回る軌道・再突入では、2K の画像（1 画素 約 20 km）だと地表がぼやける。
  // ISS の表示と同じ）。スマホ・タブレットでは、読み込む量とメモリーを考えて、そのまま（「高画質」のスイッチで選べる）
  if (!matchMedia('(pointer: coarse)').matches) bodies.setEarthDetail(true);
  setLinesVisible(true);
  $('mission').classList.remove('hidden');
  selectTab('mission');
  collapseIfNarrow();
  goEvent(eventId);
  if (urlOpts) {
    const o = urlOpts;
    urlOpts = null;
    // 共有リンクと出来事からの秒数指定は、着水後の海上も 1 時間まで開ける
    if (o.at != null || o.dt) {
      const t = o.at != null ? Math.max(mission.tStart, o.at) : sys.t + o.dt;
      app.jumpTo(Math.min(mission.tEnd + 3600, t), { instant: true });
      prevT = NaN;
    }
    if (o.speed != null) app.setSpeedLog(o.speed);
    // URL の値は、決まった候補・範囲の中の数の時だけ使う
    if (['chase', 'pilot', 'orbit'].includes(o.cam)) setCam(o.cam);
    if (['auto', 'forward', 'earth', 'moon'].includes(o.look)) setLook(o.look);
    if (o.lamp === '0' || o.lamp === '1') setLamp(o.lamp === '1');
    if (cam === 'chase') {
      if (o.az != null) chase.az = o.az;
      if (o.el != null) chase.el = Math.max(-1.45, Math.min(1.45, o.el));
      if (o.zoom != null) { chase.dist = Math.max(6, Math.min(CHASE_SHARE_MAX, o.zoom)); chase.userDist = true; }
    } else if (cam === 'pilot') {
      if (o.az != null) head.yaw = Math.max(-1.9, Math.min(1.9, o.az));
      if (o.el != null) head.pitch = Math.max(-1.1, Math.min(1.1, o.el));
      if (o.zoom != null) head.fov = Math.max(10, Math.min(95, o.zoom));
      if (o.eye === 'window') eye = 'window';
    } else if (o.at != null) {
      // 「軌道全体」は自由な視点: 注目している天体と構図を、URL から戻す
      applySharedView();
    }
    if (o.pause) app.setRunning(false);
  }
}

function close() {
  if (!active) return;
  active = false;
  S.mission = null;
  engine.localActive = false;
  // 近景のシーンは地表モードの地面も使うので、機体・発射台・機内は隠しておく
  for (const o of [vehicle, vehicle?.recovery, site, cockpit, plasma, esmGlow]) if (o) o.group.visible = false;
  if (debrisGroup) debrisGroup.visible = false;
  (lighting?.group ?? fallbackSun).visible = false;
  sky.mesh.visible = false;
  setLinesVisible(false);
  labels.hide(craftLabel);
  $('mission').classList.add('hidden');
  controls.enabled = true;
  camera.up.set(0, 1, 0);
  camera.fov = saved.fov; camera.near = 0.001; camera.updateProjectionMatrix();
  S.focus = null; app.hooks.onFocus();
  bodies.setEarthDetail(false);
  app.setSetting('real', saved.real);
  app.hooks.onSurface();
  app.setSpeedLog(saved.speedLog);
  app.resetView(true);
}

/** 軌道を計算してから（まだなら）、出来事 eventId の場面で始める */
function start(eventId = 'launch') {
  if (mission) { activate(eventId); return; }
  if (building) return;
  toast('アルテミス II の軌道を計算しています…', 8000);
  $('missionStart').disabled = true;
  // 計算が終わって始めるまでを「途中」と数える（画面の確認が、計算の途中を撮らないように。js/render/busy.js）
  let finished;
  track(new Promise(resolve => { finished = resolve; }));
  // 次のフレームで始める（知らせを先に描くため）。計算は 1 秒ほどで、少しずつ進める
  // 計算の途中で例外になった時も「途中」を終える（数が 0 に戻らないと、画面の確認が上限まで待ってから失敗にする。
  // 例外そのものは投げ直すので、コンソールのエラーとして見える）
  const guarded = f => () => { try { f(); } catch (e) { finished(); throw e; } };
  setTimeout(guarded(() => {
    building = buildMission(sys);
    const pump = guarded(() => {
      const t0 = performance.now();
      let r;
      do { r = building.next(); } while (!r.done && performance.now() - t0 < 30);
      if (!r.done) { requestAnimationFrame(pump); return; }
      building = null;
      mission = r.value;
      events = missionEvents(mission);
      heatAt = entryHeat(mission);
      $('missionStart').disabled = false;
      renderSteps();
      const L = mission.log;
      toast(`軌道を計算しました（月面から ${Math.round(L.flyby.altitude / 1000).toLocaleString()} km を通過、軌道修正 ${L.otcDv.toFixed(1)} m/s と ${L.rtcDv.toFixed(1)} m/s）`, 6000);
      activate(eventId);
      finished();
    });
    pump();
  }), 60);
}

function renderSteps() {
  const box = $('missionSteps');
  box.textContent = '';
  for (const e of events) {
    const b = document.createElement('button');
    const sub = document.createElement('span');
    sub.className = 'sub2'; sub.textContent = e.sub;
    b.append(e.label, sub);
    b.addEventListener('click', () => start(e.id));
    box.appendChild(b);
  }
}

/** アプリに渡す窓口（js/app.js のメインループが呼ぶ） */
const view = {
  controlsCamera: true, hideLabels: true, sky: null,
  /** 地球の大気の殻の濃さ。いまのカメラの高さから求める（視点を切り替えた最初のコマから正しい値になるように、覚えておかない） */
  get earthAir() { return airShell(camera.position.distanceTo(bodies.position(EARTH)) * U2M - R_EARTH); },
  beforeStep() {}, updateCamera, update, close,
  /**
   * カメラを手放す（天体の名前を押して注目した時に、js/app.js の setFocus が呼ぶ）。視点は「軌道全体」と同じ
   * 自由な視点になり、注目した天体を app の側のカメラが追う。ミッションは続く
   */
  freeCamera() {
    cam = 'orbit';
    for (const b of $('missionCams').querySelectorAll('button')) b.classList.toggle('active', b.dataset.cam === 'orbit');
    $('missionLook').classList.add('hidden');
    $('missionLampRow').classList.add('hidden');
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
      head.yaw = Math.max(-1.9, Math.min(1.9, head.yaw - dAz));
      head.pitch = Math.max(-1.1, Math.min(1.1, head.pitch + dEl));
    }
  },
  /** いまの視点の向き（js/app.js の viewAngles と同じ形） */
  angles() {
    return cam === 'chase' ? { theta: chase.az, phi: Math.PI / 2 - chase.el, el: chase.el }
      : { theta: head.yaw, phi: Math.PI / 2 + head.pitch, el: head.pitch };
  },
  /**
   * 共有リンクに、ミッションの表示と視点を載せる（js/ui/panel.js が呼ぶ。日時は panel の側が t に入れる。
   * 読むのは下の initMission）。開いた側は、軌道を計算し直してから、その日時・その視点で止めて開く
   */
  share(qp) {
    qp.set('mission', 'at');
    qp.set('mcam', cam);
    if (cam === 'chase') {
      qp.set('maz', chase.az.toFixed(2)); qp.set('mel', chase.el.toFixed(2)); qp.set('mzoom', chase.dist.toFixed(0));
    } else if (cam === 'pilot') {
      if (look !== 'auto') qp.set('mlook', look);
      qp.set('maz', head.yaw.toFixed(2)); qp.set('mel', head.pitch.toFixed(2)); qp.set('mzoom', head.fov.toFixed(0));
      if (!cabinLamp) qp.set('mlamp', '0');
      if (eye === 'window') qp.set('meye', 'window');
    }
  },
};

// ---------------------------------------------------------------------------
// 画面の部品とのつなぎ
// ---------------------------------------------------------------------------
export function initMission() {
  $('missionStart').addEventListener('click', () => start('launch'));
  $('missionClose').addEventListener('click', close);
  for (const b of $('missionCams').querySelectorAll('button')) b.addEventListener('click', () => setCam(b.dataset.cam));
  for (const b of $('missionLook').querySelectorAll('button')) b.addEventListener('click', () => setLook(look === b.dataset.look ? 'auto' : b.dataset.look));
  $('missionLamp').addEventListener('change', e => setLamp(e.target.checked));

  // 視点の操作（外から: ドラッグで回す・ホイールで距離。機内: ドラッグで見回す・ホイールで画角）
  const cv = engine.renderer.domElement;
  // 「軌道全体」で、機体を指して寄ったら「外から」へ（js/mission/glideIn.js）
  // 2 本指で寄った時は、置いている指を、下の「外から」の操作へ引き継ぐ（指を離さずに、続けて寄れる）
  watchPointAndZoom(cv, () => active && cam === 'orbit', () => craftS, camera, touches => {
    enterFromOverview();
    for (const t of touches) pointers.set(t.id, { x: t.x, y: t.y });
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  const pointers = new Map();
  let lastX = 0, lastY = 0, pinch = 0;
  const using = () => active && cam !== 'orbit';
  cv.addEventListener('pointerdown', e => {
    if (!using()) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cv.setPointerCapture(e.pointerId);
    lastX = e.clientX; lastY = e.clientY;
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  const zoom = f => {
    if (cam === 'chase') {
      // 引ききった所からさらに引いたら、軌道全体へ続けて移る
      if (f > 1 && chase.dist >= CHASE_MAX * 0.999) { setCam('orbit', { glide: true }); return; }
      chase.dist = Math.max(6, Math.min(Math.max(CHASE_MAX, chase.dist), chase.dist * f)); chase.userDist = true;
    }
    else {
      head.fov = Math.max(10, Math.min(95, head.fov * f));
      if (eye === 'window' && head.fov > 45) eye = 'seat';
    }
  };
  cv.addEventListener('pointermove', e => {
    if (!using()) return;
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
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
      const k = (head.fov * Math.PI / 180) / engine.height;
      head.yaw = Math.max(-1.9, Math.min(1.9, head.yaw + dx * k));
      head.pitch = Math.max(-1.1, Math.min(1.1, head.pitch + dy * k));
    }
  });
  const end = e => {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) { const [p] = pointers.values(); lastX = p.x; lastY = p.y; }
    pinch = 0;
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('wheel', e => {
    if (!using()) return;
    e.preventDefault();
    zoom(Math.exp(Math.sign(e.deltaY) * 0.12));
  }, { passive: false });

  setCam('chase');
  // 確認用: URL に mission=出来事の名前 があれば、その場面から始める。
  // mdt=秒（その場面の始まりからさらに進める）、mcam=視点、mlook=窓の向き、mpause=1（止める）も指定できる
  // 共有リンク: mission=at と t=日時 で、その日時のミッションを、止めた状態で開く（play=1 なら進める）。
  // maz・mel・mzoom=視点の向きと寄り（外から: 距離 m、機内: 画角°）、meye=window（窓のそばから）、speed=速さ
  const qp = new URLSearchParams(location.search);
  const m = qp.get('mission');
  if (m) {
    const num = k => { const v = parseFloat(qp.get(k)); return qp.has(k) && Number.isFinite(v) ? v : null; };
    urlOpts = { dt: num('mdt'), cam: qp.get('mcam'), look: qp.get('mlook'), pause: qp.get('mpause') === '1', lamp: qp.get('mlamp') };
    if (m === 'at') {
      const tMs = Date.parse(qp.get('t') ?? '');
      const sp = num('speed');
      Object.assign(urlOpts, {
        dt: 0, at: Number.isFinite(tMs) ? unixMsToSim(tMs) : null, pause: qp.get('play') !== '1',
        az: num('maz'), el: num('mel'), zoom: num('mzoom'), eye: qp.get('meye'),
        speed: sp != null ? Math.max(-7.5, Math.min(2, sp)) : null,
      });
    }
    start(STEP[m] ? m : 'launch');
  }
  return { start, close, setCam, setLook, get mission() { return mission; }, get active() { return active; }, get camera() { return cam; },
    /** 確認用: 機体の位置（宇宙のシーンの座標） */
    get craftPosition() { return craftS; },
    /** 確認用: 外観の窓の並びの正面の向き（宇宙のシーンの軸の単位ベクトル。機首から windowTilt だけ窓の方位へ傾けた向き） */
    get windowAxis() {
      const t = windowTilt(), a = Models.WINDOW_AZ;
      return new THREE.Vector3(Math.cos(a) * Math.sin(t), Math.cos(t), Math.sin(a) * Math.sin(t)).applyQuaternion(attitude);
    },
    /** 確認用: 機体から見た月の向き（宇宙のシーンの軸の単位ベクトル） */
    get moonDir() { return moonDirS.clone(); },
  };
}
