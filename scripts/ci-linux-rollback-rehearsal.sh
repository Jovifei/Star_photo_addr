#!/usr/bin/env bash
set -Eeuo pipefail

# All data below are generated test fixtures. No production data are imported.
baseline=60f9c3828307c6e27893f58d1da8c782c666cd5d
candidate=fe8e7540c5cac5e4619e0b8e750c742222797e2a
test "$(git -C baseline rev-parse HEAD)" = "$baseline"
test "$(git -C candidate rev-parse HEAD)" = "$candidate"

prefix="star-rollback-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
net="${prefix}-net"
volume="${prefix}-data"
backup="${prefix}-backup"
restore="${prefix}-restore"
business="${prefix}-business"
app="${prefix}-app"
worker="${prefix}-worker"
mock="${prefix}-synthetic-weather"
base_image="${prefix}:base"
candidate_image="${prefix}:candidate"
proof="${RUNNER_TEMP:?}/star-linux-rollback-evidence"
fixtures="$proof/fixtures"
mkdir -p "$fixtures/observing" "$fixtures/cloudsea"

cleanup() {
  docker logs "$app" > "$proof/app-final.log" 2>&1 || true
  docker logs "$worker" > "$proof/worker-final.log" 2>&1 || true
  docker logs "$mock" > "$proof/mock-final.log" 2>&1 || true
  docker rm -f "$worker" "$app" "$mock" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  docker volume rm "$volume" "$backup" "$restore" "$business" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker build --build-arg BUILD_REVISION="$baseline" -t "$base_image" baseline
docker build --build-arg BUILD_REVISION="$candidate" -t "$candidate_image" candidate
docker network create --internal "$net" >/dev/null
docker volume create "$volume" >/dev/null
docker volume create "$backup" >/dev/null
docker volume create "$restore" >/dev/null
docker volume create "$business" >/dev/null

# Generate two synthetic dates for every catalog mountain and two fireglow sites.
node - "$fixtures" candidate/src/lib/cloudseaSites.ts <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const [directory, catalogFile] = process.argv.slice(2);
const ids = [...fs.readFileSync(catalogFile, 'utf8').matchAll(/\bid:\s*"(cs-[a-z0-9-]+)"/g)].map(m => m[1]);
if (ids.length !== 54 || new Set(ids).size !== 54) throw Error('unexpected cloud-sea catalog');
const now = new Date();
const local = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai'}).format(now);
const noon = Date.parse(local + 'T12:00:00Z');
const dates = [1,2].map(n => new Date(noon + n * 86400000).toISOString().slice(0,10));
const source = dataset => ({provider:'Open-Meteo', dataset, model:'gfs', sourceFetchedAt:now.toISOString(), providerRunAt:null, observedAt:null});
const surface = {status:'available', availableSites:54,totalSites:54,failedSites:0};
const pressure = {...surface, receivedSites:54,partialSites:0,receiptCountsVerified:true};
for (const [day, date] of dates.entries()) {
  const sites = Object.fromEntries(ids.map((id,i) => [id, Object.fromEntries(['morning','evening'].map((phase,p) => [phase, {
    score:40 + (i % 20) + day + p, peakScore:50 + (i % 20) + day + p,
    cloudPosition:'unknown', summary:'Synthetic rollback fixture', pressureStatus:'available', coverage:{expectedHours:3,pressureHours:3}
  }]))]));
  const cloud = {date,model:'gfs',generatedAt:now.toISOString(),source:'Synthetic rollback fixture',stale:false,
    scoreVersion:'cloudsea-native-conservative-v4',providerValidationVersion:'open-meteo-hourly-v1',
    pressureQualitySchema:'pressure-provider-issues-v1',pressureQualityValidatorVersion:'pressure-validator-v1',
    surface,pressure,sites,provenance:{version:1,sourcesBySite:Object.fromEntries(ids.map(id=>[id,[source('surface'),source('pressure')]]))}};
  const fireIds=['finder-001-location','finder-002-location'];
  const fire={date,model:'gfs',generatedAt:now.toISOString(),source:'Synthetic rollback fixture',stale:false,
    scoreModelVersion:'fireglow-v3-solar-index',providerValidationVersion:'open-meteo-hourly-v1',
    sites:Object.fromEntries(fireIds.map((id,i)=>[id,{morning:{score:65+i+day},evening:{score:75+i+day}}])),
    provenance:{version:1,sourcesBySite:Object.fromEntries(fireIds.map(id=>[id,[source('surface')]]))}};
  fs.writeFileSync(path.join(directory,'cloudsea',`cloudsea-${date}-gfs.json`),JSON.stringify(cloud));
  fs.writeFileSync(path.join(directory,'observing',`fireglow-source-v2-${date}-gfs.json`),JSON.stringify(fire));
}
const month = local.slice(0,7);
fs.writeFileSync(path.join(directory,'observing','weather-quota-ledger-v1.json'),JSON.stringify({version:1,updatedAt:+now,month,monthWeight:1234,dispatched:[{at:+now-1000,weight:1234}]}));
fs.writeFileSync(path.join(directory,'observing','weather-quota-cooldown-v1.json'),JSON.stringify({version:1,dailyLimit:true,until:+now+3600000}));
fs.writeFileSync(path.join(directory,'manifest.json'),JSON.stringify({synthetic:true,dates,cloudseaSite:ids[0],fireglowSite:'finder-001-location'}));
NODE

docker run --rm -v "$volume:/data" -v "$fixtures:/seed:ro" --entrypoint sh node:24-alpine -c 'cp -a /seed/. /data/ && chown -R 1001:1001 /data'
docker run --rm -v "$volume:/source:ro" -v "$backup:/backup" --entrypoint sh node:24-alpine -c 'cp -a /source/. /backup/ && chown -R 1001:1001 /backup'

hashes() {
  docker run --rm -v "$1:/data:ro" --entrypoint sh node:24-alpine -c 'cd /data && sha256sum observing/weather-quota-ledger-v1.json observing/fireglow-source-v2-*-gfs.json cloudsea/cloudsea-*-gfs.json' | sort
}
probe() {
  local expected="$1" path="$2"
  docker run --rm --network "$net" --entrypoint node node:24-alpine -e \
    'fetch(process.argv[1],{signal:AbortSignal.timeout(8000)}).then(async r=>{const body=await r.text(); if(r.status!==Number(process.argv[2])){console.error(`HTTP ${r.status}: ${body}`);process.exitCode=1;return} process.stdout.write(body)}).catch(e=>{console.error(e.message);process.exitCode=1})' \
    "http://star-app:3000$path" "$expected"
}
hashes "$volume" > "$proof/original.sha256"
hashes "$backup" > "$proof/backup.sha256"
diff -u "$proof/original.sha256" "$proof/backup.sha256"

phase() {
  local label="$1" image="$2" expected="$3" data="$4"
  docker run -d --name "$app" --network "$net" --network-alias star-app \
    -v "$data:/app/data/snapshots" -e OBSERVING_SNAPSHOT_DIR=/app/data/snapshots/observing \
    -e STARPHOTO_CLOUDSEA_SNAPSHOT_DIR=/app/data/snapshots/cloudsea -e STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT=0 \
    -e OPEN_METEO_FORECAST_URL=http://127.0.0.1:1/v1/forecast "$image" >/dev/null
  for attempt in $(seq 1 60); do
    if probe 200 /healthz > "$proof/$label-health.json"; then break; fi
    sleep 1
  done
  jq -e --arg sha "$expected" '.buildRevision == $sha' "$proof/$label-health.json" >/dev/null
  for route in / /sites /cloudsea /fireglow; do probe 200 "$route" > /dev/null; done
  for date in $(jq -r '.dates[]' "$fixtures/manifest.json"); do
    for topic in cloudsea fireglow; do
      if [[ "$topic" == cloudsea && "$label" != candidate ]]; then
        probe 429 "/api/$topic/snapshot?date=$date&model=gfs&cache_only=1&allow_partial=1" > "$proof/$label-$topic-$date.json"
        jq -e '.error == "cache-only-miss"' "$proof/$label-$topic-$date.json" >/dev/null
        continue
      fi
      probe 200 "/api/$topic/snapshot?date=$date&model=gfs&cache_only=1&allow_partial=1" > "$proof/$label-$topic-$date.json"
      jq -e --arg date "$date" '.date == $date and .model == "gfs" and (.sites | length >= 2)' "$proof/$label-$topic-$date.json" >/dev/null
      for key in morning evening; do jq -e --arg phase "$key" '[.sites[] | .[$phase].score | select(type == "number")] | length >= 2' "$proof/$label-$topic-$date.json" >/dev/null; done
    done
  done
  docker run -d --name "$worker" --network "$net" -v "$data:/app/data/snapshots" \
    -e OBSERVING_SNAPSHOT_DIR=/app/data/snapshots/observing -e SNAPSHOT_BASE_URL=http://star-app:3000 \
    -e SNAPSHOT_MODEL=gfs --entrypoint node "$image" scripts/observing-snapshot-worker.mjs >/dev/null
  for attempt in $(seq 1 45); do
    if docker run --rm -v "$data:/data:ro" --entrypoint sh node:24-alpine -c 'test -n "$(ls /data/observing/worker-receipts/natural-worker-*.jsonl 2>/dev/null)"'; then break; fi
    sleep 1
  done
  docker run --rm -v "$data:/data:ro" --entrypoint sh node:24-alpine -c 'cat /data/observing/worker-receipts/natural-worker-*.jsonl' > "$proof/$label-worker-receipt.jsonl"
  jq -s -e --arg sha "$expected" 'any(.[]; .event == "start" and .workerBuildRevision == $sha and .appBuildRevision == $sha and .revisionMatch == "match" and .catalogStatus == "verified")' "$proof/$label-worker-receipt.jsonl" >/dev/null
  docker stop "$worker" >/dev/null
  docker rm "$worker" >/dev/null
  docker stop "$app" >/dev/null
  docker rm "$app" >/dev/null
  hashes "$data" > "$proof/$label.sha256"
}

phase baseline "$base_image" "$baseline" "$volume"
diff -u "$proof/original.sha256" "$proof/baseline.sha256"
phase candidate "$candidate_image" "$candidate" "$volume"
diff -u "$proof/original.sha256" "$proof/candidate.sha256"
docker run --rm -v "$volume:/data" --entrypoint sh node:24-alpine -c 'printf "deliberate isolated damage\n" > /data/observing/weather-quota-ledger-v1.json'
if hashes "$volume" | diff -q "$proof/original.sha256" - >/dev/null; then echo 'damage not detected' >&2; exit 1; fi
docker run --rm -v "$backup:/source:ro" -v "$restore:/data" --entrypoint sh node:24-alpine -c 'cp -a /source/. /data/ && chown -R 1001:1001 /data'
phase restored "$base_image" "$baseline" "$restore"
diff -u "$proof/original.sha256" "$proof/restored.sha256"
for date in $(jq -r '.dates[]' "$fixtures/manifest.json"); do
  jq -S '.sites' "$proof/baseline-fireglow-$date.json" > "$proof/initial-sites.json"
  jq -S '.sites' "$proof/restored-fireglow-$date.json" > "$proof/restored-sites.json"
  diff -u "$proof/initial-sites.json" "$proof/restored-sites.json"
done

# Run the old application's active refresh against an entirely synthetic server.
# The preserved rollback volume stays untouched; only this test copy resets its fake quota.
docker run --rm -v "$restore:/source:ro" -v "$business:/data" --entrypoint sh node:24-alpine -c 'cp -a /source/. /data/ && chown -R 1001:1001 /data'
docker run --rm -v "$business:/data" --entrypoint node node:24-alpine -e \
  'const f=require("fs"),now=Date.now(),month=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(now).slice(0,7); f.writeFileSync("/data/observing/weather-quota-ledger-v1.json",JSON.stringify({version:1,updatedAt:now,month,monthWeight:0,dispatched:[]})); f.writeFileSync("/data/observing/weather-quota-cooldown-v1.json",JSON.stringify({version:1,dailyLimit:false,until:0}));'
docker run -d --name "$mock" --network "$net" --network-alias synthetic-forecast \
  -v "$PWD/test-code/scripts/ci-cloudsea-synthetic-forecast.cjs:/mock.cjs:ro" \
  -e PORT=18845 --entrypoint node node:24-alpine /mock.cjs >/dev/null
docker run -d --name "$app" --network "$net" --network-alias star-app \
  -v "$business:/app/data/snapshots" -e OBSERVING_SNAPSHOT_DIR=/app/data/snapshots/observing \
  -e STARPHOTO_CLOUDSEA_SNAPSHOT_DIR=/app/data/snapshots/cloudsea \
  -e OPEN_METEO_FORECAST_URL=http://synthetic-forecast:18845/v1/forecast "$base_image" >/dev/null
for attempt in $(seq 1 60); do
  if probe 200 /healthz > "$proof/synthetic-refresh-health.json"; then break; fi
  sleep 1
done
jq -e --arg sha "$baseline" '.buildRevision == $sha' "$proof/synthetic-refresh-health.json" >/dev/null
first=1
for date in $(jq -r '.dates[]' "$fixtures/manifest.json"); do
  if [[ "$first" == 0 ]]; then sleep 62; fi
  first=0
  probe 200 "/api/cloudsea/snapshot?date=$date&model=gfs&refresh=1" > "$proof/synthetic-refresh-$date.json"
  jq -e --arg date "$date" '.date == $date and .model == "gfs" and .stale == false and .surface.availableSites == 54 and .pressure.availableSites == 54 and ([.sites[].morning.score | select(type == "number")] | length >= 2) and ([.sites[].evening.score | select(type == "number")] | length >= 2)' "$proof/synthetic-refresh-$date.json" >/dev/null
done
docker stop "$app" >/dev/null
docker rm "$app" >/dev/null
hashes "$restore" > "$proof/restored-after-business-check.sha256"
diff -u "$proof/original.sha256" "$proof/restored-after-business-check.sha256"
jq -n --arg baseline "$baseline" --arg candidate "$candidate" --slurpfile fixture "$fixtures/manifest.json" '{pass:true,kind:"synthetic-isolated-linux-rollback",baseline:$baseline,candidate:$candidate,phases:["baseline","candidate","restored"],fixture:$fixture[0],real_weather:false,worker_revision_match:true,fireglow_scores_and_all_persistent_files_restored:true,cloudsea_candidate_cache_read:true,baseline_cloudsea_cache_read:false,baseline_cloudsea_reason:"baseline 60f9c38 has no persistent CloudSea cache reader; both baseline and restored cache-only checks return cache-only-miss",baseline_cloudsea_synthetic_upstream_two_dates:true,real_provider_validation:false}' > "$proof/receipt.json"
cat "$proof/receipt.json"
