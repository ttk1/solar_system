// 起動: 画面の部品をつなぎ、URL の設定を反映して、メインループを始める。
import * as app from './app.js';
import { initPanel } from './ui/panel.js';
import { BODIES, COMETS } from './sim/bodies.js';
import { simToUnixMs } from './sim/constants.js';

const afterStart = initPanel();
app.start();
afterStart();

// 確認用（tools/e2e.mjs と、ブラウザのコンソールから使う）
window.__app = {
  app,
  /** いまの状態の要約 */
  state: () => ({
    bodies: BODIES.length, comets: COMETS.length,
    time: new Date(simToUnixMs(app.sys.t)).toISOString(),
    running: app.S.running, surface: app.S.surface, focus: app.S.focus, hdr: app.engine.hdr,
  }),
};
