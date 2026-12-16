// 画面の部品（パネル・再生バー・情報カード・キー操作・共有リンク）と、アプリ（js/app.js）とのつなぎ。
//
// パネルはタブ 1 枚ずつ（天体 / 表示 / 現象 / 地表 / ミッション / 実験）。日時・再生バー・注目中の天体の情報は、
// タブに関係なくいつも見える。狭い画面では、パネルの中身は下からのシートになる（配置は css/style.css）。

import * as app from '../app.js';
import { S, settings, sys, engine, hooks } from '../app.js';
import { BODIES, COMETS, SUN, EARTH, MOON } from '../sim/bodies.js';
import { YEAR, DAY, DEG, AU, simToUnixMs, unixMsToSim, JST_OFFSET_MS } from '../sim/constants.js';
import { osculatingElements } from '../sim/nbody.js';
import { equatorialRadiusKm } from '../render/planets.js';
import {
  $, toast, fmtDateJST, fmtDuration, fmtRatio, fmtDist, fmtLightTime, fmtSpeed, fmtPeriod, fmtAzimuth,
} from './dom.js';
import { ICON } from './icons.js';
import { gizmoKey } from './gizmo.js';

const stars = app.stars;

// トグル: [設定のキー, 要素の id, URL のパラメータ名, 既定値]
const TOGGLES = [
  ['trails', 'optTrails', 'trails', true], ['labels', 'optLabels', 'labels', true], ['real', 'optReal', 'real', false],
  ['hiRes', 'optHiRes', 'hires', false], ['stars', 'optStars', 'stars', true], ['milkyway', 'optMilkyWay', 'mw', true],
  ['constLines', 'optConst', 'const', false], ['asterisms', 'optAster', 'aster', false],
  ['comets', 'optComets', 'comets', true], ['galaxy', 'optGalaxy', 'galaxy', false],
  ['sky', 'optSky', 'air', true], ['clouds', 'optClouds', 'clouds', true], ['galaxyArrow', 'optGalaxyArrow', 'garrow', true],
  ['issSky', 'optIssSky', 'isky', false],
];
// 観測地点の候補: [名前, 緯度, 経度, その土地の標準時（IANA のタイムゾーン名。現地時刻の表示に使う）]
const CITIES = [
  ['東京', 35.68, 139.77, 'Asia/Tokyo'], ['札幌', 43.06, 141.35, 'Asia/Tokyo'], ['仙台', 38.27, 140.87, 'Asia/Tokyo'],
  ['名古屋', 35.18, 136.91, 'Asia/Tokyo'], ['大阪', 34.69, 135.50, 'Asia/Tokyo'], ['福岡', 33.59, 130.40, 'Asia/Tokyo'],
  ['那覇', 26.21, 127.68, 'Asia/Tokyo'], ['ホノルル', 21.31, -157.86, 'Pacific/Honolulu'], ['ニューヨーク', 40.71, -74.01, 'America/New_York'],
  ['ケネディ宇宙センター', 28.57, -80.65, 'America/New_York'], ['リオデジャネイロ', -22.91, -43.17, 'America/Sao_Paulo'],
  ['ロンドン', 51.51, -0.13, 'Europe/London'], ['カイロ', 30.04, 31.24, 'Africa/Cairo'],
  ['ケープタウン', -33.92, 18.42, 'Africa/Johannesburg'], ['シンガポール', 1.35, 103.82, 'Asia/Singapore'],
  ['シドニー', -33.87, 151.21, 'Australia/Sydney'], ['レイキャビク', 64.15, -21.94, 'Atlantic/Reykjavik'],
  ['昭和基地', -69.00, 39.58, 'Antarctica/Syowa'], ['北極点', 90, 0, 'UTC'],
];
/** いまの観測地点が、候補のどれか（番号。どれでもなければ −1） */
const cityIndex = () => CITIES.findIndex(c => Math.abs(c[1] - S.lat) < 0.06 && Math.abs(c[2] - S.lon) < 0.06);
/** いまの観測地点の呼び名（候補の都市ならその名前、そうでなければ「指定の地点」） */
export function placeName() {
  const k = cityIndex();
  return k >= 0 ? CITIES[k][0] : '指定の地点';
}

const _tzFormat = new Map();
/**
 * 観測地点の現地時刻。候補の都市は、その土地の標準時（夏時間を含む。ブラウザの持つ決まりで計算するので、
 * 遠い過去・未来の日付にも、いまの決まりがそのまま当てはめられる）。緯度・経度で指定した地点は、
 * 経度から決まる地方平均太陽時（経度 15° で 1 時間）。
 * @returns {{text:string, zone:string, sameAsJst:boolean}} text は「6/21 21:30」、zone は「GMT-10」「地方平均太陽時」など
 */
