mkdir -p eval-run/results; R=$PWD/eval-run/results
N="node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/lib/register.mjs"
SCORE100=1 $N eval-run/logic.mts $R/logic-100.json > $R/logic-100.txt 2>&1 || true
SCORE100=1 $N scripts/eval-recommendations.mts > $R/eval-100.txt 2>&1 || true
