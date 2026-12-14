#!/usr/bin/env bash
# End-to-end check on a clean machine with Docker:
#  0. type check + unit tests in Docker
#  1. build and start everything (app, db, live simulator)
#  2. send a seeded, fully shuffled season with faults; compare results to the simulator's ground truth
#  3. docker compose down + up; the same results must still be there (persistence)
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== 0. types + unit tests (inside Docker, no Node needed)"
docker build -q --target test . >/dev/null && echo "PASS: npm run check"

echo "== 1. docker compose up"
docker compose up -d --build --wait app db simulator

run_verify() {
  docker compose run --rm -e APP_URL=http://app:3000 -e SEED="${SEED:-42}" simulator node dist/simulator/main.js verify
}

echo "== 2. seeded season vs ground truth"
run_verify | tee /tmp/pigeon-verify.log
race=$(grep -o 'v[a-z0-9]*-race-01' /tmp/pigeon-verify.log | head -1)
before=$(curl -fsS "http://localhost:3000/races/$race/results")

echo "== 3. persistence: down, up, same results for $race"
docker compose down
docker compose up -d --wait app db simulator
after=$(curl -fsS "http://localhost:3000/races/$race/results")
if [ "$before" != "$after" ]; then echo "FAIL: results changed after restart"; exit 1; fi
echo "PASS: results survived docker compose down/up"

echo "== live simulator is running:"
docker compose logs --tail 3 simulator