function localTime() {
  const ms = simToUnixMs(sys.t), k = cityIndex(), tz = k >= 0 ? CITIES[k][3] : null;
  const pad = n => String(n).padStart(2, '0');
  if (tz) {
    try {
      if (!_tzFormat.has(tz)) {
        _tzFormat.set(tz, new Intl.DateTimeFormat('ja-JP', {
          timeZone: tz, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
        }));
      }
      const p = Object.fromEntries(_tzFormat.get(tz).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
      return { text: `${p.month}/${p.day} ${p.hour}:${p.minute}`, zone: p.timeZoneName ?? tz, sameAsJst: tz === 'Asia/Tokyo' };
    } catch { /* そのタイムゾーンを知らない環境では、下の地方平均太陽時にする */ }
  }
  const d = new Date(ms + S.lon / 15 * 3600e3);
  return { text: `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`, zone: '地方平均太陽時', sameAsJst: false };
}
const SPEED_PRESETS = [['等倍', 1 / YEAR], ['1 分', 60 / YEAR], ['1 時間', 3600 / YEAR], ['1 日', 1 / 365.25], ['1 か月', 1 / 12], ['1 年', 1], ['10 年', 10]];
const SEARCH_JA = { solar: '日食', lunar: '月食', align: '惑星直列', iss: 'ISS が見える時' };
/** 共有リンクで移動できる範囲（元期から ± この年数。遠いと早送りに時間がかかりすぎる） */
const SHARE_MAX_YEARS = 2000;

const narrow = window.matchMedia('(max-width: 720px)');

// ---------------------------------------------------------------------------
// パネルの開閉とタブ
// ---------------------------------------------------------------------------
const TABS = { bodies: 'secBodies', view: 'secView', events: 'secEvents', surface: 'secSurface', galaxy: 'secGalaxy', mission: 'secMission', lab: 'secLab' };
let currentTab = 'bodies';

function setCollapsed(c) {
  $('panel').classList.toggle('collapsed', c);
  $('panelToggle').innerHTML = c ? ICON.panelClosed : ICON.panelOpen;
  $('panelToggle').setAttribute('aria-expanded', String(!c));
  // 狭い画面でシートを開いた時は、上のカード（天体の情報・ミッションの計器）を見出しだけに畳む（重なるため）
  if (!c && narrow.matches) for (const id of ['info', 'mission', 'iss']) $(id).classList.add('compact');
  // シートを閉じたら、ミッション・ISS の計器は開いた形へ戻す（視点のボタンなどが、見出しの下にある）
  if (c && narrow.matches) for (const id of ['mission', 'iss']) $(id).classList.remove('compact');
}
const isCollapsed = () => $('panel').classList.contains('collapsed');
/** 狭い画面では、選んだ後に絵が見えるよう、シートを畳む */
export function collapseIfNarrow() {
  if (narrow.matches) setCollapsed(true);
}

/** タブを選ぶ（パネルが畳まれていれば開く）。名前は bodies / view / events / surface / galaxy / mission / lab */
export function selectTab(name) {
  if (!TABS[name]) return;
  currentTab = name;
  for (const b of $('tabs').children) {
    const on = b.dataset.tab === name;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  for (const [key, id] of Object.entries(TABS)) document.getElementById(id).classList.toggle('hidden', key !== name);
  $('tabPanels').scrollTop = 0;
  if (isCollapsed()) setCollapsed(false);
}

function initTabs() {
  const tabs = [...$('tabs').children];
  for (const b of tabs) b.addEventListener('click', () => selectTab(b.dataset.tab));
  // 矢印キーで隣のタブへ（タブの並びの作法）
  $('tabs').addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const i = tabs.findIndex(b => b.dataset.tab === currentTab);
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    selectTab(next.dataset.tab);
    next.focus();
    e.preventDefault();
  });
  // 節の要素に「open = true」と書くと、そのタブが開く（<details> と同じ書き方。ほかのモジュールは、
  // この関数を import しなくても $('secMission').open = true のように開ける）
  for (const name of Object.keys(TABS)) {
    Object.defineProperty(document.getElementById(TABS[name]), 'open', {
      configurable: true,
      get: () => currentTab === name && !isCollapsed(),
      set: v => { if (v) selectTab(name); },
    });
  }
  $('panelToggle').addEventListener('click', () => setCollapsed(!isCollapsed()));
  $('sheetClose').addEventListener('click', () => setCollapsed(true));
  setCollapsed(narrow.matches);   // 狭い画面では、はじめは畳む
}

// ---------------------------------------------------------------------------
// 時計・再生バー
// ---------------------------------------------------------------------------
let lastClock = '';
function updateClock() {
  // 銀河スケールの表示で時刻を動かしている間は、その時計（現在から何万年）を出す
  const g = S.galaxy && Math.abs(S.galaxy.tMyr) >= 0.05 ? S.galaxy.tMyr : null;
  const d = g == null ? fmtDateJST(sys.t)
    : { date: `${Math.abs(g) >= 100 ? `${(Math.abs(g) / 100).toFixed(2)} 億年` : `${Math.round(Math.abs(g) * 100).toLocaleString('ja-JP')} 万年`}${g < 0 ? '前' : '後'}`, time: '' };
  const key = d.date + d.time;
  if (key === lastClock) return;
  lastClock = key;
  $('clockDate').textContent = d.date;
  $('clockTime').textContent = d.time;
}

// 移動（早送り）の進み具合: 始めた時の時刻を覚えておき、目標までの割合を出す
let jumpRef = null, jumpStart = 0, searchProgress = null;
function busyState() {
  if (searchProgress != null) return { text: `${SEARCH_JA[S.search?.name] ?? ''}を探索中…`, p: searchProgress };
  if (S.jump) {
    if (jumpRef !== S.jump) { jumpRef = S.jump; jumpStart = sys.t; }
    const target = typeof S.jump.target === 'function' ? S.jump.target() : S.jump.target;
    const span = Math.abs(target - jumpStart);
    return { text: `${fmtDateJST(target).date} へ移動中…`, p: span > 0 ? Math.min(1, Math.abs(sys.t - jumpStart) / span) : 1 };
  }
  jumpRef = null;
  return null;
}
function updateBusy() {
  const b = busyState();
  $('busyBar').classList.toggle('hidden', !b);
  if (b) {
    const pct = Math.round(b.p * 100);
    $('busyFill').style.width = `${pct}%`;
    $('busyBar').setAttribute('aria-valuenow', String(pct));
    $('busyBar').setAttribute('aria-label', b.text);
  }
  return b;
}
function updatePlayState() {
  const playing = S.running && S.dir === 1 && !S.jump;
  const play = $('btnPlay');
  if (play.dataset.icon !== String(playing)) {
    play.dataset.icon = String(playing);
    play.innerHTML = playing ? ICON.pause : ICON.play;
    play.setAttribute('aria-label', playing ? '一時停止' : '再生');
  }
  const rev = S.running && S.dir === -1 && !S.jump;
  $('btnRev').classList.toggle('active', rev);
  $('btnRev').setAttribute('aria-pressed', String(rev));
  $('speed').value = S.speedLog;
  const b = updateBusy();
  const yps = Math.pow(10, S.speedLog);
  $('speedVal').innerHTML = b ? b.text
    : `1 秒 = ${fmtDuration(yps)} <span class="dim">・ ${fmtRatio(yps * YEAR)} 倍速</span>`;
  for (const p of $('speedPresets').children) p.classList.toggle('active', Math.abs(parseFloat(p.dataset.v) - S.speedLog) < 0.005);
}

