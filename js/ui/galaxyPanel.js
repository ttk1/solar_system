// 「銀河」タブと、銀河スケールの表示の間の下のバー。
// 絵と数値は js/render/galaxyView.js（その中身の出典は js/sim/galaxy.js と docs/galaxy.md）が持つ。
// ここは、その段階・事実・読み出しを画面に並べ、操作をつなぐだけ。
//
// 見るものは 2 つ:
//   scale … 大きさを比べる（太陽を中心に、地球の軌道から天の川銀河まで縮尺を変える。時刻は現在）
//   orbit … 太陽の軌道（銀河の中を太陽がどう動くかを、百万年の単位の時計で進める）

import * as app from '../app.js';
import { S, hooks } from '../app.js';
import { fmtLength } from '../sim/galaxy.js';
import { $ } from './dom.js';
import { ICON } from './icons.js';
import { selectTab } from './panel.js';

const ORBIT_VIEWS = ['top', 'side', 'follow'];
/** 再生の速さ [百万年/秒] */
const SPEEDS = [[5, '500 万年'], [20, '2000 万年'], [50, '5000 万年']];
const ORBIT_NOTE = {
  top: '銀河の北から見下ろした図。太陽は時計回りに回り、軌道は閉じずに、花びらのような形を描く。',
  side: '円盤を真横から見た図（実寸）。上下の波は、銀河の大きさに比べるとごく小さい。',
  follow: '上下の動きを 20 倍に誇張している。太陽は銀河面を上下に縫いながら進む（実際の波の高さは、円盤の厚みの内側）。',
};

const MARKER_CAVEAT = '目印は時間の物差しです。銀河の中の位置と、地球の出来事との因果関係は確かめられていません。';

let mode = 'scale';
let orbitView = 'top';
let built = false;
let shownStage = null, shownWhen = null, lastRead = '';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
/** 出典へのリンク（新しいタブで開く。アプリが読み込むものではない） */
function sourceLink(src) {
  const a = el('a', null, src.text);
  a.href = 'https://' + src.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
  const d = el('div', 'src');
  d.append('出典: ', a);
  return d;
}
/** 時刻 [百万年]（現在 = 0）の表記 */
export function fmtGalaxyTime(t) {
  const a = Math.abs(t);
  if (a < 0.05) return '現在';
  const s = a >= 100 ? `${(a / 100).toFixed(2)} 億年` : `${Math.round(a * 100).toLocaleString('ja-JP')} 万年`;
  return t < 0 ? `${s}前` : `${s}後`;
}

/** 段階の一覧と事実の一覧を作る（最初に入った時に 1 回） */
function build(gv) {
  built = true;
  for (const st of gv.stages) {
    const b = el('button');
    b.dataset.stage = st.id;
    b.append(st.label, el('span', 'meta', fmtLength(st.field)));
    b.title = `${st.label}が収まる縮尺へ（画面の短い辺が ${fmtLength(st.field)}）`;
    b.addEventListener('click', () => gv.setScale(st.id));
    $('galaxyStages').appendChild(b);
  }
  for (const m of gv.markers) {
    const b = el('button');
    b.dataset.t = m.tMyr;
    b.append(m.label, el('span', 'meta', m.when));
    b.title = `${fmtGalaxyTime(m.tMyr)}の、太陽系の位置へ`;
    b.addEventListener('click', () => { gv.playing = false; gv.setTime(m.tMyr); refresh(true); });
    $('galaxyMarkers').appendChild(b);
  }
  for (const f of gv.facts) {
    const d = el('div', 'fact');
    const head = el('div', 'fact-label', f.label);
    if (f.computed) head.appendChild(el('span', 'tag', 'この計算の結果'));
    d.append(head, el('div', 'fact-value', f.value), el('div', 'caption', f.note), sourceLink(f.source));
    $('galaxyFacts').appendChild(d);
  }
}

function showStage(gv, id) {
  if (id === shownStage) return;
  shownStage = id;
  const st = gv.stages.find(s => s.id === id), box = $('galaxyStage');
  box.textContent = '';
  box.append(el('div', 'fact-value', st.sizeText), el('div', 'caption', st.note), sourceLink(st.source), el('div', 'caption', ''));
  for (const b of $('galaxyStages').children) b.classList.toggle('active', b.dataset.stage === id);
}

