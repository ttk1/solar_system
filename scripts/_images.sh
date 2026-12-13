# 使う Docker イメージの正本（版とダイジェストで固定）。scripts/*.sh が source する。
#
# どちらも「手元にあるものだけ」を使う（docker run には必ず --pull never を付ける。黙って取りに行かない）。
# 上げる時は update-dependencies スキルの手順で: レジストリで push 日が 7 日より前であることを確かめ、
# ダイジェストを指定して pull し、ここを書き換えて、test と e2e を通す。
#
# pushed: 固定した時点で、どちらも push から 7 日以上たっていることを確かめてある（2026-12-13）。

# テスト・静的サーバー・データ生成（Node の標準ライブラリだけを使う。npm の依存は入れない）
NODE_IMAGE='node:24-alpine@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1'

# 画面の確認（中の Chromium を、npm のパッケージなしで CDP から直接操作する）
PW_IMAGE='mcr.microsoft.com/playwright:v1.63.0-noble@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27'

# コンテナに付けるラベル（停止したまま残ったものを hook が見つけるのに使う）
DOCKER_LABEL='solar_system=1'