// ---------------------------------------------------------------------------
// 情報カード（注目している対象の、いまの値。どれも系の状態から計算する）
// ---------------------------------------------------------------------------
const _r = [0, 0, 0], _v = [0, 0, 0];
const row = (k, v) => `<dt>${k}</dt><dd>${v}</dd>`;
function relState(i, j) {
  for (let k = 0; k < 3; k++) { _r[k] = sys.p[i * 3 + k] - sys.p[j * 3 + k]; _v[k] = sys.v[i * 3 + k] - sys.v[j * 3 + k]; }
}
function updateInfo() {
  const f = S.focus;
  $('info').classList.toggle('hidden', !f || !!S.mission);
  if (!f) return;
  let html = '';
  if (f.type === 'body') {
    const b = BODIES[f.i];
    $('infoName').textContent = b.name;
    $('infoSub').textContent = `${b.en} ・ ${b.kind === 'star' ? '恒星' : b.kind === 'moon' ? '地球の衛星' : '惑星'}`;
    if (f.i !== SUN) {
      const center = f.i === MOON ? EARTH : SUN;
      relState(f.i, center);
      const dist = Math.hypot(..._r), speed = Math.hypot(..._v);
      const el = osculatingElements(_r, _v, (sys.gm[center] * (center === SUN ? sys.sunMul : 1) + sys.gm[f.i]) * sys.gMul);
      html += row(center === SUN ? '太陽から' : '地球から', fmtDist(dist));
      if (f.i !== EARTH && f.i !== MOON) html += row('地球から', fmtDist(sys.dist(f.i, EARTH))) + row('光で', fmtLightTime(sys.dist(f.i, EARTH)));
      if (f.i === MOON) html += row('光で', fmtLightTime(dist));
      html += row('公転の速さ', fmtSpeed(speed));
      html += row('公転周期', fmtPeriod(el.period));
      html += row('離心率', el.e.toFixed(4));
    } else {
      html += row('地球から', fmtDist(sys.dist(SUN, EARTH))) + row('光で', fmtLightTime(sys.dist(SUN, EARTH)));
    }
    html += row('赤道半径', `${Math.round(equatorialRadiusKm(b)).toLocaleString()} km`);
    const rot = f.i === EARTH ? 23.9345 / 24 : 360 / Math.abs(b.pole.wRate);
    html += row('自転周期', (rot >= 2 ? `${rot.toFixed(1)} 日` : `${(rot * 24).toFixed(2)} 時間`) + (b.pole && b.pole.wRate < 0 ? '（逆行）' : ''));
  } else {
    const c = COMETS[f.i];
    $('infoName').textContent = c.name;
    $('infoSub').textContent = `${c.en} ・ ${c.note}`;
    for (let k = 0; k < 3; k++) { _r[k] = sys.pp[f.i * 3 + k] - sys.p[k]; _v[k] = sys.pv[f.i * 3 + k] - sys.v[k]; }
    const e = EARTH * 3;
    const dEarth = Math.hypot(sys.pp[f.i * 3] - sys.p[e], sys.pp[f.i * 3 + 1] - sys.p[e + 1], sys.pp[f.i * 3 + 2] - sys.p[e + 2]);
    const el = osculatingElements(_r, _v, sys.sunGM);
    html += row('太陽から', fmtDist(Math.hypot(..._r)));
    html += row('地球から', fmtDist(dEarth));
    html += row('速さ', fmtSpeed(Math.hypot(..._v)));
    html += row('近日点距離', `${(el.periapsis / AU).toFixed(3)} AU`);
    html += row('公転周期', el.e < 1 ? fmtPeriod(el.period) : '戻らない軌道');
  }
  $('infoList').innerHTML = html;
}

// ---------------------------------------------------------------------------
// 地表モードの表示
// ---------------------------------------------------------------------------
function updateSurfaceUi() {
  $('optSurface').checked = S.surface;
  // 地表モードとミッションの間は、実スケールに固定（誇張した大きさでは、見え方が成り立たない）
  $('optReal').disabled = S.surface || !!S.mission;
  $('obsLat').value = S.lat; $('obsLon').value = S.lon;
  $('obsLatVal').textContent = `${S.lat >= 0 ? '北緯' : '南緯'} ${Math.abs(S.lat).toFixed(1)}°`;
  $('obsLonVal').textContent = `${S.lon >= 0 ? '東経' : '西経'} ${Math.abs(S.lon).toFixed(1)}°`;
  const k = cityIndex();
  $('obsCity').value = $('evCity').value = k >= 0 ? String(k) : '';
  // 日食は観測地点から見えるものを探すので、どこから見るのかを現象のタブにも出す
  $('evSolarPlace').textContent = k >= 0 ? `${CITIES[k][0]}から` : '指定の地点から';
  if (S.surface && currentTab !== 'surface' && !isCollapsed() && !narrow.matches) selectTab('surface');
}
function updateSurfaceInfo() {
  if (!S.surface) { $('surfaceInfo').textContent = '日食の探索も、この観測地点で行います。'; return; }
  const sun = app.azAltOf(SUN), moon = app.azAltOf(MOON);
  const f = a => `${fmtAzimuth(a.az)}・${a.alt >= 0 ? '高度' : '地平線の下'} ${Math.abs(a.alt).toFixed(0)}°`;
  const lt = localTime();
  $('surfaceInfo').innerHTML = `現地時刻 <b>${lt.text}</b>（${lt.zone}）<br>太陽 <b>${f(sun)}</b><br>月 <b>${f(moon)}</b>`;
}

