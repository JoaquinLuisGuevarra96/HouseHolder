#!/usr/bin/env sh
# Usage: check-branch-name.sh <branch-name>
set -eu
b="$1"
types='feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert'
case "$b" in main|master|develop|release/*|dependabot/*) exit 0 ;; esac
if echo "$b" | grep -Eq "^($types)/([0-9]+-)?[a-z0-9]+(-[a-z0-9]+)*$"; then exit 0; fi
echo "branch-name: '$b' is invalid. Use <type>/<kebab-description> or <type>/<issue-id>-<kebab-description>" >&2
echo "  types: $types   e.g. feat/login-rate-limit, fix/142-null-user-crash" >&2
exit 1