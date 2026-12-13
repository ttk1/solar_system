// 起動: 画面の部品をつなぎ、URL の設定を反映して、メインループを始める。
import * as app from './app.js';
import { initPanel, buildShareUrl } from './ui/panel.js';
import { initMission } from './mission/view.js';
import { initIss } from './mission/issView.js';
import { initIssSky } from './mission/issSky.js';
import { initGalaxyPanel } from './ui/galaxyPanel.js';
import { initGizmo } from './ui/gizmo.js';
import { initCompass } from './ui/compass.js';
import { BODIES, COMETS } from './sim/bodies.js';
import { simToUnixMs } from './sim/constants.js';

const afterStart = initPanel();
app.start();
afterStart();
const mission = initMission();
const iss = initIss();
const issSky = initIssSky();
const galaxy = initGalaxyPanel();
initGizmo();
initCompass();

// 確認用（tools/e2e.mjs と、ブラウザのコンソールから使う）
window.__app = {
  app, mission, iss, issSky,
  /** いまの状態の要約 */
  state: () => ({
    bodies: BODIES.length, comets: COMETS.length,
    time: new Date(simToUnixMs(app.sys.t)).toISOString(),
    running: app.S.running, surface: app.S.surface, focus: app.S.focus, hdr: app.engine.hdr,
    jumping: !!app.S.jump, searching: !!app.S.search,
    look: { yaw: Math.round(app.S.yaw * 180 / Math.PI), pitch: Math.round(app.S.pitch * 180 / Math.PI), fov: app.S.fov, cameraFov: app.engine.camera.fov },
    mission: mission.active,
    issSky: issSky.state,
    iss: iss.active ? { camera: iss.camera, place: iss.place, eye: iss.eye, telemetry: document.getElementById('issTelemetry').textContent } : null,
    milkyway: app.milkyway.mesh.visible,
    galaxyArrow: app.galaxyArrowVisible(),
    /** いまの状態から作った共有リンクの、? より後ろ（開いた時と同じ状態を指しているかを確かめる） */
    share: buildShareUrl().split('?')[1] ?? '',
    compass: document.getElementById('compass').classList.contains('hidden') ? null : document.getElementById('compassRead').textContent,
    approach: app.approachState(),
    view: (a => ({ el: Math.round(a.el * 180 / Math.PI), kind: a.kind }))(app.viewAngles()),
    galaxy: app.S.galaxy ? { mode: galaxy.mode, view: app.S.galaxy.view, tMyr: app.S.galaxy.tMyr, stage: app.S.galaxy.readout().stageId } : null,
  }),
};
