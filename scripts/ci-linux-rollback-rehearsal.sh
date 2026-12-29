#!/usr/bin/env bash
# GitHub-hosted disposable runner only. Real app and worker, synthetic forecasts.
set -Eeuo pipefail
base=ddb84e69552ff5d660037b9d45005addfd9a04a5
candidate=c89ed6e164dc18bf9259241fb5be2e5f7ef4b359
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
[[ $GITHUB_REPOSITORY == Jovifei/Star_photo_addr && $GITHUB_REF_NAME == '验证/逐星-20261229-99-托管网页整套回退' ]]
[[ $(git rev-parse HEAD) == "$GITHUB_SHA" && $(git rev-parse HEAD^) == "$candidate" ]]
[[ $(git rev-parse "$base^{commit}") == "$base" && $(docker info -f '{{.OSType}}') == linux ]]
[[ $GITHUB_RUN_ID =~ ^[0-9]+$ && $GITHUB_RUN_ATTEMPT =~ ^[0-9]+$ ]]
id="star-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
proof="$RUNNER_TEMP/star-recovery"
[[ -s "$proof/parent" ]]
echo "$GITHUB_SHA $base $candidate" > "$proof/revisions"
label="star-rehearsal=$id"
app="$id-app"; worker="$id-worker"; mock="$id-mock"; net="$id-net"
for kind in volume network; do
  [[ -z $(docker "$kind" ls --format '{{.Name}}' | grep -E "^$id-" || :) ]]
done
[[ -z $(docker ps -a --format '{{.Names}}' | grep -E "^$id-" || :) ]]
[[ -z $(docker images --format '{{.Repository}}' | grep -Fx "$id" || :) ]]
space() {
  df -PB1 "$RUNNER_TEMP" "$(docker info -f '{{.DockerRootDir}}')" | tee -a "$proof/disk" |
    awk -v n="$1" 'NR>1 && $4<n{bad=1}END{exit bad || NR<3}'
}
docker version --format '{{.Server.Os}} {{.Server.Version}}' > "$proof/engine"
nproc > "$proof/cpu"
grep MemAvailable /proc/meminfo > "$proof/memory"
[[ $(nproc) -ge 2 ]] && awk '$2<2200000 {exit 1}' "$proof/memory" || exit 1
space 8589934592
cleanup() {
  rc=$?
  echo "$rc" > "$proof/test-exit-status"
  trap - EXIT
  set +e
  for name in "$worker" "$app" "$mock"; do
    if [[ $(docker inspect -f '{{index .Config.Labels "star-rehearsal"}}' "$name" 2>/dev/null) == "$id" ]]; then
      docker logs --tail 30 "$name" > "$proof/$name.log" 2>&1
      docker rm -f "$name" >> "$proof/removed" || rc=1
    fi
  done
  for kind in network volume; do
    for obj in $(docker "$kind" ls --filter "label=$label" --format '{{.Name}}'); do
      [[ $obj == "$id-"* ]] && docker "$kind" rm "$obj" >> "$proof/removed" || rc=1
    done
  done
  for image in "$id:base" "$id:next"; do
    if [[ $(docker image inspect -f '{{index .Config.Labels "star-rehearsal"}}' "$image" 2>/dev/null) == "$id" ]]; then
      docker image rm "$image" >> "$proof/removed" || rc=1
    fi
  done
  echo "$rc" > "$proof/exit-status"
  echo "runner result $rc"
  exit "$rc"
}
trap cleanup EXIT
trap 'echo "line $LINENO failed" | tee -a "$proof/error" >&2' ERR
build() {
  mkdir "$RUNNER_TEMP/$1"
  git archive "$2" | tar xf - -C "$RUNNER_TEMP/$1"
  docker build --build-arg BUILD_REVISION="$2" --label "$label" -t "$id:$1" "$RUNNER_TEMP/$1"
  docker image inspect "$id:$1" -f '{{.Id}} {{.Size}}' >> "$proof/images"
}
build base "$base"
build next "$candidate"
space 2147483648
docker network create --label "$label" --internal "$net"
[[ $(docker network inspect -f '{{.Internal}}' "$net") == true ]]
newvol() { docker volume create --label "$label" "$id-$1"; }
utility() { docker run --rm --network none --user 0:0 --entrypoint sh "$@" "$id:base" -c "$cmd"; }
copy() {
  newvol "$2"
  cmd='cp -a /from/. /to/ && chown 1001:1001 /to' utility -v "$id-$1:/from:ro" -v "$id-$2:/to"
}
manifest() {
  cmd='cd /d && test -z "$(find . -type l -print -quit)" && find . -type f -exec sha256sum {} \;' utility -v "$id-$1:/d:ro" | LC_ALL=C sort -k2 > "$proof/$2.sha256"
  cmd='cd /d && find . -type f -exec stat -c "%n %s" {} \;' utility -v "$id-$1:/d:ro" | LC_ALL=C sort > "$proof/$2.bytes"
  [[ -s $proof/$2.bytes && $(wc -l < "$proof/$2.bytes") == "$(wc -l < "$proof/$2.sha256")" ]]
  awk '{n+=$NF} END{print NR,n}' "$proof/$2.bytes" >> "$proof/space-used"
  space 1073741824
}
same() {
  for ext in sha256 bytes; do
    diff -u "$proof/$1.$ext" "$proof/$2.$ext" > "$proof/$1-$2-$ext.diff"
  done
}
docker run -d --name "$mock" --label "$label" --network "$net" --network-alias synthetic \
  -v "$PWD/scripts/ci-cloudsea-synthetic-forecast.cjs:/fixture.cjs:ro" -e PORT=18845 --entrypoint node "$id:base" /fixture.cjs
