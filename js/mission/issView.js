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
import { vecToScene, M2U } from '../render/coords.js';
import { EARTH, SUN } from '../sim/bodies.js';
import { YEAR, DAY, DEG, simToUnixMs, unixMsToSim } from '../sim/constants.js';
import { earthMatrix, mulMTV, surfaceDirection } from '../sim/orientation.js';
import { $, toast } from '../ui/dom.js';
import { selectTab, placeName } from '../ui/panel.js';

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
let cam = 'chase';           // 'chase'（外から）| 'cupola'（キューポラの中）| 'orbit'（地球を見渡す）
let saved = null;            // 始める前の設定（終える時に戻す）
let station = null, cupola = null, lighting = null;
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
// キューポラ: 真下（地球）からの傾き tilt と、天頂の軸のまわりの向き az（0 = 進行方向、右舷の側へ正）。
// 真下を向いたまま az を変えると、その場で体を回すように景色が回る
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
  loading ??= Promise.all([import('./iss.js'), import('./issModel.js'), import('./issInterior.js')])
    .then(([orbit, model, interior]) => { mod = { ...orbit, createIss: model.createIss, createCupola: interior.createCupola }; return mod; });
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
function updateCamera() {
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
    setFov(50);
  } else if (cam === 'cupola') {
    baseQ.setFromRotationMatrix(_m4.makeBasis(rightS, fwdS, upS));
    camera.quaternion.copy(baseQ).multiply(_q.setFromAxisAngle(_AZ, -head.az)).multiply(_q2.setFromAxisAngle(_AX, head.tilt));
    // 目の位置（キューポラの中央）。機体の原点（トラスの中央）から 10 m ほど
    _a.copy(station.cupola.eye).applyQuaternion(attitude);
    camera.position.copy(craftS).addScaledVector(_a, M2U);
    localCamera.position.set(0, 0, 0);
    setFov(head.fov);
  }
  if (camera.near !== 1e-9) { camera.near = 1e-9; camera.updateProjectionMatrix(); }
}
function setFov(f) {
  if (camera.fov !== f) { camera.fov = f; camera.updateProjectionMatrix(); }
}