// ---------------------------------------------------------------------------
// 共有リンク
// ---------------------------------------------------------------------------
export function buildShareUrl() {
  const qp = new URLSearchParams();
  // 日時は秒まで（同じ画面を再現できるように。月や内惑星は、1 分でも見え方が変わる場面がある）
  qp.set('t', new Date(simToUnixMs(sys.t)).toISOString().slice(0, 19) + 'Z');
  // 宇宙の視点の構図（注視点から見たカメラの位置と、注目している対象から見た注視点の位置。描画の座標）
  const pose = () => {
    const p = app.viewPose(), f = v => v.map(x => Number(x.toPrecision(5))).join(',');
    qp.set('cam', f(p.off));
    if (Math.hypot(...p.tgt) > 1e-7 * Math.hypot(...p.off)) qp.set('tgt', f(p.tgt));
  };
  if (Math.abs(S.speedLog - app.DEFAULT_SPEED_LOG) > 0.005) qp.set('speed', S.speedLog.toFixed(2));
  for (const [key, , name, def] of TOGGLES) {
    if (key === 'real' && S.surface) continue;   // 地表モードは実スケール固定なので載せない
    if (settings[key] !== def) qp.set(name, settings[key] ? '1' : '0');
  }
  if (S.surface) {
    qp.set('surface', '1');
    qp.set('yaw', (S.yaw / DEG).toFixed(1)); qp.set('pitch', (S.pitch / DEG).toFixed(1)); qp.set('fov', S.fov.toFixed(1));
  } else if (S.mission?.share) {
    // ミッション・ISS の表示: 視点を載せる（読むのは js/mission/view.js・issView.js）
    qp.delete('real');
    S.mission.share(qp);
    // 「軌道（全体）」の視点は、自由な視点: 注目している天体と、構図も載せる
    if (!S.mission.controlsCamera) {
      if (S.focus) qp.set(S.focus.type === 'body' ? 'focus' : 'comet', String(S.focus.i));
      pose();
    }
  } else if (app.inApproach()) {
    // 降下帯の途中（地球へ降りる・上がる途中）: 地点（下の lat・lon）の上の、位置と、降りきった時の方位
    const a = app.approachState();
    qp.set('apz', a.z.toFixed(3)); qp.set('apyaw', (a.yaw / DEG).toFixed(1));
    // 画面を回す角が ±180° の外（方位を何周か回した後）か、その境目の近くの時だけ載せる（js/app.js の enterApproachAt）
    if (a.spin != null && Math.abs(a.spin) > 170) qp.set('apspin', a.spin.toFixed(1));
  } else if (!S.galaxy) {
    if (S.focus) qp.set(S.focus.type === 'body' ? 'focus' : 'comet', String(S.focus.i));
    pose();
  }
  if (S.surface || app.inApproach() || Math.abs(S.lat - 35.68) > 0.01 || Math.abs(S.lon - 139.77) > 0.01) {
    // 降下帯では、地点を細かく載せる（低い所では、0.01° = 約 1 km のずれが見える）
    const d = app.inApproach() ? 4 : 2;
    qp.set('lat', S.lat.toFixed(d)); qp.set('lon', S.lon.toFixed(d));
  }
  if (sys.sunMul !== 1) qp.set('sun', String(sys.sunMul));
  if (sys.gMul !== 1) qp.set('g', String(sys.gMul));
  if (stars.brightness !== 1.3) qp.set('starbright', String(stars.brightness));
  if (Math.abs(engine.bloom - 0.9) > 0.005) qp.set('bloom', engine.bloom.toFixed(2));
  if (S.galaxy) {
    // 銀河スケールの表示: 視点と、縮尺の段階か時刻（読むのは js/ui/galaxyPanel.js）
    qp.set('gx', S.galaxy.view);
    if (S.galaxy.view === 'scale') qp.set('gstage', S.galaxy.readout().stageId);
    else if (Math.abs(S.galaxy.tMyr) >= 0.05) qp.set('gt', S.galaxy.tMyr.toFixed(1));
  }
  return location.href.split(/[?#]/)[0] + '?' + qp.toString();
}

function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    ok ? resolve() : reject(new Error('copy failed'));
  });
}

/**
 * URL から、注目する天体（focus・comet）と、宇宙の視点の構図（cam・tgt）を読んで、その視点にする。
 * ミッション・ISS の「軌道（全体）」の視点からも呼ぶ（js/mission/view.js・issView.js）。値は、数としてだけ読む
 */
