// 画面の部品（パネル・再生バー・情報カード・キー操作・共有リンク）と、アプリ（js/app.js）とのつなぎ。

import * as app from '../app.js';
import { S, settings, sys, bodies, engine, hooks } from '../app.js';
import { BODIES, COMETS, SUN, EARTH, MOON } from '../sim/bodies.js';
import { YEAR, DAY, DEG, AU, simToUnixMs, unixMsToSim, JST_OFFSET_MS } from '../sim/constants.js';
import { osculatingElements } from '../sim/nbody.js';
import { equatorialRadiusKm } from '../render/planets.js';
import {
  $, toast, fmtDateJST, fmtDuration, fmtRatio, fmtDist, fmtLightTime, fmtSpeed, fmtPeriod, fmtAzimuth,
} from './dom.js';

// トグル: [設定のキー, 要素の id, URL のパラメータ名, 既定値]
const TOGGLES = [
  ['trails', 'optTrails', 'trails', true], ['labels', 'optLabels', 'labels', true], ['real', 'optReal', 'real', false],
  ['hiRes', 'optHiRes', 'hires', false], ['stars', 'optStars', 'stars', true], ['milkyway', 'optMilkyWay', 'mw', true],
  ['constLines', 'optConst', 'const', false], ['asterisms', 'optAster', 'aster', false],
  ['comets', 'optComets', 'comets', true], ['galaxy', 'optGalaxy', 'galaxy', false],
];
const CITIES = [
  ['東京', 35.68, 139.77], ['札幌', 43.06, 141.35], ['仙台', 38.27, 140.87], ['名古屋', 35.18, 136.91], ['大阪', 34.69, 135.50],
  ['福岡', 33.59, 130.40], ['那覇', 26.21, 127.68], ['ホノルル', 21.31, -157.86], ['ニューヨーク', 40.71, -74.01],
  ['ケネディ宇宙センター', 28.57, -80.65], ['リオデジャネイロ', -22.91, -43.17], ['ロンドン', 51.51, -0.13], ['カイロ', 30.04, 31.24],
  ['ケープタウン', -33.92, 18.42], ['シンガポール', 1.35, 103.82], ['シドニー', -33.87, 151.21], ['レイキャビク', 64.15, -21.94],
  ['昭和基地', -69.00, 39.58], ['北極点', 90, 0],
];
const SPEED_PRESETS = [['等倍', 1 / YEAR], ['1 分', 60 / YEAR], ['1 時間', 3600 / YEAR], ['1 日', 1 / 365.25], ['1 か月', 1 / 12], ['1 年', 1], ['10 年', 10]];
/** 共有リンクで移動できる範囲（元期から ± この年数。遠いと早送りに時間がかかりすぎる） */
const SHARE_MAX_YEARS = 2000;

// ---------------------------------------------------------------------------
// 時計・再生バー
// ---------------------------------------------------------------------------
let lastClock = '';
function updateClock() {
  const d = fmtDateJST(sys.t);
  const key = d.date + d.time;
  if (key === lastClock) return;
  lastClock = key;
  $('clockDate').textContent = d.date;
  $('clockTime').textContent = d.time;
}
function updatePlayState() {
  const playing = S.running && S.dir === 1 && !S.jump;
  $('btnPlay').textContent = playing ? '⏸' : '▶';
  $('btnPlay').title = (playing ? '一時停止' : '再生') + '（Space）';
  $('btnRev').classList.toggle('active', S.running && S.dir === -1 && !S.jump);
  $('speed').value = S.speedLog;
  const yps = Math.pow(10, S.speedLog);
  $('speedVal').innerHTML = S.jump ? '<b>移動中…</b>'
    : `1 秒 = <b>${fmtDuration(yps)}</b>（${fmtRatio(yps * YEAR)} 倍速）`;
  for (const b of $('speedPresets').children) b.classList.toggle('active', Math.abs(parseFloat(b.dataset.v) - S.speedLog) < 0.005);
}

