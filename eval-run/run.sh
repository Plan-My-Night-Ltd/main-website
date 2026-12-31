mkdir -p eval-run/results; R=$PWD/eval-run/results
N="node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/lib/register.mjs"
$N eval-run/mayfair.mts > $R/mayfair.txt 2>&1 || true
$N scripts/eval-recommendations.mts > $R/new.txt 2>&1 || true
