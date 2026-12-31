mkdir -p eval-run/results; R=$PWD/eval-run/results
N="node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/lib/register.mjs"
$N eval-run/sim.mts $R/sim-new.json > $R/sim-new.txt 2>&1 || true
