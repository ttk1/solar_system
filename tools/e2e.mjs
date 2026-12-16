// 画面の確認。本物の Chromium でページを開き、起動・表示・操作を確かめて、スクリーンショットを撮る。
// scripts/e2e.sh から、Playwright 公式イメージの中で呼ぶ（ネットワークなし）。npm のパッケージは使わず、
// Node 標準の fetch と WebSocket で Chromium を直接操作する（CDP）。
//
// 使い方（bash scripts/e2e.sh …）:
//   （引数なし）            決まった場面（下の SCENES）を全部開いて確かめ、shots/<名前>.png を撮る
//   --only a,b              名前を選んで回す
//   --quick                 機能ごとの代表だけを回す（作業の途中の確かめ用。一覧は下の QUICK）
//   --list                  場面の一覧を出して終わる
//   --shot 名前=クエリ      その場の場面を 1 つ足して撮る。クエリは index.html の後ろに付ける文字列（例: 'x=?t=2030-06-01T08:07Z&focus=3'）。
//                           何回でも書ける。これを書くと SCENES は回さない（--only と併用すれば両方）
//   --page パス             index.html の代わりに開くページ（例: tools/dev/models.html。--shot と一緒に使う）
//   --eval 式               --shot の場面で、撮る前にページの中で実行する式（window.__app を使える）
//   --wait ミリ秒           --shot の場面で、撮る前に待つ時間（既定 1500）
//   --size 幅x高さ          画面の大きさ（既定 1280x800）
//   --state                 撮った時の window.__app.state() を出す（場面の日時・向きを詰める時、check の値を決める時に）
//   --jobs N                N 個の場面を並べて回す（1〜8、既定 5）。止めた場面は、カメラと絵の中心が止まってから撮る（1 つずつ回した時と同じ絵になるように）
//   --still                 撮った後も 20 コマ描かせて撮り直し、絵が変わらないかを最後に出す（撮る時の決め方を確かめる時に）
//   --max-wait ミリ秒       場面の決まった待ち（wait）を、この長さまでに縮める（待ちを見直す時に。絵は shotdiff.mjs で前と比べる）
//   --watch                 1 つの場面（--only か --shot で 1 つ選ぶ）を撮った後、ブラウザを開いたまま、リポジトリのファイルが変わるたびに
//                           開き直して撮り直す（1 つの場面を詰める時に。速くはならない: 時間のほとんどはコマの描画。撮り直しの手間を省く）。
//                           止め方: shots/.watch-stop を置く（コンテナの外から。docker の側を止めても、中は止まらない）か、
//                           20 分ファイルが変わらない・1 回の撮影が 5 分で終わらない時に終わる。--still とは一緒に使えない
//
// 確かめること（どの場面でも）: ページが「準備完了」（<html data-ready="1">）になる、コンソールにエラー・警告が無い、
// CSP 違反が無い、このサーバー以外への通信が無い。場面ごとの check は、ページの中の window.__app を読んで判定する。
//
// コンテナには GPU が無いので、WebGL はソフトウェア描画（SwiftShader）で動く。描画の経路は本物と同じだが遅く
// （1 秒に数コマ）、fps はここでは測れない。見た目は、撮った絵を人（か Claude の Read ツール）が見て確かめる。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { createStaticServer } from './serve.mjs';

const PORT = 4173;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SHOTS = '/shots';
const WORK = '/tmp/e2e';