// ---------------------------------------------------------------------------
// 毎フレーム: 機体・光・軌道の線・計器
// ---------------------------------------------------------------------------
function update(realDt, time) {
  compute();
  const inside = cam === 'cupola', overview = cam === 'orbit';
  engine.localActive = !overview;
  station.group.visible = !overview;
  station.group.quaternion.copy(attitude);
  // 機内は、目を近景の原点にして置く。外観のモデルは、目の位置が原点に来るようにずらす
  if (inside) station.group.position.copy(station.cupola.eye).applyQuaternion(attitude).negate();
  else station.group.position.set(0, 0, 0);
  cupola.group.visible = inside;
  cupola.group.quaternion.copy(attitude).multiply(Q_INTERIOR);
  // 太陽電池パドルを太陽へ向ける（機体の座標での太陽の向きを渡す）
  station.setSunDirection(_a.copy(sunDirS).applyQuaternion(_q.copy(attitude).invert()));
  station.update(realDt, time);
  cupola.update(realDt, time);

  // ---- 光: 太陽（地球の影に入ると消える）と、地球照 ----
  const sunLight = mod.sunlight(y, sunEcl);
  const daySide = Math.max(0, upS.dot(sunDirS));                 // 真下の地球が、どれだけ昼か
  const r = altitude + R_EARTH;
  const earthLight = Math.min(1, 1.2 * R_EARTH * R_EARTH / (r * r)) * (0.04 + 0.96 * daySide);
  cupola.setEarthLight(daySide);
  lighting.update({
    sunDir: sunDirS, sunLight, earthDir: earthDirS, earthLight, ambient: 0,
    center: inside ? _a.set(0, 0, 0) : _a.copy(station.focus).applyQuaternion(attitude), radius: inside ? 4 : station.radius,
  });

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
  // キューポラの中でも出す（上空を通る時に、どこがその場所かが分かるように。窓枠に重なることはある）
  if (settings.labels) {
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
/** 直下点と、地点（緯度・経度 [度]）の間の、地表に沿った距離 [m] */
function groundDistance(t, lat, lon) {
  mod.issStateAt(t, _ys);
  mulMTV(earthMatrix(t, _M), _ys, _v3);
  const r = Math.hypot(_v3[0], _v3[1], _v3[2]), cl = Math.cos(lat * DEG);
  const c = (_v3[0] * cl * Math.cos(lon * DEG) + _v3[1] * cl * Math.sin(lon * DEG) + _v3[2] * Math.sin(lat * DEG)) / r;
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
  cupola = mod.createCupola();
  cupola.group.visible = false;
  lighting = createLocalLighting();
  // タッチ端末（スマホ・タブレット）では影を切る（描画が倍近く重くなるため）
  if (coarse) lighting.setShadows(false);
  localScene.add(station.group, cupola.group, lighting.group);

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
  craftLabel = labels.add('ISS', 'craft', () => setCam('chase'));
  placeLabel = labels.add(placeName(), 'compass', null);
}

function setCam(name) {
  cam = name;
  for (const b of $('issCams').querySelectorAll('button')) b.classList.toggle('active', b.dataset.cam === name);
  if (!active) return;
  view.controlsCamera = name !== 'orbit';
  controls.enabled = name === 'orbit';
  if (name === 'orbit') {
    // 地球を中心に、軌道の輪が収まる距離から。ISS のいる側の、軌道面から少し外れた向きから見る
    camera.up.set(0, 1, 0);
    setFov(50);
    camera.near = 0.001; camera.updateProjectionMatrix();
    bodies.place(sys);
    compute(true);
    app.setFocus('body', EARTH, { from: _a.copy(upS).addScaledVector(rightS, -0.55).addScaledVector(fwdS, -0.25), dist: bodies.radius[EARTH] * 4.4, quick: true });
  } else {
    S.focus = null;
    app.hooks.onFocus();
  }
}

/** 出来事へ移る: 'now'（現在）・'rise'（次の日の出）・'set'（次の日の入り）・'pass'（観測地点の上空） */
function go(what) {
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
    setCam('cupola');
    head.az = Math.atan2(sunDirS.dot(rightS), sunDirS.dot(fwdS));
    head.tilt = 1.08; head.fov = 60;
  } else if (what === 'pass') {
    const name = placeName();
    if (Math.abs(S.lat) > 51.7 + PASS_RADIUS / R_EARTH / DEG) {
      toast(`ISS の軌道の傾きは 51.6° なので、緯度の高い ${name} の上空は通りません`, 6000);
      return;
    }
    const p = nextPass(sys.t + 60, S.lat, S.lon);
    if (!p) { toast(`${PASS_DAYS} 日先まで探しましたが、${name} の上空（${PASS_RADIUS / 1000} km 以内）を通る時が見つかりませんでした`, 6000); return; }
    // いちばん近づく 70 秒前（約 540 km 手前）から、キューポラで進む先を見下ろす
    app.jumpTo(p.t - 70, { instant: true });
    app.setSpeedLog(SPEED_REAL);
    app.setRunning(true, 1);
    setCam('cupola');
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
  // 日時: 指定があればそこへ。無ければ、いまの日時のまま（軌道のデータの範囲の外なら、現在へ移る）
  const R = mod.ISS_RANGE;
  if (o.t != null) app.jumpTo(o.t, { instant: true });
  else if (!o.keepTime && !(sys.t >= R.start && sys.t <= R.end)) {
    const now = app.nowSim();
    app.jumpTo(now >= R.start && now <= R.end ? now : R.predictedFrom, { instant: true });
    toast(`軌道のデータのある範囲（${fmtDay(R.start)} 〜 ${fmtDay(R.end)}）へ移りました`, 6000);
  }
  app.setSpeedLog(SPEED_REAL);
  app.setRunning(!o.pause, 1);
  bodies.place(sys);
  compute(true);
  setCam(['chase', 'cupola', 'orbit'].includes(o.cam) ? o.cam : 'chase');
  if (o.go) go(o.go);
}

function close() {
  if (!active) return;
  active = false;
  S.mission = null;
  engine.localActive = false;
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

/** データとモデルを読んでから（まだなら）、ISS の表示を始める。o: { t, cam, pause, go, keepTime } */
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
  controlsCamera: true, hideLabels: false, nearGround: false, sky: null,
  beforeStep() { if (S.speedLog > MAX_SPEED_LOG) app.setSpeedLog(MAX_SPEED_LOG); },
  updateCamera, update, close,
  /** カメラを手放す（天体の名前を押して注目した時に、js/app.js の setFocus が呼ぶ）。ISS の表示は続く */
  freeCamera() {
    cam = 'orbit';
    for (const b of $('issCams').querySelectorAll('button')) b.classList.toggle('active', b.dataset.cam === 'orbit');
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
    else if (cam === 'cupola') { qp.set('iaz', head.az.toFixed(2)); qp.set('iel', head.tilt.toFixed(2)); qp.set('izoom', head.fov.toFixed(0)); }
  },
};
/** キューポラの中で、真下から見上げられる角度の上限（水平より少し上まで。それより上は、機体の腹） */
const TILT_MAX = 1.85;
const DIST_MIN = 25, DIST_MAX = 3e5;

// ---------------------------------------------------------------------------
// 画面の部品とのつなぎ
// ---------------------------------------------------------------------------
export function initIss() {
  $('issStart').addEventListener('click', () => start());
  $('issClose').addEventListener('click', close);
  for (const b of $('issCams').querySelectorAll('button')) b.addEventListener('click', () => setCam(b.dataset.cam));
  for (const b of $('issSteps').querySelectorAll('button')) b.addEventListener('click', () => start({ go: b.dataset.go, keepTime: true }));

  // 視点の操作（外から: ドラッグで回す・ホイールで距離。キューポラ: ドラッグで見回す・ホイールで画角）
  const cv = engine.renderer.domElement;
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
    if (cam === 'chase') chase.dist = Math.max(DIST_MIN, Math.min(DIST_MAX, chase.dist * f));
    else head.fov = Math.max(12, Math.min(95, head.fov * f));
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
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('wheel', e => {
    if (!using()) return;
    e.preventDefault();
    zoom(Math.exp(Math.sign(e.deltaY) * 0.12));
  }, { passive: false });

  setCam('chase');
  // 共有リンク・確認用: iss=1 で、ISS の表示から始める。t=日時（無ければ現在）、icam=視点、iaz・iel・izoom=視点の向きと寄り、
  // igo=rise / set / pass（その出来事へ移る）、play=1（止めずに進める）。値は、数・決まった候補としてだけ読む
  const qp = new URLSearchParams(location.search);
  if (qp.get('iss') === '1') {
    const num = (k, lo, hi) => { const v = parseFloat(qp.get(k)); return qp.has(k) && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null; };
    const tMs = qp.has('t') ? Date.parse(qp.get('t')) : NaN;
    const t = Number.isFinite(tMs) && Math.abs(unixMsToSim(tMs)) < 200 * YEAR ? unixMsToSim(tMs) : app.nowSim();
    const goTo = ['rise', 'set', 'pass'].includes(qp.get('igo')) ? qp.get('igo') : null;
    start({ t, cam: qp.get('icam'), pause: qp.has('t') && qp.get('play') !== '1' && !goTo, go: goTo }).then(() => {
      if (!active) return;
      const az = num('iaz', -1e3, 1e3), el = num('iel', -1.45, TILT_MAX), z = num('izoom', 12, DIST_MAX);
      if (cam === 'chase') {
        if (az != null) chase.az = az;
        if (el != null) chase.el = Math.min(1.45, el);
        if (z != null) chase.dist = Math.max(DIST_MIN, z);
      } else if (cam === 'cupola') {
        if (az != null) head.az = az;
        if (el != null) head.tilt = Math.max(0, el);
        if (z != null) head.fov = Math.min(95, z);
      }
      if (qp.get('ipause') === '1') app.setRunning(false);
    });
  }
  return { start, close, setCam, go, get active() { return active; }, get camera() { return cam; } };
}