export function applySharedView(qp = new URLSearchParams(location.search)) {
  const focus = parseInt(qp.get('focus'), 10), comet = parseInt(qp.get('comet'), 10);
  if (focus >= 0 && focus < BODIES.length) app.setFocus('body', focus, { quick: true });
  else if (comet >= 0 && comet < COMETS.length) app.setFocus('comet', comet, { quick: true });
  const vec = k => {
    const v = (qp.get(k) ?? '').split(',').map(Number);
    return v.length === 3 && v.every(x => Number.isFinite(x) && Math.abs(x) < 1e7) ? v : null;
  };
  const cam = vec('cam');
  if (cam && Math.hypot(...cam) > 1e-9) app.setViewPose(cam, vec('tgt') ?? [0, 0, 0]);
}

/** URL のパラメータを読んで、設定と視点を復元する。戻り値は、起動の後に行う処理 */
function applyUrl() {
  const qp = new URLSearchParams(location.search);
  const num = k => { const v = parseFloat(qp.get(k)); return qp.has(k) && Number.isFinite(v) ? v : null; };
  for (const [key, , name] of TOGGLES) if (qp.has(name)) settings[key] = qp.get(name) !== '0';
  const speed = num('speed'); if (speed != null) S.speedLog = Math.max(-7.5, Math.min(2, speed));
  const lat = num('lat'), lon = num('lon');
  if (lat != null && lon != null) { S.lat = Math.max(-90, Math.min(90, lat)); S.lon = Math.max(-180, Math.min(180, lon)); }
  const sun = num('sun'), g = num('g');
  if (sun != null) sys.sunMul = Math.max(0, Math.min(10, sun));
  if (g != null) sys.gMul = Math.max(0, Math.min(10, g));
  const sb = num('starbright'); if (sb != null) stars.setBrightness(Math.max(0.3, Math.min(4, sb)));
  const bl = num('bloom'); if (bl != null) engine.bloom = Math.max(0, Math.min(2, bl));
  // 範囲は、操作で動かせる範囲（js/app.js のドラッグ・ホイール）と同じ。ここで一度だけ切り、地表モードに入った後もこの値を使う
  const yaw = num('yaw');
  const pitchRaw = num('pitch'), fovRaw = num('fov');
  const pitch = pitchRaw == null ? null : Math.max(-0.5, Math.min(Math.PI / 2 - 0.001, pitchRaw * DEG));
  const fov = fovRaw == null ? null : Math.max(1.5, Math.min(110, fovRaw));
  if (yaw != null) S.yaw = yaw * DEG;
  if (pitch != null) S.pitch = pitch;
  if (fov != null) S.fov = fov;

  return () => {
    // ISS の表示から始めるリンク（iss=1）と、ミッションの共有リンク（mission=at）は、それぞれの表示の側
    // （js/mission/issView.js・view.js）が、日時も視点も合わせる
    if (qp.get('iss') === '1' || qp.get('mission') === 'at') return;
    const after = () => {
      if (qp.get('surface') === '1') {
        app.setSurface(true);
        // 確認用: look=sun / look=moon で、その天体の方を向く
        const look = qp.get('look');
        if (yaw != null) S.yaw = yaw * DEG;
        if (pitch != null) S.pitch = pitch;
        if (fov != null) S.fov = fov;
        if (look === 'sun') app.lookAtBody(SUN, fov ?? undefined);
        if (look === 'moon') app.lookAtBody(MOON, fov ?? undefined);
      } else if (num('apz') != null) {
        // 降下帯の途中から（地点は、上で読んだ lat・lon）
        const spin = num('apspin');
        app.enterApproachAt(S.lat, S.lon, Math.max(0, Math.min(1, num('apz'))), (num('apyaw') ?? 0) * DEG,
          spin == null ? null : Math.max(-36000, Math.min(36000, spin)) * DEG);
      } else {
        applySharedView(qp);
      }
    };
    const tMs = qp.has('t') ? Date.parse(qp.get('t')) : NaN;
    if (!Number.isFinite(tMs)) {
      // 日時の指定が無ければ、現在の日時の配置から始める（元期からの計算は 1 秒ほど。起動中の表示の間に済む）。
      // ミッションの確認用の URL（mission=…）は、自分で時刻を合わせるので何もしない
      if (!qp.has('mission')) app.jumpTo(app.nowSim(), { instant: true });
      after();
      return;
    }
    const target = unixMsToSim(tMs);
    if (Math.abs(target) > SHARE_MAX_YEARS * YEAR) {
      toast(`URL の日時が、2000 年 ± ${SHARE_MAX_YEARS} 年の範囲の外なので移動しません`, 5000);
      after();
      return;
    }
    // jump=1 は、途中の動きを見せずにすぐ移る（確認用）
    // 銀河スケールから作ったリンク（gx）も、すぐ移る。銀河の表示の間は太陽系の時間を進めないので、早送りで移ると、
    // 銀河の表示の間ずっと移動が終わらず、太陽系へ戻ってから早送りが始まる（もう一度共有しても、日時がずれる）
    if (qp.get('jump') === '1' || qp.has('gx')) { app.jumpTo(target, { instant: true }); app.setRunning(qp.get('play') === '1'); after(); return; }
    toast('共有された日時へ移動します');
    app.jumpTo(target, { onArrive: () => { app.setRunning(false); after(); } });
  };
}

// ---------------------------------------------------------------------------
// 操作の一覧
// ---------------------------------------------------------------------------
const HELP = [
  ['マウス・タッチ'],
  ['左ドラッグ ／ 1 本指', '視点を回す（地表では見回す）'], ['右ドラッグ ／ 2 本指', '視点を平行に動かす'],
  ['ホイール ／ ピンチ', '寄る・引く（地表では望遠）'], ['天体・名前をクリック', '注目して追う。もう一度で解除'],
  ['ISS の船内をクリック', 'その場所へ進む（W・S で進む・下がる）'],
  ['キーボード'],
  ['← → ／ ↑ ↓', '視点を左右・上下に、片方の軸だけ回す（Shift で細かく）。右下のつまみでも同じ'],
  ['Space', '再生・一時停止'], [', ／ .', '遅く・速く'], ['N', '現在の日時へ'], ['0 〜 9', '太陽・水星 … 海王星に注目'],
  ['Esc', '注目をやめる。地表・ミッション・銀河スケールの表示を終える'], ['T ／ L ／ R', '軌跡 ／ 天体名 ／ 実スケール'],
  ['G', '地表から見る'], ['A', '地表で、大気（青空）を描く・描かない'], ['M', 'パネルの表示切替'], ['H', '操作を隠して、絵だけにする'], ['P', '画像を保存'], ['?', 'この一覧'],
];

