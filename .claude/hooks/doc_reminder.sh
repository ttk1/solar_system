#!/usr/bin/env bash
# 文書の更新漏れ・定期の見直し・後片付けを Claude に気付かせる hook（.claude/settings.json から呼ぶ）。
#
#   doc_reminder.sh start : SessionStart で、開始時の HEAD と、その時点の変更を記録する。
#                           コミット前の検査フックが無効なら警告し、定期の見直しの時期なら知らせ、
#                           ISS の軌道データが古くなっていれば知らせ、
#                           署名の無い、まだ push していないコミットがあれば知らせ、
#                           このリポジトリの停止済みのコンテナが残っていれば知らせる
#                           （出力は Claude の文脈に入る。止めはしない）
#   doc_reminder.sh stop  : Stop で、このセッションでコード・設定が変わったのに文書が変わっていなければ、
#                           停止を止めて見直しを促す
#   doc_reminder.sh remind: 定期の見直しと後片付けの知らせだけを出す（確認用）
#
# 文書を 1 回直したら以後ずっと通る、ということがないよう、「文書が変わった時点のコードの差分」を覚えておき、
# それより後にコードが変わったら、また促す。同じコードの差分では 2 回促さない（見直して「直すものは無い」と
# 判断した時に、毎ターン止めないため）。セッションの開始前からあった変更は、このセッションの変更に数えない。
# 状態は .git/claude-hooks/ に置く（コミットされない）。jq が無い環境（Git Bash）でも動くよう、入力の JSON は sed / grep で読む。
set -u

# --- リポジトリごとに決める所（ここから）
# 定期の見直しの間隔（日）。変えたら CLAUDE.md も直す。そのスキルが無いリポジトリでは、知らせは出ない
DEPS_DAYS=30
REVIEW_DAYS=90
# ISS の軌道データ（js/mission/issData.js）を取り直す間隔（日）。データを作った日（ファイルの中の revisedJd）から数える。
# 取得元（HORIZONS）が持つのは、作った日の 約 4 週間先までの予報で、それを過ぎると「いまの ISS」がデータの外になる。
# 予報は数日を超えると精度が落ちる。変えたら update-iss-data スキルと CLAUDE.md も直す
ISS_DATA_DAYS=14
ISS_DATA=js/mission/issData.js
# scripts/*.sh がコンテナに付けるラベル（docker run --label solar_system=1）。変えたら scripts/ と test-hooks.sh も直す
CONTAINER_LABEL=solar_system
# 管理している文書（CLAUDE.md の「文書の役割」の表と揃える）と、促す対象から外すもの（管理外のもの・生成物）
docs_re='^(CLAUDE\.md|README\.md|TODO\.md|docs/.*\.md|vendor/three/README\.md|\.claude/skills/.*)$'
skip_re='^(HANDOFF\.md|\.claude/settings\.local\.json|\.claude/worktrees/.*|shots/.*)$'
# 促す時の案内（何が変わったら、どの文書か）。JSON に入れるので、" と \ と改行を使わない
DOC_GUIDE='使い方・機能・操作・クレジットは README.md、構成・確かめ方・設計判断・精度の検証結果は docs/implementation.md、対策と残るリスク・取り込む元は docs/security.md、今後も効く方針・はまりどころは CLAUDE.md、手順はスキル、残った作業は TODO.md、この PC の状態は HANDOFF.md（管理外）'
# --- リポジトリごとに決める所（ここまで。固有の知らせは remind の最後に足す）

input=$(cat)
# session_id はファイル名に使うので、英数字と - _ 以外を含む場合は何もしない
sid=$(printf '%s' "$input" | sed -n 's/.*"session_id" *: *"\([A-Za-z0-9_-]*\)".*/\1/p' | head -n 1)

cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
gitdir=$(git rev-parse --git-dir 2>/dev/null) || exit 0
state="$gitdir/claude-hooks"

# まだ 1 つもコミットが無いリポジトリでは、空のツリーを基準にする
empty_tree=4b825dc642cb6eb9a060e54bf8d69288fbee4904
head_or_empty() { git rev-parse --verify -q HEAD 2>/dev/null || echo "$empty_tree"; }

