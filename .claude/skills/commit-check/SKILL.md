---
name: commit-check
description: 太陽系シミュレーター（solar_system）でコミットする前の確認（絶対パス・ホスト名・個人情報・秘密情報・管理外のファイルの混入、文書の更新漏れ、クレジットの書き漏れ、実行ビット）と、コミットメッセージの形式（deps:・review: の決まった件名を含む）。git commit の前に必ず使う。
---

# コミット前の確認

いつコミット・push してよいかは `CLAUDE.md` の「コミット・push」（まとまった作業を任された時は、区切りごとにコミットしてよい。push は頼まれた時に、確認してから）。**このリポジトリは公開している。入ったものは取り消せない前提で見る。**

git のフック（`.githooks/` → `scripts/check-secrets.sh`）は、形で分かるもの（鍵・トークンの形、ホームディレクトリのパス、メールアドレス、`.env`・`HANDOFF.md`・`shots/`・`node_modules/` の中身、大きすぎるファイル）だけを止める。ここでは、フックで拾えないものを目で見る。

## 手順

1. フックが有効かは、セッションの始めの hook の警告で分かる。**警告が無ければ、`git config core.hooksPath` は打たない**（読むだけでもユーザーに許可の確認が出る。ユーザーの指示、2026-12-15）。警告があった時は、ユーザーに確認してから `git config core.hooksPath .githooks`。どちらの時も、下の 4 で `sh scripts/check-secrets.sh --staged` を、6 の前に `sh scripts/check-secrets.sh --message <ファイル>` を手で通す（フックが動いていなくても、同じ検査が効くように）。このクローンだけの禁止語（`.git/info/private-terms`）は、置いてあれば検査が使う。無くてもよい（ホスト名と OS のユーザー名は、下の 4 で見る）。中身は報告に書かない。
2. 物差しを通す（`CLAUDE.md` の「改善の進め方」）: `bash scripts/test.sh`、`bash scripts/e2e.sh`。フック・hook・`.claude/settings.json` を変えた時は `bash scripts/test-hooks.sh`。見た目を変えた時は `visual-check` スキル。結果を読んでから、別のコマンドでコミットする（つなげると、落ちたままコミットしてしまう）。文書とスキルだけの変更なら、`test.sh`・`e2e.sh` は省いてよい。中以上の変更は、別のモデルのレビューも済ませる（`CLAUDE.md` の「モデルと effort の選び方」）。
3. ステージする。`git add -f` は使わない。新しいスクリプト（`scripts/*.sh`・`.githooks/*`・`.claude/hooks/*.sh`）には実行ビットを付ける。

   ```sh
   git add --chmod=+x <新しいスクリプト>
   git ls-files -s scripts .githooks .claude/hooks | grep -v '^100755' | grep '\.sh$\|githooks/'   # 何も出なければよい
   ```

4. 先に `sh scripts/check-secrets.sh --staged` を通す（値を表示しない。終了コード 2 は「検査できなかった」で、合格ではない）。通ってから、広めの候補を出して 1 行ずつ見る（こちらは一致した行をそのまま表示する。判定はしない。誤検知を含む）。

   ```sh
   git diff --cached -U0 -- . ':!vendor' | grep -n -i -E '^\+(.*(/Users/|/home/|@[a-z0-9-]+\.[a-z]+|token|password|secret|api[_-]?key)|(.*[^a-z])?[a-z]:[/\\])'
   git diff --cached -- . ':!vendor' | grep -n -i -F -e "$(hostname)" -e "$USERNAME"
   ```

   ドライブの文字（`C:/`）は、前が英字でない時だけ拾う（`https://` に毎回当たらないように）。`vendor/` は圧縮したコードで候補が大量に出るので外す（中身は `scripts/test.sh` のハッシュの照合で見る）。誤検知は、何が引っかかってなぜ問題ないかをユーザーに伝える。このリポジトリでよく出る誤検知: 説明用の `C:/Users/...`、`noreply@` の Co-Authored-By、HORIZONS の URL の `CENTER='500@399'`、クレジットの作者の名前と URL、コードの中の `token` という語、フックとそのテストの中のパターン、コンテナの中のパス（`/home/pwuser`・`/work`）。
