mkdir -p eval-run/results; R=$PWD/eval-run/results
N="node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/lib/register.mjs"
$N eval-run/logic.mts $R/logic-draft.json > $R/logic-draft.txt 2>&1 || true
SCORE100=1 $N eval-run/logic.mts $R/logic-100.json > $R/logic-100.txt 2>&1 || true
SCORE100=1 $N scripts/eval-recommendations.mts > $R/eval-100.txt 2>&1 || true
git worktree add -f /tmp/old b9c6d84; ln -s "$PWD/node_modules" /tmp/old/node_modules; cp -r eval-run /tmp/old/; cd /tmp/old
$N eval-run/logic.mts $R/logic-live.json > $R/logic-live.txt 2>&1 || true