# $1 = 基準のコミット。変わったファイルの一覧（コミット済み + 作業ツリー + 未追跡）
changed_files() {
  { git -c core.quotepath=false diff --name-only "$1" --
    git -c core.quotepath=false ls-files --others --exclude-standard; } 2>/dev/null | sort -u | grep -v '^$'
}

# $1 = 基準、標準入力 = ファイルの一覧。その差分（未追跡のファイルは中身も）のダイジェスト。
# 追跡しているもの・基準にあるものは git diff を 1 回だけ呼ぶ（ファイルごとに git を起動すると、変更が多い時に
# hook の時間切れで黙って通ってしまう）
digest_of() {
  local base=$1 list untracked
  list=$(cat)
  [ -n "$list" ] || { echo none; return; }
  untracked=$(git -c core.quotepath=false ls-files --others --exclude-standard 2>/dev/null)
  {
    printf '%s\n' "$list"
    if [ -n "$untracked" ]; then
      printf '%s\n' "$list" | grep -v -x -F -e "$untracked"
    else
      printf '%s\n' "$list"
    fi | tr '\n' '\0' | xargs -0 -r git diff "$base" --
    if [ -n "$untracked" ]; then
      printf '%s\n' "$list" | grep -x -F -e "$untracked" | while IFS= read -r f; do
        # 鍵らしいファイルとリンクは中身を読まず、大きさと時刻だけを見る
        case "$f" in
        .env* | */.env* | *.pem | *.key | *credential* | *secret*) stat -c '%n %s %Y' -- "$f" ;;
        *) if [ -L "$f" ]; then echo "$f"; elif [ -f "$f" ]; then cat -- "$f"; fi ;;
        esac
      done
    fi
  } 2>/dev/null | git hash-object --stdin
}

code_files() { grep -v -E "$docs_re" | grep -v -E "$skip_re"; }

# 件名が $1（ERE。^ は件名の先頭）に当たる、いちばん新しいコミットの時刻（秒）。無ければ空
subject_time() {
  git log --format='%s%x09%ct' 2>/dev/null | grep -m 1 -E "$1" | sed 's/.*	//'
}
# $1 のファイルを最初に足したコミットの時刻（秒）。無ければ空
added_time() {
  [ -f "$1" ] || return 0
  git log --diff-filter=A --format=%ct -- "$1" 2>/dev/null | tail -n 1
}

