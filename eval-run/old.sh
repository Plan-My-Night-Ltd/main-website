# The old code, with the new cases and checks, in /tmp/old.
set -e
git worktree add -f /tmp/old 1ecb22d
ln -s "$PWD/node_modules" /tmp/old/node_modules
mkdir -p /tmp/old/eval-run
cp eval-run/wide.mts /tmp/old/eval-run/
cp docs/recommendations/cases.json /tmp/old/docs/recommendations/cases.json
cp src/lib/plan/build.ts /tmp/old/src/lib/plan/build-new.ts
cp scripts/eval-recommendations.mts /tmp/old/scripts/eval-recommendations.mts
cd /tmp/old
sed -i 's/hasRoomVibe, //; s/musicStop, playsTheirMusic, roomStop, //' scripts/eval-recommendations.mts
sed -i '/^import { buildPlan/a import { hasRoomVibe, musicStop, playsTheirMusic, roomStop } from "@/lib/plan/build-new";' scripts/eval-recommendations.mts
