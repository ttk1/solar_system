// 地表モードの空の ISS: 光の点とラベル、「次に ISS が見える時」への移動、スイッチのそばの知らせ。
// 見える条件・明るさ・通過の探索は js/mission/issPass.js（THREE・DOM に依存しない）。ここは、それを毎コマ呼んで描くだけ。
//
// 軌道のデータ（js/mission/issData.js。数百 KB）は、この機能を使った時に初めて読む（動的 import）: 地表モードで
// スイッチ「ISS」が入っている時（共有リンクの isky=1 を含む）と、「次に ISS が見える時」を押した時。地表モードに
// 入っただけでは読まない。地表モードの外と、ISS の表示（iss=1）の間は、何もしない。

import * as app from '../app.js';
import { engine, sys, bodies, S, settings, labels, stars, sky } from '../app.js';
import { THREE } from '../render/engine.js';
import { vecToScene } from '../render/coords.js';
import { SkyDot } from '../render/skyDot.js';
import { track } from '../render/busy.js';
import { EARTH, SUN } from '../sim/bodies.js';
import { YEAR, DEG, simToUnixMs } from '../sim/constants.js';
import { $, toast, fmtDateJST, fmtAzimuth } from '../ui/dom.js';
import { placeName } from '../ui/panel.js';

const { camera } = engine;
/** 移った後の再生の速さ（実時間。通過は数分なので、そのまま目で追える） */
const SPEED_REAL = Math.log10(1 / YEAR);
/** 「次に見える時」で移る先: 見えている間でいちばん高い時の、この秒数前（見え始めが後なら、見え始めの少し前） */
const LEAD = 60;

let mod = null, loading = null;
let dot = null, label = null;
const sky0 = { dir: [0, 0, 0] };        // このコマの、観測地点から見た ISS（issPass.js の issSkyAt の結果）
const sunEcl = [1, 0, 0];
const _a = new THREE.Vector3(), _d = new THREE.Vector3();
let shown = false, note = '';
let stepAvg = 0;                        // 1 コマに進む秒数を、ならした値

function load() {
  loading ??= track(import('./issPass.js').then(async pass => {
    const orbit = await import('./iss.js');
    mod = { ...orbit, ...pass };
    return mod;
  }));
  return loading;
}

/** 地球から太陽への向き（黄道 J2000）を、いまの描画の位置から */
function updateSunDir() {
  _a.subVectors(bodies.position(SUN), bodies.position(EARTH)).normalize();
  sunEcl[0] = _a.x; sunEcl[1] = -_a.z; sunEcl[2] = _a.y;
}
// 日付だけの表示（データの区切りは 0 時 TDB で、UTC では前の日の 23:58:51 になるので、1 時間ずらして読む）
const fmtDay = t => new Date(simToUnixMs(t) + 3600e3).toISOString().slice(0, 10);

function setNote(text) {
  if (text === note) return;
  note = text;
  $('issSkyNote').textContent = text;
  $('issSkyNote').classList.toggle('hidden', !text);
}

/** 毎コマ（カメラを決めた後、描く前）: 点とラベルを置く */
function update(realDt, time, simDt) {
  const on = settings.issSky && S.surface && !S.mission && !S.galaxy;
  if (!on) {
    if (shown) { dot.hide(); labels.hide(label); shown = false; }
    setNote('');
    return;
  }
  if (!mod) { load(); setNote('軌道のデータを読み込み中…'); return; }
  if (!dot) { dot = new SkyDot(engine.scene); label = labels.add('ISS', 'craft', null); }
  updateSunDir();
  const r = mod.issSkyAt(sys.t, S.lat, S.lon, sunEcl, { dark: settings.sky, out: sky0 });
  const R = mod.ISS_RANGE;
  setNote(!r.inRange ? `軌道のデータ（${fmtDay(R.start)} 〜 ${fmtDay(R.end)}）の外の日時なので、出せません`
    : r.predicted ? `軌道は予報です（${fmtDay(R.predictedFrom)} より先。日が先になるほど、位置のずれが大きい）` : '');
  // 1 コマに進む秒数（コマ落ち 1 回で瞬かないよう、0.2 秒ほどでならす）が 1〜4 秒の間に消す。止めた時はすぐ出す。
  const step = Math.abs(simDt);
  stepAvg = step === 0 ? 0 : stepAvg + (step - stepAvg) * Math.min(1, realDt * 5);
  const motionFade = 1 - THREE.MathUtils.smoothstep(stepAvg, 1, 4);
  if (!r.visible || motionFade < 0.005) {
    if (shown) { dot.hide(); labels.hide(label); shown = false; }
    return;
  }
  vecToScene(r.dir, _d);
  // 空の明るさで沈める（星と同じ。ISS は明るいので、星（(1 − dim)²）より緩く）
  const bright = stars.brightness * (1 - sky.starDim * (settings.sky ? 1 : 0)) * motionFade;
  dot.show(camera.position, _d, { mag: r.mag, bright, pxRatio: engine.renderer.getPixelRatio(), fov: camera.fov });
  shown = true;
  if (settings.labels) {
    labels.place(label, _a.copy(camera.position).add(_d), camera, engine.width, engine.height, dot.sizePx / 2 + 4, 0.9 * motionFade);
  } else {
    labels.hide(label);
  }
}

