#!/bin/bash
# Scores one agent's output for one task of the agent DX measurement.
#
# Usage, from any folder:  tests/json-api/dx-evidence/score.sh <A|B|C|D> <folder with the agent's files>
#
# The script copies the files into tests/agent-dx/run/subject, adds the acceptance test of the
# task (task D has none: its own nine tests are the measure), type-checks the app, and runs the
# suite in record mode and in replay mode. A subject passes when no test fails in both modes.
# It needs a built repository: run `pnpm install` and `pnpm build` at the root first.
set -u
TASK="$1"; OUT="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"; APP="$(dirname "$HERE")"
ACCEPTANCE="$HERE/__testfixtures__/agent-dx/acceptance/$TASK.ts"
SUBJECT="$APP/tests/agent-dx/run/subject"

rm -rf "$APP/tests/agent-dx"; mkdir -p "$SUBJECT"; cp -R "$OUT"/. "$SUBJECT"/
if [ -f "$ACCEPTANCE" ]; then sed "s/__ID__/subject/" "$ACCEPTANCE" > "$SUBJECT/acceptance-test.ts"; fi

cd "$APP" || exit 2
echo "== type errors in the subject's files"
pnpm check:types 2>&1 | grep "tests/agent-dx/" || echo "none"
for MODE in record replay; do
  if [ "$MODE" = "replay" ]; then export CI=1; else unset CI; fi
  echo "== $MODE"
  pnpm build:tests > /dev/null 2>&1
  pnpm test 2>&1 | grep -E "^\s*Total |# (pass|fail|todo)|💥 Failed: [0-9.]+ms [^#]"
done
echo "== to clean up: rm -rf tests/agent-dx && git checkout -- .mock-cache && git clean -fdq .mock-cache"
