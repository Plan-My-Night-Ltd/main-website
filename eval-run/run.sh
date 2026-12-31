mkdir -p eval-run/results; R=$PWD/eval-run/results
N="node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./scripts/lib/register.mjs"
$N scripts/eval-recommendations.mts > $R/new.txt 2>&1 || true
$N eval-run/sim.mts $R/sim-new.json > $R/sim-new.txt 2>&1 || true
git worktree add -f /tmp/old b9c6d84
ln -s "$PWD/node_modules" /tmp/old/node_modules; cp -r eval-run /tmp/old/
cd /tmp/old
$N scripts/eval-recommendations.mts > $R/old.txt 2>&1 || true
$N eval-run/sim.mts $R/sim-old.json > $R/sim-old.txt 2>&1 || true
