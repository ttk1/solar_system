// 画面の部品の小さな道具と、数値・日時の書式。

import { AU, DAY, YEAR, C_LIGHT, simToUnixMs, JST_OFFSET_MS } from '../sim/constants.js';

/** id で要素を引く（index.html に無い id を書くと、scripts/test.sh の検査で落ちる） */
export function $(id) {
  return document.getElementById(id);
}

let toastTimer = 0;
/** 画面の下に、数秒で消える知らせを出す */
export function toast(msg, ms = 3500) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

const pad2 = n => String(n).padStart(2, '0');

/** シミュレーション秒 → 日本時間の日付と時刻の文字列 */
export function fmtDateJST(t, withSeconds = false) {
  const d = new Date(simToUnixMs(t) + JST_OFFSET_MS);
  const y = d.getUTCFullYear();
  return {
    date: `${y}年${pad2(d.getUTCMonth() + 1)}月${pad2(d.getUTCDate())}日`,
    time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}${withSeconds ? ':' + pad2(d.getUTCSeconds()) : ''} JST`,
    short: `${y}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`,
  };
}

/** 年数 → 読みやすい時間の長さ（1 秒あたりに進む時間の表示に使う） */
export function fmtDuration(years) {
  // 対数のつまみから戻した値は、ちょうどの値からわずかにずれる（1 時間が 59.999… 分になる）ので、境目に少し幅を持たせる
  const E = 1 - 1e-6;
  const sec = years * YEAR;
  // きりのよい値は小数を出さない（「1 年」「1 時間」）
  const num = (v, digits) => (Math.abs(v - Math.round(v)) < 5e-4 ? String(Math.round(v)) : v.toFixed(digits));
  if (years >= 100 * E) return `${Math.round(years).toLocaleString()} 年`;
  if (years >= E) return `${num(years, years >= 10 ? 1 : 2)} 年`;
  if (years * 12 >= E) return `${num(years * 12, 1)} か月`;
  if (sec / DAY >= E) return `${num(sec / DAY, sec / DAY >= 10 ? 1 : 2)} 日`;
  if (sec / 3600 >= E) return `${num(sec / 3600, 2)} 時間`;
  if (sec / 60 >= E) return `${num(sec / 60, 2)} 分`;
  return `${num(sec, 2)} 秒`;
}

const sig3 = v => (v >= 100 ? Math.round(v).toLocaleString() : v >= 10 ? v.toFixed(1) : v.toFixed(2));
/** 倍速を、万・億の単位で短く */
export function fmtRatio(r) {
  if (r < 10000) return r < 10 ? r.toFixed(r < 1.5 ? 2 : 1) : Math.round(r).toLocaleString();
  if (r < 1e8) return sig3(r / 1e4) + '万';
  if (r < 1e12) return sig3(r / 1e8) + '億';
  return sig3(r / 1e12) + '兆';
}

/** 距離 [m] → 読みやすい文字列（遠ければ AU、近ければ万 km・km） */
export function fmtDist(m) {
  const km = m / 1000;
  if (km >= 0.05 * AU / 1000) return `${(m / AU).toFixed(m / AU >= 10 ? 2 : 3)} AU`;
  if (km >= 1e6) return `${(km / 1e4).toFixed(0)} 万 km`;
  if (km >= 1e4) return `${(km / 1e4).toFixed(1)} 万 km`;
  if (km >= 100) return `${Math.round(km).toLocaleString()} km`;
  return `${km.toFixed(1)} km`;
}
/** 光が届くのにかかる時間 */
export function fmtLightTime(m) {
  const s = m / C_LIGHT;
  if (s >= 3600) return `${(s / 3600).toFixed(2)} 時間`;
  if (s >= 60) return `${(s / 60).toFixed(1)} 分`;
  return `${s.toFixed(2)} 秒`;
}
export function fmtSpeed(mps) {
  return `${(mps / 1000).toFixed(mps >= 1e4 ? 1 : 2)} km/s`;
}
/** 期間 [s] → 「x.xx 年」「x.x 日」「x.x 時間」 */
export function fmtPeriod(s) {
  if (!Number.isFinite(s)) return '—';
  if (s >= YEAR) return `${(s / YEAR).toFixed(2)} 年`;
  if (s >= 2 * DAY) return `${(s / DAY).toFixed(1)} 日`;
  return `${(s / 3600).toFixed(1)} 時間`;
}
/** 角度 [度] → 方位の呼び名（16 方位） */
export function fmtAzimuth(deg) {
  const names = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
  return names[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}