// ---- 決まった場面 ----
// query: index.html の後ろに付ける。jump=1 は「早送りの演出なしで、その日時へすぐ移る」（確認用）。
// before: 撮る前にページの中で実行する関数（文字列にして送る）。check: 状態を読んで、だめなら理由を返す関数。
// 「外から」を引ききって、そのまま軌道全体へ移る（kind: 'mission' か 'iss'）。人と同じく、ホイールを 1 段ずつ送る。
// 移ったら、移る間の毎コマのカメラの地心距離を記録し、あと 2 段引く（移る間のホイールは、着く距離に効く）。
// 記録（window.__app.probe）: steps = 移るまでの段数、step = コマの間の距離の比の最大、min = 地心距離の最小 /地球の半径
const zoomOutBefore = kind => `async () => {
  const A = window.__app, ctl = A.${kind}, cam = A.app.engine.camera;
  const frame = () => new Promise(r => requestAnimationFrame(r));
  const t0 = Date.now();
  while (!ctl.active) {
    if (Date.now() - t0 > 60000) throw new Error('${kind} の表示が 60 秒で始まらない');
    await new Promise(r => setTimeout(r, 100));
  }
  const geo = () => cam.position.distanceTo(A.app.bodies.position(3));
  const cv = A.app.engine.renderer.domElement;
  const wheel = () => cv.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
  const R = A.app.bodies.radius[3];
  let steps = 0, prev = geo(), q = cam.quaternion.clone();
  for (; steps < 400 && ctl.camera !== 'orbit'; steps++) {
    if (steps % 10 === 0) await frame();
    prev = geo(); q.copy(cam.quaternion);                 // 切り替える段の直前のカメラ
    wheel();
  }
  // 移り終わる（自由な視点の操作が戻る）まで、毎コマ測る。移る間に 2 段引く
  const startKm = prev / R * 6378.137;                  // 切り替える直前の、地球の中心からの距離 [km]
  let step = 1, turn = 0, min = prev / R, frames = 0;
  const t0b = Date.now();
  while (!A.app.engine.controls.enabled && Date.now() - t0b < 20000) {
    await frame();
    frames++;
    if (frames === 2 || frames === 4) wheel();
    const g = geo();
    step = Math.max(step, g / prev, prev / g); min = Math.min(min, g / R); prev = g;
    turn = Math.max(turn, cam.quaternion.angleTo(q) * 180 / Math.PI); q.copy(cam.quaternion);
  }
  if (!A.app.engine.controls.enabled) throw new Error('軌道全体へ移り終わらない（20 秒で自由な視点の操作が戻らない）');
  const moonKm = A.app.bodies.position(4).distanceTo(A.app.bodies.position(3)) / R * 6378.137;      // 半径は赤道半径（js/render/planets.js）
  A.probe = { steps, frames, step: Math.round(step * 100) / 100, turn: Math.round(turn), min: Math.round(min * 100) / 100, moonKm: Math.round(moonKm), startKm: Math.round(startKm) };
}`;
// 引ききる前に移っていない（段数）、一度に飛んでいない（コマの間の地心距離の比。演出なしで移ると、地球の近くの
// アルテミス II で 約 56 倍）、視線が一度に回らない（コマの間のカメラの向きの差。下から見ていた ISS で、動く注視点を
// 見続けると 約 180°）、地球の中を通らない、着いた後は自由な視点の上・地球に注目・着く距離（移る間の 2 段 = e^0.24 倍込みで ±3 %）。
// expectKm: 記録から、ホイールを足す前の着く距離 [km]
const zoomOutCheck = (camera, minSteps, expectKm) => s => {
  const p = s.probe, want = p ? expectKm(p) * Math.exp(0.24) : NaN;
  return camera(s) === 'orbit' && s.focus?.i === 3 && s.cameraUpY === 1 && p?.steps >= minSteps && p.step < 2.5 && p.turn < 45 && p.min > 1.01
    && Math.abs(s.cameraEarthKm / want - 1) < 0.03 && !s.running
    ? null : `軌道全体への移り方: 視点 ${camera(s)}・注目 ${JSON.stringify(s.focus)}・上 ${s.cameraUpY}・記録 ${JSON.stringify(p)}・地球から ${s.cameraEarthKm} km（期待 ${Math.round(want)} km）`;
};
// タッチ端末の 2 本指の操作（ピンチ）を、作りもののポインターで送る。phases: 続けて行う操作の列で、それぞれ
// { dir: 1 = 広げる・-1 = つまむ, done: 終える条件（A => 真偽 の式の文字列）, n: 上限のコマ数, drift: 毎コマ指の中心を右へずらす画素,
// keep: 真なら n コマ続けるだけで、done を合否に数えない }。
// 毎コマ、指の間隔を 1.1 倍（つまむ時は 1/1.1 倍）にし、広がりきったら指を離して置き直す（操作の切り替わりでは離さない）。
// 最後に指を離し、30 コマ待つ。記録（window.__app.probe）: frames = 送ったコマ数、ok = 全部の done が真になったか、
// entry = 降下帯へ入る直前の { d: カメラの地心距離 /地球の半径, fov: 地表モードの画角 }、
// after = 指を離して 30 コマ後の { d, tgt: 注視点の地心からのずれ /地球の半径, enabled: 宇宙の視点の操作が戻ったか }
const pinchBefore = phases => `async () => {
  const A = window.__app, cv = A.app.engine.renderer.domElement, cam = A.app.engine.camera;
  cv.setPointerCapture = () => {}; cv.releasePointerCapture = () => {};   // 作りもののポインターは、捕まえられない
  const frame = () => new Promise(r => requestAnimationFrame(r));
  let cx = innerWidth / 2;
  const cy = innerHeight / 2, lo = 40, hi = 300;
  const send = (type, id, x) => cv.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: x, clientY: cy, bubbles: true }));
  // 地球の半径は、その時の値を読む（降下帯へ入ると、誇張表示から実スケールへ切り替わる）
  const R = () => A.app.bodies.radius[3], earth = () => A.app.bodies.position(3);
  const look = () => ({ d: Math.round(cam.position.distanceTo(earth()) / R() * 1000) / 1000, fov: Math.round(A.state().look.fov * 10) / 10,
    dt: Math.round(cam.position.distanceTo(A.app.engine.controls.target) / R() * 1000) / 1000 });
  const phases = [${phases.map(p => `{ dir: ${p.dir}, done: ${p.done}, n: ${p.n ?? 600}, drift: ${p.drift ?? 0}, keep: ${!!p.keep} }`).join(', ')}];
  let gap = phases[0].dir > 0 ? lo : hi, frames = 0, ok = true, entry = null;
  const down = () => { send('pointerdown', 11, cx - gap / 2); send('pointerdown', 12, cx + gap / 2); };
  const up = () => { send('pointerup', 11, cx - gap / 2); send('pointerup', 12, cx + gap / 2); };
  for (let i = 0; i < 5; i++) await frame();
  down();
  for (const ph of phases) {
    // 切り替わりの直後に、指を置き直さずに動かせるように（その操作の上限か 20 コマまで）、足りない時だけ、ここで置き直す
    const room = 1.1 ** Math.min(ph.n, 20);
    if (frames > 0 && (ph.dir > 0 ? gap * room > hi : gap / room < lo)) { up(); gap = ph.dir > 0 ? lo : hi; down(); }
    let k = 0;
    for (; k < ph.n && !ph.done(A); k++, frames++) {
      gap = ph.dir > 0 ? gap * 1.1 : gap / 1.1;
      if (gap > hi || gap < lo) { up(); gap = ph.dir > 0 ? lo : hi; down(); continue; }
      cx += ph.drift;
      // 指 1 本ずつ動かし、そのたびに「入る直前」を記録する（1 本目の動きで、OrbitControls が先に寄ることがある）
      for (const [id, x] of [[11, cx - gap / 2], [12, cx + gap / 2]]) {
        const pre = look(), was = A.app.inApproach();
        send('pointermove', id, x);
        if (!was && A.app.inApproach() && !entry) entry = pre;
      }
      await frame();
    }
    ok = ok && (ph.keep || ph.done(A));         // keep: 決まったコマ数だけ続ける操作（終える条件を見ない）
  }
  const held = !A.app.engine.controls.enabled;          // 離す直前: 宇宙の視点の操作を止めているか
  up();
  for (let i = 0; i < 30; i++) await frame();
  const after ={ ...look(), tgt: Math.round(A.app.engine.controls.target.distanceTo(earth()) / R() * 1000) / 1000, enabled: A.app.engine.controls.enabled };
  A.probe = { frames, ok, entry, held, after };
}`;
// 「軌道全体」から、機体を指して寄る → 今の絵のまま「外から」へ（js/mission/glideIn.js）。先に機体から離れた所で寄って、
// それでは移らない（地球を中心にしたズームのまま）ことを確かめる。機体の画面の位置は、機体の名前の札（下の縁から 10 px 下）から
const zoomInBefore = (kind, name) => `async () => {
  // 機体の名前の札（同じ組の札は、空の ISS の印にもある。名前で選んで、出ているものを使う）
  const label = () => [...document.querySelectorAll('.label.craft')].find(e => e.textContent === '${name}' && e.style.display === 'block');
  const A = window.__app, ctl = A.${kind}, cam = A.app.engine.camera;
  const frame = () => new Promise(r => requestAnimationFrame(r));
  const t0 = Date.now();
  while (!(ctl.active && ctl.camera === 'orbit' && A.app.engine.controls.enabled && label()?.style.display === 'block')) {
    if (Date.now() - t0 > 60000) throw new Error('${kind} の軌道全体の表示が 60 秒で整わない');
    await new Promise(r => setTimeout(r, 100));
  }
  for (let i = 0; i < 3; i++) await frame();
  const cv = A.app.engine.renderer.domElement;
  const wheel = (x, y) => cv.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  const craftAt = () => { const r = label().getBoundingClientRect(); return [r.left + r.width / 2, r.bottom + 10]; };
  let [cx, cy] = craftAt();
  const cr = cv.getBoundingClientRect();
  // 機体から離れた所（画面の左上の角と機体の間の、角に近い所）。距離は先に測る（OrbitControls は、ホイールの処理の中でカメラを動かす）
  const geo = () => cam.position.distanceTo(A.app.bodies.position(3));
  const g0 = geo();
  wheel(cr.left + (cx - cr.left) * 0.2 + 5, cr.top + (cy - cr.top) * 0.2 + 5);
  // 地球を中心に寄ったぶん、機体の画面の位置が動く（なめらかに寄るので、収まるまで待つ）。その後の位置を指す
  for (let i = 0; i < 30; i++) await frame();
  // 離れた所の 1 段: 視点は「軌道全体」のまま、地球を中心に実際に寄った（地心距離が縮んだ）
  const stayed = ctl.camera === 'orbit', farZoom = Math.round(geo() / g0 * 1000) / 1000;
  [cx, cy] = craftAt();
  // 機体からの距離（注視点は機体の原点から数十 m。ここで測る距離は数千 km 以上なので、差は無視できる）
  const near = () => cam.position.distanceTo(ctl.craftPosition);
  const d0 = near();
  let prev = d0, q = cam.quaternion.clone(), p = cam.position.clone(), step = 1, turn = 0, jump = 0, frames = 0;
  wheel(cx, cy);
  const t0b = Date.now();
  // 寄り終わる（「外から」の距離に着いて、カメラが止まる）まで、毎コマ測る
  let still = 0;
  while (still < 3 && Date.now() - t0b < 20000) {
    await frame();
    frames++;
    const d = near(), ratio = d / prev;
    step = Math.max(step, ratio, 1 / ratio); prev = d;
    // コマの間にカメラが動いた長さを、機体からの距離で割ったもの（同じ距離のまま、別の所へ跳んでも分かる）
    jump = Math.max(jump, cam.position.distanceTo(p) / d); p.copy(cam.position);
    const a = cam.quaternion.angleTo(q) * 180 / Math.PI;
    turn = Math.max(turn, a); q.copy(cam.quaternion);
    still = a < 1e-4 && Math.abs(ratio - 1) < 1e-9 && frames > 5 ? still + 1 : 0;
  }
  const r = n => Math.round(n * 1000) / 1000;
  A.probe = { stayed, farZoom, frames, stopped: still >= 3, ratio: r(near() / d0), step: r(step), jump: r(jump), turn: Math.round(turn) };
}`;
// 移った（「外から」）、離れた所では移らずに地球へ寄った、止まった、機体からの距離が 1 / 1.3 になった、
// 一度に飛んでいない（コマの間の、機体からの距離の比・動いた長さ・向きの差）
const zoomInCheck = camera => s => {
  const p = s.probe;
  return camera(s) === 'chase' && p?.stayed && p.farZoom < 0.99 && p.stopped && p.frames >= 8 && Math.abs(p.ratio * 1.3 - 1) < 0.03
    && p.step < 1.5 && p.jump < 0.5 && p.turn < 20
    ? null : `外からへの寄り方: 視点 ${camera(s)}・記録 ${JSON.stringify(p)}`;
};
const SCENES = [
  { name: 'boot', what: '起動した直後（既定の全体ビュー）', query: '', wait: 2500,
    check: s => (s.bodies !== 10 ? `天体の数 ${s.bodies}` : s.compass !== null ? '地表モードでないのに、方位の帯が出ている' : null) },
  { name: 'earth', what: '地球に注目（実スケール。昼夜の境・大気・雲）', query: '?t=2026-06-21T03:00Z&jump=1&real=1&focus=3', wait: 3000 },
  { name: 'saturn', what: '土星に注目（環が開いた 2032 年。環と本体の相互の影）', query: '?t=2032-05-01T00:00Z&jump=1&real=1&focus=7', wait: 3000 },
  { name: 'jupiter', what: '木星に注目', query: '?t=2026-12-13T00:00Z&jump=1&real=1&focus=6', wait: 3000,
    check: s => (s.milkyway ? null : '天の川が出ていない') },
  { name: 'no-milkyway', what: '「天の川」のスイッチを切る（毎コマの明るさの更新に、出し直されない）', query: '?t=2026-12-13T00:00Z&jump=1&mw=0', wait: 2500,
    check: s => (s.milkyway ? '切ったのに天の川が出ている' : null) },
  { name: 'surface-day', what: '地表モード: 東京の昼（上に、方位の帯）', query: '?t=2026-06-21T03:00Z&jump=1&surface=1&yaw=180&pitch=40', wait: 3000,
    check: s => (/^南 180°/.test(s.compass ?? '') && /仰角 40°/.test(s.compass) ? null : `方位の帯 ${JSON.stringify(s.compass)}`) },
  // 共有リンクの値は信頼できない入力: 操作で動かせる範囲（仰角 −28.6〜90°、画角 1.5〜110°）に切られたままになること
  { name: 'surface-clamp', what: '地表モード: 範囲の外の仰角・画角のリンク（切られて、真上を画角 110° で見る）', query: '?t=2026-06-21T03:00Z&jump=1&surface=1&yaw=180&pitch=200&fov=500', wait: 3000,
    check: s => (s.surface && s.look.pitch === 90 && s.look.fov === 110 && s.look.cameraFov === 110 ? null : `地表 ${s.surface}、向き ${JSON.stringify(s.look)}`) },
  { name: 'surface-day-noair', what: '地表モード: 東京の昼、大気を切る（昼の星と星座線。太陽のそばの星座が見える）', query: '?t=2026-06-21T03:00Z&jump=1&surface=1&air=0&const=1&look=sun&fov=60', wait: 3000 },
  // 降下帯（俯瞰と地表の間。ふだんはホイールで昇り降りする）。ここでは、自動の昇り降りで端から端まで通す
  { name: 'surface-rise', what: '地表モードから出る → 降下帯を上がって、いた地点（東京）を中心に地球を見下ろす', query: '?t=2026-06-21T03:00Z&jump=1&surface=1&yaw=180&pitch=20', wait: 40000,
    before: () => window.__app.app.setSurface(false, { rise: true }),
    check: s => (!s.surface && !s.approach && s.focus?.type === 'body' && s.focus.i === 3 && s.view.kind === 'space' && s.look.cameraFov < 60
      ? null : `地表 ${s.surface}・降下帯 ${JSON.stringify(s.approach)}・注目 ${JSON.stringify(s.focus)}・視点 ${JSON.stringify(s.view)}・画角 ${s.look.cameraFov}`) },
  { name: 'surface-descend', what: '地球から降下帯を降りる → 真下の地点の地表モードに入る（視線は水平の少し上）', query: '?t=2026-06-21T03:00Z&jump=1&focus=3', wait: 40000,
    before: () => window.__app.app.descendToSurface(),
    check: s => (s.surface && !s.approach && s.look.fov === 70 && s.look.pitch > 8
      ? null : `地表 ${s.surface}・降下帯 ${JSON.stringify(s.approach)}・視線 ${JSON.stringify(s.look)}`) },
  { name: 'approach-mid', what: '降下帯の途中（高さ 約 2.5 km）で止まる。視線は斜め下、足元の地面と空が見えている', query: '?t=2026-06-21T03:00Z&jump=1&focus=3', wait: 30000,
    before: () => window.__app.app.descendToSurface(0.6),
    check: s => (!s.surface && s.approach && Math.abs(s.approach.z - 0.6) < 0.01 && s.approach.height > 1500 && s.approach.height < 4000
      ? null : `地表 ${s.surface}・降下帯 ${JSON.stringify(s.approach)}`) },
  // タッチ端末: 地球に注目した視点から 2 本指を広げ続ける → 寄りきった所で降下帯へ入り、さらに広げると降りる
  { name: 'approach-pinch', what: 'タッチ端末: 地球に注目した視点からピンチで寄り続けて、降下帯の途中まで降りる', query: '?t=2026-06-21T03:00Z&jump=1&focus=3', wait: 3000,
    // 入るのは、寄りきった所（降下帯の上の端、地球の半径の 2.2 倍）から
    before: pinchBefore([{ dir: 1, done: 'A => (A.app.approachState()?.zTarget ?? 0) >= 0.5' }]),
    check: s => (!s.surface && s.approach && s.approach.z >= 0.5 && s.approach.z < 0.7 && s.probe?.ok
      && s.probe.entry?.d > 2.1 && s.probe.entry.d < 2.25
      ? null : `地表 ${s.surface}・降下帯 ${JSON.stringify(s.approach)}・記録 ${JSON.stringify(s.probe)}`) },
  // 往復: 誇張表示の地球に、指の中心をずらしながら広げて降下帯へ入り（OrbitControls に平行移動の慣性が残る）、
  // 指を置いたままつまんで上の端を抜け、さらに 5 コマつまんでから離す。戻った後に、注視点が地球の中心にあり
  // （残った慣性が実スケールで効くと、地球が画面の外へ流れる）、離すまで宇宙の視点の操作が跳ばずに、離した後に戻る
  { name: 'approach-pinch-roundtrip', what: 'タッチ端末: ピンチで降下帯へ入って、指を置いたまま上の端を抜けて戻る（地球が中心のまま）', query: '?t=2026-06-21T03:00Z&jump=1&focus=3', wait: 3000,
    before: pinchBefore([
      { dir: 1, drift: 4, done: 'A => (A.app.approachState()?.zTarget ?? 0) >= 0.1' },
      { dir: -1, done: 'A => !A.app.inApproach()' },
      { dir: -1, n: 5, done: 'A => false', keep: true },
    ]),
    check: s => (!s.surface && !s.approach && s.probe?.ok && s.probe.held && s.probe.after.tgt < 0.01 && s.probe.after.enabled
      && s.probe.after.d > 2.1 && s.probe.after.d < 2.3 && s.focus?.i === 3 && s.view.kind === 'space'
      ? null : `地表 ${s.surface}・降下帯 ${JSON.stringify(s.approach)}・記録 ${JSON.stringify(s.probe)}・注目 ${JSON.stringify(s.focus)}`) },
  // 降下帯の高い所（真下を見て、画面を回して合わせている高さ）で、方位を 5° ずつ 1 周回す。正面と黄道の北がちょうど
  // 反対の向きをまたいでも、画面が一度に回らない（最短の回転で補間していた時は、またぐ所で 約 90° 跳ぶ）。
  // 記録: turn = コマの間のカメラの向きの差の最大 [度]
  { name: 'approach-yaw-sweep', what: '降下帯の高い所で方位を 1 周回す（画面が跳ばない）', query: '?t=2026-06-21T03:00:00Z&jump=1&lat=0&lon=0&apz=0.110&apyaw=0', wait: 3000,
    before: `async () => {
      const A = window.__app, cam = A.app.engine.camera, frame = () => new Promise(r => requestAnimationFrame(r));
      for (let i = 0; i < 3; i++) await frame();
      let turn = 0;
      const q = cam.quaternion.clone();
      for (let i = 0; i < 72; i++) {
        A.app.rotateView(5 * Math.PI / 180, 0);
        await frame();
        turn = Math.max(turn, cam.quaternion.angleTo(q) * 180 / Math.PI); q.copy(cam.quaternion);
      }
      A.probe = { turn: Math.round(turn * 10) / 10 };
    }`,
    check: s => (s.approach && s.probe?.turn < 10 ? null : `降下帯 ${JSON.stringify(s.approach)}・記録 ${JSON.stringify(s.probe)}`) },
  // 共有リンク: 方位を何周か回した後の降下帯（画面を回す角 apspin が ±180° の外）。開いた後も同じ周の角になり、
  // 作り直したリンクにも同じ値が載る（載せないと、真下を見て画面を回している高さで、開き直すと向きが違う）
  { name: 'share-approach-spin', what: '共有リンク: 降下帯の高い所、方位を 1 周半回した後の画面の回り（apspin）', query: '?t=2026-06-21T03:00:00Z&jump=1&lat=0.0000&lon=0.0000&apz=0.110&apyaw=180.0&apspin=540.0', wait: 3000,
    check: s => {
      const q = new URLSearchParams(s.share ?? '');
      const spin = s.approach?.spin, back = Number(q.get('apspin'));
      return s.approach && Math.abs(spin - 540) < 180 && Math.abs(back - spin) < 0.1 ? null : `降下帯 ${JSON.stringify(s.approach)}・作り直したリンク ${s.share}`;
    } },
  // 地表モードで、広角の端（110°）からさらにつまむ → 降下帯を上がる（ホイールで引ききった時と同じ）
  { name: 'surface-pinch-rise', what: 'タッチ端末: 地表モードの広角の端からつまんで、降下帯を少し上がる', query: '?t=2026-06-21T03:00Z&jump=1&surface=1&yaw=180&pitch=20&fov=100', wait: 3000,
    before: pinchBefore([{ dir: -1, done: 'A => (A.app.approachState()?.zTarget ?? 1) <= 0.85' }]),
    // 上がり始めるのは、広角の端（110°）から。南を向いたまま上がり、視線を起こしている途中の高さでも、地平線が傾かない
    // （前は 約 25° 傾いていた）
    check: s => (!s.surface && s.approach && s.approach.z <= 0.85 && s.approach.z > 0.6 && s.probe?.ok && Math.abs(s.approach.roll) < 0.5
      && s.probe.entry?.fov >= 109.9
      ? null : `地表 ${s.surface}・降下帯 ${JSON.stringify(s.approach)}・記録 ${JSON.stringify(s.probe)}`) },
  { name: 'surface-night', what: '地表モード: 東京の夜（星座線つき）', query: '?t=2026-12-13T13:00Z&jump=1&surface=1&const=1&yaw=180&pitch=40', wait: 3000,
    // ISS の軌道のデータ（数百 KB）は、地表モードに入っただけでは読まない（スイッチ「ISS」を使った時だけ）
    check: s => (s.issSky.loaded ? 'スイッチ「ISS」を入れていないのに、ISS の軌道のデータを読んだ' : null) },
  // 夜の地面と空（月明かり・街の灯り。state().ground は地面の地点の種類・街の灯り・地面に当たる月の光、moonPhase は月の位相角）
  { name: 'surface-moon-sea', what: '地表モード: 満月の夜、相模湾の海の上から南の月を見る（月明かりの空と、海の上の月の光の筋）', query: '?t=2026-06-29T15:00Z&jump=1&surface=1&lat=35.22&lon=139.45&yaw=180&pitch=5&fov=80', wait: 6000,
    check: s => (s.surface && s.ground?.kind === 'water' && s.moonPhase < 20 && s.ground.moon > 0.01
      ? null : `地表 ${s.surface}・位相角 ${s.moonPhase}・地面 ${JSON.stringify(s.ground)}`) },
  { name: 'surface-lunar-eclipse', what: '地表モード: 2028-12-31 の皆既月食の最大（月明かりが消え、満月の夜なのに暗い星と天の川が見える）', query: '?t=2028-12-31T16:52Z&jump=1&surface=1&lat=35.22&lon=139.45&look=moon&fov=60', wait: 6000,
    check: s => (s.surface && s.moonPhase < 2 && s.ground?.moon < 0.001
      ? null : `地表 ${s.surface}・位相角 ${s.moonPhase}・地面 ${JSON.stringify(s.ground)}`) },
  { name: 'surface-city-night', what: '地表モード: 新月の夜の東京、西の地平線（地面の街の灯りと、空の光のかすみ）', query: '?t=2026-12-09T12:00Z&jump=1&surface=1&yaw=270&pitch=3&fov=80', wait: 6000,
    check: s => (s.surface && s.ground?.kind === 'land' && s.moonPhase > 160 && s.ground.cityNear > 0.005 && s.ground.moon === 0
      ? null : `地表 ${s.surface}・位相角 ${s.moonPhase}・地面 ${JSON.stringify(s.ground)}`) },
  { name: 'surface-coast', what: '地表モード: 九十九里の海岸の少し内陸から東南東を見る（手前の陸と、その先の海の境目）', query: '?t=2026-06-21T03:00Z&jump=1&surface=1&lat=35.52&lon=140.44&yaw=120&pitch=-4&fov=80', wait: 6000,
    // 地点そのものは陸で、見ている方角の 6 km 先は海（海岸の確かさは、昼の画像の画素の大きさまで）
    check: s => (s.surface && s.ground?.map && s.ground.kind === 'land' && s.ground.seaAhead > 0.5 ? null : `地表 ${s.surface}・地面 ${JSON.stringify(s.ground)}`) },
  { name: 'eclipse-2012', what: '地表モード: 2012-05-21 東京の金環日食', query: '?t=2012-05-20T22:34Z&jump=1&surface=1&look=sun&fov=8', wait: 3000 },
  { name: 'search-solar', what: '「次の日食」を押す → 探索 → 移動 → 東京の 2030-06-01 の部分日食で止まる', query: '?t=2026-12-13T00:00Z&jump=1', wait: 30000,
    before: () => document.getElementById('evSolar').click(),
    check: s => (s.time.startsWith('2030-06-01T08:0') && s.surface && !s.running && !s.jumping && s.look.cameraFov < 10 && s.look.pitch > 10
      ? null : `日時 ${s.time}・地表 ${s.surface}・再生 ${s.running}・移動中 ${s.jumping}・視線 ${JSON.stringify(s.look)}`) },
  { name: 'lunar-eclipse', what: '皆既月食 2025-03-14（赤銅色の月）', query: '?t=2025-03-14T06:58Z&jump=1&real=1&focus=4', wait: 3000 },
  { name: 'comet', what: '地表モード: 1997 年 4 月、東京の夕空のヘール・ボップ彗星', query: '?t=1997-04-01T10:30Z&jump=1&surface=1&yaw=315&pitch=22&fov=60', wait: 4000 },
  { name: 'mission-liftoff', what: 'アルテミス II: 離床の 12 秒後（機体・発射台・噴射炎）', query: '?mission=launch&mdt=24&mpause=1', wait: 2000,
    check: s => (s.mission ? null : 'ミッションが始まっていない') },
  { name: 'mission-flyby', what: 'アルテミス II: 月フライバイ（機内から）', query: '?mission=flyby&mdt=2400&mpause=1', wait: 2000,
    // 月の観測の間は、外観の窓の並びの正面を月へ向ける（姿勢の「窓の側」と、外観の窓の方位 Models.WINDOW_AZ が合っていること）
    check: s => (s.mission && s.missionView?.windowMoonDeg < 2 ? null : `ミッション ${s.mission}・窓と月のなす角 ${s.missionView?.windowMoonDeg}°`) },
  { name: 'mission-orbit', what: 'アルテミス II: 軌道の全体', query: '?mission=flyby&mcam=orbit&mpause=1', wait: 2000 },
  // 「外から」を引ききった所から、さらに引いて軌道全体へ（上の zoomOutBefore）。着く距離は、月の軌道が収まる距離（月までの 2.7 倍）の、
  // 移る間の 2 段ぶん先
  ...[['mission-zoomout', '地球の近く（月遷移噴射の後）', 'tli&mdt=1200'], ['mission-zoomout-moon', '月の近く', 'flyby']].map(([name, where, at]) => ({
    name, what: `アルテミス II: ${where}で「外から」を引ききって、そのまま軌道全体へ移る`,
    query: `?mission=${at}&mcam=chase&mpause=1`, wait: 9000, before: zoomOutBefore('mission'),
    check: zoomOutCheck(s => s.missionView?.camera, 85, p => p.startKm * 1.3) })),
  { name: 'mission-zoomin', what: 'アルテミス II: 軌道全体で、機体を指して寄る → 今の絵のまま「外から」へ（離れた所で寄っても移らない）',
    query: '?mission=tli&mdt=36000&mcam=orbit&mpause=1', wait: 9000, before: zoomInBefore('mission', 'オリオン'), check: zoomInCheck(s => s.missionView?.camera) },
  { name: 'mission-focus-moon', what: 'アルテミス II: 「外から」の視点から、月に注目する（ミッションは続いたまま、月の視点へ移る。天体名が出ている）', query: '?mission=flyby&mcam=chase&mpause=1', wait: 12000,
    // ミッションは、軌道の計算が済んでから始まる（始まる時に注目を外す）。始まったのを見てから注目する
    // （すぐ注目すると、計算の速さしだいで、始まる時に外されて落ちる）
    before: () => { const t = setInterval(() => { if (window.__app.mission.active) { clearInterval(t); window.__app.app.setFocus('body', 4); } }, 200); },
    check: s => (s.mission && s.focus?.type === 'body' && s.focus.i === 4 ? null : `ミッション ${s.mission}・注目 ${JSON.stringify(s.focus)}`) },
  { name: 'mission-earthset', what: 'アルテミス II: 地球の入り（月の縁に沈む地球。時刻は軌道から計算）', query: '?mission=earthset&mdt=150&mpause=1', wait: 2000,
    check: s => (s.mission ? null : 'ミッションが始まっていない') },
  // 切り離した物は、自分の軌道で離れていく（js/mission/view.js の placeDebris。state().missionView.debris は、見えている物の位置と、
  // クルーモジュールからの距離 [m]）。出来事の場面（mission=出来事）は、その何秒か前から始まる（view.js の STEP の lead）
  { name: 'mission-srbsep', what: 'アルテミス II: ブースター分離の 2 秒後（2 本が左右へ離れていく）', query: '?mission=srbSep&mdt=14&mpause=1', wait: 2000,
    check: s => {
      const d = s.missionView?.debris ?? {}, L = d.srbL?.p, R = d.srbR?.p;
      const gap = L && R ? Math.hypot(L[0] - R[0], L[1] - R[1], L[2] - R[2]) : 0;
      // 付いている時の 2 本の軸の間は 約 12 m。分離用モーターで外へ押されて、2 秒後には 約 25 m に広がっている（2026-12-14 に測った値）
      return L && R && gap > 16 && gap < 200 ? null : `切り離した物 ${JSON.stringify(s.missionView)}・2 本の間 ${gap.toFixed(1)} m`;
    } },
  // 再突入の場面から、一覧の「脱出装置の投棄」のボタンを押して戻る（クリックと、時刻の巻き戻し）。そこから 60 秒進めて止める
  { name: 'mission-las', what: 'アルテミス II: 一覧のボタンで戻り、脱出装置を投棄した 52 秒後、高度 約 117 km（大気の殻の中。地平線の上が、段差なく暗くなる）', query: '?mission=bank&mpause=1', wait: 3000,
    before: () => new Promise(resolve => {
      const t0 = Date.now();
      const poll = setInterval(() => {
        if (!window.__app.mission.active && Date.now() - t0 < 60000) return;
        clearInterval(poll);
        const { app } = window.__app;
        [...document.querySelectorAll('#missionSteps button')].find(b => b.textContent.startsWith('脱出装置の投棄'))?.click();
        app.setRunning(false);
        app.jumpTo(app.sys.t + 60, { instant: true });
        setTimeout(resolve, 6000);
      }, 200);
    }),
    check: s => {
      const m = s.missionView;
      return m?.step === '脱出装置の投棄' && m.next === 'コア段の燃焼終了・分離' && /^T\+00:04:0/.test(m.met) ? null : `ミッション ${JSON.stringify(m)}`;
    } },
  { name: 'mission-prox', what: 'アルテミス II: ICPS のそばでの操縦の試験（上端の目標へ 約 30 ft まで寄った所。ICPS が目の前）', query: '?mission=prox&mdt=302&mpause=1', wait: 2000,
    check: s => {
      const icps = s.missionView?.debris?.icps;
      return icps && icps.d !== null && icps.d < 40 && s.missionView.step === '操縦の試験' ? null : `切り離した物 ${JSON.stringify(s.missionView)}`;
    } },
  // 再突入のバンク: 目標の側へ傾けて突入し、途中で 1 回だけ反対側へ切り替える（view.js の entryBank、artemis2.js の entryBankAt）。
  // 切り替えの時刻は軌道の計算で決まる。出来事の一覧の「機体を反対へ傾ける」（切り替えの 20 秒前から始まる）から入る
  { name: 'mission-entry-bank1', what: 'アルテミス II: 再突入、バンクの切り替えの 20 秒前（はじめに傾けた側）', query: '?mission=bank&mpause=1', wait: 2000,
    check: s => {
      const m = s.missionView;
      return m && m.bank !== null && Math.sign(m.bank) === m.side && Math.abs(m.bank) > 10 && m.step === '大気圏再突入' ? null : `再突入 ${JSON.stringify(m)}`;
    } },
  { name: 'mission-entry-bank2', what: 'アルテミス II: 再突入、バンクの切り替えの 30 秒後（反対側へ傾いている）', query: '?mission=bank&mdt=50&mpause=1', wait: 2000,
    check: s => {
      const m = s.missionView;
      return m && m.bank !== null && Math.sign(m.bank) === -m.side && Math.abs(m.bank) > 10 && m.step === '機体を反対へ傾ける' ? null : `再突入 ${JSON.stringify(m)}`;
    } },
  { name: 'mission-esm', what: 'アルテミス II: 再突入で光るサービスモジュールを外から見る', query: '?mission=at&mpause=1&mcam=chase&maz=3.14&mel=0.3&mzoom=1200&t=2026-04-10T23:54:25Z', wait: 2000,
    check: s => {
      const g = s.missionView?.esmGlow;
      return g?.inFrame && g.level > 0.003 && g.sprites > 0 && s.missionView.debris.esm ? null : `ESM の光 ${JSON.stringify(s.missionView)}`;
    } },
  { name: 'mission-esm-breakup', what: 'アルテミス II: サービスモジュールの分解後、尾を引いて散る破片', query: '?mission=at&mpause=1&mcam=chase&maz=3.14&mel=0.3&mzoom=1200&t=2026-04-10T23:54:32Z', wait: 2000,
    check: s => {
      const g = s.missionView?.esmGlow;
      // 分解前は本体の光の板 7 枚だけ。分解後は本体が消え、破片の列が出る。
      return g?.inFrame && g.sprites > 7 && !s.missionView.debris.esm ? null : `ESM の破片 ${JSON.stringify(s.missionView)}`;
    } },
  // 再突入の光（js/mission/plasma.js）: 大気に入って 約 70 秒、いちばん強く光るあたり。外から（シールドが橙に照らされる）と、
  // パイロットの席から（窓の外が光る。目のそばの板は機内を塗りつぶすので出さない）
  { name: 'mission-plasma', what: 'アルテミス II: 再突入の光（外から。耐熱シールドの前の光と、後ろへ引く尾）', query: '?mission=entry&mdt=160&mpause=1', wait: 2000,
    check: s => {
      const p = s.missionView?.plasma;
      // 外からは、板を全部出し、機体を照らす
      return p && p.level > 0.5 && p.sprites === p.total && p.light > 0 && !/mcam=pilot/.test(s.share) ? null : `再突入の光 ${JSON.stringify(s.missionView)}`;
    } },
  { name: 'mission-plasma-pilot', what: 'アルテミス II: 再突入の光（パイロットの席から。窓の外が橙に光る）', query: '?mission=entry&mdt=160&mpause=1&mcam=pilot', wait: 2000,
    check: s => {
      const p = s.missionView?.plasma;
      // 機内からは、目のそばの板を出さず（全部より少ない）、遠い板は出す。機内を照らす光は消す
      return p && p.level > 0.5 && p.sprites > 0 && p.sprites < p.total && p.light === 0 && /mcam=pilot/.test(s.share)
        ? null : `再突入の光 ${JSON.stringify(s.missionView)}`;
    } },
  // 「着水」は計算した着水の 150 秒前から。窓の中心と、いちばん近い傘の中心との角度も見る
  { name: 'mission-drogues-pilot', what: 'アルテミス II: 機内から減速用パラシュートを見上げる', query: '?mission=splash&mdt=-60&mcam=pilot&mpause=1', wait: 2000,
    check: s => {
      const m = s.missionView, r = m?.recovery;
      return m?.inside && r.drogues === 2 && r.mains === 0 && Math.abs(m.windowEl - 78) < 1 && Number.isFinite(m.chuteAngle) && m.chuteAngle < 10
        ? null : `減速用パラシュート ${JSON.stringify(m)}`;
    } },
  { name: 'mission-mains-pilot', what: 'アルテミス II: 機内から全開の主パラシュートを見上げる', query: '?mission=splash&mcam=pilot&mpause=1', wait: 2000,
    check: s => {
      const m = s.missionView, r = m?.recovery;
      return m?.inside && r.drogues === 0 && r.mains === 3 && r.mainOpen === 1 && Math.abs(m.windowEl - 70) < 1 && Number.isFinite(m.chuteAngle) && m.chuteAngle < 10
        ? null : `主パラシュート ${JSON.stringify(m)}`;
    } },
  { name: 'mission-mains-chase', what: 'アルテミス II: 着水の 76 秒前、離れた外から主パラシュート 3 つと機体を見上げる（共有リンクの視点の指定）',
    query: '?mission=at&t=2026-04-11T00:06:10Z&mcam=chase&maz=0.6&mel=-0.5&mzoom=230', wait: 2000,
    check: s => {
      const m = s.missionView, r = m?.recovery;
      return m && !m.inside && !s.running && Math.abs(m.splashDt + 76) <= 2 && r.mains === 3 && r.mainsInFrame === 3 && r.mainOpen === 1 && r.drogues === 0
        ? null : `外からの主パラシュート ${JSON.stringify(m)}`;
    } },
  { name: 'mission-sea-pilot', what: 'アルテミス II: 着水の 10 秒前、機内から水平線を見る', query: '?mission=splash&mdt=140&mcam=pilot&mpause=1', wait: 2000,
    check: s => {
      const m = s.missionView, r = m?.recovery;
      return m?.inside && m.splashDt === -10 && m.altitude > 0 && r.sea && !r.foam && r.seaBelowEye > 0
        && Math.abs(r.seaBelowEye - m.altitude) < 5 && Math.abs(m.windowEl + 8) < 1 ? null : `機内からの海面 ${JSON.stringify(m)}`;
    } },
  { name: 'mission-sea-chase', what: 'アルテミス II: 着水の 10 秒前、外から見る海面に泡の輪が無い', query: '?mission=splash&mdt=140&mcam=chase&mpause=1', wait: 2000,
    check: s => {
      const m = s.missionView, r = m?.recovery;
      return m && !m.inside && m.splashDt === -10 && r.sea && !r.foam && r.mains === 3 ? null : `外からの海面 ${JSON.stringify(m)}`;
    } },
  { name: 'mission-splash-share', what: 'アルテミス II: 着水の 120 秒後、機内からの海面を共有リンクで開き直す', query: '?mission=splash&mdt=270&mcam=pilot&mpause=1', reopenShare: true, wait: 2000,
    check: s => {
      const m = s.missionView, r = m?.recovery;
      // 共有リンクの日時は秒未満を切り捨てる
      return m?.inside && !s.running && Math.abs(m.splashDt - 120) <= 1 && r.sea && r.foam && r.seaBelowEye > 0 && r.seaBelowEye < 5
        && r.drogues === 0 && r.mains === 0 && Math.abs(m.windowEl + 8) < 4 ? null : `着水後の共有リンク ${JSON.stringify(m)}`;
    } },
  { name: 'mission-cabin', what: 'アルテミス II: 機内（パイロットの席から左下を見る。機内灯あり。計器盤とスイッチ盤、隣の座席）', query: '?t=2026-04-03T06:00:00Z&mission=at&mcam=pilot&maz=-1.30&mel=-0.60&mzoom=90', wait: 2000,
    check: s => (s.mission && /mcam=pilot/.test(s.share) && !/mlamp=0/.test(s.share) && s.view.kind === 'mission'
      ? null : `ミッション ${s.mission}・リンク ${s.share}・視点 ${JSON.stringify(s.view)}`) },
  // 共有リンク: 開いた状態から作り直したリンクが、元と同じ状態を指す（構図・にじみ・降下帯の位置）
  { name: 'share-pose', what: '共有リンク: 土星を、決まった構図（カメラの向きと距離）・にじみの値で開く', query: '?t=2032-05-01T00:00:00Z&jump=1&real=1&focus=7&cam=0.03,0.012,-0.02&bloom=0.40', wait: 4000,
    check: s => {
      const q = new URLSearchParams(s.share), cam = (q.get('cam') ?? '').split(',').map(Number), want = [0.03, 0.012, -0.02];
      const ok = cam.length === 3 && cam.every((v, i) => Math.abs(v - want[i]) < 3e-4) && q.get('focus') === '7' && q.get('bloom') === '0.40' && !s.running;
      return ok ? null : `作り直したリンク ${s.share}・再生 ${s.running}`;
    } },
  { name: 'share-approach', what: '共有リンク: 降下帯の途中（シドニーの上、位置 0.6）から開く', query: '?t=2026-06-21T03:00:00Z&jump=1&lat=-33.8700&lon=151.2100&apz=0.600&apyaw=30.0', wait: 4000,
    check: s => {
      const q = new URLSearchParams(s.share);
      const ok = s.approach && Math.abs(s.approach.z - 0.6) < 0.002 && q.get('apz') === '0.600' && q.get('lat') === '-33.8700' && q.get('apyaw') === '30.0';
      return ok ? null : `降下帯 ${JSON.stringify(s.approach)}・作り直したリンク ${s.share}`;
    } },
  { name: 'mission-share', what: 'アルテミス II: 共有リンク（日時・視点・窓の向き・機内灯つき）から、その場面を止めた状態で開く', query: '?t=2026-04-06T23:01:00Z&speed=-6.50&mission=at&mcam=pilot&mlook=moon&maz=0.10&mel=-0.10&mzoom=60&mlamp=0', wait: 2000,
    check: s => (s.mission && !s.running && s.time.startsWith('2026-04-06T23:01:0') && s.look.cameraFov === 60 && s.view.kind === 'mission'
      ? null : `ミッション ${s.mission}・再生 ${s.running}・日時 ${s.time}・画角 ${s.look.cameraFov}・視点 ${JSON.stringify(s.view)}`) },
  { name: 'mission-share-orbit', what: 'アルテミス II: 「軌道全体」の共有リンク（月に注目した構図）を開き、作り直したリンクが同じ構図を指す', query: '?t=2026-04-06T23:01:00Z&mission=at&mcam=orbit&focus=4&cam=0.004,0.002,-0.003', wait: 2000,
    check: s => {
      const q = new URLSearchParams(s.share), cam = (q.get('cam') ?? '').split(',').map(Number), want = [0.004, 0.002, -0.003];
      const ok = s.mission && !s.running && q.get('mission') === 'at' && q.get('mcam') === 'orbit' && q.get('focus') === '4'
        && cam.length === 3 && cam.every((v, i) => Math.abs(v - want[i]) < 1e-4);
      return ok ? null : `ミッション ${s.mission}・再生 ${s.running}・作り直したリンク ${s.share}`;
    } },
  // ISS（軌道のデータとモデルは、始めた時に読む）。日時は、軌道のデータのうち実績の部分
  { name: 'iss-chase', what: 'ISS: 外から（昼の側。機体・太陽電池パドルの向き・影、地球の縁）', query: '?iss=1&t=2026-06-21T03:44:00Z', wait: 2000,
    check: s => (s.iss?.camera === 'chase' && /日なた/.test(s.iss.telemetry) && /実績/.test(s.iss.telemetry) && !s.running
      ? null : `ISS の表示 ${JSON.stringify(s.iss)}・再生 ${s.running}`) },
  { name: 'iss-2012', what: 'ISS: 2012 年の構成（iss-chase と同じ視点。後から足された iROSA・BEAM・ナウカなどが無い）。共有リンクの速さ（speed）も戻る', query: '?iss=1&t=2012-06-21T03:44:00Z&speed=-5', wait: 2000,
    check: s => (s.iss?.camera === 'chase' && s.time.startsWith('2012-06-21') && /実績/.test(s.iss.telemetry) && !s.running && s.speedLog === -5
      ? null : `ISS の表示 ${JSON.stringify(s.iss)}・日時 ${s.time}・再生 ${s.running}・速さ ${s.speedLog}`) },
  { name: 'iss-night-moon', what: 'ISS: 満月の夜の側（外から見下ろす。月明かりの地表と雲、雲の下の街の灯り）', query: '?iss=1&t=2026-06-30T00:30:00Z&icam=chase&iel=0.8', wait: 2000,
    check: s => (s.iss?.camera === 'chase' && /地球の影/.test(s.iss.telemetry) && s.moonPhase < 20
      ? null : `ISS の表示 ${JSON.stringify(s.iss)}・位相角 ${s.moonPhase}`) },
  { name: 'iss-cupola', what: 'ISS: キューポラから見下ろす（窓枠・地表・雲の細部）', query: '?iss=1&t=2026-06-21T03:47:00Z&icam=cupola&iel=0.6', wait: 2000,
    check: s => (s.iss?.camera === 'inside' && s.iss.place === 'cupola' && s.view.kind === 'mission' ? null : `ISS の表示 ${JSON.stringify(s.iss)}・視点 ${JSON.stringify(s.view)}`) },
  // 昼・日の出・夜で、枠に回る光の色と、外から見た機体の暗さが変わる（昼は iss-chase・iss-cupola）
  { name: 'iss-cupola-dawn', what: 'ISS: 日の出のキューポラ（太陽の側の縁だけが橙に光る）', query: '?iss=1&t=2026-06-21T03:10:20Z&icam=cupola&iel=0.9', wait: 2000,
    check: s => (s.iss?.place === 'cupola' && /日なた/.test(s.iss.telemetry) ? null : `ISS の表示 ${JSON.stringify(s.iss)}`) },
  { name: 'iss-cupola-dark', what: 'ISS: 夜のキューポラの消灯（星が主役。操作卓の光で、枠の輪郭だけが読める）', query: '?iss=1&ilamp=0&t=2026-06-21T03:00:00Z&icam=cupola&iel=0.9', wait: 2000,
    check: s => (s.iss?.place === 'cupola' && /地球の影/.test(s.iss.telemetry) && /ilamp=0/.test(s.share) ? null : `ISS の表示 ${JSON.stringify(s.iss)}・リンク ${s.share}`) },
  { name: 'iss-sunrise', what: 'ISS:「次の日の出」→ 地球の影から出る 40 秒前へ移り、キューポラで太陽の出る向きを見る', query: '?iss=1&t=2026-06-21T03:00:00Z&igo=rise&ipause=1', wait: 2000,
    check: s => (s.iss?.place === 'cupola' && /地球の影 ・ 日の出まで 0:[0-4]\d/.test(s.iss.telemetry) && s.time > '2026-06-21T03:05'
      ? null : `ISS の表示 ${JSON.stringify(s.iss)}・日時 ${s.time}`) },
  { name: 'iss-pass', what: 'ISS:「東京の上空」→ 東京の近くを通る時を探して、その 70 秒前へ移る', query: '?iss=1&t=2026-06-21T03:00:00Z&igo=pass&ipause=1', wait: 14000,
    check: s => (s.iss?.place === 'cupola' && s.time > '2026-06-21T03:30' && s.time < '2026-07-05' ? null : `ISS の表示 ${JSON.stringify(s.iss)}・日時 ${s.time}`) },
  // 地表から見上げる ISS（スイッチ「ISS」。軌道のデータは、使った時に読む）。通過の日時は決め打ちせず、ボタンで探す
  { name: 'isky-next', what: '地表モード:「次に ISS が見える時」→ 東京から見える次の通過を探して移り、光の点と名前が出る', query: '?t=2026-06-21T00:00:00Z&jump=1&surface=1', wait: 2000,
    // 押してから、点が出るまで待つ（探索 → 移動 → 見え始めは、移った 5 秒後のことがある。ソフトウェア描画では、
    // 1 コマに進む時間が短いので、実際の数倍かかる）
    before: () => new Promise(resolve => {
      document.getElementById('issSkyNext').click();
      const t0 = Date.now();
      const poll = setInterval(() => { if (window.__app.state().issSky.visible || Date.now() - t0 > 80000) { clearInterval(poll); resolve(); } }, 250);
    }),
    check: s => (s.surface && s.issSky.visible && s.issSky.alt >= 10 && s.running && /isky=1/.test(s.share) && s.time > '2026-06-21' && s.time < '2026-07-05'
      ? null : `地表 ${s.surface}・ISS ${JSON.stringify(s.issSky)}・日時 ${s.time}・再生 ${s.running}・リンク ${s.share}`) },
  { name: 'isky-range', what: '地表モード: 軌道のデータの範囲の外（2035 年）では点を出さず、スイッチのそばにそう出る', query: '?t=2035-01-01T12:00:00Z&jump=1&surface=1&isky=1&yaw=180&pitch=40', wait: 2000,
    before: () => new Promise(resolve => {
      const t0 = Date.now();
      const poll = setInterval(() => { if (/外/.test(window.__app.state().issSky.note) || Date.now() - t0 > 30000) { clearInterval(poll); resolve(); } }, 250);
    }),
    check: s => (s.issSky.loaded && !s.issSky.visible && /データ/.test(s.issSky.note) ? null : `ISS ${JSON.stringify(s.issSky)}`) },
  // 船内（モジュールの中は、自分の灯りだけで照らす別のシーン。窓と口の向こうに、外の機体と地球が見える）
  { name: 'iss-lab', what: 'ISS 船内: デスティニー（ラックの並んだ通路。奥にハッチとハーモニー）', query: '?iss=1&t=2026-06-21T03:44:00Z&icam=inside&iplace=lab', wait: 2000,
    check: s => (s.iss?.camera === 'inside' && s.iss.place === 'lab' ? null : `ISS の表示 ${JSON.stringify(s.iss)}`) },
  { name: 'iss-lab-window', what: 'ISS 船内: デスティニーの床の窓から、地球を見下ろす', query: '?iss=1&t=2026-06-21T03:44:00Z&icam=inside&ieye=0.22,-5,0&iel=0.12&izoom=60', wait: 2000,
    check: s => (s.iss?.place === 'lab' && Math.abs(s.iss.eye[0] - 0.22) < 0.02 ? null : `ISS の表示 ${JSON.stringify(s.iss)}`) },
  { name: 'iss-node3', what: 'ISS 船内: トランクウィリティの床の口から、キューポラを見下ろす（その先に地球）', query: '?iss=1&t=2026-06-21T03:44:00Z&icam=inside&ieye=-6.245,-5,-7.41&iaz=0&iel=0.2', wait: 2000,
    check: s => (s.iss?.camera === 'inside' && Math.abs(s.iss.eye[2] + 7.41) < 0.02 ? null : `ISS の表示 ${JSON.stringify(s.iss)}`) },
  { name: 'iss-walk', what: 'ISS 船内: ユニティから「進む」→ 見ている向き（前）へ、道筋の上を進む', query: '?iss=1&t=2026-06-21T03:44:00Z&icam=inside&iplace=node1', wait: 16000,
    // ISS の表示は、データを読んでから始まる。場所に着いたのを見てから、進む入力を入れる
    // 一定の所（x > -6.9 m）を越えたら入力を離す。毎コマ見るので、コマの遅さによらず同じ所で止まる（撮る前の待ちが、止まるのを待つ）
    before: () => {
      const iss = window.__app.iss;
      let on = false;
      const f = () => {
        if (!on && iss.place === 'node1') { on = true; iss.walk(1); }
        if (on && iss.eyeExact[0] > -6.9) { iss.walk(0); return; }
        requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    },
    check: s => (s.iss?.camera === 'inside' && s.iss.eye[0] > -7.0 && Math.abs(s.iss.eye[1] + 5) < 1e-6 && Math.abs(s.iss.eye[2]) < 1e-6
      ? null : `進んでいない・道筋から外れた: ${JSON.stringify(s.iss)}`) },
  { name: 'iss-click', what: 'ISS 船内: デスティニーから、奥のハッチの先をクリック → 道筋をたどってハーモニーの中へ進む（ドラッグでは進まない）', query: '?iss=1&t=2026-06-21T03:44:00Z&icam=inside&ieye=3.5,-5,0&iaz=0&iel=1.51', wait: 45000,
    // 歩き終わるまで待つ（ソフトウェア描画では、1 コマに進む時間が 0.1 秒に抑えられ、歩きが壁時計より何倍も遅い。
    // 上限が既定の 20 秒だと、歩いている途中を撮り、撮るたびに絵がずれた）
    motionMax: 120_000,
    before: () => {
      const cv = document.querySelector('canvas');
      cv.setPointerCapture = () => {};              // 作りもののポインターは、捕まえられない（例外になる）ので外す
      const send = (type, x, y) => cv.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: y, bubbles: true }));
      // 押すのは、見ている向き（画面の上の、絵の中心）。絵の中心は、パネルを避けて画面のまん中からずれ、少しずつ寄るので、
      // カメラとずれが 3 コマ続けて止まってから、投影から求める（画面のまん中を押すと、寄る途中の速さで行き先が変わる）
      let last = null, same = 0;
      const f = () => {
        const iss = window.__app.iss, pose = window.__app.cameraPose();
        if (iss.eye?.[0] !== 3.5 || pose !== last) { last = pose; same = 0; requestAnimationFrame(f); return; }
        if (++same < 3) { requestAnimationFrame(f); return; }
        const P = window.__app.app.engine.camera.projectionMatrix.elements;
        const x = (1 - P[8]) / 2 * innerWidth, y = (1 + P[9]) / 2 * innerHeight + 60, e0 = JSON.stringify(iss.eye);
        send('pointerdown', x, y); send('pointermove', x + 40, y); send('pointermove', x, y); send('pointerup', x, y);
        setTimeout(() => {
          if (JSON.stringify(iss.eye) !== e0) console.error('ドラッグで進んでしまった');
          send('pointerdown', x, y); send('pointerup', x, y);
        }, 2500);
      };
      requestAnimationFrame(f);
    },
    check: s => (s.iss?.place === 'node2' && s.iss.eye[0] > 5.1 && Math.abs(s.iss.eye[1] + 5) < 1e-6 && Math.abs(s.iss.eye[2]) < 1e-6 ? null : `進んでいない: ${JSON.stringify(s.iss)}`) },
  // 目は、船内保管室への分かれ道より奥に置く（代表点への距離だけで選ぶと、ここが「船内保管室」になっていた）
  { name: 'iss-kibo', what: 'ISS 船内: きぼう（奥の壁に、エアロックと 2 つの窓）', query: '?iss=1&t=2026-06-21T03:44:00Z&icam=inside&ieye=9.94,-5,-11.2&iaz=-1.57&iel=1.51', wait: 2000,
    check: s => (s.iss?.place === 'jem' ? null : `ISS の表示 ${JSON.stringify(s.iss)}`) },
  // 軸が天頂を向くモジュール。見下ろした口の先に、きぼうの床が見えること（外観のふたや外板で塞がれていないこと）は絵で見る
  { name: 'iss-elm', what: 'ISS 船内: きぼうの船内保管室（収納のラックと袋。見下ろした口の先に、きぼうの床）', query: '?iss=1&t=2026-06-21T03:44:00Z&icam=inside&iplace=elm', wait: 2000,
    check: s => (s.iss?.place === 'elm' && s.iss.eye[1] > -1 ? null : `ISS の表示 ${JSON.stringify(s.iss)}`) },
  { name: 'iss-pmm', what: 'ISS 船内: 補給モジュール「レオナルド」（収納のラック 16 台と、端の壁に留めた袋）', query: '?iss=1&t=2026-06-21T03:44:00Z&icam=inside&iplace=pmm', wait: 2000,
    check: s => (s.iss?.place === 'pmm' && s.iss.eye[0] > -4 ? null : `ISS の表示 ${JSON.stringify(s.iss)}`) },
  // 移す前（2015-05-27 より前）の日時でも、船内からは口の先へ見通せる（外観の口のふたは、外から見る時だけ。絵で見る）
  { name: 'iss-pmm-2013', what: 'ISS 船内: レオナルドを移す前の日時で、トランクウィリティから前の口の先を見る（外観のふたで塞がれない）', query: '?iss=1&t=2013-06-21T03:44:00Z&icam=inside&ieye=-6.245,-5,-7.41&iaz=0&iel=1.5708', wait: 2000,
    check: s => (s.iss?.camera === 'inside' ? null : `ISS の表示 ${JSON.stringify(s.iss)}`) },
  // クエスト: ユニティのまん中から右舷の口の先を見る（写真 iss058e015358 と同じ向き）と、機器室から口の先のクルーロックを見る
  // （写真 iss059e001041 に近い向き）
  { name: 'iss-quest', what: 'ISS 船内: ユニティから見たエアロック「クエスト」（左右に立つ宇宙服 2 着、奥の黄色い隔壁と、クルーロックへの口）', query: '?iss=1&t=2026-06-21T03:44:00Z&icam=inside&ieye=-6.245,-5,0.2&iaz=1.5708&iel=1.5108', wait: 2000,
    check: s => (s.iss?.camera === 'inside' ? null : `ISS の表示 ${JSON.stringify(s.iss)}`) },
  { name: 'iss-quest-crewlock', what: 'ISS 船内: クエストの機器室から見たクルーロック（壁に沿う命綱、奥の丸い船外への扉）', query: '?iss=1&t=2026-06-21T03:44:00Z&icam=inside&ieye=-6.245,-5,3.0&iaz=1.5708&iel=1.5108&izoom=50', wait: 2000,
    check: s => (s.iss?.place === 'quest' ? null : `ISS の表示 ${JSON.stringify(s.iss)}`) },
  // 船内灯を消した姿（共有リンクの ilamp=0）。点灯へ戻すスイッチは、切り替えの後のリンクで確かめる
  { name: 'iss-lab-dark', what: 'ISS 船内: デスティニーの消灯（画面・表示灯・奥のハーモニーの光だけが残る）', query: '?iss=1&ilamp=0&t=2026-06-21T03:44:00Z&icam=inside&iplace=lab', wait: 2000,
    check: s => (s.iss?.place === 'lab' && /ilamp=0/.test(s.share) ? null : `ISS の表示 ${JSON.stringify(s.iss)}・リンク ${s.share}`) },
  { name: 'iss-node3-dark', what: 'ISS 船内: トランクウィリティの消灯（昼の地球照が、キューポラの口から差し込む）', query: '?iss=1&ilamp=0&t=2026-06-21T03:44:00Z&icam=inside&ieye=-6.245,-5,-7.41&iaz=0&iel=0.2', wait: 2000,
    check: s => (s.iss?.camera === 'inside' && /ilamp=0/.test(s.share) ? null : `ISS の表示 ${JSON.stringify(s.iss)}・リンク ${s.share}`) },
  { name: 'iss-lamp', what: 'ISS 船内: ハーモニーで、消灯で開いてから「船内灯」を入れる → 点灯の絵になり、リンクから ilamp が消える', query: '?iss=1&ilamp=0&t=2026-06-21T03:44:00Z&icam=inside&iplace=node2', wait: 16000,
    before: () => { const t = setInterval(() => { if (window.__app.iss.place === 'node2') { clearInterval(t); document.getElementById('issLamp').click(); } }, 200); },
    check: s => (s.iss?.place === 'node2' && !/ilamp/.test(s.share) ? null : `ISS の表示 ${JSON.stringify(s.iss)}・リンク ${s.share}`) },
  { name: 'iss-orbit', what: 'ISS: 軌道（地球を見渡す。前後 半周ずつの道筋と、機体の印）', query: '?iss=1&t=2026-06-21T03:00:00Z&icam=orbit', wait: 2000,
    check: s => (s.iss?.camera === 'orbit' && s.focus?.type === 'body' && s.focus.i === 3 ? null : `ISS の表示 ${JSON.stringify(s.iss)}・注目 ${JSON.stringify(s.focus)}`) },
  { name: 'iss-zoomout', what: 'ISS: 「外から」を引ききって、そのまま軌道全体へ移る（縮尺は少しだけ変わる）', query: '?iss=1&t=2026-06-21T03:00:00Z', wait: 9000,
    // 着く距離は、切り替える直前の地心距離の 1.3 倍（縮尺を一気に変えない）の、移る間の 2 段ぶん先
    before: zoomOutBefore('iss'), check: zoomOutCheck(s => s.iss?.camera, 58, p => p.startKm * 1.3) },
  { name: 'iss-zoomout-below', what: 'ISS: 下（地球の側）から見上げていた「外から」を引ききって、軌道へ移る（視線が反転しない）',
    query: '?iss=1&t=2026-06-21T03:00:00Z&iaz=0.4266&iel=-1.35&izoom=200000', wait: 9000,
    before: zoomOutBefore('iss'), check: zoomOutCheck(s => s.iss?.camera, 3, p => p.startKm * 1.3) },
  { name: 'iss-zoomin', what: 'ISS: 軌道で、ISS を指して寄る → 今の絵のまま「外から」へ（離れた所で寄っても移らない）',
    query: '?iss=1&t=2026-06-21T03:00:00Z&icam=orbit', wait: 9000, before: zoomInBefore('iss', 'ISS'), check: zoomInCheck(s => s.iss?.camera) },
  { name: 'galaxy-trail', what: '銀河公転の軌跡（太陽系の縮尺のらせん）: 進む向きの矢印が出る', query: '?t=2026-12-13T00:00Z&jump=1&play=1', wait: 8000,
    before: () => document.getElementById('optGalaxy').click(),
    check: s => (s.galaxyArrow ? null : '進む向きの矢印が出ていない') },
  { name: 'galaxy-trail-noarrow', what: '銀河公転の軌跡:「進む向きの矢印」を切ると、矢印と名前が消える', query: '?t=2026-12-13T00:00Z&jump=1&play=1', wait: 8000,
    before: () => { document.getElementById('optGalaxy').click(); document.getElementById('optGalaxyArrow').click(); },
    check: s => (s.galaxyArrow ? '切ったのに、進む向きの矢印が出ている' : null) },
  { name: 'galaxy-helio', what: '銀河スケール: 太陽圏とボイジャー（縮尺の物差しつき）。共有リンクの形（日時つき）で開く', query: '?t=2031-07-04T09:30:15Z&gx=scale&gstage=helio', wait: 3000,
    // 銀河の表示の間は太陽系の時間が進まないので、日時はすぐ移っていること（早送りが残らない）
    check: s => (s.galaxy?.mode === 'scale' && s.galaxy.stage === 'helio' && !s.jumping && s.time.startsWith('2031-07-04T09:30:15') ? null : `銀河の表示 ${JSON.stringify(s.galaxy)}、移動中 ${s.jumping}、日時 ${s.time}`) },
  { name: 'galaxy-journey', what: '銀河スケール: 「天の川銀河」を押す → 惑星の軌道から銀河全体まで引く', query: '?gx=scale', wait: 25000,
    before: () => document.querySelector('#galaxyStages button[data-stage=galaxy]').click(),
    check: s => (s.galaxy?.stage === 'galaxy' ? null : `銀河の表示 ${JSON.stringify(s.galaxy)}`) },
  { name: 'galaxy-orbit', what: '銀河スケール: 太陽の軌道（太陽を追う視点、6600 万年前）', query: '?gx=follow&gt=-66', wait: 3000,
    check: s => (s.galaxy?.mode === 'orbit' && Math.abs(s.galaxy.tMyr + 66) < 0.1 ? null : `銀河の表示 ${JSON.stringify(s.galaxy)}`) },
  { name: 'gizmo-top', what: '視点のつまみ: 「上」を押す → 土星を真上（北極の側）から見る向きへ寄る', query: '?t=2032-05-01T00:00Z&jump=1&real=1&focus=7', wait: 9000,
    before: () => document.querySelector('#gizmoSnaps button[data-snap=top]').click(),
    check: s => (s.view.kind === 'space' && s.view.el >= 88 ? null : `視点 ${JSON.stringify(s.view)}`) },
  { name: 'mobile', what: 'スマホの幅（パネルは畳まれる）', query: '', wait: 2500, size: [390, 780] },
];

