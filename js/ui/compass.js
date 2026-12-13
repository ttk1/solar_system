// 地表モードの方位の帯: 画面の上に、いま向いている方位を出す。まん中の印が視線の方位で、見回すと目盛りが流れる。
//
// 地平線の上の「北・東・南・西」の文字（js/app.js のラベル）は、望遠にしたり見上げたりすると画面の外へ出て、
// どちらを向いているかが分からなくなる。帯は、画角に関係なく、いつも左右 60° ぶんの方位を見せる。
// 下の小さな表示は、視線の方位（16 方位と度）と仰角（地平線から何度上を向いているか）。

import * as app from '../app.js';
import { S } from '../app.js';
import { DEG } from '../sim/constants.js';
import { $, fmtAzimuth } from './dom.js';

const PX_PER_DEG = 3;                      // 帯の上での 1° の幅 [px]（帯の幅 360 px で、左右 60° ずつ）
const NAMES = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];

export function initCompass() {
  const strip = $('compassStrip');
  // 目盛りと文字を、−180°〜540° ぶん並べておく（どの方位を向いても、左右に続きがあるように）
  for (let d = -180; d <= 540; d += 15) {
    const x = (d + 180) * PX_PER_DEG, k = ((d % 360) + 360) % 360;
    const tick = document.createElement('i');
    tick.style.left = `${x}px`;
    if (k % 45 === 0) tick.className = k % 90 === 0 ? 'major' : 'mid';
    strip.appendChild(tick);
    if (k % 45 === 0) {
      const label = document.createElement('span');
      label.textContent = NAMES[k / 45];
      label.style.left = `${x}px`;
      if (k % 90 === 0) label.className = 'major';
      strip.appendChild(label);
    }
  }
  let shown = false, lastText = '', lastX = NaN, lastLeft = NaN;
  app.tickers.push(() => {
    const on = S.surface && !S.galaxy;
    if (on !== shown) { shown = on; $('compass').classList.toggle('hidden', !on); }
    if (!on) return;
    const yaw = ((S.yaw / DEG) % 360 + 360) % 360, pitch = S.pitch / DEG;
    // 帯のまん中に、視線の方位が来るようにずらす
    const x = Math.round(($('compassBar').clientWidth / 2 - (yaw + 180) * PX_PER_DEG) * 10) / 10;
    if (x !== lastX) { lastX = x; strip.style.transform = `translateX(${x}px)`; }
    // 「仰角」= 視線が地平線から何度上を向いているか（天体の「高度」と同じ角度だが、地面からの高さと紛らわしいので、こう書く）
    const text = `${fmtAzimuth(yaw)} ${Math.round(yaw) % 360}°　仰角 ${Math.round(pitch)}°`;
    if (text !== lastText) { lastText = text; $('compassRead').textContent = text; }
    // パネルやカードに隠れていない領域のまん中に置く（絵の中心と同じ寄せ方）
    const left = Math.round(app.viewShiftX());
    if (left !== lastLeft) { lastLeft = left; $('compass').style.left = `calc(50% + ${left}px)`; }
  });
}