probe() {
  docker exec "$app" node -e '
  fetch("http://127.0.0.1:3000"+process.argv[1],{signal:AbortSignal.timeout(90000)}).then(async r=>{
    const body=await r.text();
    if(r.status!==Number(process.argv[2])) throw Error(r.status+" "+body.slice(0,180));
    if(process.argv[3]) {
      const actual=r.headers.get("x-"+process.argv[4]+"-cache");
      if(actual!==process.argv[3]) throw Error("cache expectation "+process.argv[3]+" got "+actual);
      console.error(process.argv[1],r.status,actual);
    }
    process.stdout.write(body);
  })' "$2" "$1" "${3:-}" "${4:-}"
}
start() {
  phase=$1; image="$id:$2"; rev=$3; vol="$id-$4"; mode=$5
  echo "$phase $rev $vol $mode $(date -u -Iseconds)" >> "$proof/phases"
  docker run -d --label "$label" --name "$app" --network "$net" --network-alias star-app \
    -v "$vol:/app/data/snapshots:$mode" -e OBSERVING_SNAPSHOT_DIR=/app/data/snapshots/observing \
    -e STARPHOTO_CLOUDSEA_SNAPSHOT_DIR=/app/data/snapshots/cloudsea -e STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT=0 \
    -e OPEN_METEO_FORECAST_URL=http://synthetic:18845/v1/forecast "$image"
  for _ in {1..45}; do
    if probe 200 /healthz > "$proof/$phase-health.json" 2>/dev/null; then break; fi
    sleep 1
  done
  jq -e --arg sha "$rev" '.buildRevision==$sha' "$proof/$phase-health.json" >/dev/null
  probe 200 /api/acceptance-capabilities > "$proof/$phase-catalog.json"
  jq -e --arg sha "$rev" '.buildRevision==$sha and (.siteCatalog.cloudsea|unique|length)==54 and (.siteCatalog.fireglow|unique|length)==282' "$proof/$phase-catalog.json" >/dev/null
  for route in / /sites /cloudsea /fireglow; do probe 200 "$route" >/dev/null; done
}
stop() {
  docker stop "$app"
  docker logs --tail 40 "$app" > "$proof/$phase-app.log" 2>&1
  docker rm "$app" >> "$proof/removed"
}
worker_check() {
  [[ $mode == rw ]]
  local previous=0
  if [[ -f $proof/baseline-worker.jsonl ]]; then
    previous=$(jq -s 'map(select(.event=="start"))|length' "$proof/baseline-worker.jsonl")
  fi
  docker run -d --label "$label" --name "$worker" --network "$net" -v "$vol:/app/data/snapshots" \
    -e OBSERVING_SNAPSHOT_DIR=/app/data/snapshots/observing -e SNAPSHOT_BASE_URL=http://star-app:3000 \
    -e SNAPSHOT_MODEL=gfs --entrypoint node "$image" scripts/observing-snapshot-worker.mjs
  for _ in {1..45}; do
    docker exec "$worker" sh -c 'cat /app/data/snapshots/observing/worker-receipts/natural-worker-*.jsonl' > "$proof/$phase-worker.jsonl" 2>/dev/null || :
    if jq -se --argjson prev "$previous" --arg rev "$rev" 'map(select(.event=="start"))|select(length>$prev)|last|.workerBuildRevision==$rev and .appBuildRevision==$rev and .revisionMatch=="match" and .catalogStatus=="verified"' "$proof/$phase-worker.jsonl" >/dev/null; then break; fi
    sleep 1
  done
  docker stop "$worker"
  docker logs --tail 15 "$worker" > "$proof/$phase-worker.log" 2>&1
  docker rm "$worker" >> "$proof/removed"
  jq -se --argjson prev "$previous" --arg rev "$rev" 'map(select(.event=="start"))|select(length>$prev)|last|.workerBuildRevision==$rev and .appBuildRevision==$rev and .revisionMatch=="match" and .catalogStatus=="verified"' "$proof/$phase-worker.jsonl" >/dev/null
}
sent() { docker logs "$mock" | awk '/^request /{n++} END{print n+0}'; }
check() {
  local date=$1 topic=$2 action=$3 file="$proof/$phase-$1-$2-$3.json"
  local url="/api/$topic/snapshot?date=$date&model=gfs"
  if [[ $action == reject ]]; then
    # Both fixed route versions reject an incompatible providerValidationVersion.
    # An upstream or local throttle must never satisfy this check.
    probe 429 "$url&cache_only=1&allow_partial=1" cache-only-miss "$topic" > "$file" 2>> "$proof/reads"
    jq -e '.error=="cache-only-miss" and (has("sites")|not)' "$file" >/dev/null
    return
  fi
  if [[ $action == refresh || $action == warm || $action == cached ]]; then
    # Never waive minute budgets, even with the synthetic service.
    local before=0 latest=0 delay=0
    if docker exec "$app" test -f /app/data/snapshots/observing/weather-quota-ledger-v1.json; then
      docker exec "$app" cat /app/data/snapshots/observing/weather-quota-ledger-v1.json > "$file.before"
      before=$(jq -er '.monthWeight' "$file.before")
      latest=$(jq -er '([.dispatched[].at]|max // 0) / 1000 | ceil' "$file.before")
      delay=$((latest+64-$(date +%s)))
      [[ $delay -le 66 ]]
      if [[ $action == refresh ]] && ((delay>0)); then sleep "$delay"; fi
    fi
    local sent0 sent1
    sent0=$(sent)
    if [[ $action == cached ]]; then
      probe 200 "$url&refresh=0" > "$file"
    else
      probe 200 "$url&refresh=1" > "$file"
    fi
    sent1=$(sent)
    echo "$phase $date $topic $action $sent0 $sent1" >> "$proof/provider-calls"
    docker exec "$app" cat /app/data/snapshots/observing/weather-quota-ledger-v1.json > "$file.after"
    if [[ $action == cached ]]; then
      [[ $sent1 == "$sent0" ]]
      cmp "$file.before" "$file.after"
      jq -e --slurpfile first "$proof/$phase-$date-$topic-refresh.json" \
        '.date==$first[0].date and .generatedAt==$first[0].generatedAt and .sites==$first[0].sites and .provenance==$first[0].provenance' "$file" >/dev/null
    elif [[ $action == warm ]]; then
      [[ $sent1 == "$sent0" ]]
      cmp "$file.before" "$file.after"
      jq -e --slurpfile first "$proof/$phase-${dates[0]}-fireglow-refresh.json" \
        '.date!=$first[0].date and .provenance.sourcesBySite==$first[0].provenance.sourcesBySite' "$file" >/dev/null
    else
      [[ $sent1 -gt $sent0 ]]
      if [[ $topic == fireglow ]]; then [[ $((sent1-sent0)) == 12 ]]; fi
      jq -e --argjson n "$before" '.monthWeight>$n and .monthWeight<=2400000' "$file.after" >/dev/null
    fi
  else
    probe 200 "$url&cache_only=1&allow_partial=1" cache-only "$topic" > "$file" 2>> "$proof/reads"
  fi
  jq -e --arg day "$date" --arg t "$topic" --slurpfile cap "$proof/baseline-catalog.json" '
    .date==$day and .model=="gfs" and (.generatedAt|sub("[.][0-9]+Z$";"Z")|fromdateiso8601)>0 and
    (.sites|keys)==($cap[0].siteCatalog[$t]|sort) and
    (.provenance.sourcesBySite|keys)==(.sites|keys) and
    all(.provenance.sourcesBySite[]; (map(.dataset)|sort)==(if $t=="cloudsea" then ["pressure","surface"] else ["surface"] end) and
      all(.[]; .provider=="Open-Meteo" and .model=="gfs" and (.sourceFetchedAt|sub("[.][0-9]+Z$";"Z")|fromdateiso8601)>0)) and
    all(.sites[] | .morning, .evening; .score==null or ((.score|type)=="number" and .score>=0 and .score<=100)) and
    ([.sites[]|select((.morning.score|type)=="number" and (.evening.score|type)=="number")]|length)>=2
  ' "$file" >/dev/null
  jq -c --arg t "$topic" '{date,generatedAt,topic:$t,ids:(.sites|length),
    morning:([.sites[].morning.score|numbers]|length),evening:([.sites[].evening.score|numbers]|length),
    eligible:([.sites[]|select((.morning.score|type)=="number" and (.evening.score|type)=="number")]|length),
    pressure:.pressure.availableSites}' "$file" >> "$proof/$phase-scores.jsonl"
  if [[ $action == refresh ]]; then
    # Only this deliberately complete synthetic input has a 54/54 coverage expectation.
    # Scored sites are counted separately. Real weather is never held to this fixture.
    if [[ $topic == cloudsea ]]; then
      jq -e '.surface.availableSites==54 and .pressure.availableSites==54' "$file" >/dev/null
    fi
    jq -e '.stale==false and (.refreshError|not)' "$file" >/dev/null
    if [[ $phase != baseline ]]; then
      jq -e --slurpfile before "$proof/baseline-$date-$topic-refresh.json" '.generatedAt>$before[0].generatedAt' "$file" >/dev/null
    fi
  elif [[ $phase == restored || $phase == upgrade || $phase == restart ]]; then
    local from=baseline
    if [[ $phase == restart ]]; then from=candidate; fi
    jq -e --slurpfile old "$proof/$from-$date-$topic-refresh.json" '
      def business: [.date,.model,.generatedAt,.provenance.sourcesBySite,.sites];
      business==($old[0]|business)' "$file" >/dev/null
  fi
}
matrix() {
  for day in "${dates[@]}"; do
    for topic in cloudsea fireglow; do
      echo "$phase $day $topic $1"
      check "$day" "$topic" "$1"
    done
  done
}
ledger() {
  cmd='cat /d/observing/weather-quota-ledger-v1.json' utility -v "$id-$1:/d:ro" > "$proof/$2-ledger.json"
  jq -e '.version==1 and .monthWeight>0 and (.dispatched|length)>0' "$proof/$2-ledger.json" >/dev/null
}
mapfile -t dates < <(node -e 'for(let i of [1,2]) console.log(new Date(Date.now()+28800000+i*86400000).toISOString().slice(0,10))')
[[ ${#dates[@]} == 2 ]]
newvol live
cmd='mkdir -p /d/observing /d/cloudsea && chown -R 1001:1001 /d' utility -v "$id-live:/d"
write_phase() {
  case "$1:$image:$mode" in
    "baseline:$id:base:rw"|"candidate:$id:next:rw"|"business:$id:base:rw") ;;
    *) return 1;;
  esac
  phase=$1
  echo "write $phase $rev $vol $mode $(date -u -Iseconds)" >> "$proof/phases"
  # A four-day GFS batch serves both dates. Check the warm path separately.
  check "${dates[0]}" cloudsea refresh
  check "${dates[0]}" fireglow refresh
  # Known warm snapshot -> automatic read. Then explicit other date in
  # the same 60s group -> shared four-day raw. Both must issue zero requests.
  check "${dates[0]}" fireglow cached
  check "${dates[1]}" fireglow warm
  check "${dates[1]}" cloudsea refresh
  stop
  # Candidate must fetch even with a warm disk cache. The old app has no such contract.
  if [[ $phase != candidate ]]; then isolate_raw "$phase-d2"; fi
  start "$phase" "${image#*:}" "$rev" "${vol#"$id-"}" rw
  check "${dates[1]}" fireglow refresh
  jq -e --slurpfile prev "$proof/$phase-${dates[1]}-fireglow-warm.json" \
    '.sites==$prev[0].sites and
      ([.provenance.sourcesBySite[][]|.sourceFetchedAt]|min) > ([$prev[0].provenance.sourcesBySite[][]|.sourceFetchedAt]|max)' \
    "$proof/$phase-${dates[1]}-fireglow-refresh.json" >/dev/null
}
isolate_raw() {
  # Preserve synthetic raw files for the manifest. Never touch the budget or snapshots.
  [[ $vol == "$id-live" || $vol == "$id-working" || $vol == "$id-business" ]]
  cmd="cd /d/observing && test ! -e kept-$1 && mv finder-raw-cache-v1 kept-$1" utility -v "$vol:/d"
}
start baseline base "$base" live rw
write_phase baseline
worker_check
stop
manifest live original
ledger live original
bytes=$(awk '{s+=$NF}END{print s}' "$proof/original.bytes")
space $((bytes*10+1073741824))
copy live backup
manifest backup backup
same original backup
copy backup incompatible
cmd='for f in /d/cloudsea/cloudsea-*-gfs.json /d/observing/fireglow-source-v2-*-gfs.json; do
  node -e '\''const fs=require("fs"),p=process.argv[1],o=JSON.parse(fs.readFileSync(p));o.providerValidationVersion="incompatible";fs.writeFileSync(p,JSON.stringify(o))'\'' "$f" || exit 1
done' utility -v "$id-incompatible:/d"
start reject-old base "$base" incompatible ro
matrix reject
stop
start reject-new next "$candidate" incompatible ro
matrix reject
stop
copy backup working
start upgrade next "$candidate" working rw
matrix read
stop
# The candidate starts with every original file, including warm raw weather and both dates.
manifest working prewrite
same original prewrite
start candidate next "$candidate" working rw
write_phase candidate
worker_check
docker kill --signal KILL "$app"
[[ $(docker inspect -f '{{.State.ExitCode}}' "$app" | tee "$proof/killed") == 137 ]]
docker rm "$app" >> "$proof/removed"
manifest working killed
ledger working candidate
start restart next "$candidate" working rw
matrix read
stop
cmd='printf "damaged\n" >/d/observing/weather-quota-ledger-v1.json; touch /d/unexpected; rm /d/cloudsea/cloudsea-*-gfs.json' utility -v "$id-working:/d"
manifest working damaged
if diff -u "$proof/original.sha256" "$proof/damaged.sha256" > "$proof/damage.diff"; then exit 1; fi
grep -q '^+.*unexpected' "$proof/damage.diff"
grep -q '^-.*cloudsea/cloudsea-' "$proof/damage.diff"
t0=$SECONDS
copy backup restored
manifest restored restored
same original restored
ledger restored restored
cmp "$proof/original-ledger.json" "$proof/restored-ledger.json"
start restored base "$base" restored ro
matrix read
stop
echo $((SECONDS-t0)) > "$proof/recovery-seconds"
copy restored business
vol="$id-business"
isolate_raw business-d1
start business base "$base" business rw
write_phase business
worker_check
stop
ledger business business
manifest business business
for v in backup restored live; do
  manifest "$v" "$v-final"
  same original "$v-final"
done
jq -n --arg tool "$GITHUB_SHA" --arg baseline "$base" --arg candidate "$candidate" --argjson seconds "$(cat "$proof/recovery-seconds")" \
  '{tool:$tool,baseline:$baseline,candidate:$candidate,recoverySeconds:$seconds,synthetic:true,production:false,release:false}' | tee "$proof/result.json"