5. 下の「目で見るもの」を確かめる。
6. コミットする。メッセージは既存の履歴に合わせて日本語で `<対象>: <やったこと>`（例: `地表モード: 昼の空を描く`、`物理: 地球の自転を恒星時に合わせる`、`README: 操作方法を更新`、`env: フックのテストに例を足す`）。本文には理由を書く。物理・暦の結果が変わる変更（イベントの日時、精度のテストの数字）は、本文にそう書く。複数行は Write ツールでリポジトリの外の一時ファイルに書いて `git commit -F <ファイル>` で渡す（渡す前に `grep -n -i -F -e "$(hostname)" -e "$USERNAME" <ファイル>` で、何も出ないことを見る）。末尾に Co-Authored-By を付ける。フックが止めたら原因を直す（`--no-verify` は使わない）。**`git commit` は、Bash ツールのシェルから直に打つ**（前に `timeout`・`env`・`bash -c` を挟まない・スクリプトの中から打たない。署名に SSH エージェントを使っていると、git との間に別のプログラムが挟まるたびに承認を求められることがある）。署名の認証で止まることがあるので、時間切れは同じシェルの中で付ける:

   ```sh
   git commit -q -F <ファイル> & p=$!; ( sleep 75; kill $p 2>/dev/null ) & w=$!; wait $p; rc=$?; kill $w 2>/dev/null; echo "commit rc=$rc"
   ```

   時間切れ（rc が 0 でなく、`git log -1` が変わっていない）になったら、そのコミットだけ `git commit --no-gpg-sign -F <ファイル>` で署名なしにして作業を続け、報告に書く（push の前に、ユーザーがいる時にまとめて署名し直す。ユーザーの指示、2026-12-13。`git rebase --force-rebase --gpg-sign <いちばん古い署名なしの親>`。後のコミットの ID も全部変わるので、まだ push していない、一直線に並ぶコミットだけに使う）。署名が付いたかは `git cat-file -p HEAD` に `gpgsig` の行があるかで見る（`git log` の `%G?` は、検証の設定が無い環境では当てにならない）。
   - 決まった形の件名（`.claude/hooks/doc_reminder.sh` が、この件名で前回を探す）: 依存の見直しは `deps: …`（上げなかった時も `deps: 見直し（上げるものなし）` を `git commit --allow-empty` で残す）、定期レビューは `review: …`。ふつうのコミットの件名を、この 2 つで始めない。
7. `git log -1 --format='%B'` で、件名が崩れていないか確かめる。
8. `HANDOFF.md`（管理外）の「未コミットの変更」「次にやること」を直す。
9. push を頼まれた時: `git log origin/main..HEAD --oneline` と `git diff --stat origin/main..HEAD` で出ていくものをユーザーに見せ、確認を取ってから push する。公開先にそのまま反映される（GitHub Pages を使っている場合）ことを伝える。

## 目で見るもの

| 見るもの | 入れてはいけないもの | 問題ないもの |
| --- | --- | --- |
| 文書・コメント・コミットメッセージ | ホームディレクトリのパス、この PC のホスト名、氏名・メールアドレス、会話の経緯、ユーザーの個人的な事情（PC の状態など）、サブエージェントへの指示文の写し | `bash scripts/…` の形のコマンド、`C:/Users/...` のように伏せたパス、コンテナの中のパス、公開先のリポジトリの持ち主の名前、「（ユーザーの指示、日付）」の形の決定の記録 |
| 貼ったログ・再現の手順 | 絶対パス・ホスト名の入った行 | 伏せた後の出力、件数・時間 |
| 新しい画像・データ・ライブラリのファイル | 出所とライセンスを確かめていないもの、README のクレジットに無いもの、`update-dependencies` スキルを通していない同梱物の変更 | クレジットに書いた、ライセンスの分かっているもの |
| `index.html`・`js/`・`css/` | 外部の URL を読む所（`fetch`・`<script src>`・`<link href>`・`import`・画像の URL）、インラインのスクリプト、CSP を緩める変更、解析・広告のタグ | 同じオリジンの相対パス、README やコメントの中の説明用の URL |
| `README.md` に載せる画像 | URL バー・パス・ほかのタブ・通知の写ったスクリーンショット | アプリの描画だけが写ったもの（載せる前にユーザーに確認する） |
| `CLAUDE.md` | 変わりやすい値（版・ダイジェスト・ハッシュ・件数） | 正本の場所 |
| `shots/`・`HANDOFF.md`・`.env`・`.claude/settings.local.json`・`node_modules/` | ステージされていること自体 | — |
| `vendor/`・`scripts/_images.sh` | 手で書き換えた同梱物、`update-dependencies` スキルを通していない版・ダイジェストの変更 | スキルの手順で確かめた変更（`SHA256SUMS` と `vendor/three/README.md` も一緒に変わっている） |
| コミットの単位 | メッセージの `<対象>` と関係ない変更 | — |

## 文書の更新

コミットの前に、`CLAUDE.md` の「文書の役割」の表に照らして、今回の変更で古くなった文書が無いか確かめる（機能を足した・変えたなら `README.md`、構成・確かめ方・設計判断なら `docs/implementation.md`、取り込む元や対策なら `docs/security.md`）。済んだ項目は `TODO.md` から消す。
