// 起動: 画面の部品をつなぎ、URL の設定を反映して、メインループを始める。
import * as app from './app.js';
import { initPanel, buildShareUrl } from './ui/panel.js';
import { initMission } from './mission/view.js';
import { R_EARTH } from './mission/artemis2.js';
import { initIss } from './mission/issView.js';
import { initIssSky } from './mission/issSky.js';
import { initGalaxyPanel } from './ui/galaxyPanel.js';
import { initGizmo } from './ui/gizmo.js';
import { initCompass } from './ui/compass.js';
import { BODIES, COMETS, SUN, EARTH, MOON } from './sim/bodies.js';
import { simToUnixMs } from './sim/constants.js';
import { moonlightRatio } from './sim/moonlight.js';
import { THREE } from './render/engine.js';
import { U2M } from './render/coords.js';
import { busyCount } from './render/busy.js';

const afterStart = initPanel();
app.start();
afterStart();
const mission = initMission();
const iss = initIss();
const issSky = initIssSky();
const galaxy = initGalaxyPanel();
initGizmo();
initCompass();

// ---- 確認用の読み取り（下の state() が使う。どれも読むだけで、何も変えない） ----
const round = (v, k = 1) => Math.round(v * k) / k;
/** 地表の地面（地表モードと降下帯の間だけ）: 地点の種類、街の灯り、地面に当たる月の光、目の慣れの持ち上げ */
function groundState() {
  if (!app.S.surface && !app.approachState()) return null;
  const g = app.ground, u = g.uniforms, m = u.uMoonCol.value, S = app.S;
  // 見ている方角の 6 km 先（地平線は 約 12 km）の海らしさ。緯度 1° を 111.2 km とする
  const d = 6 / 111.2, ahead = g.seaAt(S.lat + d * Math.cos(S.yaw), S.lon + d * Math.sin(S.yaw) / Math.max(0.05, Math.cos(S.lat * Math.PI / 180)));
  return {
    kind: g.kind, seaAhead: ahead === null ? null : round(ahead, 100), map: u.uHasMap.value === 1, lights: u.uHasLights.value === 1,
    cityNear: round(g.cityNear, 1e4), cityFar: round(Math.max(...g.cityProfile), 1e4),
    moon: round(Math.max(m.x, m.y, m.z), 1e4), eyeGain: round(g.eyeGain ?? 1, 100),
  };
}
/**
 * アルテミス II の表示（出している間だけ）: 段階・経過時間・再突入のバンク角と、切り離した物。
 * 切り離した物は、js/mission/view.js の placeDebris が近景のシーンに置く部品の複製（名前は部品と同じ）。機体の入れ物は
 * 光（噴射炎の照り返し）を持ち、複製の入れ物は部品の複製だけを持つので、それで見分ける。位置は近景のシーンの座標 [m]、
 * d は機体のクルーモジュール（cm）からの距離 [m]（cm が見えていない時は null: 機内の視点、打ち上げ脱出システムに覆われている間）
 */