# 定期の見直しの知らせ。件名の決まりは commit-check スキル:
#   依存の見直し: 件名が「deps: 」で始まる（上げなかった時も「deps: 見直し（上げるものなし）」で時計が戻る）
#   定期レビュー: 件名が「review: 」で始まる
# まだ 1 回も無い時は、それぞれのスキルを足したコミットから数える。$REMIND_NOW で今の時刻（秒）を差し替えられる（確認用）
remind() {
  local now last left
  now=${REMIND_NOW:-$(date +%s)}

  last=
  [ ! -f .claude/skills/update-dependencies/SKILL.md ] || last=$(subject_time '^deps: ')
  [ -n "$last" ] || last=$(added_time .claude/skills/update-dependencies/SKILL.md)
  if [ -n "$last" ] && [ $(((now - last) / 86400)) -ge "$DEPS_DAYS" ]; then
    echo "お知らせ: 固定している版を最後に見直してから ${DEPS_DAYS} 日以上たっています。update-dependencies スキルで見直してください（上げない時も、見直したことをコミットに残す）。"
  fi

  last=
  [ ! -f .claude/skills/repo-review/SKILL.md ] || last=$(subject_time '^review: ')
  [ -n "$last" ] || last=$(added_time .claude/skills/repo-review/SKILL.md)
  if [ -n "$last" ] && [ $(((now - last) / 86400)) -ge "$REVIEW_DAYS" ]; then
    echo "お知らせ: 最後の定期レビューから ${REVIEW_DAYS} 日以上たっています。repo-review スキルで見直してください。"
  fi

  # 署名する設定なのに署名の無い、まだどのリモートにも無いコミット（署名の認証で止まった時に、署名なしで作ったもの。
  # push の前に、ユーザーがいる時に署名し直す。CLAUDE.md の「コミット・push」）。
  # git は 2 回だけ呼ぶ（コミットごとに呼ぶと、数が多い時に hook の時間切れになる）
  if [ "$(git config --get commit.gpgsign 2>/dev/null)" = true ]; then
    local raw total signed
    raw=$(git rev-list --max-count=100 HEAD --not --remotes 2>/dev/null | git cat-file --batch 2>/dev/null)
    # コミットのヘッダーだけを見る（本文に gpgsig の文字があっても数えない）
    total=$(printf '%s\n' "$raw" | awk '/^[0-9a-f]+ commit [0-9]+$/ && length($1) >= 40 { n++ } END { print n + 0 }')
    signed=$(printf '%s\n' "$raw" | awk '/^[0-9a-f]+ commit [0-9]+$/ && length($1) >= 40 { h = 1; next } /^$/ { h = 0 } h && /^gpgsig(-sha256)? / { n++ } END { print n + 0 }')
    if [ "$total" -gt "$signed" ]; then
      echo "お知らせ: まだ push していないコミットのうち $((total - signed)) 件に署名がありません。push の前に、ユーザーがいる時に署名し直してください（CLAUDE.md の「コミット・push」）。"
    fi
  fi

  # 停止したまま残ったコンテナ（ラベルで見分ける）。docker が無い・動いていない時は黙る
  if [ -n "$CONTAINER_LABEL" ] && command -v docker >/dev/null 2>&1; then
    left=$(timeout 5 docker ps -a --filter "label=${CONTAINER_LABEL}" \
      --filter status=exited --filter status=created --filter status=dead \
      --format '{{.Names}}' 2>/dev/null | head -n 10 | tr '\n' ' ' | sed 's/ *$//')
    if [ -n "$left" ]; then
      echo "お知らせ: このリポジトリの停止済みのコンテナが残っています（${left}）。docker rm で消し、報告してください。今後は scripts/*.sh か docker run --rm --pull never で動かす。"
    fi
  fi

  # ISS の軌道データの古さ。コミットの日ではなく、データそのものが持つ「作った日」（ユリウス日）から数える
  # （ファイルが無い・値を読めない時は黙る）
  local jd days
  jd=$(head -n 20 "$ISS_DATA" 2>/dev/null | sed -n 's/.*revisedJd: *\([0-9][0-9]*\(\.[0-9]*\)\{0,1\}\),.*/\1/p' | head -n 1)
  if [ -n "$jd" ]; then
    days=$(awk -v now="$now" -v jd="$jd" 'BEGIN { printf "%d", now / 86400 + 2440587.5 - jd }' 2>/dev/null)
    case "$days" in ''|*[!0-9-]*) days= ;; esac
    if [ -n "$days" ] && [ "$days" -ge "$ISS_DATA_DAYS" ]; then
      echo "お知らせ: ISS の軌道データ（${ISS_DATA}）は、作られた日から ${days} 日たっています（${ISS_DATA_DAYS} 日以上）。update-iss-data スキルで取り直してください（取得元が持つのは作った日の 約 4 週間先までの予報で、それを過ぎると「いまの ISS」の位置が目安になる）。"
    fi
  fi
}

case "${1:-}" in
remind)
  remind
  exit 0
  ;;
