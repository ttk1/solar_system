// 銀河スケールの表示（js/render/galaxyView.js）の確認用のページ。
//   bash scripts/e2e.sh --page tools/dev/galaxy.html --shot 'galaxy-top=?view=top' --shot 'galaxy-scale-helio=?scale=helio' --wait 2500
// クエリ: view=top|side|follow|scale、scale=段階の id か数（スケールの旅。画面の短い辺 [AU] の常用対数）、
//         zoom=1（scale を、寄り引きの動きつきで）、t=百万年（現在 = 0。負は過去）、play=1（再生したまま）、
//         facts=1（事実の一覧を出す）、vs=数（上下の誇張を上書き）、hud=0（左の読み出しを隠す）
import { Engine } from '../../js/render/engine.js';
import { GalaxyView } from '../../js/render/galaxyView.js';

const qp = new URLSearchParams(location.search);
const engine = new Engine(document.body);
const view = new GalaxyView(engine);
const $ = id => document.getElementById(id);
view.setActive(true);
engine.resize();
view.update(0);                 // 画面の縦横比をカメラに渡してから、視点と縮尺を決める
view.setTime(Number(qp.get('t') ?? 0));
view.setView(qp.get('view') ?? 'top', true);
if (qp.has('scale')) {
  const x = qp.get('scale');
  view.setScale(Number.isFinite(Number(x)) ? Number(x) : x, qp.get('zoom') !== '1');
}
if (qp.has('vs')) view.setVerticalScale(Number(qp.get('vs')));
view.playing = qp.get('play') === '1';
if (qp.get('hud') === '0') $('hud').classList.add('hidden');

const fmtYears = t => {
  const a = Math.abs(t);
  if (a < 0.05) return '現在';
  const s = a >= 100 ? `${(a / 100).toFixed(2)} 億年` : `${Math.round(a * 100).toLocaleString('ja-JP')} 万年`;
  return t < 0 ? `${s}前` : `${s}後`;
};
const link = src => {
  const a = document.createElement('a');
  a.href = 'https://' + src.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = src.text;
  return a;
};
const div = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; return d; };

// スケールの旅の段階のボタン
for (const st of view.stages) {
  const b = document.createElement('button');
  b.textContent = st.label; b.dataset.stage = st.id;
  b.addEventListener('click', () => view.setScale(st.id));
  $('stages').appendChild(b);
}
let shownStage = null;
function showStage(id) {
  if (id === shownStage) return;
  shownStage = id;
  const st = view.stages.find(s => s.id === id), el = $('stage');
  el.textContent = '';
  const s = div('s', '');
  s.append('出典: ', link(st.source));
  el.append(div('v', `${st.label}: ${st.sizeText}`), div('n', st.note), s);
}

function readout() {
  const r = view.readout();
  $('when').textContent = fmtYears(r.tMyr);
  $('time').value = r.tMyr;
  const rows = [
    ['銀河中心から', `${r.R.toFixed(2)} kpc（${Math.round(r.Rly / 100) * 100} 光年）`],
    ['銀河面から', `${r.z >= 0 ? '北へ' : '南へ'} ${Math.abs(r.z).toFixed(0)} pc（${Math.abs(Math.round(r.zly))} 光年）`],
    ['速さ', `秒速 ${r.speed.toFixed(0)} km`],
    ['内外の動き', `${r.vR >= 0 ? '外へ' : '内へ'} 秒速 ${Math.abs(r.vR).toFixed(1)} km`],
    ['上下の動き', `${r.vZ >= 0 ? '北へ' : '南へ'} 秒速 ${Math.abs(r.vZ).toFixed(1)} km`],
    ['現在から', `${r.lapsFromNow >= 0 ? '+' : ''}${r.lapsFromNow.toFixed(2)} 周`],
  ];
  $('read').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('vs').textContent = r.verticalScale > 1 ? `上下を ${r.verticalScale} 倍に誇張` : '';
  $('play').textContent = view.playing ? '停止' : '再生';
  for (const b of $('views').children) b.classList.toggle('on', b.dataset.view === view.view);
  // 縮尺
  const scale = view.view === 'scale';
  for (const b of $('stages').children) b.classList.toggle('on', scale && b.dataset.stage === r.stageId);
  $('scaleRead').textContent = `画面の幅 ≈ ${r.widthText}（光で ${r.lightTimeText}）。${r.neptuneText}`;
  showStage(r.stageId);
  $('stage').classList.toggle('hidden', !scale);
  $('notes').textContent = view.notes[scale ? 3 : 0];
  $('bar').firstElementChild.textContent = `${r.scaleBar.text}（光で ${r.scaleBar.lightTimeText}）`;
  $('bar').lastElementChild.style.width = `${r.scaleBar.px.toFixed(0)}px`;
  $('bar').classList.toggle('hidden', !scale);
}
$('time').addEventListener('input', e => { view.playing = false; view.setTime(Number(e.target.value)); });
$('play').addEventListener('click', () => { if (view.tMyr >= view.range.max) view.setTime(view.range.min); view.playing = !view.playing; });
$('now').addEventListener('click', () => { view.playing = false; view.setTime(0); });
$('speed').addEventListener('change', e => { view.myrPerSecond = Number(e.target.value); });
for (const b of $('views').children) b.addEventListener('click', () => view.setView(b.dataset.view));

if (qp.get('facts') === '1') {
  const el = $('facts');
  el.classList.remove('hidden');
  for (const f of view.facts) {
    const d = document.createElement('div');
    d.className = 'f';
    const l = document.createElement('div'); l.className = 'l'; l.textContent = f.label;
    if (f.computed) { const c = document.createElement('span'); c.className = 'c'; c.textContent = 'この計算の結果'; l.appendChild(c); }
    const v = document.createElement('div'); v.className = 'v'; v.textContent = f.value;
    const n = document.createElement('div'); n.className = 'n'; n.textContent = f.note;
    const s = document.createElement('div'); s.className = 's';
    s.append('出典: ', link(f.source));
    d.append(l, v, n, s);
    el.appendChild(d);
  }
}

let last = performance.now(), frames = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  engine.resize();
  view.update(dt);
  engine.render();
  if (frames % 6 === 0) readout();
  if (++frames === 3) document.documentElement.dataset.ready = '1';
}
requestAnimationFrame(frame);
window.__app = { view, state: () => view.readout() };
