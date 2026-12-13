#!/bin/sh
# 秘密情報・個人情報・ローカル環境の情報・管理外のファイル・大きいファイルがコミットに入るのを止める
# （.githooks/pre-commit と .githooks/commit-msg から呼ぶ。テストは scripts/test-hooks.sh）。
#
#   sh scripts/check-secrets.sh --staged            ステージした差分の、追加された行とファイルを検査する
#   sh scripts/check-secrets.sh --message <file>    コミットメッセージを検査する（# の行は除く）
#
# 見つかったら、ファイル名・行番号・規則の名前を出して 1 で終わる。一致した文字列そのものは出さない（ログに残さないため）。
# 誤検知の時は、その行を直す（フックを --no-verify で飛ばさない）。除外を足す時は、scripts/test-hooks.sh に例を足す。
# このクローンだけの禁止語（形では分からない実値）は .git/info/private-terms に 1 行 1 語で書く（コミットされない）。
#
# このリポジトリは GitHub に公開している。入ったものは取り消せない前提で見る。
#
# POSIX sh（Debian の dash）と Git Bash で動かす。bash 専用の書き方を使わない。
set -u
# 非 UTF-8 の行が混ざっても grep がバイナリ扱いして一致を隠さないよう、バイト単位で扱い、grep には -a を付ける
LC_ALL=C
export LC_ALL

# 1 ファイルの上限（バイト）。同梱の Three.js（約 0.7 MB）と恒星カタログ（約 0.4 MB）は通る
MAX_BYTES=1000000
# textures/ の画像だけの上限。いちばん大きいのは 8K の月（約 15 MB。月フライバイを間近で見るために入れた。
# ユーザーの要望、2026-12-13）。これより大きい画像を足す時は、先に必要性を考える
TEX_MAX_BYTES=16000000

mode=${1:-}
work=$(mktemp -d) || exit 2
trap 'rm -rf "$work"' EXIT
lines="$work/lines" # 「ファイル:行番号:内容」の一覧
found="$work/found"
: >"$lines"
: >"$found"