start)
  [ -n "$sid" ] || exit 0
  mkdir -p "$state" || exit 0
  # resume / compact でも同じ session_id で呼ばれるので、最初の記録を残す
  if [ ! -f "$state/$sid.start" ]; then
    base=$(head_or_empty)
    printf '%s\n' "$base" > "$state/$sid.start"
    all=$(changed_files "$base")
    # 開始前から残っている変更は、このセッションの変更と数えない
    printf '%s\n' "$all" | grep -E "$docs_re" | digest_of "$base" > "$state/$sid.docs"
    printf '%s\n' "$all" | code_files | digest_of "$base" > "$state/$sid.covered"
  fi
  # 古いセッションの記録を掃除する
  find "$state" -type f -mtime +30 -delete 2>/dev/null

  # 検査のあるリポジトリで、設定が違うか、フックのファイルが無い時
  if { [ -d .githooks ] || [ -f scripts/check-secrets.sh ]; } && [ ! -f .githooks/pre-commit ]; then
    echo "警告: .githooks/pre-commit が無いので、コミット前の検査が動きません。消えた理由を git log で確かめ、戻してください。"
  elif [ -d .githooks ] && [ "$(git config core.hooksPath 2>/dev/null)" != ".githooks" ]; then
    echo "警告: core.hooksPath が .githooks ではないので、コミット前の検査（秘密情報・絶対パス・個人情報・大きいファイル）が動きません。コミットの前に、ユーザーに確認してから git config core.hooksPath .githooks を実行してください（CLAUDE.md の「コミット・push」）。"
  fi
  remind
  exit 0
  ;;
stop)
  [ -n "$sid" ] || exit 0
  mkdir -p "$state" || exit 0
  active=false
  printf '%s' "$input" | grep -q '"stop_hook_active" *: *true' && active=true

  # 記録が無い（hook を入れる前に始まったセッション）か壊れている時は、未コミットの変更だけを見る
  base=$(grep -E -x '[0-9a-f]{40,64}' "$state/$sid.start" 2>/dev/null)
  git cat-file -e "$base" 2>/dev/null || base=$(head_or_empty)   # 履歴の書き換えで、基準が無くなった時も

  all=$(changed_files "$base")
  code=$(printf '%s\n' "$all" | code_files)
  if [ -z "$code" ]; then
    # 文書だけが変わった。後でコードが変わった時に「文書も直した」と数えないよう、いまの文書を覚える
    printf '%s\n' "$all" | grep -E "$docs_re" | digest_of "$base" >"$state/$sid.docs"
    exit 0
  fi

  code_digest=$(printf '%s\n' "$code" | digest_of "$base")
  docs_digest=$(printf '%s\n' "$all" | grep -E "$docs_re" | digest_of "$base")

  # この hook が止めた直後の停止は通す（無限ループ防止）。ただし、止めた後に文書を直していれば、
  # その時点のコードを見直し済みとして記録してから通す（記録しないと、次のターンにコードだけ変えても素通りする）
  if [ "$active" = true ]; then
    if [ "$docs_digest" != "$(cat "$state/$sid.docs" 2>/dev/null)" ]; then
      printf '%s\n' "$docs_digest" > "$state/$sid.docs"
      printf '%s\n' "$code_digest" > "$state/$sid.covered"
    fi
    exit 0
  fi

  # 前回から文書が更新されていれば、今のコードの差分はその時に見直したものとして覚える
  if [ -f "$state/$sid.docs" ] && [ "$docs_digest" != "$(cat "$state/$sid.docs")" ]; then
    printf '%s\n' "$docs_digest" > "$state/$sid.docs"
    printf '%s\n' "$code_digest" > "$state/$sid.covered"
    exit 0
  fi
  [ "$code_digest" = "$(cat "$state/$sid.covered" 2>/dev/null)" ] && exit 0
  [ "$code_digest" = "$(cat "$state/$sid.notified" 2>/dev/null)" ] && exit 0
  printf '%s\n' "$code_digest" > "$state/$sid.notified"
  [ -f "$state/$sid.docs" ] || printf '%s\n' "$docs_digest" > "$state/$sid.docs"

  # JSON の文字列に埋め込むので、" \ と制御文字を落とす
  files=$(printf '%s\n' "$code" | head -n 20 | tr '\n' ' ' | tr -d '"\\[:cntrl:]' | sed 's/ *$//')
  cat <<JSON
{"decision": "block", "reason": "このセッションでコード・設定が変わりました (${files}) が、その後に文書は更新されていません。CLAUDE.md の「文書の役割」に照らして見直してください: ${DOC_GUIDE}。見直した結果、直すものが無ければ、その旨を一言伝えて終了して構いません。"}
JSON
  exit 0
  ;;
esac
exit 0
