#!/usr/bin/env sh
# Usage: lint-commit-msg.sh <file-with-commit-message>
# Single source of truth for commit rules; used by the commit-msg hook and CI.
set -eu
f="$1"
header=$(grep -v '^#' "$f" | sed -n '1p')

# Allow git-generated merge/revert/fixup commits
case "$header" in
  "Merge "*|"Revert \""*|"fixup! "*|"squash! "*) exit 0 ;;
esac

types='feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert'
re="^($types)(\([a-z0-9._/-]+\))?!?: [a-z0-9\`'\"(\[].*$"

fail() { echo "commit-lint: $1" >&2; echo "  header: $header" >&2; exit 1; }

echo "$header" | grep -Eq "$re" \
  || fail "header must be '<type>(<scope>): <lowercase imperative subject>' with type in: $types"
[ "${#header}" -le 72 ] || fail "header must be 72 characters or fewer (is ${#header})"
case "$header" in *.) fail "header must not end with a period" ;; esac

if grep -v '^#' "$f" | grep -Eiq '^(co-authored-by:|generated (with|by)\b|.*\bai-generated\b)'; then
  fail "co-author / AI attribution lines are forbidden (AGENTS.md section 0)"
fi
exit 0