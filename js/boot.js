// 起動の見張り（モジュールではない普通のスクリプト。ES モジュールが動かない環境でも、これだけは動く）。
// 本体（js/main.js）が読めなかった時に、理由と対処を画面に出す。
(function () {
  'use strict';
  var msg = document.getElementById('bootMsg');
  function show(html) { if (msg) msg.innerHTML = html; }

  if (location.protocol === 'file:') {
    // ES モジュールは file:// からは読めない（ブラウザの決まり）。配信の仕方を案内する
    show('このページは、ファイルを直接開いた状態（<code>file://</code>）では動きません。<br>'
      + 'リポジトリのフォルダーで <code>bash scripts/serve.sh</code> を実行して、'
      + '<code>http://127.0.0.1:8000/</code> を開いてください。<br>'
      + '（Docker を使わない場合は、このフォルダーを配信する静的サーバーなら何でも構いません）');
    return;
  }
  // 本体が 20 秒たっても立ち上がらなければ、読み込みに失敗したとみなす
  var timer = setTimeout(function () {
    if (document.documentElement.dataset.ready !== '1') {
      show('読み込みに時間がかかっています。通信の状態を確かめて、ページを読み込み直してください。');
    }
  }, 20000);
  window.addEventListener('error', function (e) {
    if (document.documentElement.dataset.ready === '1') return;
    clearTimeout(timer);
    show('起動できませんでした。<br><span style="font-size:12px">' + String(e.message || '不明なエラー').replace(/[<>&]/g, '') + '</span><br>'
      + '新しいブラウザ（Chrome・Edge・Firefox・Safari の最近の版）で開いてください。WebGL 2 が要ります（ブラウザの設定でハードウェアの描画を切っていると使えないことがあります）。');
  });
})();