function setMode(m, o = {}) {
  const gv = S.galaxy;
  mode = m;
  for (const b of $('galaxyModes').children) b.classList.toggle('active', b.dataset.mode === m);
  $('galaxyScalePane').classList.toggle('hidden', m !== 'scale');
  $('galaxyOrbitPane').classList.toggle('hidden', m !== 'orbit');
  $('galaxyRuler').classList.toggle('hidden', m !== 'scale');
  $('galaxyTimeBox').classList.toggle('hidden', m !== 'orbit');
  if (!gv) return;
  if (m === 'scale') {
    // 軌道の図（銀河全体の縮尺）から来た時は、同じ縮尺から始める
    gv.setScale(o.stage ?? 'galaxy', true);
    $('galaxyNote').textContent = gv.notes[3];
  } else {
    setOrbitView(o.view ?? orbitView, true);
    $('galaxyNote').textContent = `${gv.notes[0]} ${gv.notes[1]} ${gv.notes[2]}`;
  }
  refresh(true);
}
function setOrbitView(v, instant = false) {
  orbitView = v;
  S.galaxy?.setView(v, instant);
  for (const b of $('galaxyViews').children) b.classList.toggle('active', b.dataset.view === v);
  $('galaxyOrbitNote').textContent = ORBIT_NOTE[v];
}
function togglePlay() {
  const gv = S.galaxy;
  if (!gv || mode !== 'orbit') return;
  if (!gv.playing && gv.tMyr >= gv.range.max) gv.setTime(gv.range.min);
  gv.playing = !gv.playing;
  refresh(true);
}
function setSpeed(v) {
  if (S.galaxy) S.galaxy.myrPerSecond = v;
  for (const b of $('galaxySpeeds').children) b.classList.toggle('active', Number(b.dataset.v) === v);
}

/** 読み出しの更新（銀河スケールの表示の間、1 秒に 10 回ほど） */
function refresh(force = false) {
  const gv = S.galaxy;
  if (!gv) return;
  const r = gv.readout();
  if (mode === 'scale') {
    showStage(gv, r.stageId);
    $('galaxyStage').lastElementChild.textContent = `いまの縮尺: 画面の幅 約 ${r.widthText}（光で ${r.lightTimeText}）。${r.neptuneText}。`;
    $('galaxyRulerText').textContent = `${r.scaleBar.text}（光で ${r.scaleBar.lightTimeText}）`;
    $('galaxyRulerLine').style.width = `${Math.round(r.scaleBar.px)}px`;
    return;
  }
  // 目印のすぐそばの時刻では、その名前を時刻の横に出す（絵の上の文字は、太陽の名前と重なるので消してある）
  const near = gv.markers.find(m => Math.abs(m.tMyr - r.tMyr) < 4);
  const when = fmtGalaxyTime(r.tMyr) + (near ? ` ・ ${near.label}のころ` : '');
  if (when !== shownWhen) {
    shownWhen = when; $('galaxyWhen').textContent = when;
    for (const b of $('galaxyMarkers').children) b.classList.toggle('active', near != null && Number(b.dataset.t) === near.tMyr);
    // 選ばれている目印の出典を、注意書きの前に出す
    const box = $('galaxyMarker');
    box.textContent = '';
    if (near) box.appendChild(sourceLink(near.source));
    box.append(MARKER_CAVEAT);
  }
  if (document.activeElement !== $('galaxyTime') || gv.playing) $('galaxyTime').value = r.tMyr;
  const play = $('galaxyPlay');
  if (force || play.dataset.icon !== String(gv.playing)) {
    play.dataset.icon = String(gv.playing);
    play.innerHTML = gv.playing ? ICON.pause : ICON.play;
    play.setAttribute('aria-label', gv.playing ? '一時停止' : '再生');
  }
  const rows = [
    ['銀河中心から', `${(Math.round(r.Rly / 100) * 100).toLocaleString('ja-JP')} 光年`],
    ['銀河面から', `${r.z >= 0 ? '北へ' : '南へ'} ${Math.abs(Math.round(r.zly)).toLocaleString('ja-JP')} 光年`],
    ['速さ', `秒速 ${r.speed.toFixed(0)} km`],
    ['内外の動き', `${r.vR >= 0 ? '外へ' : '内へ'} 秒速 ${Math.abs(r.vR).toFixed(1)} km`],
    ['上下の動き', `${r.vZ >= 0 ? '北へ' : '南へ'} 秒速 ${Math.abs(r.vZ).toFixed(1)} km`],
    ['現在から', `${r.lapsFromNow >= 0 ? '+' : '−'}${Math.abs(r.lapsFromNow).toFixed(2)} 周`],
  ];
  const html = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  if (html !== lastRead) { lastRead = html; $('galaxyRead').innerHTML = html; }
}

