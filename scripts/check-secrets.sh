#!/bin/sh
# 秘密情報・個人情報・ローカル環境の情報・管理外のファイル・大きいファイルがコミットに入るのを止める
# （.githooks/pre-commit と .githooks/commit-msg から呼ぶ。テストは scripts/test-hooks.sh）。
# このリポジトリは GitHub に公開している。入ったものは取り消せない前提で見る。
#
#   sh scripts/check-secrets.sh --staged            ステージした差分の、追加された行とファイルを検査する
#   sh scripts/check-secrets.sh --message <file>    コミットメッセージを検査する（# の行も含む）
#
# 見つかったら、ファイル名・行番号・規則の名前を出して 1 で終わる。一致した文字列そのものは出さない（ログに残さないため）。
# 検査そのものに失敗した時は 2 で終わる（合格にしない）。
# 誤検知の時は、その行を直す（フックを --no-verify で飛ばさない）。除外を足す時は、scripts/test-hooks.sh に例を足す。
# このクローンだけの禁止語（形では分からない実値）は .git/info/private-terms に 1 行 1 語で書く（コミットされない）。
#
# POSIX sh（Debian の dash）と Git Bash で動かす。bash 専用の書き方を使わない。
set -u
# 非 UTF-8 の行が混ざっても grep がバイナリ扱いして一致を隠さないよう、バイト単位で扱い、grep には -a を付ける
LC_ALL=C
export LC_ALL