// --quick で回す、機能ごとの代表（作業の途中の確かめ用。コミットの前は全部回す）
const QUICK = ['boot', 'earth', 'surface-day', 'surface-coast', 'mission-liftoff', 'mission-prox', 'iss-chase', 'iss-cupola', 'iss-node3', 'galaxy-orbit', 'mobile'];
for (const name of QUICK) assert.ok(SCENES.some(s => s.name === name), `QUICK の場面 ${name} が無い`);

// ---- 引数 ----
const args = process.argv.slice(2);
const opt = { only: null, shots: [], page: 'index.html', evals: [], wait: 1500, size: [1280, 800], list: false, jobs: 5 };
for (let i = 0; i < args.length; i++) {
  const a = args[i], next = () => args[++i];
  if (a === '--only') {
    // 名前の誤記で、何も確かめずに「0 / 0 OK」で終わらないように、知らない名前は止める
    const v = next();
    const names = v ? v.split(',') : [];
    const unknown = names.filter(n => !SCENES.some(s => s.name === n));
    if (!names.length || unknown.length) { console.error(`知らない場面: ${unknown.join(', ') || '（名前が無い）'}（一覧は --list）`); process.exit(2); }
    opt.only = [...(opt.only ?? []), ...names];
  }
  else if (a === '--quick') opt.only = QUICK;
  else if (a === '--shot') { const v = next(); const k = v.indexOf('='); opt.shots.push({ name: v.slice(0, k), query: v.slice(k + 1) }); }
  else if (a === '--page') opt.page = next();
  else if (a === '--eval') opt.evals.push(next());
  else if (a === '--wait') opt.wait = Number(next());
  else if (a === '--size') opt.size = next().split('x').map(Number);
  else if (a === '--list') opt.list = true;
  else if (a === '--state') opt.state = true;
  else if (a === '--still') opt.still = true;
  else if (a === '--watch') opt.watch = true;
  else if (a === '--max-wait') { opt.maxWait = Number(next()); if (!(opt.maxWait >= 0)) { console.error('--max-wait はミリ秒（0 以上）'); process.exit(2); } }
  else if (a === '--jobs') { opt.jobs = Number(next()); if (!Number.isInteger(opt.jobs) || opt.jobs < 1 || opt.jobs > 8) { console.error('--jobs は 1〜8'); process.exit(2); } }
  else { console.error(`不明な引数: ${a}`); process.exit(2); }
}
if (opt.list) {
  for (const s of SCENES) console.log(`${s.name.padEnd(16)} ${s.what}`);
  process.exit(0);
}
let scenes = [];
if (!opt.shots.length || opt.only) scenes = SCENES.filter(s => !opt.only || opt.only.includes(s.name));
for (const s of opt.shots) scenes.push({ name: s.name, what: 'その場の場面', query: s.query, wait: opt.wait, page: opt.page, evals: opt.evals, adhoc: true });
// 待ちを縮めて、絵が変わらないかを見る時に（決まった待ちの見直し。撮れた絵を shotdiff.mjs で前と比べる）
if (opt.maxWait !== undefined) scenes = scenes.map(s => ({ ...s, wait: Math.min(s.wait ?? 1500, opt.maxWait) }));
// 同じ名前が 2 つあると、並べた時に同じ shots/<名前>.png へ書き合う（--still の <名前>-later.png とも）
{
  const files = scenes.flatMap(s => (opt.still ? [s.name, `${s.name}-later`] : [s.name]));
  const dup = files.filter((f, i) => files.indexOf(f) !== i);
  if (dup.length) { console.error(`同じ名前の場面がある: ${[...new Set(dup)].join(', ')}`); process.exit(2); }
}

