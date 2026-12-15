#!/usr/bin/env bash
# コミット前の検査（scripts/check-secrets.sh と .githooks/）と、Claude Code の hook（.claude/hooks/）のテスト。
# 使い捨てのリポジトリを一時ディレクトリに作って試す（このリポジトリの index や設定には触らない）。
# パターンや除外を変えた時は、ここに例を足してから通す。ホストの bash と git だけで動く（コンテナは起動しない）。
#
#   bash scripts/test-hooks.sh     NG が 1 つでもあれば 1 で終わる
#
# 止めるべき文字列の例は、このファイル自身がフックに止められないよう、引用符で途中を切って書いてある。
set -u

# 外側: 自分をもう一度呼び、結果の行（OK / NG / 見出し）だけを出して、NG の有無を終了コードにする
if [ "${TEST_HOOKS_INNER:-}" != 1 ]; then
  out=$(TEST_HOOKS_INNER=1 bash "$0" 2>&1)
  # 途中で落ちたら、NG が 1 つも出ていなくても合格にしない
  printf '%s\n' "$out" | grep -q -x '== 最後まで動いた' || out="$out
NG   テストが途中で止まった: $(printf '%s\n' "$out" | tail -n 1)"
  out=$(printf '%s\n' "$out" | grep -E '^(OK|NG|==)')
  printf '%s\n' "$out"
  n=$(printf '%s\n' "$out" | grep -c '^NG')
  echo "合計: NG ${n} 件"
  [ "$n" -eq 0 ]
  exit
fi

REPO=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
cd "$T" || exit 1
# 署名はしない（グローバルの設定を引き継ぐと、コミットのたびに署名の道具のダイアログが出て止まる。使い捨てのリポジトリだけの設定）
git init -q . && git config user.name t && git config user.email t@example.com && git config core.hooksPath .githooks \
  && git config commit.gpgsign false && git config tag.gpgsign false