const DEBRIS_NAMES = ['srbL', 'srbR', 'core', 'icps', 'esm'];
function missionState() {
  if (!mission.active || !mission.mission) return null;
  const m = mission.mission, t = app.sys.t, bank = m.entryBankAt(t);
  const scene = app.engine.localScene;
  const shown = o => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
  const y = new Float64Array(6);
  m.stateAt(t, y);
  const up = new THREE.Vector3(y[0], y[2], -y[1]);
  const altitude = up.length() - R_EARTH;
  up.normalize();
  const cockpit = scene.children.find(g => g.name === 'cockpit');
  const inside = !!cockpit && shown(cockpit);
  // 窓の中心は機内の −Z。頭を動かした後のカメラの正面とは別に測る
  const windowDir = inside ? cockpit.getWorldDirection(new THREE.Vector3()).negate() : null;
  const recovery = { drogues: 0, mains: 0, mainsInFrame: 0, mainOpen: 0, sea: false, seaBelowEye: null, foam: false };
  let chuteAngle = null;
  let cm = null;
  const debris = {};
  let plasma = null, esmGlow = null;
  for (const g of scene.children) {
    if (!g.isGroup || !g.children.length) continue;
    if (g.name === 'recovery') {
      // 親が隠れている物は数えない。主傘の開きは布の横幅の倍率、泡は機体を囲む輪だけ
      g.traverseVisible(o => {
        if (o.name === 'sea') {
          recovery.sea = true;
          const toEye = new THREE.Vector3().subVectors(app.engine.localCamera.position, o.getWorldPosition(new THREE.Vector3()));
          recovery.seaBelowEye = round(toEye.dot(up), 100);
          recovery.foam = o.material.uniforms.uFoam.value > 0;
        } else if (o.name === 'main' || o.name === 'drogue') {
          if (o.name === 'main') {
            recovery.mains++;
            recovery.mainOpen = round(o.scale.x, 1000);
            // 傘が画面の中に入っている数（布の中心が、画面の縁から 1 割以上内側。頂部まで切れずに写る目安）
            const p = o.getWorldPosition(new THREE.Vector3()).project(app.engine.localCamera);
            if (Math.max(Math.abs(p.x), Math.abs(p.y)) <= 0.8 && Math.abs(p.z) <= 1) recovery.mainsInFrame++;
          } else recovery.drogues++;
          if (inside) {
            const dir = o.getWorldPosition(new THREE.Vector3()).sub(app.engine.localCamera.position);
            chuteAngle = Math.min(chuteAngle ?? 180, round(windowDir.angleTo(dir) * 180 / Math.PI, 10));
          }
        }
      });
      continue;
    }
    if (g.name === 'esmGlow') {
      if (shown(g)) {
        const p = g.getWorldPosition(new THREE.Vector3()).project(app.engine.localCamera);
        esmGlow = { level: round(g.userData.level, 1000), sprites: g.children.filter(c => c.visible).length,
          inFrame: Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) <= 1 };
      }
      continue;
    }
    // 再突入の光（js/mission/plasma.js）: 強さ、出ている板の数と全部の数、機体を照らす光の強さ
    if (g.name === 'plasma') {
      const all = g.children.filter(c => c.isSprite), light = g.children.find(c => c.isLight);
      plasma = { level: round(g.userData.level ?? 0, 100), sprites: g.visible ? all.filter(c => c.visible).length : 0, total: all.length,
        light: g.visible && light ? Math.round(light.intensity) : 0 };
      continue;
    }
    if (g.children.some(c => c.isLight)) {
      const c = g.children.find(x => x.name === 'cm');
      if (c && shown(c)) cm = c.getWorldPosition(new THREE.Vector3());
    } else if (g.children.every(c => DEBRIS_NAMES.includes(c.name))) {
      for (const c of g.children) if (shown(c)) debris[c.name] = { p: c.getWorldPosition(new THREE.Vector3()) };
    }
  }
  for (const d of Object.values(debris)) { d.d = cm ? round(d.p.distanceTo(cm), 10) : null; d.p = d.p.toArray().map(v => round(v, 10)); }
  return {
    phase: document.getElementById('missionPhase').textContent,
    met: document.getElementById('missionMet').textContent,
    // 出来事の一覧で、いま強調されているボタンの名前
    step: document.querySelector('#missionSteps .active')?.firstChild.textContent ?? null,
    // 計器の「次: …」の出来事の名前
    next: [...document.querySelectorAll('#missionTelemetry dt')].map(e => /^次: (.+)/.exec(e.textContent)?.[1]).find(Boolean) ?? null,
    bank: bank === null ? null : round(bank * 180 / Math.PI, 10),
    side: m.log.splash?.guide?.side ?? null,
    // 外観の窓の並びの正面と、月の向きのなす角 [度]（月の観測の間は、窓を月へ向ける）
    windowMoonDeg: round(mission.windowAxis.angleTo(mission.moonDir) * 180 / Math.PI, 10),
    camera: mission.camera, inside, altitude: round(altitude, 100), splashDt: round(t - m.log.splash.t, 100),
    windowEl: inside ? round(90 - windowDir.angleTo(up) * 180 / Math.PI, 10) : null,
    chuteAngle, recovery,
    plasma,
    esmGlow,
    debris,
  };
}