// ---------------------------------------------------------------------------
// 情報カード（注目している対象の、いまの値。どれも系の状態から計算する）
// ---------------------------------------------------------------------------
const _r = [0, 0, 0], _v = [0, 0, 0];
function row(k, v) { return `<dt>${k}</dt><dd>${v}</dd>`; }
function relState(p, v, i, j) {
  for (let k = 0; k < 3; k++) { _r[k] = p[i * 3 + k] - sys.p[j * 3 + k]; _v[k] = v[i * 3 + k] - sys.v[j * 3 + k]; }
}
function updateInfo() {
  const f = S.focus;
  $('info').classList.toggle('hidden', !f || !!S.mission);
  if (!f) return;
  let html = '';
  if (f.type === 'body') {
    const b = BODIES[f.i];
    $('infoName').textContent = `${b.name}`;
    $('infoSub').textContent = b.en + (b.kind === 'star' ? '（恒星）' : b.kind === 'moon' ? '（地球の衛星）' : '（惑星）');
    if (f.i !== SUN) {
      const center = f.i === MOON ? EARTH : SUN;
      relState(sys.p, sys.v, f.i, center);
      const dist = Math.hypot(..._r), speed = Math.hypot(..._v);
      const el = osculatingElements(_r, _v, (sys.gm[center] * (center === SUN ? sys.sunMul : 1) + sys.gm[f.i]) * sys.gMul);
      html += row(center === SUN ? '太陽から' : '地球から', fmtDist(dist));
      if (f.i !== EARTH && f.i !== MOON) html += row('地球から', `${fmtDist(sys.dist(f.i, EARTH))}（光で ${fmtLightTime(sys.dist(f.i, EARTH))}）`);
      if (f.i === MOON) html += row('光で', fmtLightTime(dist));
      html += row('公転の速さ', fmtSpeed(speed));
      html += row('公転周期', fmtPeriod(el.period));
      html += row('離心率', el.e.toFixed(4));
    } else {
      html += row('地球から', `${fmtDist(sys.dist(SUN, EARTH))}（光で ${fmtLightTime(sys.dist(SUN, EARTH))}）`);
    }
    html += row('赤道半径', `${Math.round(equatorialRadiusKm(b)).toLocaleString()} km`);
    const rot = f.i === EARTH ? 23.9345 / 24 : 360 / Math.abs(b.pole.wRate);
    html += row('自転周期', (rot >= 2 ? `${rot.toFixed(1)} 日` : `${(rot * 24).toFixed(2)} 時間`) + (b.pole && b.pole.wRate < 0 ? '（逆行）' : ''));
  } else {
    const c = COMETS[f.i];
    $('infoName').textContent = c.name;
    $('infoSub').textContent = `${c.en} — ${c.note}`;
    for (let k = 0; k < 3; k++) { _r[k] = sys.pp[f.i * 3 + k] - sys.p[k]; _v[k] = sys.pv[f.i * 3 + k] - sys.v[k]; }
    const dSun = Math.hypot(..._r);
    const e = EARTH * 3;
    const dEarth = Math.hypot(sys.pp[f.i * 3] - sys.p[e], sys.pp[f.i * 3 + 1] - sys.p[e + 1], sys.pp[f.i * 3 + 2] - sys.p[e + 2]);
    const el = osculatingElements(_r, _v, sys.sunGM);
    html += row('太陽から', fmtDist(dSun));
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
  $('optReal').disabled = S.surface;
  $('obsLat').value = S.lat; $('obsLon').value = S.lon;
  $('obsLatVal').textContent = `${S.lat >= 0 ? '北緯' : '南緯'} ${Math.abs(S.lat).toFixed(1)}°`;
  $('obsLonVal').textContent = `${S.lon >= 0 ? '東経' : '西経'} ${Math.abs(S.lon).toFixed(1)}°`;
  const k = CITIES.findIndex(c => Math.abs(c[1] - S.lat) < 0.06 && Math.abs(c[2] - S.lon) < 0.06);
  $('obsCity').value = k >= 0 ? String(k) : '';
  if (S.surface) $('secSurface').open = true;
}
function updateSurfaceInfo() {
  if (!S.surface) { $('surfaceInfo').textContent = '地表から見る時の場所。日食の探索もこの場所で行います。'; return; }
  const sun = app.azAltOf(SUN), moon = app.azAltOf(MOON);
  const f = a => `${fmtAzimuth(a.az)} ${a.alt >= 0 ? '高度' : '地平線の下'} ${Math.abs(a.alt).toFixed(0)}°`;
  $('surfaceInfo').innerHTML = `太陽: <b>${f(sun)}</b>　月: <b>${f(moon)}</b><br>ドラッグで見回す / ホイール・ピンチで望遠`;
}

// ---------------------------------------------------------------------------
// 共有リンク
// ---------------------------------------------------------------------------
function buildShareUrl() {
  const qp = new URLSearchParams();
  qp.set('t', new Date(simToUnixMs(sys.t)).toISOString().slice(0, 16) + 'Z');
  if (S.speedLog !== 0) qp.set('speed', S.speedLog.toFixed(2));
  for (const [key, , name, def] of TOGGLES) {
    if (key === 'real' && S.surface) continue;   // 地表モードは実スケール固定なので載せない
    if (settings[key] !== def) qp.set(name, settings[key] ? '1' : '0');
  }
  if (S.surface) {
    qp.set('surface', '1');
    qp.set('yaw', (S.yaw / DEG).toFixed(1)); qp.set('pitch', (S.pitch / DEG).toFixed(1)); qp.set('fov', S.fov.toFixed(1));
  } else if (S.focus) {
    qp.set(S.focus.type === 'body' ? 'focus' : 'comet', String(S.focus.i));
  }
  if (S.surface || Math.abs(S.lat - 35.68) > 0.01 || Math.abs(S.lon - 139.77) > 0.01) { qp.set('lat', S.lat.toFixed(2)); qp.set('lon', S.lon.toFixed(2)); }
  if (sys.sunMul !== 1) qp.set('sun', String(sys.sunMul));
  if (sys.gMul !== 1) qp.set('g', String(sys.gMul));
  if (stars.brightness !== 1.3) qp.set('starbright', String(stars.brightness));
  return location.href.split(/[?#]/)[0] + '?' + qp.toString();
}
const stars = app.stars;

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
  const yaw = num('yaw'), pitch = num('pitch'), fov = num('fov');
  if (yaw != null) S.yaw = yaw * DEG;
  if (pitch != null) S.pitch = Math.max(-0.5, Math.min(Math.PI / 2 - 0.001, pitch * DEG));
  if (fov != null) S.fov = Math.max(1.5, Math.min(110, fov));

  return () => {
    const after = () => {
      if (qp.get('surface') === '1') {
        app.setSurface(true);
        // 確認用: look=sun / look=moon で、その天体の方を向く
        const look = qp.get('look');
        if (look === 'sun') app.lookAtBody(SUN, fov ?? undefined);
        if (look === 'moon') app.lookAtBody(MOON, fov ?? undefined);
        if (yaw != null) S.yaw = yaw * DEG;
        if (pitch != null) S.pitch = pitch * DEG;
        if (fov != null) S.fov = fov;
        if (look === 'sun') app.lookAtBody(SUN, fov ?? undefined);
        if (look === 'moon') app.lookAtBody(MOON, fov ?? undefined);
      } else {
        const focus = parseInt(qp.get('focus'), 10), comet = parseInt(qp.get('comet'), 10);
        if (focus >= 0 && focus < BODIES.length) app.setFocus('body', focus, { quick: true });
        else if (comet >= 0 && comet < COMETS.length) app.setFocus('comet', comet, { quick: true });
      }
    };
    const tMs = qp.has('t') ? Date.parse(qp.get('t')) : NaN;
    if (!Number.isFinite(tMs)) { after(); return; }
    const target = unixMsToSim(tMs);
    if (Math.abs(target) > SHARE_MAX_YEARS * YEAR) {
      toast(`⚠ URL の日時が、2000 年 ± ${SHARE_MAX_YEARS} 年の範囲の外なので移動しません`, 5000);
      after();
      return;
    }
    // jump=1 は、途中の動きを見せずにすぐ移る（確認用）
    if (qp.get('jump') === '1') { app.jumpTo(target, { instant: true }); app.setRunning(qp.get('play') === '1'); after(); return; }
    toast('🔗 共有された日時へ移動中…');
    app.jumpTo(target, { onArrive: () => { app.setRunning(false); after(); } });
  };
}

// ---------------------------------------------------------------------------
// 操作の一覧
// ---------------------------------------------------------------------------
const HELP = [
  ['マウス・タッチ'],
  ['左ドラッグ / 1 本指', '視点を回す（地表モードでは見回す）'], ['右ドラッグ / 2 本指', '視点を平行に動かす'],
  ['ホイール / ピンチ', '寄る・引く（地表モードでは望遠）'], ['天体・名前をクリック', 'その天体に注目して追う（もう一度で解除）'],
  ['キーボード'],
  ['Space', '再生・一時停止'], [', と .', '遅く・速く'], ['N', '現在の日時へ'], ['0 〜 9', '太陽・水星…海王星に注目'],
  ['Esc', '注目をやめる（地表モード・ミッションの表示を終える）'], ['T / L / R', '軌跡 / 天体名 / 実スケール'],
  ['G', '地表モード'], ['M', 'メニューの表示切替'], ['P', '画像を保存'], ['?', 'この一覧'],
];

// ---------------------------------------------------------------------------
// 初期化
// ---------------------------------------------------------------------------
export function initPanel() {
  const afterStart = applyUrl();

  // トグル
  for (const [key, id] of TOGGLES) {
    $(id).checked = settings[key];
    $(id).addEventListener('change', e => app.setSetting(key, e.target.checked));
  }
  hooks.onSettings = key => {
    const t = TOGGLES.find(x => x[0] === key);
    if (t) $(t[1]).checked = settings[key];
  };

  // パネルの開閉（狭い画面では、はじめは畳む）
  const setCollapsed = c => { $('panel').classList.toggle('collapsed', c); $('panelToggle').textContent = c ? '☰' : '✕'; };
  $('panelToggle').addEventListener('click', () => setCollapsed(!$('panel').classList.contains('collapsed')));
  setCollapsed(window.matchMedia('(max-width: 720px)').matches);

  // 時計をクリックすると、日時の入力が出る
  $('clock').addEventListener('click', () => {
    const row = $('gotoRow');
    row.classList.toggle('hidden');
    if (!row.classList.contains('hidden')) {
      $('gotoInput').value = new Date(simToUnixMs(sys.t) + JST_OFFSET_MS).toISOString().slice(0, 16);
      $('gotoInput').focus();
    }
  });
  const goto = () => {
    const v = $('gotoInput').value;
    if (!v) return;
    const ms = Date.parse(v + ':00Z') - JST_OFFSET_MS;   // 入力は日本時間
    if (!Number.isFinite(ms)) return;
    $('gotoRow').classList.add('hidden');
    app.jumpTo(unixMsToSim(ms), { onArrive: () => app.setRunning(false) });
  };
  $('gotoBtn').addEventListener('click', goto);
  $('gotoInput').addEventListener('keydown', e => { if (e.key === 'Enter') goto(); });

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
    b.textContent = label; b.dataset.v = Math.log10(yps); b.title = `1 秒で ${label} 進む`;
    b.addEventListener('click', () => { app.setSpeedLog(parseFloat(b.dataset.v)); if (!S.running) app.setRunning(true, 1); });
    $('speedPresets').appendChild(b);
  }
  hooks.onPlayState = updatePlayState;

  // 天体のチップ
  const chips = BODIES.map((b, i) => {
    const el = document.createElement('span');
    el.className = 'chip';
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = dot.style.color = '#' + b.color.toString(16).padStart(6, '0');
    el.append(dot, b.name);
    el.addEventListener('click', () => app.toggleFocus('body', i));
    $('bodyChips').appendChild(el);
    return el;
  });
  const cometBtns = COMETS.map((c, q) => {
    const b = document.createElement('button');
    const sub = document.createElement('span');
    sub.className = 'sub2'; sub.textContent = c.note;
    b.append(`☄ ${c.name}`, sub);
    b.addEventListener('click', () => app.goComet(q));
    $('cometList').appendChild(b);
    return b;
  });
  hooks.onFocus = () => {
    chips.forEach((el, i) => el.classList.toggle('active', S.focus?.type === 'body' && S.focus.i === i));
    cometBtns.forEach((el, q) => el.classList.toggle('active', S.focus?.type === 'comet' && S.focus.i === q));
    updateInfo();
  };
  $('infoClose').addEventListener('click', app.clearFocus);

  // 見に行く
  $('evSolar').addEventListener('click', () => app.goSolarEclipse(1));
  $('evSolarPrev').addEventListener('click', () => app.goSolarEclipse(-1));
  $('evLunar').addEventListener('click', () => app.goLunarEclipse(1));
  $('evLunarPrev').addEventListener('click', () => app.goLunarEclipse(-1));
  $('evAlign').addEventListener('click', () => app.goAlignment(1));
  $('evAlignPrev').addEventListener('click', () => app.goAlignment(-1));
  hooks.onSearch = p => {
    const busy = p != null;
    $('evProgress').classList.toggle('hidden', !busy);
    if (busy) $('evProgress').firstElementChild.style.width = `${Math.round(p * 100)}%`;
    for (const id of ['evSolar', 'evSolarPrev', 'evLunar', 'evLunarPrev', 'evAlign', 'evAlignPrev']) $(id).disabled = busy;
  };

  // 地表モード
  for (const [k, c] of CITIES.entries()) {
    const o = document.createElement('option');
    o.value = String(k); o.textContent = c[0];
    $('obsCity').appendChild(o);
  }
  const other = document.createElement('option');
  other.value = ''; other.textContent = '（つまみで指定）';
  $('obsCity').appendChild(other);
  $('obsCity').addEventListener('change', e => { const c = CITIES[parseInt(e.target.value, 10)]; if (c) app.setObserver(c[1], c[2]); });
  $('obsLat').addEventListener('input', e => app.setObserver(parseFloat(e.target.value), S.lon));
  $('obsLon').addEventListener('input', e => app.setObserver(S.lat, parseFloat(e.target.value)));
  $('optSurface').addEventListener('change', e => app.setSurface(e.target.checked));
  const look = fn => () => { if (!S.surface) app.setSurface(true); fn(); };
  $('lookSun').addEventListener('click', look(() => { if (!app.lookAtBody(SUN)) toast('☀ 太陽は地平線の下です'); }));
  $('lookMoon').addEventListener('click', look(() => { if (!app.lookAtBody(MOON)) toast('🌙 月は地平線の下です'); }));
  $('lookNorth').addEventListener('click', look(() => app.lookAtAzAlt(0, 30, 70)));
  $('lookSouth').addEventListener('click', look(() => app.lookAtAzAlt(180, 30, 70)));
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

  // 詳細（星の明るさ・光のにじみ）
  const fine = () => {
    stars.setBrightness(parseFloat($('starBright').value)); engine.bloom = parseFloat($('bloom').value);
    $('starBrightVal').textContent = `× ${stars.brightness.toFixed(2)}`; $('bloomVal').textContent = engine.bloom.toFixed(2);
  };
  $('starBright').value = stars.brightness;
  $('starBright').addEventListener('input', fine); $('bloom').addEventListener('input', fine);
  fine();

  // 共有・画像の保存・操作の一覧
  $('shareBtn').addEventListener('click', () => {
    const url = buildShareUrl();
    try { history.replaceState(null, '', url); } catch { /* 書き換えられない環境 */ }
    copyText(url).then(() => toast('🔗 共有リンクをコピーしました'))
      .catch(() => toast('⚠ コピーできませんでした。アドレスバーの URL を使ってください', 5000));
  });
  const saveShot = async () => {
    const blob = await engine.toBlob();
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `solar-system-${new Date(simToUnixMs(sys.t)).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('📷 画像を保存しました');
  };
  $('shotBtn').addEventListener('click', saveShot);
  for (const h of HELP) {
    if (h.length === 1) { const d = document.createElement('div'); d.className = 'grp'; d.textContent = h[0]; $('helpBody').appendChild(d); continue; }
    const k = document.createElement('div'), v = document.createElement('div'), kbd = document.createElement('kbd');
    kbd.textContent = h[0]; k.appendChild(kbd); v.textContent = h[1];
    $('helpBody').append(k, v);
  }
  const toggleHelp = on => $('help').classList.toggle('hidden', on === undefined ? !$('help').classList.contains('hidden') : !on);
  $('helpBtn').addEventListener('click', () => toggleHelp(true));
  $('helpClose').addEventListener('click', () => toggleHelp(false));
  $('help').addEventListener('click', e => { if (e.target === $('help')) toggleHelp(false); });

  // キー操作。文字を打つ欄にいる時は奪わない
  window.addEventListener('keydown', e => {
    const t = e.target;
    if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox'))) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (e.code === 'Space') { e.preventDefault(); app.togglePlay(); }
    else if (k === 'Escape') {
      if (!$('help').classList.contains('hidden')) toggleHelp(false);
      else if (S.mission) S.mission.close();
      else if (S.surface) app.setSurface(false);
      else app.clearFocus();
    }
    else if (k === ',' || k === '<') app.setSpeedLog(S.speedLog - 0.25);
    else if (k === '.' || k === '>') app.setSpeedLog(S.speedLog + 0.25);
    else if (k === 'n' || k === 'N') app.goNow();
    else if (k === 't' || k === 'T') app.setSetting('trails', !settings.trails);
    else if (k === 'l' || k === 'L') app.setSetting('labels', !settings.labels);
    else if ((k === 'r' || k === 'R') && !S.surface) app.setSetting('real', !settings.real);
    else if (k === 'g' || k === 'G') app.setSurface(!S.surface);
    else if (k === 'm' || k === 'M') $('panelToggle').click();
    else if (k === 'p' || k === 'P') saveShot();
    else if (k === '?' || k === '/') toggleHelp();
    else if (k >= '0' && k <= '9' && !S.surface && !S.mission) app.toggleFocus('body', parseInt(k, 10));
  });
  // クリックしたボタンにフォーカスを残さない（直後の Space がボタンの再実行にならないように）
  document.addEventListener('click', e => {
    const t = e.target.closest?.('button, input[type=checkbox], .chip');
    if (t && t.tagName !== 'SELECT') t.blur?.();
  });

  $('hint').textContent = window.matchMedia('(pointer: coarse)').matches
    ? '天体をタップで注目 / ドラッグで回す / 2 本指で寄る'
    : '天体をクリックで注目 / ドラッグで回す / ホイールで寄る / ? で操作の一覧';

  // 毎フレームの更新（時計）と、1 秒に数回の更新（情報カードなど）
  let acc = 0;
  app.tickers.push(dt => {
    updateClock();
    acc += dt;
    if (acc > 0.25) {
      acc = 0;
      updateInfo(); updateSurfaceInfo();
      const years = sys.t / YEAR;
      $('clockSub').textContent = `2000 年から ${years >= 0 ? '+' : ''}${years.toFixed(2)} 年` + (S.lagging && !S.jump ? '（計算が追いつく範囲で進行中）' : '');
      if (S.jump) updatePlayState();
    }
  });

  updatePlayState(); updateSurfaceUi(); hooks.onFocus();
  return afterStart;
}

export { DAY };
