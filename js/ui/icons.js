// 画面で使う線画のアイコン（インラインの SVG）。線の太さ・端の丸みをそろえ、色は文字色（currentColor）に従う。
// index.html に直接書いてあるものと同じ絵。ここには、スクリプトから差し替えるものだけを置く。

const line = body => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const solid = body => `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${body}</svg>`;

export const ICON = {
  play: solid('<path d="M8 5.5v13l11-6.5z"/>'),
  pause: solid('<path d="M8.5 5.5v13M15.5 5.5v13" stroke-width="3"/>'),
  panelOpen: line('<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M9.5 5v14"/>'),
  panelClosed: line('<path d="M4 7h16M4 12h16M4 17h16"/>'),
};
