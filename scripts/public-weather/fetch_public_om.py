"""Manually materialize a bounded, source-labelled GFS batch from Open-Meteo AWS Open Data."""

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, time, timedelta, timezone
import json
import math
from pathlib import Path
import threading
import time as monotonic

from omfiles import OmFileReader
import requests
from urllib3.exceptions import ProtocolError, ReadTimeoutError

BUCKET = "https://openmeteo.s3.amazonaws.com"
SURFACE = "ncep_gfs013"
PRESSURE = "ncep_gfs025"
SHANGHAI = timezone(timedelta(hours=8))
SURFACE_TIME_AXIS = "om-variable-time-v1"
LEVELS = (1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 725, 700, 650, 600, 550, 500)
PRESSURE_FIELDS = tuple(
    f"{field}_{level}hPa"
    for level in LEVELS
    for field in ("cloud_cover", "relative_humidity", "temperature", "geopotential_height")
)
SHARED_FIELDS = ("cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "precipitation")
SURFACE_FIELDS = (*SHARED_FIELDS, "relative_humidity_2m", "wind_u_component_10m", "wind_v_component_10m")
CLOUD_HOURS = {5, 6, 7, 8, 17, 18, 19}
WORKERS = 12
SPATIAL_RANGE_BLOCK = 2048
SPATIAL_METADATA_TAIL = 65536
RETRY_ATTEMPTS = 3
TRANSIENT_STATUS = {429, 500, 502, 503, 504}


class TrafficBudget:
    def __init__(self):
        self.requests = 0
        self.ranges = 0
        self.bytes = 0
        self.started = monotonic.monotonic()
        self.lock = threading.Lock()
        self.object_lock = threading.Lock()
        self.backoff_lock = threading.Lock()
        self.cooldown_lock = threading.Lock()
        self.cooldown_until = 0.0
        self.objects = {}
        self.backoffs = []
        self.requests_during_backoff = 0

    def reserve(self, size=0, ranged=False):
        with self.lock:
            self.requests += 1
            self.ranges += ranged
            self.bytes += size
            if self.requests > 12_000 or self.bytes > 36 * 1024 * 1024 or monotonic.monotonic() - self.started > 720:
                raise RuntimeError("Open Data request, byte or time limit reached")

    def note_object(self, path, size, etag):
        if not etag:
            raise RuntimeError("Open Data object lacks an ETag")
        with self.object_lock:
            entry = self.objects.setdefault(path, {
                "path": path, "bytes": 0, "etag": str(etag), "rangeRequests": 0, "rangeBytes": 0,
            })
            if entry["etag"] and (entry["etag"] != str(etag) or
                                  (size is not None and entry.get("size", int(size)) != int(size))):
                raise RuntimeError("Open Data object changed during the batch")
            entry["etag"] = str(etag)
            if size is not None:
                entry["size"] = int(size)

    def note_range(self, path, byte_count):
        with self.object_lock:
            entry = self.objects.setdefault(path, {
                "path": path, "bytes": 0, "etag": "", "rangeRequests": 0, "rangeBytes": 0,
            })
            entry["rangeRequests"] += 1
            entry["rangeBytes"] += int(byte_count)
            entry["bytes"] += int(byte_count)

    def object_report(self):
        with self.object_lock:
            return sorted((dict(value) for value in self.objects.values()), key=lambda item: item["path"])

    def note_backoff(self, *, url, status, attempt, wait_seconds, retry_after, reason):
        """Record every provider-directed backoff with its source and wall clock."""
        now = monotonic.monotonic()
        with self.cooldown_lock:
            # One throttled request pauses the shared source for every worker.
            self.cooldown_until = max(self.cooldown_until, now + float(wait_seconds))
        with self.backoff_lock:
            self.backoffs.append({
                "source": "open-meteo-s3",
                "at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
                "status": status,
                "attempt": attempt,
                "waitSeconds": round(float(wait_seconds), 3),
                "retryAfter": retry_after,
                "reason": reason,
                "url": url,
            })

    def await_cooldown(self):
        """Block new requests while the shared source cooldown is in force."""
        while True:
            with self.cooldown_lock:
                remaining = self.cooldown_until - monotonic.monotonic()
            if remaining <= 0:
                return
            monotonic.sleep(remaining)

    def backoff_report(self):
        with self.backoff_lock:
            return [dict(value) for value in self.backoffs]

    def report(self):
        return {
            "requests": self.requests, "ranges": self.ranges, "rangeBytes": self.bytes,
            "seconds": round(monotonic.monotonic() - self.started, 2),
            "backoffCount": len(self.backoffs),
            # Requests are serialized inside one backoff wait: this counter must
            # stay zero for the evidence to prove no in-cool-down requests.
            "requestsDuringBackoff": self.requests_during_backoff,
        }


class IncompleteBody(RuntimeError):
    """HTTP status was accepted, but the response body was cut short."""


class OpenDataReader:
    """OM files are accessed with bounded HTTP Range, never by downloading full grids."""

    def __init__(self, budget):
        self.session = requests.Session()
        self.budget = budget
        self.objects = {}
        self.spatial_ranges = {}

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.session.close()

    def request(self, method, url, *, size=0, ranged=False, headers=None, timeout=(6, 18), consume=None):
        """Retry transient source failures with provider-directed backoff inside the budget."""
        last_error = None
        for attempt in range(RETRY_ATTEMPTS):
            delay = 0.5 * (2 ** attempt)
            status = None
            retry_after = None
            reason = "request failed"
            self.budget.await_cooldown()
            with self.budget.cooldown_lock:
                if monotonic.monotonic() < self.budget.cooldown_until:
                    self.budget.requests_during_backoff += 1
            self.budget.reserve(size, ranged)
            try:
                response = self.session.request(
                    method, url, headers=headers or {}, timeout=timeout,
                    allow_redirects=False, stream=True,
                )
                status = response.status_code
                if status not in TRANSIENT_STATUS:
                    if consume is None:
                        return response
                    # stream=True only reads headers. Keep the bounded body read
                    # inside the same retry and traffic budget as the request.
                    with response:
                        return consume(response)
            except requests.HTTPError:
                raise
            except (requests.RequestException, ProtocolError, ReadTimeoutError, IncompleteBody) as error:
                last_error = error
                reason = type(error).__name__
            else:
                retry_after = response.headers.get("Retry-After")
                response.close()
                last_error = RuntimeError(f"Open Data transient status {status}")
                reason = f"HTTP {status}"
                parsed = retry_after_seconds(retry_after)
                if parsed is not None:
                    delay = parsed
            if attempt + 1 >= RETRY_ATTEMPTS:
                break
            # Respect the provider's actual Retry-After. The wait is bounded only
            # by the 720-second batch budget, never silently truncated.
            remaining = 720.0 - (monotonic.monotonic() - self.budget.started)
            wait = max(0.5, float(delay))
            if wait > remaining:
                raise RuntimeError("Retry-After exceeds the remaining public batch time budget")
            self.budget.note_backoff(
                url=url, status=status, attempt=attempt + 1, wait_seconds=wait,
                retry_after=retry_after, reason=reason,
            )
            monotonic.sleep(wait)
        raise last_error if last_error else RuntimeError("Open Data request failed")

    def json(self, url):
        def read_metadata(response):
            response.raise_for_status()
            if response.status_code != 200:
                raise RuntimeError("Unexpected metadata response")
            data = response.raw.read(262_145)
            if len(data) > 262_144:
                raise RuntimeError("Open Data metadata exceeds the limit")
            length = response.headers.get("Content-Length")
            if length is not None and len(data) != int(length):
                raise IncompleteBody("Incomplete Open Data metadata")
            self.budget.note_object(url, len(data), response.headers.get("ETag"))
            return json.loads(data)

        return self.request("GET", url, consume=read_metadata)

    def size(self, path):
        if path not in self.objects:
            with self.request("HEAD", path, timeout=(6, 16)) as response:
                response.raise_for_status()
                if response.status_code != 200 or not response.headers.get("ETag"):
                    raise RuntimeError("Open Data object has an unexpected identity")
                self.objects[path] = (int(response.headers["Content-Length"]), response.headers["ETag"])
                self.budget.note_object(path, self.objects[path][0], self.objects[path][1])
        return self.objects[path][0]

    def cat_file(self, path, start=None, end=None, **_):
        total = self.size(path)
        start = 0 if start is None else total + start if start < 0 else start
        end = total if end is None else total + end if end < 0 else end
        if not 0 <= start <= end <= total or end - start > 524_288:
            raise RuntimeError("Unsafe Open Data range")
        if start == end:
            return b""
        if "/data_spatial/" in path:
            tail = max(0, total - SPATIAL_METADATA_TAIL)
            if start >= tail:
                return self.spatial_range(path, tail, total)[start - tail:end - tail]
            if end - start <= SPATIAL_RANGE_BLOCK:
                aligned = start // SPATIAL_RANGE_BLOCK * SPATIAL_RANGE_BLOCK
                body = b"".join(
                    self.spatial_range(path, offset, min(offset + SPATIAL_RANGE_BLOCK, total))
                    for offset in range(aligned, end, SPATIAL_RANGE_BLOCK)
                )
                return body[start - aligned:end - aligned]
        return self.download_range(path, start, end)

    def spatial_range(self, path, start, end):
        key = (path, self.objects[path][1], start, end)
        if key not in self.spatial_ranges:
            self.spatial_ranges[key] = self.download_range(path, start, end)
        return self.spatial_ranges[key]

    def download_range(self, path, start, end):
        total, etag = self.objects[path]
        headers = {"Range": f"bytes={start}-{end - 1}", "If-Match": etag, "Accept-Encoding": "identity"}

        def read_range(response):
            if response.headers.get("ETag") != etag:
                raise RuntimeError("Open Data range object changed")
            if response.status_code != 206 or response.headers.get("Content-Range") != f"bytes {start}-{end - 1}/{total}":
                raise RuntimeError(f"Open Data range rejected ({response.status_code})")
            body = response.raw.read(end - start + 1)
            if len(body) < end - start:
                raise IncompleteBody("Incomplete Open Data range")
            if len(body) > end - start:
                raise RuntimeError("Oversized Open Data range")
            self.budget.note_range(path, end - start)
            return body

        return self.request("GET", path, size=end - start, ranged=True, headers=headers, consume=read_range)


def retry_after_seconds(value):
    """Return the provider Retry-After in seconds (numeric or HTTP-date)."""
    if not value:
        return None
    try:
        return max(0.0, float(value))
    except (TypeError, ValueError):
        pass
    try:
        from email.utils import parsedate_to_datetime
        target = parsedate_to_datetime(value)
        if target.tzinfo is None:
            target = target.replace(tzinfo=timezone.utc)
        return max(0.0, (target - datetime.now(timezone.utc)).total_seconds())
    except (TypeError, ValueError, OverflowError):
        return None


def parse_utc(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


def utc_text(value):
    return value.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def grid_point(site, domain):
    if domain == SURFACE:
        dy, dx, ny, nx = 0.11714935, 360 / 3072, 1536, 3072
        min_lat = -dy * (ny - 1) / 2
    else:
        dy, dx, ny, nx, min_lat = 0.25, 0.25, 721, 1440, -90
    y = min(ny - 1, max(0, math.floor((site["latitude"] - min_lat) / dy + 0.5)))
    x = math.floor((site["longitude"] + 180) / dx + 0.5) % nx
    return (y, x, min_lat + dy * y, -180 + dx * x)


def tile(point):
    return point[0] // 20, point[1] // 20


def select_sites(catalogue, chosen_tile, *, all_fireglow=False):
    cloud = catalogue["cloudSea"]
    fire = catalogue["fireglow"]
    if not cloud or len({site["id"] for site in cloud}) != len(cloud):
        raise ValueError("CloudSea catalogue must contain unique sites")
    if all_fireglow:
        if chosen_tile is not None or not fire or len({site["id"] for site in fire}) != len(fire):
            raise ValueError("Full Fireglow needs a unique catalogue and no regional tile")
        return cloud, fire, None
    available = Counter(tile(grid_point(site, PRESSURE)) for site in cloud)
    selected = chosen_tile or list(available.most_common(1)[0][0])
    if chosen_tile is not None:
        cloud = [site for site in cloud if tile(grid_point(site, PRESSURE)) == tuple(selected)]
    fire = [site for site in fire if tile(grid_point(site, PRESSURE)) == tuple(selected)]
    if len(cloud) < 2 or len(fire) < 2:
        raise ValueError("The requested grid tile has fewer than two sites per topic")
    return cloud, fire, selected


def json_number(value):
    return float(value) if math.isfinite(value) else None


def map_chunks(points, chunks):
    dy, dx = chunks[:2]
    grouped = defaultdict(list)
    for y, x, *_ in points:
        grouped[(y // dy * dy, x // dx * dx)].append((y, x))
    return grouped


def read_points(reader, points, time_slice=None):
    if reader.shape[:2] not in ((721, 1440), (1536, 3072)):
        raise ValueError("Unexpected GFS horizontal grid")
    dy, dx = reader.chunks[:2]
    result = {}
    for (top, left), locations in map_chunks(points, reader.chunks).items():
        selector = (slice(top, min(top + dy, reader.shape[0])), slice(left, min(left + dx, reader.shape[1])))
        selector = selector if time_slice is None else (*selector, time_slice)
        values = reader[selector]
        for y, x in locations:
            value = values[y - top, x - left]
            result[(y, x)] = json_number(value) if time_slice is None else [json_number(item) for item in value]
    return result


def spatial_order(root):
    order = {}
    for index in range(root.num_children):
        with root.get_child_by_index(index) as variable:
            order[variable.name] = index
    if not set(PRESSURE_FIELDS).issubset(order):
        raise RuntimeError("Open Data file lacks required pressure variables")
    return order


def spatial_url(run, valid):
    return f"{BUCKET}/data_spatial/{PRESSURE}/{run:%Y/%m/%d/%H%MZ}/{valid:%Y-%m-%dT%H%M}.om"


def read_pressure(valid, reference, order, points, budget):
    url = spatial_url(reference, valid)
    with OpenDataReader(budget) as backend, OmFileReader.from_fsspec(backend, url) as root:
        data = {}
        encoding = {}
        for field in PRESSURE_FIELDS:
            with root.get_child_by_index(order[field]) as variable:
                if variable.name == field:
                    data[field] = read_points(variable, points)
                    encoding[field] = [variable.compression_name, variable.scale_factor, variable.add_offset]
                    continue
            # Forecast steps may publish different child ordering.
            order = spatial_order(root)
            with root.get_child_by_index(order[field]) as variable:
                data[field] = read_points(variable, points)
                encoding[field] = [variable.compression_name, variable.scale_factor, variable.add_offset]
    return valid, data, encoding


def field_time_slice(axis, times):
    # Backward averages and sums can start one step later than meta.json.
    wanted = [int(t.timestamp()) for t in times]
    if not wanted or any(b <= a for a, b in zip(axis, axis[1:])):
        raise ValueError("Invalid OM time axis")
    start = axis.index(wanted[0])
    stop = start + len(wanted)
    if axis[start:stop] != wanted:
        raise ValueError("Requested hours do not match the OM field time axis")
    return slice(start, stop)


def read_surface(field, prefix, points, times, budget, reference, unit=None):
    url = prefix + field + ".om"
    with OpenDataReader(budget) as backend, OmFileReader.from_fsspec(backend, url) as root:
        if len(root.shape) != 3:
            raise ValueError(f"Open Data surface array {field} has no time axis")
        with root.get_child_by_name("forecast_reference_time") as run:
            if run.read_scalar() != int(reference.timestamp()):
                raise ValueError(f"Wrong run for {field}")
        with root.get_child_by_name("time") as clock:
            if clock.shape != (root.shape[2],):
                raise ValueError(f"Wrong time dimension for {field}")
            select = field_time_slice(clock[:].tolist(), times)
        if unit is not None:
            with root.get_child_by_name("unit") as units:
                if units.read_scalar() != unit:
                    raise ValueError(f"Unexpected unit for {field}")
        values = read_points(root, points, select)
        return field, values, [root.compression_name, root.scale_factor, root.add_offset]


def read_terrain(domain, points, budget):
    with OpenDataReader(budget) as backend:
        url = f"{BUCKET}/data/{domain}/static/HSURF.om"
        with OmFileReader.from_fsspec(backend, url) as root:
            return read_points(root, points)


def grid_record(point, terrain, fields, domain):
    y, x, latitude, longitude = point
    elevation = terrain[(y, x)]
    if elevation is None:
        raise ValueError("Native grid did not contain terrain")
    return {
        "latitude": latitude, "longitude": longitude, "elevation": elevation,
        "providerModel": domain, "fields": {name: values[(y, x)] for name, values in fields.items()},
    }


def same_source(reader, previous, reference, days, surface_path, pressure_times):
    """Only use provider URLs we construct. Never fetch a URL from a receipt."""
    if (previous.get("surfaceTimeAxis") != SURFACE_TIME_AXIS or
            previous.get("dates") != [day.isoformat() for day in days] or
            previous.get("runAt") != utc_text(reference)):
        return False
    for domain in (SURFACE, PRESSURE):
        reader.size(f"{BUCKET}/data/{domain}/static/HSURF.om")
    for field in SURFACE_FIELDS:
        reader.size(surface_path + field + ".om")
    for valid in pressure_times:
        reader.size(spatial_url(reference, valid))

    def identity(objects):
        return sorted((item["path"], item["etag"], item["size"]) for item in objects)

    return identity(reader.budget.object_report()) == identity(previous["sourceObjects"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalogue", type=Path, help="JSON with cloudSea and fireglow catalogue arrays")
    parser.add_argument("output", type=Path, help="new path for normalized weather JSON")
    parser.add_argument("--date", action="append", required=True, type=date.fromisoformat)
    parser.add_argument("--previous-receipt", type=Path, help="skip unchanged local manual batches")
    parser.add_argument("--tile", nargs=2, type=int, metavar=("ROW", "COLUMN"),
                        help="restrict to one diagnostic GFS025 20-cell tile; by default all CloudSea sites are fetched")
    parser.add_argument("--all-fireglow", action="store_true",
                        help="diagnose the complete Fireglow catalogue in a separate offline batch")
    args = parser.parse_args()
    if args.output.exists() or not args.output.parent.is_dir():
        raise ValueError("Provide a new output path inside an existing isolated directory")
    days = sorted(set(args.date))
    if len(days) != 2 or (days[-1] - days[0]).days != 1:
        raise ValueError("Two consecutive Shanghai dates are required")
    cloud, fire, selected = select_sites(json.loads(args.catalogue.read_text(encoding="utf-8-sig")),
                                         args.tile, all_fireglow=args.all_fireglow)
    budget = TrafficBudget()
    started = datetime.now(timezone.utc)
    times = [datetime.combine(day, time(hour), SHANGHAI).astimezone(timezone.utc) for day in days for hour in range(24)]
    pressure_times = [value for value in times if value.astimezone(SHANGHAI).hour in CLOUD_HOURS]
    with OpenDataReader(budget) as reader:
        metas = {
            domain: reader.json(f"{BUCKET}/data_spatial/{domain}/latest.json")
            for domain in (SURFACE, PRESSURE)
        }
        references = {domain: parse_utc(metas[domain]["reference_time"]) for domain in (SURFACE, PRESSURE)}
        reference = references[SURFACE]
        if (references[PRESSURE] != reference or
                not all(item["completed"] for item in metas.values()) or
                not timedelta(0) <= started - reference <= timedelta(hours=18)):
            raise RuntimeError("No matching recent complete surface and pressure run")
        if not set(PRESSURE_FIELDS).issubset(metas[PRESSURE]["variables"]):
            raise RuntimeError("Published pressure manifest lacks the 17-level schema")
        if not set(pressure_times).issubset({parse_utc(t) for t in metas[PRESSURE]["valid_times"]}):
            raise RuntimeError("Pressure run does not cover the requested valid hours")
        surface_path = f"{BUCKET}/data_run/{SURFACE}/{reference:%Y/%m/%d/%H%MZ}/"
        surface_meta = reader.json(surface_path + "meta.json")
        timeline = [parse_utc(t) for t in surface_meta["valid_times"]]
        if parse_utc(surface_meta["reference_time"]) != reference or not set(SURFACE_FIELDS).issubset(surface_meta["variables"]):
            raise RuntimeError("Published surface run identity or required variables changed")
        if args.previous_receipt:
            previous = json.loads(args.previous_receipt.read_text(encoding="utf-8"))
            if timeline[timeline.index(times[0]):][:len(times)] != times:
                raise RuntimeError("Native GFS surface run has missing or non-hourly valid times")
            if same_source(reader, previous, reference, days, surface_path, pressure_times):
                print("Unchanged source", json.dumps(budget.report()), flush=True)
                return
    start = timeline.index(times[0])
    stop = start + len(times)
    if timeline[start:stop] != times:
        raise RuntimeError("Native GFS surface run has missing or non-hourly valid times")
    pressure_points = sorted({grid_point(site, PRESSURE) for site in cloud})
    cloud_points = sorted({grid_point(site, SURFACE) for site in cloud})
    surface_points = sorted({grid_point(site, SURFACE) for site in (*cloud, *fire)})
    scope = "regional" if args.tile else "catalogue"
    area = "catalogue" if args.all_fireglow else selected
    print(f"Public GFS run {utc_text(reference)}; CloudSea {scope}, {len(cloud)} sites/{len(pressure_points)} grid points; fireglow {len(fire)} sites in {area}", flush=True)
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        # Wind and humidity are only consumed by CloudSea. Preserve the
        # existing regional path and expand only the four shared variables.
        surface_jobs = {pool.submit(read_surface, name, surface_path,
                                    cloud_points if args.all_fireglow and name not in SHARED_FIELDS else surface_points,
                                    times, budget, reference): name
                        for name in SURFACE_FIELDS}
        terrain_p = pool.submit(read_terrain, PRESSURE, pressure_points, budget)
        terrain_s = pool.submit(read_terrain, SURFACE, surface_points, budget)
        surface = {}
        surface_encoding = {}
        for job in surface_jobs:
            field, values, encoding = job.result()
            surface[field] = values
            surface_encoding[field] = encoding
        print(f"Public surface read complete: {budget.report()}", flush=True)
        with OpenDataReader(budget) as backend, OmFileReader.from_fsspec(backend, spatial_url(reference, pressure_times[0])) as root:
            order = spatial_order(root)
        print(f"Public pressure index ready: {budget.report()}", flush=True)
        jobs = {pool.submit(read_pressure, valid, reference, order, pressure_points, budget): valid for valid in pressure_times}
        pressure_by_time = {}
        pressure_encoding = None
        for job in as_completed(jobs):
            valid, values, encoding = job.result()
            if pressure_encoding is not None and encoding != pressure_encoding:
                raise RuntimeError("Open Data pressure encoding changed within the issue")
            pressure_encoding = encoding
            pressure_by_time[valid] = values
            print(f"Pressure valid {utc_text(valid)}: {budget.report()}", flush=True)
        p_terrain, s_terrain = terrain_p.result(), terrain_s.result()
    raw = {
        name: {
            point[:2]: [pressure_by_time.get(value, {}).get(name, {}).get(point[:2]) for value in times]
            for point in pressure_points
        }
        for name in PRESSURE_FIELDS
    }
    surface["wind_speed_10m"] = {
        key: [math.hypot(u, v) if u is not None and v is not None else None
              for u, v in zip(surface["wind_u_component_10m"][key], surface["wind_v_component_10m"][key], strict=True)]
        for key in surface["wind_u_component_10m"]
    }
    cloud_surface = {key: surface[key] for key in (*SHARED_FIELDS, "relative_humidity_2m", "wind_speed_10m")}
    fire_surface = {key: surface[key] for key in SHARED_FIELDS}
    payload = {
        "version": 1, "source": "open-meteo-s3", "model": "gfs", "runAt": utc_text(reference),
        "fetchedAt": utc_text(started), "completedAt": utc_text(datetime.now(timezone.utc)),
        "dates": [day.isoformat() for day in days],
        "times": [int(value.timestamp()) for value in times], "tile": selected,
        "cloudSeaScope": scope, "pressureEncoding": pressure_encoding,
        "fireglowScope": "catalogue" if args.all_fireglow else "regional",
        "surfaceEncoding": surface_encoding, "surfaceTimeAxis": SURFACE_TIME_AXIS,
        "referenceByDomain": {SURFACE: utc_text(references[SURFACE]), PRESSURE: utc_text(references[PRESSURE])},
        "sourceObjects": budget.object_report(),
        "backoffs": budget.backoff_report(),
        "limits": {"workers": WORKERS, "requests": 12_000, "rangeBytes": 36 * 1024 * 1024, "seconds": 720},
        "cloudSea": {
            site["id"]: {
                "surface": grid_record(grid_point(site, SURFACE), s_terrain, cloud_surface, SURFACE),
                "pressure": grid_record(grid_point(site, PRESSURE), p_terrain, raw, PRESSURE),
            }
            for site in cloud
        },
        "fireglow": {
            site["id"]: grid_record(grid_point(site, SURFACE), s_terrain, fire_surface, SURFACE)
            for site in fire
        },
        "traffic": budget.report(),
    }
    if datetime.now(timezone.utc) - started >= timedelta(minutes=30):
        raise RuntimeError("Public batch no longer meets the preview freshness limit")
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(payload, stream, ensure_ascii=False, allow_nan=False)
    print(f"Saved {args.output.name}: {budget.report()}", flush=True)


if __name__ == "__main__":
    main()
