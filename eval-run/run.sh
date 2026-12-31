mkdir -p eval-run/results; R=$PWD/eval-run/results
N="node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/lib/register.mjs"
$N scripts/eval-recommendations.mts > $R/eval.txt 2>&1 || true
$N eval-run/mood.mts > $R/mood.txt 2>&1 || true