// ソフトウェア描画で必ず出る、害の無い知らせ
const EXPECTED = /Automatic fallback to software WebGL|GPU stall due to ReadPixels|GL Driver Message \(OpenGL, Performance/;

async function findChromium() {
  const root = '/ms-playwright';
  const dir = (await readdir(root)).find(name => /^chromium-\d+$/.test(name));
  for (const sub of ['chrome-linux64', 'chrome-linux']) {
    const path = join(root, dir ?? '', sub, 'chrome');
    try { await access(path); return path; } catch { /* 次の候補 */ }
  }
  throw new Error('Chromium が見つからない');
}

/** Chromium との通信（CDP） */
class Cdp {
  #socket; #nextId = 0; #pending = new Map(); #listeners = new Set();
  sessionId;
  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('Chromium に接続できない')); });
    return new Cdp(socket);
  }
  constructor(socket) {
    this.#socket = socket;
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id === undefined) { for (const l of this.#listeners) l(message); return; }
      const { resolve, reject, method } = this.#pending.get(message.id);
      this.#pending.delete(message.id);
      if (message.error) reject(new Error(`${method}: ${message.error.message}`)); else resolve(message.result);
    };
  }
  send(method, params = {}) {
    const id = ++this.#nextId;
    const sessionId = /^(Target|Browser)\./.test(method) ? undefined : this.sessionId;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject, method });
      this.#socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  on(listener) { this.#listeners.add(listener); }
  close() { this.#socket.close(); }
}