// ---------------------------------------------------------------------------
// 初期化
// ---------------------------------------------------------------------------
export function initPanel() {
  const afterStart = applyUrl();
  initTabs();

  // トグル
  for (const [key, id] of TOGGLES) {
    $(id).checked = settings[key];
    $(id).addEventListener('change', e => app.setSetting(key, e.target.checked));
  }
  // 「進む向きの矢印」は、銀河公転の軌跡を出している時だけ押せる
  const syncGalaxyArrow = () => { $('optGalaxyArrow').disabled = !settings.galaxy; };
  hooks.onSettings = key => {
    const t = TOGGLES.find(x => x[0] === key);
    if (t) $(t[1]).checked = settings[key];
    if (key === 'galaxy') syncGalaxyArrow();
  };
  syncGalaxyArrow();

  // 時計を押すと、日時の入力が出る
  const setGoto = open => {
    $('gotoRow').classList.toggle('hidden', !open);
    $('clock').setAttribute('aria-expanded', String(open));
    if (open) {
      $('gotoInput').value = new Date(simToUnixMs(sys.t) + JST_OFFSET_MS).toISOString().slice(0, 16);
      $('gotoInput').focus();
    }
  };
  const gotoOpen = () => !$('gotoRow').classList.contains('hidden');
  $('clock').addEventListener('click', () => setGoto(!gotoOpen()));
  const goto = () => {
    const v = $('gotoInput').value;
    if (!v) return;
    const ms = Date.parse(v + ':00Z') - JST_OFFSET_MS;   // 入力は日本時間
    if (!Number.isFinite(ms)) return;
    setGoto(false);
    app.jumpTo(unixMsToSim(ms), { onArrive: () => app.setRunning(false) });
  };
  $('gotoBtn').addEventListener('click', goto);
  $('gotoInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') goto();
    else if (e.key === 'Escape') { setGoto(false); $('clock').focus(); e.stopPropagation(); }
  });

  // 再生バー
  $('btnPlay').addEventListener('click', app.togglePlay);
  $('btnRev').addEventListener('click', app.toggleReverse);
  $('btnNow').addEventListener('click', app.goNow);
  $('btnReset').addEventListener('click', () => {
    app.resetAll();
    if (location.search) try { history.replaceState(null, '', location.pathname); } catch { /* 書き換えられない環境 */ }
  });
  $('speed').addEventListener('input', e => app.setSpeedLog(parseFloat(e.target.value)));
  for (const [label, yps] of SPEED_PRESETS) {
    const b = document.createElement('button');
    b.textContent = label; b.dataset.v = Math.log10(yps); b.title = `1 秒で ${label === '等倍' ? '1 秒' : label}進む`;
    b.addEventListener('click', () => { app.setSpeedLog(parseFloat(b.dataset.v)); if (!S.running) app.setRunning(true, 1); });
    $('speedPresets').appendChild(b);
  }
  hooks.onPlayState = updatePlayState;

  // 天体（数字キーの対応も添える）と彗星
  const bodyBtns = BODIES.map((b, i) => {
    const el = document.createElement('button');
    el.className = 'body-btn';
    el.setAttribute('aria-pressed', 'false');
    const dot = document.createElement('span'), name = document.createElement('span'), key = document.createElement('kbd');
    dot.className = 'dot'; dot.style.background = '#' + b.color.toString(16).padStart(6, '0');
    name.className = 'name'; name.textContent = b.name;
    key.textContent = String(i); key.setAttribute('aria-hidden', 'true');
    el.append(dot, name, key);
    el.title = `${b.name}に注目（${i}）`;
    el.addEventListener('click', () => { if (S.surface) app.setSurface(false); app.toggleFocus('body', i); collapseIfNarrow(); });
    $('bodyChips').appendChild(el);
    return el;
  });
  const cometBtns = COMETS.map((c, q) => {
    // 1 行に「名前 ＋ 見ごろの年」。いわれは、押した時の知らせと情報カードに出るので、ここには並べない
    const b = document.createElement('button'), name = document.createElement('span'), year = document.createElement('span');
    name.textContent = c.name;
    year.className = 'meta'; year.textContent = `${c.showAt.slice(0, 4)} 年`;
    b.append(name, year);
    b.title = `${c.note}。見ごろへ移動して注目する`;
    b.addEventListener('click', () => { app.goComet(q); collapseIfNarrow(); });
    $('cometList').appendChild(b);
    return b;
  });
  hooks.onFocus = () => {
    bodyBtns.forEach((el, i) => {
      const on = S.focus?.type === 'body' && S.focus.i === i;
      el.classList.toggle('active', on); el.setAttribute('aria-pressed', String(on));
    });
    cometBtns.forEach((el, q) => el.classList.toggle('active', S.focus?.type === 'comet' && S.focus.i === q));
    updateInfo();
  };
  $('infoClose').addEventListener('click', app.clearFocus);

  // 現象
  const go = fn => () => { fn(); collapseIfNarrow(); };
  $('evSolar').addEventListener('click', go(() => app.goSolarEclipse(1)));
  $('evSolarPrev').addEventListener('click', go(() => app.goSolarEclipse(-1)));
  $('evLunar').addEventListener('click', go(() => app.goLunarEclipse(1)));
  $('evLunarPrev').addEventListener('click', go(() => app.goLunarEclipse(-1)));
  $('evAlign').addEventListener('click', go(() => app.goAlignment(1)));
  $('evAlignPrev').addEventListener('click', go(() => app.goAlignment(-1)));
  hooks.onSearch = p => {
    searchProgress = p;
    for (const id of ['evSolar', 'evSolarPrev', 'evLunar', 'evLunarPrev', 'evAlign', 'evAlignPrev', 'issSkyNext']) $(id).disabled = p != null;
    updatePlayState();
  };

  // 地表: 観測地点の一覧（「現象」タブの「日食を見る場所」も、同じ一覧・同じ地点）
  for (const id of ['obsCity', 'evCity']) {
    for (const [k, c] of CITIES.entries()) {
      const o = document.createElement('option');
      o.value = String(k); o.textContent = c[0];
      $(id).appendChild(o);
    }
    const other = document.createElement('option');
    other.value = ''; other.textContent = '（緯度・経度で指定）';
    $(id).appendChild(other);
    $(id).addEventListener('change', e => {
      const c = CITIES[parseInt(e.target.value, 10)];
      if (c) app.setObserver(c[1], c[2]);
      else if (id === 'evCity') selectTab('surface');      // 緯度・経度のつまみは「地表」タブにある
    });
  }
  $('obsLat').addEventListener('input', e => app.setObserver(parseFloat(e.target.value), S.lon));
  $('obsLon').addEventListener('input', e => app.setObserver(S.lat, parseFloat(e.target.value)));
  // 出る時は、その場から宇宙へ上がって、いた地点を中心に地球を見下ろす視点へつなぐ
  $('optSurface').addEventListener('change', e => app.setSurface(e.target.checked, { rise: true }));
  const look = fn => () => { if (!S.surface) app.setSurface(true); fn(); };
  $('lookSun').addEventListener('click', look(() => { if (!app.lookAtBody(SUN)) toast('太陽は地平線の下です'); }));
  $('lookMoon').addEventListener('click', look(() => { if (!app.lookAtBody(MOON)) toast('月は地平線の下です'); }));
  for (const [id, az] of [['lookNorth', 0], ['lookEast', 90], ['lookSouth', 180], ['lookWest', 270]]) {
    $(id).addEventListener('click', look(() => app.lookAtAzAlt(az, 30, 70)));
  }
  hooks.onSurface = updateSurfaceUi;

  // 実験（物理の倍率）
  const phys = () => {
    sys.sunMul = parseFloat($('sunMass').value); sys.gMul = parseFloat($('gMul').value);
    $('sunMassVal').textContent = `× ${sys.sunMul.toFixed(1)}`; $('gMulVal').textContent = `× ${sys.gMul.toFixed(1)}`;
  };
  $('sunMass').value = sys.sunMul; $('gMul').value = sys.gMul;
  $('sunMass').addEventListener('input', phys); $('gMul').addEventListener('input', phys);
  $('physReset').addEventListener('click', () => { $('sunMass').value = 1; $('gMul').value = 1; phys(); });
  phys();

  // 画質（星の明るさ・光のにじみ）
  const fine = () => {
    stars.setBrightness(parseFloat($('starBright').value)); engine.bloom = parseFloat($('bloom').value);
    $('starBrightVal').textContent = `× ${stars.brightness.toFixed(2)}`; $('bloomVal').textContent = engine.bloom.toFixed(2);
  };
  $('starBright').value = stars.brightness;
  $('bloom').value = engine.bloom;
  $('starBright').addEventListener('input', fine); $('bloom').addEventListener('input', fine);
  fine();

  // 共有・画像の保存・操作の一覧
  $('shareBtn').addEventListener('click', () => {
    const url = buildShareUrl();
    try { history.replaceState(null, '', url); } catch { /* 書き換えられない環境 */ }
    copyText(url).then(() => toast('共有リンクをコピーしました'))
      .catch(() => toast('コピーできませんでした。アドレスバーの URL を使ってください', 5000));
  });
  const saveShot = async () => {
    const blob = await engine.toBlob();
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `solar-system-${new Date(simToUnixMs(sys.t)).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('画像を保存しました');
  };
  $('shotBtn').addEventListener('click', saveShot);
  for (const h of HELP) {
    if (h.length === 1) { const d = document.createElement('div'); d.className = 'grp'; d.textContent = h[0]; $('helpBody').appendChild(d); continue; }
    const k = document.createElement('div'), v = document.createElement('div'), kbd = document.createElement('kbd');
    kbd.textContent = h[0]; k.appendChild(kbd); v.textContent = h[1];
    $('helpBody').append(k, v);
  }
  let helpOpener = null;
  const helpOpen = () => !$('help').classList.contains('hidden');
  const setHelp = on => {
    if (on === helpOpen()) return;
    $('help').classList.toggle('hidden', !on);
    if (on) { helpOpener = document.activeElement; $('helpClose').focus(); }
    else if (helpOpener?.isConnected) helpOpener.focus?.();
  };
  $('helpBtn').addEventListener('click', () => setHelp(true));
  $('helpClose').addEventListener('click', () => setHelp(false));
  $('help').addEventListener('click', e => { if (e.target === $('help')) setHelp(false); });

  // 操作を隠して絵だけにする。戻すのは、同じキーか、隅に残るボタン
  const uiHidden = () => document.body.classList.contains('ui-hidden');
  const setUiHidden = on => {
    document.body.classList.toggle('ui-hidden', on);
    $('uiShow').classList.toggle('hidden', !on);
  };
  $('uiHide').addEventListener('click', () => setUiHidden(true));
  $('uiShow').addEventListener('click', () => setUiHidden(false));

  // 狭い画面では、情報カード・計器の見出しを押すと、数値の並びを畳める
  for (const id of ['info', 'mission', 'iss']) {
    document.getElementById(id).querySelector('header > div').addEventListener('click', () => {
      if (narrow.matches) document.getElementById(id).classList.toggle('compact');
    });
  }

  // キー操作。文字を打つ欄・選択の欄にいる時は奪わない
  window.addEventListener('keydown', e => {
    const t = e.target;
    if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox'))) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (helpOpen()) {   // 一覧を開いている間は、閉じる操作だけ
      if (k === 'Escape' || k === '?' || k === '/') { setHelp(false); e.preventDefault(); }
      return;
    }
    // ボタン・つまみの上の Space と Enter は、その部品の操作に任せる
    const onControl = t && (t.tagName === 'BUTTON' || t.tagName === 'INPUT');
    if (e.code === 'Space' && onControl && t.type !== 'range') return;
    // 矢印キー: 視点を 1 つの軸だけ回す（つまみ・タブの上では、その部品の操作に任せる）
    if (k.startsWith('Arrow')) { if (!onControl && gizmoKey(e)) e.preventDefault(); return; }
    // 銀河スケールの表示の間は、再生・戻る・現在へ、をその表示の操作にする
    if (S.galaxy && !(k === 'Escape' && (uiHidden() || gotoOpen())) && hooks.galaxyKey?.(e)) { e.preventDefault(); return; }
    if (e.code === 'Space') { e.preventDefault(); app.togglePlay(); }
    else if (k === 'h' || k === 'H') setUiHidden(!uiHidden());
    else if (k === 'Escape') {
      if (uiHidden()) setUiHidden(false);
      else if (gotoOpen()) setGoto(false);
      else if (S.mission) S.mission.close();
      else if (S.surface) app.setSurface(false, { rise: true });
      else app.clearFocus();
    }
    else if (k === ',' || k === '<') app.setSpeedLog(S.speedLog - 0.25);
    else if (k === '.' || k === '>') app.setSpeedLog(S.speedLog + 0.25);
    else if (k === 'n' || k === 'N') app.goNow();
    else if (k === 't' || k === 'T') app.setSetting('trails', !settings.trails);
    else if (k === 'l' || k === 'L') app.setSetting('labels', !settings.labels);
    else if ((k === 'r' || k === 'R') && !S.surface && !S.mission) app.setSetting('real', !settings.real);
    else if (k === 'g' || k === 'G') app.setSurface(!S.surface, { rise: true });
    else if ((k === 'a' || k === 'A') && S.surface) app.setSetting('sky', !settings.sky);
    else if (k === 'm' || k === 'M') setCollapsed(!isCollapsed());
    else if (k === 'p' || k === 'P') saveShot();
    else if (k === '?' || k === '/') setHelp(true);
    else if (k >= '0' && k <= '9' && !S.surface) app.toggleFocus('body', parseInt(k, 10));   // ミッションの間も効く（その天体の視点へ）
  });
  // マウスで押したボタンにはフォーカスを残さない（直後の Space が、再生ではなくボタンの再実行にならないように）。
  // キーボードで押した時（detail が 0）は、フォーカスの位置を保つ
  document.addEventListener('click', e => {
    if (e.detail === 0) return;
    const t = e.target.closest?.('button, input[type=checkbox]');
    if (t && t.id !== 'clock') t.blur();
  });

  // 右下の一言は、いまの場面でできる操作に合わせる（タッチ端末では出さない）
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  let hintShown = null;
  const updateHint = () => {
    const text = coarse ? '' : app.inApproach() ? 'ホイールで昇り降り ・ ドラッグで地点を選ぶ'
      : S.surface ? 'ドラッグで見回す ・ 引ききると上空へ'
      : S.mission ? (S.mission.hint?.() ?? 'ドラッグで見回す ・ Esc で終える')
        : S.focus?.type === 'body' && S.focus.i === EARTH ? 'ホイールで寄っていくと、地表まで降りる'
          : '天体をクリックで注目 ・ ? で操作の一覧';
    if (text !== hintShown) { hintShown = text; $('hint').textContent = text; }
  };
  updateHint();

  // 毎フレームの更新（時計）と、1 秒に数回の更新（情報カードなど）
  let acc = 0;
  app.tickers.push(dt => {
    updateClock();
    if (S.jump || searchProgress != null) updateBusy();
    acc += dt;
    if (acc > 0.25) {
      acc = 0;
      updateInfo(); updateSurfaceInfo(); updateHint();
      const years = sys.t / YEAR;
      // 地表モードで、観測地点が日本の外なら、時計の下に現地時刻を出す（上の大きな時計は日本時間のまま）
      const lt = S.surface && !S.galaxy ? localTime() : null;
      $('clockSub').textContent = lt && !lt.sameAsJst ? `現地 ${lt.text}（${lt.zone}）`
        : S.galaxy ? (Math.abs(S.galaxy.tMyr) >= 0.05 ? '現在から数えた時間' : '銀河スケールの表示')
        : `2000 年から ${years >= 0 ? '+' : '−'}${Math.abs(years).toFixed(2)} 年` + (S.lagging && !S.jump ? ' ・ 計算の上限の速さで進行中' : '');
      if (S.jump) updatePlayState();
    }
  });

  updatePlayState(); updateSurfaceUi(); hooks.onFocus();
  return afterStart;
}

export { DAY };