case "$mode" in
--staged)
    git -c core.quotePath=false diff --cached --name-only --diff-filter=ACMR >"$work/files"
    # 追跡してはいけないパス
    grep -a -E '(^|/)\.env($|\.)|^HANDOFF\.md$|^shots/|(^|/)node_modules/|^\.claude/settings\.local\.json$|^\.claude/worktrees/' "$work/files" |
        sed 's|$|: 追跡してはいけないパス（.env・HANDOFF.md・shots/・node_modules/・settings.local.json・worktrees/）|' >>"$found"
    # 大きいファイル（ステージした中身の大きさ）。textures/ の画像だけは上限が別
    while IFS= read -r f; do
        size=$(git cat-file -s ":$f" 2>/dev/null || echo 0)
        case "$f" in
        textures/*.jpg | textures/*.jpeg | textures/*.png | textures/*.webp) max=$TEX_MAX_BYTES ;;
        *) max=$MAX_BYTES ;;
        esac
        if [ "$size" -gt "$max" ]; then
            echo "$f: 大きすぎるファイル（${size} バイト。上限 ${max}）" >>"$found"
        fi
    done <"$work/files"

    while IFS= read -r f; do
        git diff --cached -U0 --no-color --no-ext-diff --diff-filter=ACMR -- "$f" |
            awk -v f="$f" '
                /^@@/ {
                    s = $0
                    sub(/^@@ -[0-9,]+ \+/, "", s)
                    sub(/[ ,].*$/, "", s)
                    ln = s - 1
                    inhunk = 1
                    next
                }
                !inhunk { next }   # 最初の @@ より前はヘッダー（+++ b/... を含む）
                /^\+/ { ln++; print f ":" ln ":" substr($0, 2) }
            '
    done <"$work/files" >>"$lines"
    ;;
--message)
    msg=${2:?コミットメッセージのファイルを指定する}
    # git が消すコメント行（# で始まる）は見ない
    awk '!/^#/ { print "COMMIT_MSG:" NR ":" $0 }' "$msg" >>"$lines"
    ;;
*)
    echo "usage: $0 --staged | --message <file>" >&2
    exit 2
    ;;
esac

# 規則: 名前<TAB>正規表現（grep -E -i）
# 「キーの代入」は、引用符で囲んだ値か、. ( { を含まない値だけを見る（settings.api_key や {api_key} のような参照を拾わない）
rules=$(cat <<'EOF'
秘密鍵	-----BEGIN [A-Z ]*PRIVATE KEY-----
AWS のアクセスキー	(^|[^A-Za-z0-9])AKIA[0-9A-Z]{16}
GitHub のトークン	(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})
API キー（sk- 形式）	(^|[^a-z0-9-])sk-(ant-)?[a-z0-9_-]{20,}
Hugging Face のトークン	(^|[^a-z0-9])hf_[a-z0-9]{30,}
キーの代入	(api[_-]?key|secret|token|password|passwd)["']?[[:space:]]*[:=][[:space:]]*(["'][^"'[:space:]]{16,}["']|[a-z0-9_+/=-]{16,}([^a-z0-9_+/=.({-]|[.]([^a-z0-9_]|$)|$))
JWT の形のトークン	eyJ[a-z0-9_-]{10,}[.]eyJ[a-z0-9_-]{10,}[.][a-z0-9_-]{10,}
URL に付けたキー	[?&](api[_-]?key|apikey|token|access_token)=[^&[:space:]"'<>{}$]{8,}
Bearer トークン	bearer[[:space:]]+[a-z0-9._~+/-]{20,}
ホームディレクトリの絶対パス	([a-z]:[\\/]+users[\\/]+|/[a-z]/users/|/users/|/home/)[a-z0-9._-]+
メールアドレス	[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}
EOF
)

# 誤検知として扱うもの（行からこれに一致する部分を取り除いてから見る）
#   メール: Co-Authored-By の noreply、GitHub の noreply、説明用の example ドメイン、git の SSH の宛先
#   ホーム: 説明用の「C:/Users/...」（実際のユーザー名を書かない形）と、コンテナの中の利用者のホーム
#           （Playwright のイメージの /home/pwuser、Node のイメージの /home/node。コンテナのログを貼ると出る）
# sed の I（大文字小文字を無視）は GNU sed の書き方（Git Bash と Debian は GNU sed。BSD sed では動かない）
allow_email='noreply@anthropic\.com|[a-z0-9._%+-]+@users\.noreply\.github\.com|[a-z0-9._%+-]+@example\.(com|org|net|jp)|git@github\.com'
allow_home='[a-z]:[\\/]+users[\\/]+\.\.\.|/home/(pwuser|node)([^a-z0-9._-]|$)'

printf '%s\n' "$rules" | while IFS='	' read -r name re; do
    [ -n "$name" ] || continue
    case "$name" in
    メールアドレス) sed -E "s/$allow_email//Ig" "$lines" | grep -a -E -i -- "$re" ;;
    # allow_home は / を含むので、sed の区切りに # を使う
    ホームディレクトリの絶対パス) sed -E "s#$allow_home##Ig" "$lines" | grep -a -E -i -- "$re" ;;
    *) grep -a -E -i -- "$re" "$lines" ;;
    esac | cut -d: -f1,2 | sed "s|$|: $name|" >>"$found"
done

# このクローンだけの禁止語（空行と # の行は除く）
terms="$(git rev-parse --git-dir 2>/dev/null)/info/private-terms"
if [ -f "$terms" ]; then
    grep -a -v -E '^[[:space:]]*(#|$)' "$terms" >"$work/terms"
    if [ -s "$work/terms" ]; then
        grep -a -i -F -f "$work/terms" "$lines" | cut -d: -f1,2 | sed 's|$|: このクローンの禁止語（.git/info/private-terms）|' >>"$found"
    fi
fi

if [ -s "$found" ]; then
    echo "check-secrets: コミットに入れてはいけないものが見つかった:" >&2
    sed 's/^/  /' "$found" >&2
    echo "  誤検知なら行を直す。--no-verify では飛ばさない（CLAUDE.md の「コミット・push」）" >&2
    exit 1
fi
exit 0