let browsers = 0;
/** Chromium を 1 つ立てる（まっさらなプロファイル）。場面ごとに立て直して、前の場面の状態を引きずらない */
async function openBrowser(chromiumPath, [width, height]) {
  const index = browsers++;
  const debugPort = 9222 + index;
  const profile = join(WORK, `profile-${index}`);
  await rm(profile, { recursive: true, force: true });
  // 権限を落としたコンテナではサンドボックスを作れないので外す（開くのは手元のリポジトリだけ）。
  // GPU が無いので、WebGL はソフトウェア描画（SwiftShader）を明示的に許す
  const chromium = spawn(chromiumPath, [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--no-first-run',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    `--window-size=${width},${height}`, `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });
  const exited = new Promise(resolve => chromium.once('exit', resolve));
  let cdp;
  const close = async () => {
    cdp?.close();
    chromium.kill();
    if (await Promise.race([exited.then(() => true), sleep(5000).then(() => false)]) === false) chromium.kill('SIGKILL');
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  };
  try {
    let page;
    for (let i = 0; !page; i++) {
      try {
        const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
        page = targets.find(t => t.type === 'page');
      } catch (e) { if (i > 300) throw e; }
      if (!page) { if (i > 300) throw new Error('Chromium のページができない'); await sleep(100); }
    }
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
    cdp = await Cdp.connect(webSocketDebuggerUrl);
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: page.id, flatten: true });
    cdp.sessionId = sessionId;

    const problems = [], requests = [];
    cdp.on(({ method, params }) => {
      if (method === 'Runtime.exceptionThrown') problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
      else if (method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(params.type)) problems.push(params.args.map(a => a.value ?? a.description).join(' '));
      else if (method === 'Log.entryAdded' && ['error', 'warning'].includes(params.entry.level)) problems.push(`${params.entry.text} ${params.entry.url ?? ''}`);
      else if (method === 'Network.requestWillBeSent') requests.push(params.request.url);
    });
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await cdp.send(`${domain}.enable`);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    // 揺らぎ用の時刻（太陽の粒・星のまたたきなど。js/app.js の STILL_CLOCK）を、決まった値に止める。
    // 毎回同じ位相になるので、撮り直した絵の見比べ（tools/shotdiff.mjs）で、揺らぎが違いに出ない
    // 1 コマに進める時間も決まった値にする（js/app.js の FIXED_DT。上限の 0.1 秒と同じ値）: 動きがコマ数だけで決まる
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__e2eStillClock = 100; window.__e2eFixedDt = 0.1;' });

    const evaluate = async expression => {
      const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    return { cdp, close, problems, requests, evaluate };
  } catch (e) { await close(); throw e; }
}

const FRAMES = n => `new Promise(r => { let k = 0; const f = () => (++k >= ${n} ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`;
/** 決まった時間の後も、読み込みが終わらずに待ち足した場面（最後に知らせる） */
const lateLoads = [];
/** 決まった時間の後も、カメラが動いていて待ち足した場面 */
const lateMotion = [];
/** --still の結果 */
const stillReport = [];
// カメラが止まるのを待ち足す上限（止まらない動きの続く場面でも、ここで撮る）。長く動き続ける場面は、場面の motionMax で延ばす
const MOTION_MAX_MS = 20_000;

/**
 * 撮る時を決めて撮る: 場面の wait の時間と、描画のコマが 3 つ進むこと（前からの決まり）。そのうえで、画像・データ・モジュールの
 * 読み込みとミッションの計算（window.__app.state().busy。js/render/busy.js）が残っていれば、終わるまで待ち足して 3 コマ描かせる
 * （遅い時に、読み込みの途中を撮らない）
 */
/** ページの中の式を、上限つきで評価する（Chromium が応答しない時に、ここで止まらない）。上限を過ぎたら例外 */
const evalWithin = (b, expr, ms) => Promise.race([b.evaluate(expr), sleep(ms).then(() => { throw new Error(`ページが応答しない（${ms / 1000} 秒）: ${expr.slice(0, 60)}`); })]);
/** n コマ描かれるのを待つ。描かれたら true、ms のうちに描かれなければ false（止まった証拠にはしない） */
const framesWithin = (b, n, ms) => Promise.race([b.evaluate(FRAMES(n)), sleep(Math.max(0, ms)).then(() => false)]);

async function settle(b, scene) {
  await Promise.all([sleep(scene.wait ?? 1500), framesWithin(b, 3, 30_000)]);
  // 読み込みが上限までに終わらない時・数を読めない時は、読み込みの途中の絵になるので、場面の失敗にする
  const busy = () => evalWithin(b, 'window.__app ? window.__app.state().busy : 0', 30_000);
  if (await busy()) {
    const t0 = Date.now();
    while (await busy()) {
      if (Date.now() - t0 > 60_000) throw new Error(`読み込みが 60 秒で終わらない（残り ${await busy()} 件）`);
      await sleep(250);
    }
    await framesWithin(b, 3, 30_000);
    lateLoads.push(`${scene.name}（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
  }
  // 知らせ（トースト）が出ていれば、消えるまで待つ（壁時計の数秒で消えるので、並べて遅くなると、撮る時に出ていたり
  // 消えていたりする。search-solar の到着の知らせで起きた）。消えない時は、そのまま撮る。
  // カメラが止まるのを待つ間に出た知らせ（遅い時は、到着がその間に来る。5 並列で起きた）も、撮る前にもう一度待つ
  // 出ている印が外れた後も、消える動き（150 ms）の間は薄く残るので、透明になるまでを「出ている」とみなす。
  // 開発用のページ（tools/dev/）には知らせの要素が無い
  const toast = () => evalWithin(b, `(() => {
    const el = document.getElementById('toast');
    return !!window.__app?.state && !!el && (!!window.__app.state().toast || getComputedStyle(el).opacity !== '0');
  })()`, 30_000);
  const waitToast = async () => {
    let shown = false;
    for (const t0 = Date.now(); await toast() && Date.now() - t0 < 15_000;) { shown = true; await sleep(250); }
    if (shown) await framesWithin(b, 1, 30_000);       // 消えた後の絵を、1 コマ描かせてから撮る
  };
  await waitToast();
  // 止めた場面は、カメラが止まるまで待ち足す（3 コマ続けて同じ姿勢）。ソフトウェア描画では 1 コマに進む時間が 0.1 秒に
  // 抑えられ（js/app.js の frame）、移る・寄るといった動きが壁時計より遅れて進む。並べて回すと 1 コマがさらに遅くなるので、
  // 決まった時間だけでは、動きの途中を撮ることがある。再生中の場面（cameraPose が null）は、今までどおり決まった時間で撮る。
  // 上限（MOTION_MAX_MS）は、待ち足す全体の時間。コマが描かれないまま読んだ姿勢は、止まった証拠に数えない
  const pose = () => evalWithin(b, 'window.__app?.cameraPose ? window.__app.cameraPose() : null', 30_000);
  let last = await pose();
  if (last !== null) {
    const t0 = Date.now(), left = () => (scene.motionMax ?? MOTION_MAX_MS) - (Date.now() - t0);
    let same = 0, moved = false;
    while (same < 2 && left() > 0) {
      const drawn = await framesWithin(b, 1, left());
      const p = await pose();
      if (p === null) break;
      if (!drawn) { moved = true; break; }
      if (p === last) same++; else { same = 0; moved = true; }
      last = p;
    }
    if (moved) lateMotion.push(`${scene.name}（${((Date.now() - t0) / 1000).toFixed(1)} 秒${same < 2 ? '、止まらなかった' : ''}）`);
  }
  await waitToast();
  return (await b.cdp.send('Page.captureScreenshot', { format: 'png' })).data;
}

/**
 * --still: 撮った後も 20 コマ描かせて撮り直し、絵が変わらないかを見る（撮る時を決める仕組みの確かめ。止めた場面で
 * 絵が変わり続けるなら、cameraPose が拾っていない動きがある）。変わっていたら、後の絵を <名前>-later.png に置く。
 * 場面の判定（check・--state）は、撮った時の状態で先に済ませてから呼ぶ
 */
async function stillCheck(b, scene, shot) {
  const { decodePng, diffImages } = await import('./shotdiff.mjs');
  const pose = () => evalWithin(b, 'window.__app?.cameraPose ? window.__app.cameraPose() : null', 30_000);
  const p0 = await pose();
  const drawn = await framesWithin(b, 20, 60_000);
  const later = (await b.cdp.send('Page.captureScreenshot', { format: 'png' })).data;
  const d = diffImages(decodePng(Buffer.from(shot, 'base64')), decodePng(Buffer.from(later, 'base64')));
  const p1 = await pose();
  stillReport.push(`${scene.name}: ${drawn ? '20 コマ後' : '60 秒のうちに 20 コマ描かれなかった。その時'}の絵の差 ${d.overPct.toFixed(3)} %（カメラ ${p0 === p1 ? '同じ' : '動いた'}${p0 === null ? '・再生中' : ''}）`);
  if (d.overPct > 0) await writeFile(join(SHOTS, `${scene.name}-later.png`), Buffer.from(later, 'base64'));
}

/**
 * 開いてあるブラウザ b で場面を開き、撮って判定する。返すのは、だめだった理由の列と、準備・撮るまでの時間。
 * コンソールと通信は、p0・r0 番目から後を見る（ふだんは開いた時から全部。--watch の 2 回目からは、その回に増えた分だけ）
 */
async function shootScene(b, scene, { p0 = 0, r0 = 0 } = {}) {
  let bootMs = 0, settleMs = 0;
  const failures = [];
  try {
    const open = async (query, shared = false) => {
      await b.cdp.send('Page.navigate', { url: `${ORIGIN}/${scene.page ?? 'index.html'}${query}` });
      // 回収の場面では軌道計算の完了まで待つ。開き直す時は前のページの準備完了を拾わない
      let ready = 'document.documentElement.dataset.ready === "1"';
      if (shared || new URLSearchParams(query).get('mission') === 'splash') ready += ' && window.__app?.mission.active';
      if (shared) ready += ' && new URLSearchParams(location.search).get("mission") === "at"';
      const deadline = Date.now() + 90_000;
      while (Date.now() < deadline) {
        try { if (await b.evaluate(ready)) return; } catch { /* 読み込み中 */ }
        await sleep(250);
      }
      throw new Error('準備完了にならない（90 秒）');
    };
    const tOpen = Date.now();
    await open(scene.query ?? '');
    bootMs = Date.now() - tOpen;
    if (scene.reopenShare) {
      const share = new URLSearchParams(await b.evaluate('window.__app.state().share'));
      assert.ok(share.get('mission') === 'at' && share.has('t'), '日時つきのミッションの共有リンクが無い');
      await open('?' + share, true);
    }
    for (const code of scene.evals ?? []) await b.evaluate(code);
    if (scene.before) await b.evaluate(`(${scene.before})()`);
    const tSettle = Date.now();
    const data = await settle(b, scene);
    settleMs = Date.now() - tSettle;
    await writeFile(join(SHOTS, `${scene.name}.png`), Buffer.from(data, 'base64'));
    // 判定は、撮った時の状態で（--still の追加の描画より前に読む）
    const state = await b.evaluate('window.__app ? window.__app.state() : null');
    if (opt.state) console.log(`    state ${scene.name}: ${JSON.stringify(state)}`);
    if (scene.check) {
      const why = state ? scene.check(state) : '状態を読めない（window.__app が無い）';
      if (why) failures.push(why);
    }
    if (opt.still) await stillCheck(b, scene, data);
  } catch (e) {
    failures.push(`例外: ${e.message}`);
  }
  // 途中で例外になった時も、コンソールと通信を集める（読み込みのエラーが原因のことがある）
  const bad = b.problems.slice(p0).filter(p => !EXPECTED.test(p));
  for (const p of bad) failures.push(`コンソール: ${p.slice(0, 600)}`);
  const outside = b.requests.slice(r0).filter(u => !u.startsWith(ORIGIN) && !u.startsWith('data:') && !u.startsWith('blob:') && u !== 'about:blank');
  for (const u of outside) failures.push(`外部への通信: ${u}`);
  return { failures, bootMs, settleMs };
}

async function runScene(chromiumPath, scene) {
  const t0 = Date.now();
  const b = await openBrowser(chromiumPath, scene.size ?? opt.size);
  let r;
  try { r = await shootScene(b, scene); } finally { await b.close(); }
  const { failures, bootMs, settleMs } = r;
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  // 並べて回すと、ほかの場面の出力と混ざらないよう、1 場面ぶんを 1 回で書く
  if (failures.length) {
    console.log([`NG  ${scene.name}（${scene.what}、${sec} 秒）`, ...failures.map(f => `      ${f}`)].join('\n'));
  } else {
    console.log(`OK  ${scene.name}（${scene.what}、${sec} 秒。うちページの準備 ${(bootMs / 1000).toFixed(1)}・撮るまで ${(settleMs / 1000).toFixed(1)}）→ shots/${scene.name}.png`);
  }
  return failures.length === 0;
}

/** --watch で見るファイル（ページが読むものだけ）。変わったかは、大きさと更新時刻で見る */
const WATCHED = ['index.html', 'css', 'js', 'vendor', 'data', 'textures', 'tools/dev'];
async function snapshotFiles() {
  const m = new Map();
  for (const top of WATCHED) {
    const base = join('/work', top);
    let names;
    try { names = (await stat(base)).isDirectory() ? (await readdir(base, { recursive: true })).map(n => join(base, n)) : [base]; } catch { continue; }
    for (const f of names) {
      try { const s = await stat(f); if (s.isFile()) m.set(f, `${s.size}:${s.mtimeMs}`); } catch { /* 消えた */ }
    }
  }
  return m;
}
const changedFiles = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter(f => a.get(f) !== b.get(f)).map(f => f.slice('/work/'.length));

async function watchScene(chromiumPath, scene) {
  const STOP = join(SHOTS, '.watch-stop'), IDLE_MS = 20 * 60_000;
  await rm(STOP, { force: true });
  // 1 回の撮影の上限（ページが応答しなくなっても、ここで終わる。止まったままコンテナが残らないように）
  const SHOT_MAX_MS = 5 * 60_000;
  const stopRequested = async () => {
    if (!(await stat(STOP).then(() => true, () => false))) return false;
    await rm(STOP, { force: true });
    console.log('止めました（.watch-stop）');
    return true;
  };
  const b = await openBrowser(chromiumPath, scene.size ?? opt.size);
  try {
    for (let n = 1; ; n++) {
      const t0 = Date.now();
      // 比べる基準は、撮る前に取る（撮っている間に保存された変更も、次の撮り直しに拾う）
      let before = await snapshotFiles();
      // 前のページの「準備完了」を拾わないよう、空のページを挟む
      if (n > 1) await b.cdp.send('Page.navigate', { url: 'about:blank' });
      const since = n > 1 ? { p0: b.problems.length, r0: b.requests.length } : {};
      const r = await Promise.race([shootScene(b, scene, since), sleep(SHOT_MAX_MS).then(() => null)]);
      if (!r) { console.log(`撮影が ${SHOT_MAX_MS / 60_000} 分で終わらないので、止めます`); return; }
      const { failures, bootMs, settleMs } = r;
      const head = `${n} 回目 ${failures.length ? 'NG' : 'OK'}  ${scene.name}（${((Date.now() - t0) / 1000).toFixed(1)} 秒。うちページの準備 ${(bootMs / 1000).toFixed(1)}・撮るまで ${(settleMs / 1000).toFixed(1)}）→ shots/${scene.name}.png`;
      console.log([head, ...failures.map(f => `      ${f}`)].join('\n'));
      console.log('ファイルが変わるのを待っています（止めるには shots/.watch-stop を置く）');
      for (const idle0 = Date.now(); ;) {
        let now = await snapshotFiles();
        if (changedFiles(before, now).length) {
          // 書き終わるまで待つ（続けて変わる間は待ち足す。その間も、止める知らせは見る）
          for (let prev = now; ; prev = now) {
            await sleep(400);
            if (await stopRequested()) return;
            now = await snapshotFiles();
            if (!changedFiles(prev, now).length) break;
          }
          console.log(`変わったファイル: ${changedFiles(before, now).slice(0, 8).join(', ')}`);
          break;
        }
        await sleep(500);
        if (await stopRequested()) return;
        if (Date.now() - idle0 > IDLE_MS) { console.log('20 分変わらなかったので終わります'); return; }
      }
    }
  } finally { await b.close(); }
}

await mkdir(WORK, { recursive: true });
const server = createStaticServer('/work');
await new Promise(resolve => server.listen(PORT, '127.0.0.1', resolve));
const chromiumPath = await findChromium();
if (opt.watch) {
  if (scenes.length !== 1) { console.error(`--watch は場面を 1 つだけ選ぶ（--only か --shot で。いまは ${scenes.length} 個）`); process.exit(2); }
  if (opt.still) { console.error('--watch と --still は一緒に使えない'); process.exit(2); }
  await watchScene(chromiumPath, scenes[0]);
  server.close();
  process.exit(0);
}
// 場面を opt.jobs 個ずつ並べて回す（Chromium は場面ごとに別。待つ場面が長いものから始めて、終わりの待ちを減らす）
const t0 = Date.now();
const queue = opt.jobs > 1 ? [...scenes].sort((a, b) => (b.wait ?? 1500) - (a.wait ?? 1500)) : [...scenes];
let ng = 0;
await Promise.all(Array.from({ length: Math.min(opt.jobs, queue.length) }, async () => {
  for (let scene; (scene = queue.shift());) if (!(await runScene(chromiumPath, scene))) ng++;
}));
server.close();
if (lateLoads.length) console.log(`\n決まった時間の後も読み込みが残っていて、待ち足した場面: ${lateLoads.join(', ')}`);
if (lateMotion.length) console.log(`\n決まった時間の後も、カメラが動いていて待ち足した場面: ${lateMotion.join(', ')}`);
if (stillReport.length) console.log(`\n撮った後の絵の変化（--still）:\n  ${stillReport.join('\n  ')}`);
console.log(`\n画面の確認: ${scenes.length - ng} / ${scenes.length} 場面 OK${ng ? `、NG ${ng}` : ''}（${((Date.now() - t0) / 1000).toFixed(0)} 秒、${opt.jobs} 並列）`);
assert.ok(true);
process.exit(ng ? 1 : 0);