/**
 * 銀河スケールの表示に入る。
 * @param {{view?:string, stage?:string, t?:number}} [o] view: 'scale' か 'top'・'side'・'follow'。stage: 段階の id。t: 時刻 [百万年]
 */
function enter(o = {}) {
  app.setGalaxyScale(true);
  const gv = S.galaxy;
  if (!built) build(gv);
  // 狭い画面では、シートを開くと絵が隠れるので、開いたまま・閉じたままにする（URL から入った時は閉じている）
  if (!window.matchMedia('(max-width: 720px)').matches) selectTab('galaxy');
  if (ORBIT_VIEWS.includes(o.view)) {
    setMode('orbit', { view: o.view });
    if (Number.isFinite(o.t)) gv.setTime(o.t);
  } else {
    // はじめは、見慣れた太陽系（惑星の軌道）の縮尺から。そこから外へ引いていく
    setMode('scale', { stage: gv.stages.some(s => s.id === o.stage) ? o.stage : 'planets' });
  }
  setSpeed(gv.myrPerSecond);
}

export function initGalaxyPanel() {
  $('galaxyStart').addEventListener('click', () => enter());
  $('galaxyExit').addEventListener('click', () => app.setGalaxyScale(false));
  for (const b of $('galaxyModes').children) b.addEventListener('click', () => { if (b.dataset.mode !== mode) setMode(b.dataset.mode); });
  for (const b of $('galaxyViews').children) b.addEventListener('click', () => setOrbitView(b.dataset.view));
  $('galaxyPlay').addEventListener('click', togglePlay);
  $('galaxyNow').addEventListener('click', () => { const gv = S.galaxy; if (gv) { gv.playing = false; gv.setTime(0); refresh(true); } });
  $('galaxyTime').addEventListener('input', e => { const gv = S.galaxy; if (gv) { gv.playing = false; gv.setTime(Number(e.target.value)); refresh(true); } });
  for (const [v, label] of SPEEDS) {
    const b = el('button', null, label);
    b.dataset.v = v; b.title = `1 秒で ${label}進む`;
    b.addEventListener('click', () => { setSpeed(v); if (S.galaxy && !S.galaxy.playing) togglePlay(); });
    $('galaxySpeeds').appendChild(b);
  }

  hooks.onGalaxy = () => {
    const on = !!S.galaxy;
    $('galaxyBody').classList.toggle('hidden', !on);
    $('galaxyBar').classList.toggle('hidden', !on);
    $('galaxyIntro').classList.toggle('hidden', on);
    $('galaxyStart').classList.toggle('hidden', on);       // 戻るのは、下のバーのボタンか Esc
    shownStage = shownWhen = null; lastRead = '';
  };
  // 銀河スケールの表示の間のキー: Space = 再生・停止、Esc = 戻る、N = 現在へ
  hooks.galaxyKey = e => {
    if (e.code === 'Space') { togglePlay(); return true; }
    if (e.key === 'Escape') { app.setGalaxyScale(false); return true; }
    if (e.key === 'n' || e.key === 'N') { S.galaxy.playing = false; S.galaxy.setTime(0); refresh(true); return true; }
    return false;
  };

  let n = 0;
  app.tickers.push(() => { if (S.galaxy && (n++ % 6 === 0 || S.galaxy.playing)) refresh(); });

  // 共有リンク・確認用: gx=scale|top|side|follow、gstage=段階の id、gt=時刻 [百万年]
  const qp = new URLSearchParams(location.search);
  const gx = qp.get('gx');
  if (gx === 'scale' || ORBIT_VIEWS.includes(gx)) {
    const t = parseFloat(qp.get('gt'));
    enter({ view: gx, stage: qp.get('gstage') ?? undefined, t: Number.isFinite(t) ? Math.max(-500, Math.min(500, t)) : undefined });
  }
  return { enter, get mode() { return mode; } };
}