/** 「次に ISS が見える時」: 観測地点から見える次の通過を探し、いちばん高く見える少し前へ移って、その方角を向く */
async function next() {
  if (S.search) return;
  if (!S.surface) app.setSurface(true);
  if (!settings.issSky) app.setSetting('issSky', true);
  const m = await load();
  if (S.search) return;
  const t0 = sys.t, R = m.ISS_RANGE, name = placeName();
  if (!(t0 >= R.start && t0 < R.end)) {
    toast(`ISS の軌道のデータは ${fmtDay(R.start)} 〜 ${fmtDay(R.end)} です。この日時からは探せません`, 6000);
    return;
  }
  if (Math.abs(S.lat) > m.passLatitudeLimit()) {
    toast(`ISS の軌道の傾きは 51.6° なので、緯度の高い ${name} からは、高く昇る ISS は見えません`, 6000);
    return;
  }
  const lat = S.lat, lon = S.lon, dark = settings.sky, days = m.PASS_SEARCH_DAYS;
  const gen = (function* () {
    const sunAt = m.sunDirSampler(sys, t0, Math.min(R.end, t0 + days * 86400));
    return yield* m.searchVisiblePass(t0, lat, lon, sunAt, { dark });
  })();
  app.runSearch('iss', gen, res => {
    const p = res.pass;
    if (!p) {
      const cut = res.until < t0 + days * 86400 - 1;
      toast(`${cut ? `軌道のデータのある ${fmtDay(R.end)} まで` : `${days} 日先まで`}探しましたが、${name} から見える ISS の通過`
        + `（高さ ${Math.round(m.MIN_PASS_ALT / DEG)}° 以上）はありませんでした`, 7000);
      return;
    }
    if (!S.surface) app.setSurface(true);
    const tGo = Math.max(p.tStart - 5, p.tMax - LEAD);
    app.jumpTo(tGo, { instant: true });
    app.setSpeedLog(SPEED_REAL);
    app.setRunning(true, 1);
    // 視線: 移った時刻と、いちばん高い時の間にいる ISS の方角（その間を、画面の中で追える）。真上は見にくいので抑える
    bodies.place(sys);
    updateSunDir();
    const mid = m.issSkyAt((tGo + p.tMax) / 2, lat, lon, sunEcl, { dark });
    app.lookAtAzAlt(mid.az / DEG, Math.min(70, Math.max(12, mid.alt / DEG)), Math.max(S.fov, 75));
    const d = fmtDateJST(p.tStart);
    const mag = p.mag < 0 ? `−${Math.abs(p.mag).toFixed(1)}` : p.mag.toFixed(1);
    toast(`${d.short} JST から、${fmtAzimuth(p.azStart)}の空 → ${fmtAzimuth(p.azEnd)}へ。`
      + `いちばん高い時 ${fmtAzimuth(p.az)}・高度 ${Math.round(p.alt)}°・${mag} 等（目安）`, 9000);
  });
}

export function initIssSky() {
  app.beforeRender.push(update);
  $('issSkyNext').addEventListener('click', () => next());
  return {
    next,
    /** 確認用: 読んだか、点を出しているか、このコマの仰角・明るさ、スイッチのそばの知らせ */
    get state() {
      return {
        loaded: !!mod, visible: shown, note,
        alt: mod && settings.issSky && S.surface ? Math.round(sky0.alt / DEG * 10) / 10 : null,
        mag: shown ? Math.round(sky0.mag * 10) / 10 : null,
      };
    },
  };
}