mkdir -p .githooks scripts .claude/hooks .claude/skills/update-dependencies .claude/skills/repo-review docs js textures vendor/three shots
cp "$REPO"/.githooks/* .githooks/
cp "$REPO"/scripts/check-secrets.sh "$REPO"/scripts/test-hooks.sh scripts/
cp "$REPO"/.claude/hooks/*.sh .claude/hooks/
cp "$REPO"/.claude/settings.json .claude/ 2>/dev/null
echo skill > .claude/skills/update-dependencies/SKILL.md
echo skill > .claude/skills/repo-review/SKILL.md
echo "# doc" > CLAUDE.md
echo "# impl" > docs/implementation.md
printf 'shots/\n' > .gitignore

judge() { # $1 = 期待 (pass|block), $2 = 説明, $3 = 止めた規則の名前（block の時。別の理由で止まったものを合格にしない）。$out・$rc を見る
  if { [ "$1" = pass ] && [ $rc = 0 ]; } || { [ "$1" = block ] && [ $rc = 1 ] && [ -n "${3:-}" ] && [[ "$out" == *": $3"* ]]; }; then
    echo "OK   [$1] $2"
  else
    echo "NG   [$1 のはずが rc=$rc] $2"; printf '%s\n' "$out" | head -8
  fi
}
expect() { # 引数は judge と同じ。直前にステージしたものでフックを走らせる
  out=$(sh scripts/check-secrets.sh --staged 2>&1); rc=$?
  judge "$@"
  git reset -q; rm -f probe.txt
}
expect_msg() { # 引数は judge と同じ。msg.txt をコミットメッセージとして検査する
  out=$(sh scripts/check-secrets.sh --message msg.txt 2>&1); rc=$?
  judge "$@"
}
probe() { printf '%s\n' "$1" > probe.txt; git add probe.txt; }

echo "== pre-commit: 通すもの"
git add -A; expect pass "フック自身・hook・このテスト・設定をステージ（自分のパターンに当たらない）"
probe 'Co-Authored-By: Claude <noreply@anthropic.com>'; expect pass "noreply のアドレス"
probe 'マウントの Windows 側は C:/Users/... の形で書く'; expect pass "説明用の C:/Users/..."
probe 'NODE_IMAGE=node:24-alpine@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1'; expect pass "イメージのダイジェスト"
probe '8da856fd9ddfe38fdb286da04bc1d85f3bf108bf083e0eac71cd276ec6674030  three.core.js'; expect pass "SHA256SUMS の行"
probe 'integrity: sha512-LC28VFtjbOyEu5b93K0bNRLw1rQlMJ85lilKsYj6dgTu+7i17W+JCCEbvrpmNHF1F3NAUqDSWq50UD7w9H2xQw=='; expect pass "レジストリの integrity"
probe "https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='399'&EPHEM_TYPE='VECTORS'&CENTER='500@399'&TLIST='2451544.5'&OUT_UNITS='KM-S'"; expect pass "HORIZONS の URL（CENTER='500@399'）"
probe '- 地球の地表テクスチャ: [Solar System Scope](https://www.solarsystemscope.com/textures/)（CC BY 4.0）'; expect pass "クレジットの URL"
probe '- 星座線: [d3-celestial](https://github.com/ofrohn/d3-celestial)（Olaf Frohn, BSD-3-Clause）'; expect pass "クレジットの作者の名前と GitHub の URL"
probe "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; img-src 'self' data: blob:\">"; expect pass "CSP の meta"
probe 'const tokens = line.split(/\s+/); // 行をトークンに分ける'; expect pass "コードの中の token という語"
probe 'Error: page crashed at /home/pwuser/.cache/x (file:///work/tools/e2e.mjs:10)'; expect pass "コンテナの利用者のホーム（/home/pwuser）"
probe '@media (pointer: coarse){ #hint .mouse { display:none; } }'; expect pass "CSS の @media"
if [ -f "$REPO/vendor/three/three.core.js" ]; then
  cp "$REPO"/vendor/three/* vendor/three/ 2>/dev/null; git add vendor; expect pass "同梱の Three.js（配布のコードが規則に当たらない）"; rm -rf vendor/three/*
fi
probe 'ok'; head -c 4600000 /dev/zero > textures/8k_x.jpg; git add textures/8k_x.jpg; expect pass "textures/ の 4.6 MB の画像"; rm -f textures/8k_x.jpg
probe 'ok'; head -c 1600000 /dev/zero | tr '\0' 'a' > vendor/three/x.js; git add vendor/three/x.js; expect pass "vendor/three/ の 1.6 MB の JS"; rm -f vendor/three/x.js

echo "== pre-commit: 止めるもの"
HOME_RULE='ホームディレクトリの絶対パス'; PATH_RULE='追跡してはいけないパス'; SIZE_RULE='大きすぎるファイル'
probe 'path: C:/Users/'"alice/git/x"; expect block "Windows のホーム" "$HOME_RULE"
probe 'path: C:\Users\'"alice"'\git'; expect block "Windows のホーム（バックスラッシュ）" "$HOME_RULE"
probe 'cd /c/Users/'"alice/git"; expect block "Git Bash のホーム" "$HOME_RULE"
probe 'log: /home/'"alice/run.log"; expect block "Linux のホーム" "$HOME_RULE"
probe 'log: /home/'"nodex/run.log"; expect block "node で始まる別のユーザーのホーム" "$HOME_RULE"
probe 'contact: someone'"@"'gmail.com'; expect block "メールアドレス" 'メールアドレス'
probe 'key: sk-ant-'"api03-abcdefgh12345678"; expect block "Anthropic の API キーの形" 'API キー（sk- 形式）'
probe 'gh''p_'"abcdefghijklmnopqrstuvwxyz0123456789"; expect block "GitHub のトークンの形" 'GitHub のトークン'
probe 'np''m_'"abcdefghijklmnopqrstuvwxyz0123456789"; expect block "npm のトークンの形" 'npm のトークン'
probe 'AIza''Sy'"abcdefghijklmnopqrstuvwxyz0123456"; expect block "Google の API キーの形" 'Google の API キー'
probe 'xo''xb-'"123456789012-abcdefghijkl"; expect block "Slack のトークンの形" 'Slack のトークン'
probe 'password = "'"hunter2hunter2hunter2"'"'; expect block "キーの代入" 'キーの代入'
probe 'fetch("https://example.com/api?api_'"key=abcdef1234567890"'")'; expect block "URL に付けたキー" 'URL に付けたキー'
probe '-----BEGIN OPENSSH PRIVATE'" KEY-----"; expect block "秘密鍵" '秘密鍵'
probe 'ok'; printf 'x\n' > HANDOFF.md; git add -f HANDOFF.md; expect block "HANDOFF.md" "$PATH_RULE"; rm -f HANDOFF.md
probe 'ok'; printf 'A=1\n' > .env; git add -f .env; expect block ".env" "$PATH_RULE"; rm -f .env
probe 'ok'; printf 'x\n' > shots/a.png; git add -f shots/a.png; expect block "shots/ の中身" "$PATH_RULE"; rm -f shots/a.png
probe 'ok'; mkdir -p node_modules/x; printf 'x\n' > node_modules/x/index.js; git add -f node_modules/x/index.js; expect block "node_modules/ の中身" "$PATH_RULE"; rm -rf node_modules
probe 'ok'; printf '{}\n' > .claude/settings.local.json; git add -f .claude/settings.local.json; expect block "settings.local.json" "$PATH_RULE"; rm -f .claude/settings.local.json
probe 'ok'; head -c 1000001 /dev/zero | tr '\0' 'a' > js/big.js; git add js/big.js; expect block "1 MB を超えるファイル" "$SIZE_RULE"; rm -f js/big.js
probe 'ok'; head -c 2000001 /dev/zero | tr '\0' 'a' > vendor/three/big.js; git add vendor/three/big.js; expect block "vendor/three/ の 2 MB を超える JS" "$SIZE_RULE"; rm -f vendor/three/big.js
probe 'ok'; head -c 16000001 /dev/zero > textures/16k_x.jpg; git add textures/16k_x.jpg; expect block "textures/ の 16 MB を超える画像" "$SIZE_RULE"; rm -f textures/16k_x.jpg
probe 'ok'; head -c 1000001 /dev/zero | tr '\0' 'a' > textures/big.txt; git add textures/big.txt; expect block "textures/ の画像でない 1 MB 超のファイル" "$SIZE_RULE"; rm -f textures/big.txt

echo "== このクローンだけの禁止語 (.git/info/private-terms)"
probe 'host my''-desk''top-42 で確かめた'; expect pass "禁止語のファイルが無ければ通る"
mkdir -p .git/info; printf '# この PC のホスト名\n\nmy''-desk''top-42\n' > .git/info/private-terms
probe 'host my''-desk''top-42 で確かめた'; expect block "禁止語に書いた文字列" 'このクローンの禁止語'
probe 'host other で確かめた'; expect pass "禁止語に無い文字列"
printf '# この PC のホスト名\r\n\r\nmy''-desk''top-42\r\n' > .git/info/private-terms
probe 'host my''-desk''top-42 で確かめた'; expect block "禁止語のファイルが Windows の改行でも拾う" 'このクローンの禁止語'
probe 'host other で確かめた'; expect pass "Windows の改行の空行が、全部の行に当たらない"
rm -f .git/info/private-terms

echo "== commit-msg"
printf 'UI: 速度プリセットを足す\n\n# 見出しの行\n' > msg.txt
expect_msg pass "ふつうのメッセージ"
# # で始まる行は、git commit -F では消えずに残るので、見る
printf 'UI: 速度プリセットを足す\n\n# comment C:/Users/'"alice"'\n' > msg.txt
expect_msg block "# の行に入ったホームのパス" "$HOME_RULE"
out=$(sh scripts/check-secrets.sh --message no-such-file 2>&1); rc=$?
[ $rc = 2 ] && [[ "$out" == *"メッセージが読めない"* ]] && echo "OK   検査できない時は合格にしない（2 で終わる）" || echo "NG   検査できないのに、2 で終わらない（rc=$rc）"
printf 'ミッション: アルテミス II の再現を足す\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n' > msg.txt
expect_msg pass "Co-Authored-By の付いたメッセージ"
printf 'fix: C:/Users/'"alice"'/git に合わせる\n' > msg.txt
expect_msg block "ホームのパスの入ったメッセージ" "$HOME_RULE"
rm -f msg.txt

echo "== docker_guard (PreToolUse)"
guard() { # $1 = 期待 (pass|block), $2 = コマンド（改行を含んでよい）, $3 = 説明の欄（省略可）
  js=$(printf '%s' "$2" | sed 's/\\/\\\\/g; s/"/\\"/g' | sed ':a;N;$!ba;s/\n/\\n/g')
  printf '{"tool_name":"Bash","tool_input":{"command":"%s","description":"%s"}}' "$js" "${3:-}" | bash .claude/hooks/docker_guard.sh >/dev/null 2>&1; rc=$?
  label=$(printf '%s' "$2" | tr '\n' ' ')
  if { [ "$1" = pass ] && [ $rc = 0 ]; } || { [ "$1" = block ] && [ $rc = 2 ]; }; then echo "OK   [$1] $label"; else echo "NG   [$1 のはずが rc=$rc] $label"; fi
}
guard pass 'bash scripts/test.sh'
guard pass 'bash scripts/e2e.sh --only boot'
guard pass 'bash scripts/serve.sh'
guard pass 'MSYS_NO_PATHCONV=1 docker run --rm --pull never --network none -v "C:/x:/work:ro" node:24-alpine node --check /work/js/main.js'
guard pass 'docker run -d --rm --pull=never --label solar_system=1 --name x node:24-alpine sleep 1'
guard pass 'docker ps -a && docker rm x'
guard pass 'docker compose run --rm test'
guard pass 'git log --oneline'
guard pass 'docker image ls --digests | grep node'
guard pass "docker run --rm --pull never -e 'PAT=a|b' node:24-alpine true"
guard pass 'docker run \
  --rm --pull never node:24-alpine true'
guard pass 'docker run `
  --rm --pull never node:24-alpine true'
guard pass 'docker pull node:24-alpine@sha256:ebfe2f90462722a7a4de65e91990e97fe0d401c70e0e762c5b53302f905ec1c1'
guard block 'docker run --name x --pull never node:24-alpine node -v'
guard block 'MSYS_NO_PATHCONV=1 docker run -d -v a:/b node:24-alpine sh'
guard block 'docker container run node:24-alpine true'
guard block 'docker compose run test'
guard block 'docker run --rm --pull never a true && docker run b true'
guard block 'docker run --rmi --pull never a true'
guard block 'docker run --rm python:3.13-slim true'
guard block 'docker.exe run --name x --pull never node:24-alpine true'
guard block 'docker --context default run --pull never node:24-alpine true'
guard block 'docker --debug run --pull never node:24-alpine true'
guard block 'docker create node:24-alpine'
guard block 'docker compose up -d'
guard block 'docker run --pull never node:24-alpine true' '--rm を付けて動かす'
guard block "bash -c 'docker run --pull never node:24-alpine true'"
guard block 'docker build --no-cache -t x:latest .'
guard block 'docker buildx build -t x .'
guard block 'docker image build -t x .'
guard block 'docker compose pull'
guard block 'docker compose build'
guard block 'docker run --rm x'
guard pass 'docker run --rm --pull never x'

echo "== doc_reminder (Stop)"
git add -A && git commit -q -m "init" || echo "NG   使い捨てのリポジトリに最初のコミットを作れない（フックが止めた?）"
export CLAUDE_PROJECT_DIR="$T"
hook() { printf '{"session_id":"s1","stop_hook_active":%s}' "${2:-false}" | bash .claude/hooks/doc_reminder.sh "$1"; }
hook start >/dev/null
[ -z "$(hook stop)" ] && echo "OK   変更が無ければ止めない" || echo "NG   変更が無いのに止めた"
echo 'export const a = 1;' > js/x.js
hook stop | grep -q '"block"' && echo "OK   コードだけ変えたら止める" || echo "NG   コードだけ変えたのに止めない"
[ -z "$(hook stop)" ] && echo "OK   同じ差分では 2 回止めない" || echo "NG   同じ差分で 2 回止めた"
echo 'export const a = 2;' > js/x.js
[ -z "$(hook stop true)" ] && echo "OK   stop_hook_active の時は止めない" || echo "NG   stop_hook_active でも止めた"
echo '- モジュール x' >> docs/implementation.md
[ -z "$(hook stop)" ] && echo "OK   文書を直したら止めない" || echo "NG   文書を直したのに止めた"
printf 'x\n' > shots/boot.png
[ -z "$(hook stop)" ] && echo "OK   スクリーンショットだけなら止めない" || echo "NG   スクリーンショットで止めた"
printf '# 状態\n' > HANDOFF.md
[ -z "$(hook stop)" ] && echo "OK   HANDOFF.md だけなら止めない" || echo "NG   HANDOFF.md で止めた"
rm -f HANDOFF.md
echo 'export const a = 3;' > js/x.js
hook stop | grep -q '"block"' && echo "OK   文書の後にコードを変えたら、また止める" || echo "NG   文書の後にコードを変えたのに止めない"
echo '- モジュール x の続き' >> docs/implementation.md
[ -z "$(hook stop true)" ] && echo "OK   止めた直後（文書を直した）は通す" || echo "NG   止めた直後に止めた"
echo 'export const a = 4;' > js/x.js
hook stop | grep -q '"block"' && echo "OK   止めた直後に文書を直した後、コードだけ変えたら止める" || echo "NG   止めた直後に文書を直した後、コードだけ変えたのに素通りした"
out=$(hook stop false; echo 'export const a = 5;' > js/x.js; hook stop)
printf '%s' "$out" | sed -n 's/.*"reason": *"\(.*\)"}$/\1/p' | grep -q '"' && echo "NG   止める理由の JSON が壊れている" || echo "OK   止める理由が JSON の文字列に収まっている"
# 文書だけを先に直したターンの後で、コードだけを変えたら止める
git add -A && git commit -q -m "ここまで"
[ -z "$(git status --porcelain)" ] || echo "NG   準備: 変更の無い所から始められない（コミットが止まった?）"
hook2() { printf '{"session_id":"s4"}' | bash .claude/hooks/doc_reminder.sh "$1"; }
hook2 start >/dev/null; echo '- 文書だけ' >> docs/implementation.md
[ -z "$(hook2 stop)" ] && echo "OK   文書だけを変えたら止めない" || echo "NG   文書だけを変えたのに止めた"
echo 'export const a = 6;' > js/x.js
hook2 stop | grep -q '"block"' && echo "OK   文書を先に直していても、後のコードの変更で止める" || echo "NG   文書を先に直したら、後のコードの変更を素通りした"
# 変更が多くても時間内に終わる（ファイルごとに git を起動していた頃は 60 個で 5〜6 秒）
for i in $(seq 1 200); do echo "x$i" > "js/many_$i.js"; done
t0=$(date +%s); hook stop >/dev/null; t1=$(date +%s)
[ $((t1 - t0)) -lt 10 ] && echo "OK   変更 200 個でも 10 秒以内（$((t1 - t0)) 秒）" || echo "NG   変更 200 個で $((t1 - t0)) 秒かかった"
rm -f js/many_*.js

echo "== doc_reminder (SessionStart)"
out=$(printf '{"session_id":"s2"}' | bash .claude/hooks/doc_reminder.sh start)
printf '%s' "$out" | grep -q 'core.hooksPath' && echo "NG   フックが有効なのに警告した" || echo "OK   フックが有効なら警告しない"
git config core.hooksPath .other
out=$(printf '{"session_id":"s3"}' | bash .claude/hooks/doc_reminder.sh start)
printf '%s' "$out" | grep -q 'core.hooksPath' && echo "OK   フックが無効なら警告する" || echo "NG   フックが無効なのに警告しない"
git config core.hooksPath .githooks
mv .githooks .githooks-off
out=$(printf '{"session_id":"s5"}' | bash .claude/hooks/doc_reminder.sh start)
printf '%s' "$out" | grep -q '.githooks/pre-commit が無い' && echo "OK   フックのファイルが無ければ警告する" || echo "NG   フックのファイルが無いのに警告しない"
mv .githooks-off .githooks
out=$(printf '{"session_id":"../x"}' | bash .claude/hooks/doc_reminder.sh start; ls .git/claude-hooks | grep -c -v -E '^s[0-9]\.')
[ "$(printf '%s' "$out" | tail -n 1)" = 0 ] && echo "OK   形の合わない session_id では何も書かない" || echo "NG   形の合わない session_id で状態を書いた"

echo "== doc_reminder (定期の知らせ)"
now=$(date +%s)
out=$(REMIND_NOW=$((now + 20 * 86400)) bash .claude/hooks/doc_reminder.sh remind </dev/null)
printf '%s' "$out" | grep -q -E 'update-dependencies|repo-review' && echo "NG   20 日後に知らせた" || echo "OK   20 日後には知らせない"
out=$(REMIND_NOW=$((now + 31 * 86400)) bash .claude/hooks/doc_reminder.sh remind </dev/null)
printf '%s' "$out" | grep -q 'update-dependencies' && echo "OK   31 日後に依存の見直しを知らせる" || echo "NG   31 日後に依存の見直しを知らせない"
printf '%s' "$out" | grep -q 'repo-review' && echo "NG   31 日後に定期レビューを知らせた" || echo "OK   31 日後には定期レビューを知らせない"
out=$(REMIND_NOW=$((now + 91 * 86400)) bash .claude/hooks/doc_reminder.sh remind </dev/null)
printf '%s' "$out" | grep -q 'repo-review' && echo "OK   91 日後に定期レビューを知らせる" || echo "NG   91 日後に定期レビューを知らせない"
# 見直しのコミットは、スキルを足した日より後の日付で作る（同じ時刻だと、件名から前回を探す処理を外しても通ってしまう）。
# 確かめる時刻は、スキルを足した日から数えると期限を過ぎ、見直しの日から数えると期限の中になる所
GIT_COMMITTER_DATE="@$((now + 25 * 86400)) +0000" git commit -q --allow-empty -m "deps: 見直し（上げるものなし）"
out=$(REMIND_NOW=$((now + 45 * 86400)) bash .claude/hooks/doc_reminder.sh remind </dev/null)
printf '%s' "$out" | grep -q 'update-dependencies' && echo "NG   deps: のコミットの後なのに知らせた" || echo "OK   deps: のコミットで時計が戻る"
GIT_COMMITTER_DATE="@$((now + 60 * 86400)) +0000" git commit -q --allow-empty -m "review: 定期レビュー（指摘なし）"
out=$(REMIND_NOW=$((now + 120 * 86400)) bash .claude/hooks/doc_reminder.sh remind </dev/null)
printf '%s' "$out" | grep -q 'repo-review' && echo "NG   review: のコミットの後なのに知らせた" || echo "OK   review: のコミットで時計が戻る"

echo "== doc_reminder (ISS の軌道データの古さ)"
# データを作った日（ファイルの中の revisedJd。ユリウス日）から数える。$1 = 何日前に作ったデータにするか（空なら値を壊す）
iss_data() {
  mkdir -p js/mission
  if [ -n "$1" ]; then
    awk -v now="$now" -v d="$1" 'BEGIN { printf "export const ISS_ANCHORS = {\n  jd0: 2455774.5, stepDays: 1, revisedJd: %.1f, count: 0,\n  data: [],\n};\n", now / 86400 + 2440587.5 - d }' > js/mission/issData.js
  else
    printf 'export const ISS_ANCHORS = {\n  jd0: 2455774.5, stepDays: 1, revisedJd: abc, count: 0,\n};\n' > js/mission/issData.js
  fi
}
out=$(bash .claude/hooks/doc_reminder.sh remind </dev/null 2>&1)
printf '%s' "$out" | grep -q -E 'update-iss-data|awk:|No such file' && echo "NG   ISS のデータが無いのに知らせた（か、エラーを出した）" || echo "OK   ISS のデータが無ければ黙る"
iss_data 10
out=$(bash .claude/hooks/doc_reminder.sh remind </dev/null 2>&1)
printf '%s' "$out" | grep -q 'update-iss-data' && echo "NG   作って 10 日のデータで知らせた" || echo "OK   作って 10 日のデータでは知らせない"
iss_data 15
out=$(bash .claude/hooks/doc_reminder.sh remind </dev/null 2>&1)
printf '%s' "$out" | grep -q 'update-iss-data' && echo "OK   作って 15 日のデータで、取り直しを知らせる" || echo "NG   作って 15 日のデータで知らせない"
iss_data 10
out=$(REMIND_NOW=$((now + 5 * 86400)) bash .claude/hooks/doc_reminder.sh remind </dev/null 2>&1)
printf '%s' "$out" | grep -q 'update-iss-data' && echo "OK   日がたてば知らせる（作って 10 日 + 5 日後）" || echo "NG   日がたっても知らせない"
iss_data ''
out=$(bash .claude/hooks/doc_reminder.sh remind </dev/null 2>&1)
printf '%s' "$out" | grep -q -E 'update-iss-data|awk:|syntax error|integer expression' && echo "NG   作った日を読めないデータで知らせた（か、エラーを出した）" || echo "OK   作った日を読めなければ黙る"
rm -f js/mission/issData.js
if [ -f "$REPO/js/mission/issData.js" ]; then
  # 本物のデータから、作った日を読めること（生成の道具 tools/make_iss.mjs が書く形と、hook の読み方が合っている）
  cp "$REPO/js/mission/issData.js" js/mission/issData.js
  out=$(REMIND_NOW=$((now + 3650 * 86400)) bash .claude/hooks/doc_reminder.sh remind </dev/null 2>&1)
  printf '%s' "$out" | grep -q 'update-iss-data' && echo "OK   本物のデータから、作った日を読める" || echo "NG   本物のデータから、作った日を読めない（生成の道具の書く形が変わった?）"
  rm -f js/mission/issData.js
fi

echo "== doc_reminder (署名の無いコミット)"
out=$(bash .claude/hooks/doc_reminder.sh remind </dev/null)
printf '%s' "$out" | grep -q '署名がありません' && echo "NG   署名しない設定なのに知らせた" || echo "OK   署名しない設定なら知らせない"
# 本文に gpgsig の行があるだけのコミットを、署名つきと数えないこと（件数まで見る）
git commit -q --allow-empty -m "署名の話" -m "gpgsig という行"
n=$(git rev-list --count HEAD)
# 設定だけを「署名する」に見せる（この後、この使い捨てのリポジトリではコミットしない）
git config commit.gpgsign true
out=$(bash .claude/hooks/doc_reminder.sh remind </dev/null)
printf '%s' "$out" | grep -q "うち ${n} 件に署名がありません" && echo "OK   署名する設定で、署名の無い未 push のコミットを知らせる" || echo "NG   署名の無い未 push のコミットを知らせない"
git config commit.gpgsign false

# scripts/*.sh がコンテナを起動する形（オプションが抜けたら NG。隔離を弱める変更に気付くため）
echo "== scripts のコンテナの起動の形"
for f in test e2e serve update-iss vendor-three; do
  # 行の継続をつないで、コンテナを起動する行を取り出す
  line=$(sed -e ':a' -e '/\\$/{N;s/\\\n/ /;ba}' "$REPO/scripts/$f.sh" | grep -E '(^|[[:space:]])docker run ')
  [ -n "$line" ] || { echo "NG   scripts/$f.sh にコンテナの起動が見つからない"; continue; }
  miss=''
  for need in '--rm' '--pull never' '--label "$DOCKER_LABEL"' '--cap-drop ALL' 'no-new-privileges' ':/work:ro'; do
    printf '%s\n' "$line" | grep -q -F -e "$need" || miss="$miss [$need]"
  done
  if [ "$f" = serve ]; then
    # 手元のブラウザから見るためのサーバーだけは、この PC の中（127.0.0.1）に限ってポートを公開する
    printf '%s\n' "$line" | grep -q -F -e '-p "127.0.0.1:' || miss="$miss [-p 127.0.0.1:…]"
  else
    printf '%s\n' "$line" | grep -q -F -e '--network none' || miss="$miss [--network none]"
    printf '%s\n' "$line" | grep -q -E -e '(^|[[:space:]])(-p|--publish)[[:space:]=]' && miss="$miss [ポートを公開している]"
  fi
  [ -z "$miss" ] && echo "OK   scripts/$f.sh の起動の形" || echo "NG   scripts/$f.sh に無い・余計なもの:$miss"
done
grep -q -x "DOCKER_LABEL='solar_system=1'" "$REPO/scripts/_images.sh" && echo "OK   ラベルは solar_system=1" || echo "NG   scripts/_images.sh のラベルが変わっている（doc_reminder.sh の CONTAINER_LABEL と揃える）"
bad=$(grep -E '^[A-Z_]+_IMAGE=' "$REPO/scripts/_images.sh" | grep -c -v -E "@sha256:[0-9a-f]{64}'$")
[ "$bad" = 0 ] && echo "OK   イメージはダイジェストで固定してある" || echo "NG   ダイジェストで固定していないイメージが ${bad} 個ある"
echo "== 最後まで動いた"