// 確認用（tools/e2e.mjs と、ブラウザのコンソールから使う）
window.__app = {
  app, mission, iss, issSky,
  /**
   * カメラの姿勢（位置・向き・画角・絵の中心のずれ。銀河スケールのカメラと、ISS の船内の目の位置も）を、6 桁に丸めた文字列で。tools/e2e.mjs が、カメラが止まるまで待つのに使う。
   * 再生中（太陽系か銀河の時間が進んでいる）は、止まらないので null
   */
  cameraPose: () => {
    // 銀河スケールの表示の間は、太陽系の時間は止まっている（frame が進めない）ので、銀河の再生だけを見る
    if (app.S.galaxy ? app.S.galaxy.playing : app.S.running) return null;
    const cams = [app.engine.camera, app.engine.localCamera, app.S.galaxy?.camera].filter(Boolean);
    // 投影の 8・9 番目は、絵の中心のずれ（パネルを避けて寄せる。js/app.js の updateViewShift）。ISS の船内の目の位置も足す
    // （宇宙のカメラの位置は 1 AU ほどの値なので、6 桁では船内を歩く数 cm の動きが見えない）
    // 位置（12〜14 番目）は 12 桁: 太陽から 1 AU ほど離れた所では、6 桁だと 1,000 km より小さい動き（天体へ寄っていく最後）が見えない
    const fmt = (v, i) => +v.toPrecision(i >= 12 && i <= 14 ? 12 : 6);
    const rows = cams.map(c => [...c.matrixWorld.elements, c.fov, c.projectionMatrix.elements[8], c.projectionMatrix.elements[9]].map(fmt));
    if (iss.active) rows.push(iss.eyeExact.map(v => +v.toPrecision(6)));
    return rows.map(r => r.join(',')).join('|');
  },
  /** いまの状態の要約 */
  state: () => ({
    bodies: BODIES.length, comets: COMETS.length,
    time: new Date(simToUnixMs(app.sys.t)).toISOString(),
    running: app.S.running, speedLog: round(app.S.speedLog, 100), surface: app.S.surface, focus: app.S.focus, hdr: app.engine.hdr,
    jumping: !!app.S.jump, searching: !!app.S.search, busy: busyCount(), toast: document.getElementById('toast').classList.contains('show'),
    look: { yaw: Math.round(app.S.yaw * 180 / Math.PI), pitch: Math.round(app.S.pitch * 180 / Math.PI), fov: app.S.fov, cameraFov: app.engine.camera.fov },
    mission: mission.active,
    issSky: issSky.state,
    iss: iss.active ? { camera: iss.camera, place: iss.place, eye: iss.eye, telemetry: document.getElementById('issTelemetry').textContent } : null,
    /** アルテミス II の表示の中身（上の missionState） */
    missionView: missionState(),
    /** 月の位相角 [度]（満月 0、新月 180）。夜の場面が狙った月齢かを確かめる */
    moonPhase: round(moonlightRatio(app.sys.p, EARTH, MOON, SUN).alpha),
    /** 地表の地面（上の groundState） */
    ground: groundState(),
    milkyway: app.milkyway.mesh.visible,
    /** 画面の上の向きの、黄道の北の成分（自由な視点では 1）。ミッション・ISS の「外から」を引ききって軌道全体へ移った後を見る */
    cameraUpY: round(app.engine.camera.up.y, 1000),
    /** 地球の中心からカメラまで [km] */
    cameraEarthKm: round(app.engine.camera.position.distanceTo(app.bodies.position(EARTH)) * U2M / 1000),
    /** e2e の場面が、ページの中で測って置いた値（tools/e2e.mjs の zoomOutBefore） */
    probe: window.__app.probe ?? null,
    galaxyArrow: app.galaxyArrowVisible(),
    /** いまの状態から作った共有リンクの、? より後ろ（開いた時と同じ状態を指しているかを確かめる） */
    share: buildShareUrl().split('?')[1] ?? '',
    compass: document.getElementById('compass').classList.contains('hidden') ? null : document.getElementById('compassRead').textContent,
    approach: app.approachState(),
    view: (a => ({ el: Math.round(a.el * 180 / Math.PI), kind: a.kind }))(app.viewAngles()),
    galaxy: app.S.galaxy ? { mode: galaxy.mode, view: app.S.galaxy.view, tMyr: app.S.galaxy.tMyr, stage: app.S.galaxy.readout().stageId } : null,
  }),
};
