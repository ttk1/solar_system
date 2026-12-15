// 読み込み・計算の途中かどうかを数える（画像・データ・モジュールの読み込み、ミッションの軌道の計算）。
// 画面の確認（tools/e2e.mjs）が、これが 0 になり、絵が止まってから撮る（決まった時間だけ待つより早く、読み込みの途中も撮らない）。
// 絵に効く非同期の処理を足したら、始めた時に同期で track() に渡す（後から始まる処理は、待つ側から見えない）。

let pending = 0;

/** 終わるまで「途中」と数える。渡した promise をそのまま返す */
export function track(promise) {
  pending++;
  const done = () => { pending--; };
  promise.then(done, done);
  return promise;
}

/** 途中の数 */
export function busyCount() { return pending; }