# --- リポジトリごとに決める所（ここから）
# 1 ファイルの上限（バイト）。恒星カタログ（約 0.4 MB）は通る。
# textures/ の画像だけは上限が別で、いちばん大きいのは 8K の月（約 15 MB。月フライバイを間近で見るために入れた。
# ユーザーの要望、2026-12-13）。これより大きい画像を足す時は、先に必要性を考える。
# 同梱の Three.js も別（0.187 の配布は圧縮しておらず、three.core.js が 約 1.5 MB。中身は SHA256SUMS で照合する）
max_bytes() {
    case "$1" in
    textures/*.jpg | textures/*.jpeg | textures/*.png | textures/*.webp) echo 16000000 ;;
    vendor/three/*.js) echo 2000000 ;;
    *) echo 1000000 ;;
    esac
}
# 追跡してはいけないパス（正規表現）と、止めた時に出す説明
FORBIDDEN='(^|/)\.env($|\.)|^HANDOFF\.md$|^shots/|(^|/)node_modules/|^\.claude/settings\.local\.json$|^\.claude/worktrees/'
FORBIDDEN_NOTE='.env・HANDOFF.md・shots/・node_modules/・settings.local.json・worktrees/'
# --- リポジトリごとに決める所（ここまで。下の allow_email・allow_home も、要るなら例外を足してよい）

die() {
    echo "check-secrets: 検査できない: $*" >&2
    exit 2
}
mode=${1:-}
work=$(mktemp -d) || exit 2
trap 'rm -rf "$work"' EXIT
# 出力先を開けない時に、sh はその行を飛ばして続けることがあるので、ここで書けることを見ておく
lines="$work/lines" # 「ファイル:行番号:内容」の一覧
found="$work/found"
{ : >"$lines" && : >"$found"; } || die "一時ファイルを書けない"

# scan <規則の名前> <grep の引数…>: 一致した行の場所を found に足す。grep は一致なしが 1、失敗が 2 以上
scan() {
    name=$1
    shift
    grep -a "$@" >"$work/hit"
    [ $? -le 1 ] || die "grep の失敗（$name）"
    awk -F: -v n="$name" '{ print $1 (NF > 1 ? ":" $2 : "") ": " n }' "$work/hit" >>"$found" || die "結果を書けない（$name）"
}

case "$mode" in
--staged)
    git -c core.quotePath=false diff --cached --name-only --diff-filter=ACMR >"$work/files" ||
        die "ステージしたファイルの一覧が取れない"
    scan "追跡してはいけないパス（$FORBIDDEN_NOTE）" -E -e "$FORBIDDEN" "$work/files"
    while IFS= read -r f; do
        # 大きいファイル（ステージした中身の大きさ）
        size=$(git cat-file -s ":$f" 2>/dev/null) || die "ステージした中身が読めない: $f"
        max=$(max_bytes "$f")
        case "$max" in '' | *[!0-9]*) die "上限が数でない: $f" ;; esac
        if [ "$size" -gt "$max" ]; then
            echo "$f: 大きすぎるファイル（${size} バイト。上限 ${max}）" >>"$found" || die "結果を書けない（大きすぎるファイル）"
        fi
        git --literal-pathspecs diff --cached -U0 --no-color --no-ext-diff --diff-filter=ACMR -- "$f" >"$work/diff" ||
            die "差分が取れない: $f"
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
        ' "$work/diff" >>"$lines" || die "差分を読めない: $f"
    done <"$work/files" || die "ステージしたファイルの一覧を読めない"
    ;;
--message)
    msg=${2:?コミットメッセージのファイルを指定する}
    # # で始まる行も見る（git commit -F では消えずに残る）
    awk '{ print "COMMIT_MSG:" NR ":" $0 }' "$msg" >>"$lines" || die "メッセージが読めない"
    ;;
*)
    echo "usage: $0 --staged | --message <file>" >&2
    exit 2
    ;;
esac

# 規則: 名前<TAB>正規表現（grep -E -i）
# 「キーの代入」は、引用符で囲んだ値か、. ( { を含まない値だけを見る（settings.api_key や {api_key} のような参照を拾わない）
cat >"$work/rules" <<'EOF' || die "規則を書き出せない"
秘密鍵	-----BEGIN [A-Z ]*PRIVATE KEY-----
AWS のアクセスキー	(^|[^A-Za-z0-9])AKIA[0-9A-Z]{16}
GitHub のトークン	(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})
API キー（sk- 形式）	(^|[^a-z0-9-])sk-(ant-)?[a-z0-9_-]{20,}
Hugging Face のトークン	(^|[^a-z0-9])hf_[a-z0-9]{30,}
npm のトークン	(^|[^a-z0-9_])npm_[a-z0-9]{30,}
Google の API キー	(^|[^a-z0-9_-])AIzaSy[a-z0-9_-]{30,}
Slack のトークン	(^|[^a-z0-9])xox[baprs]-[a-z0-9-]{10,}
キーの代入	(api[_-]?key|secret|token|password|passwd|subscription[_-]?key)["']?[[:space:]]*[:=][[:space:]]*(["'][^"'[:space:]]{16,}["']|[a-z0-9_+/=-]{16,}([^a-z0-9_+/=.({-]|[.]([^a-z0-9_]|$)|$))
JWT の形のトークン	eyJ[a-z0-9_-]{10,}[.]eyJ[a-z0-9_-]{10,}[.][a-z0-9_-]{10,}
URL に付けたキー	[?&](subscription-key|api[_-]?key|apikey|token|access_token)=[^&[:space:]"'<>{}$]{8,}
Bearer トークン	bearer[[:space:]]+[a-z0-9._~+/-]{20,}
ホームディレクトリの絶対パス	([a-z]:[\\/]+users[\\/]+|/[a-z]/users/|/users/|/home/)[a-z0-9._-]+
メールアドレス	[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}
EOF

# 誤検知として扱うもの（行からこれに一致する部分を取り除いてから見る）
#   メール: Co-Authored-By の noreply、GitHub の noreply、説明用の example ドメイン、git の SSH の宛先
#   ホーム: 説明用の「C:/Users/...」（実際のユーザー名を書かない形）と、コンテナの中の利用者のホーム
#           （Playwright のイメージの /home/pwuser、Node のイメージの /home/node。コンテナのログを貼ると出る）
# sed の I（大文字小文字を無視）は GNU sed の書き方（Git Bash と Debian は GNU sed。BSD sed では動かない）
allow_email='noreply@anthropic\.com|[a-z0-9._%+-]+@users\.noreply\.github\.com|[a-z0-9._%+-]+@example\.(com|org|net|jp)|git@github\.com'
allow_home='[a-z]:[\\/]+users[\\/]+\.\.\.|/home/(pwuser|node)([^a-z0-9._-]|$)'
sed -E "s/$allow_email//Ig" "$lines" >"$work/lines-email" || die "行を読めない"
# allow_home は / を含むので、sed の区切りに # を使う
sed -E "s#$allow_home##Ig" "$lines" >"$work/lines-home" || die "行を読めない"

while IFS='	' read -r rule re; do
    case "$rule" in
    メールアドレス) scan "$rule" -E -i -e "$re" "$work/lines-email" ;;
    ホームディレクトリの絶対パス) scan "$rule" -E -i -e "$re" "$work/lines-home" ;;
    *) scan "$rule" -E -i -e "$re" "$lines" ;;
    esac
done <"$work/rules" || die "規則を読めない"

# このクローンだけの禁止語（空行と # の行は除く。Windows の改行も除く）
terms=$(git rev-parse --git-path info/private-terms) || die "git のフォルダーが分からない"
if [ -f "$terms" ]; then
    tr -d '\r' <"$terms" >"$work/terms-raw" || die "禁止語のファイルが読めない"
    sed '/^[[:space:]]*\(#.*\)\{0,1\}$/d' "$work/terms-raw" >"$work/terms" || die "禁止語を読めない"
    if [ -s "$work/terms" ]; then
        scan "このクローンの禁止語（.git/info/private-terms）" -i -F -f "$work/terms" "$lines"
    fi
fi

if [ -s "$found" ]; then
    echo "check-secrets: コミットに入れてはいけないものが見つかった:" >&2
    sort -u "$found" | sed 's/^/  /' >&2
    echo "  誤検知なら行を直す。--no-verify では飛ばさない" >&2
    exit 1
fi
exit 0
