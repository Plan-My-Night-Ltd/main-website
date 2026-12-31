mkdir -p eval-run/results
N="node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/lib/register.mjs"
$N eval-run/lists.mts > eval-run/results/lists.txt 2>&1 || true
