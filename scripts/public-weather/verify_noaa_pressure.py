"""Manual independent comparison, never a writer to active.json or the web cache."""
import argparse
import csv
import json
import math
from struct import pack, unpack
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    import eccodes as codes
except ImportError:
    codes = None

from fetch_public_om import CLOUD_HOURS, LEVELS, PRESSURE, SHANGHAI, grid_point, spatial_url
from noaa_archive import Archive, sha
from cloudsea_grib_b import validate_b_metadata

# Name, original unit, field in the spatial OM archive, normalized unit.
FIELDS = {
    "gh": ("gpm", "geopotential_height", "m"),
    "t": ("K", "temperature", "°C"),
    "r": ("%", "relative_humidity", "%"),
    "tcc": ("%", "cloud_cover", "%"),
}
GRID = dict(edition=2, centre="kwbc", gridType="regular_ll", typeOfLevel="isobaricInhPa",
            Ni=1440, Nj=721, scanningMode=0, latitudeOfFirstGridPointInDegrees=90,
            longitudeOfFirstGridPointInDegrees=0, latitudeOfLastGridPointInDegrees=-90,
            longitudeOfLastGridPointInDegrees=359.75, iDirectionIncrementInDegrees=0.25,
            jDirectionIncrementInDegrees=0.25, stepType="instant", indicatorOfUnitOfTimeRange=1)


def index(point, site):
    _, _, lat, lon = grid_point(site, PRESSURE)
    if (point["latitude"], point["longitude"], point["providerModel"]) != (lat, lon, PRESSURE):
        raise ValueError("wrong grid or provider domain")
    return int((90 - lat) * 4) * 1440 + int((lon % 360) * 4)


def check_header(grib, run, lead, level):
    keys = (*GRID, "dataDate", "dataTime", "forecastTime", "level", "validityDate", "validityTime",
            "shortName", "units", "endStep")
    meta = {k: codes.codes_get(grib, k) for k in keys}
    short, _ = validate_b_metadata(meta, run, lead, [level])
    if meta["forecastTime"] != lead or any(meta[k] != v for k, v in GRID.items()):
        raise ValueError("unexpected forecast, native grid or scan orientation")
    return short


def extract(paths, run, lead, level, ids, rh_only):
    seen = set()
    for path, receipt in paths:
        data = path.read_bytes()
        if len(data) != receipt["range"][1] - receipt["range"][0] + 1 or sha(data) != receipt["sha256"]:
            raise ValueError("archive file changed")
        # Split with GRIB lengths, independently of index offsets.
        pos = 0
        while pos < len(data):
            n = int.from_bytes(data[pos + 8:pos + 16], "big")
            if n < 20 or pos + n > len(data) or data[pos:pos + 4] != b"GRIB" or data[pos + n - 4:pos + n] != b"7777":
                raise ValueError("truncated GRIB message")
            gid = codes.codes_new_from_message(data[pos:pos + n])
            try:
                k = check_header(gid, run, lead, level)
                if k in seen:
                    raise ValueError("duplicate pressure message")
                seen.add(k)
                values = codes.codes_get_elements(gid, "values", ids)
                missing = codes.codes_get(gid, "missingValue")
                if any(not math.isfinite(v) or v == missing for v in values):
                    raise ValueError("missing native data")
                yield k, values, receipt["sha256"], receipt["range"][0] + pos
            finally:
                codes.codes_release(gid)
            pos += n
    if seen != ({"r"} if rh_only else set(FIELDS)):
        raise ValueError("incomplete pressure message set")


def f32(n):
    return unpack("f", pack("f", n))[0]


def quantize(value, scale, unit):
    # The OM writer works in Float32, and rounds halfway away from zero.
    # Compare HGT in geopotential metres, without geometric-height conversion.
    v = f32(value)
    if unit == "°C":
        v = f32(v - f32(273.15))
    scaled = f32(v * scale)
    integer = math.copysign(math.floor(abs(scaled) + 0.5), scaled)
    return f32(integer / scale)


def classify(value, raw, encoding, percentage):
    kind, scale, offset = encoding
    if (kind != "pfor_delta_2d_int16" or type(scale) not in (int, float) or
            not math.isfinite(scale) or scale <= 0 or offset != 0):
        raise ValueError("unknown OM encoding")
    if not math.isfinite(value) or (percentage and not 0 <= value <= 100):
        return "invalid-reference", None
    if type(raw) not in (int, float) or not math.isfinite(raw):
        return "missing", None
    delta = abs(value - raw)
    if delta > 0.5 / scale + 1e-4:
        return "different", delta
    return ("equal" if not delta else "within-half-step"), delta


def contract(batch, expected, sites, catalogue):
    run = datetime.strptime(expected, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    if (batch["source"] != "open-meteo-s3" or batch["model"] != "gfs" or batch["runAt"] != expected or
            batch["referenceByDomain"] != {"ncep_gfs013": expected, PRESSURE: expected}):
        raise ValueError("missing or mixed issue")
    if len(sites) == 0 or len(set(sites)) != len(sites):
        raise ValueError("empty or duplicated sites")
    rows = {s["id"]: s for s in catalogue["cloudSea"]}
    data = [batch["cloudSea"][name]["pressure"] for name in sites]
    ids = [index(record, rows[name]) for name, record in zip(sites, data, strict=True)]
    days = [datetime.strptime(s, "%Y-%m-%d").replace(tzinfo=SHANGHAI) for s in batch["dates"]]
    if len(days) != 2 or days[1] - days[0] != timedelta(days=1):
        raise ValueError("expected consecutive dates")
    wanted = [day + timedelta(hours=h) for day in days for h in range(24)]
    if batch["times"] != [int(t.timestamp()) for t in wanted]:
        raise ValueError("invalid or reordered timeline")
    steps = {int((v - run).total_seconds() // 3600): i for i, v in enumerate(wanted) if v.hour in CLOUD_HOURS}
    if len(steps) != 14:
        raise ValueError("expected 14 pressure slots")
    for lead in steps:
        path = spatial_url(run, run + timedelta(hours=lead))
        refs = [q for q in batch["sourceObjects"] if q["path"] == path]
        if len(refs) != 1 or not refs[0]["etag"] or not refs[0]["rangeRequests"]:
            raise ValueError("unbound pressure object")
    return run, data, ids, steps


def coverage(batch, catalogue, selected, humidity_only, levels):
    ids = [site["id"] for site in catalogue["cloudSea"]]
    if len(set(ids)) != len(ids):
        raise ValueError("duplicate catalogue id")
    if selected is None:
        if (len(ids) != 54 or batch.get("cloudSeaScope") != "catalogue" or
                set(batch["cloudSea"]) != set(ids)):
            raise ValueError("catalogue mode requires all 54 matching sites")
    if humidity_only:
        if tuple(levels) != (725, 775):
            raise ValueError("humidity mode requires 725 and 775 hPa")
    elif len(levels) != 17 or len(set(levels)) != 17 or len(FIELDS) != 4:
        raise ValueError("expected 17 distinct pressure levels and four fields")
    sites = ids if selected is None else selected
    scope = ("catalogue" if selected is None else "selected") + ("-humidity" if humidity_only else "-pressure")
    return sites, scope, len(sites) * (28 if humidity_only else 952)


def audit(args):
    if codes is None:
        raise RuntimeError("This isolated audit requires the optional ecCodes Python bindings")
    if args.report.exists():
        raise FileExistsError("choose a new evidence directory")
    payload = args.input.read_bytes()
    if sha(payload) != args.input_sha256:
        raise ValueError("input SHA mismatch")
    batch = json.loads(payload)
    catalogue = json.loads(args.catalogue.read_text("utf-8-sig"))
    levels = (725, 775) if args.humidity_only else LEVELS
    sites, scope, expected_rows = coverage(batch, catalogue, args.site, args.humidity_only, levels)
    run, profiles, ids, steps = contract(batch, args.run, sites, catalogue)
    store = Archive(args.archive, offline=args.offline)
    files = store.fetch(run.strftime("%Y%m%d%H"), steps, levels, args.humidity_only)
    epsilon_only = Counter()
    code_mismatches = Counter()
    results = {site: defaultdict(Counter) for site in sites}
    assets = [rec for paths in files.values() for _, rec in paths]
    args.report.mkdir(parents=True, exist_ok=False)
    table = args.report / "pressure.csv"
    with table.open("x", encoding="utf-8", newline="") as fp:
        out = csv.writer(fp)
        out.writerow("site issue valid_utc lead level field lat lon unit native om scale delta status range_sha256 offset".split())
        for lead, i in steps.items():
            valid = (run + timedelta(hours=lead)).strftime("%Y-%m-%dT%H:%M:%SZ")
            for level in levels:
                for k, values, block_sha, offset in extract(files[lead, level], run, lead, level, ids, args.humidity_only):
                    _, key, unit = FIELDS[k]
                    field = f"{key}_{level}hPa"
                    enc = batch["pressureEncoding"][field]
                    for site, src, sample in zip(sites, profiles, values, strict=True):
                        normalized = float(sample) - (273.15 if k == "t" else 0)
                        raw = src["fields"][field][i]
                        status, delta = classify(normalized, raw, enc, unit == "%")
                        if status in ("equal", "within-half-step") and quantize(sample, enc[1], unit) != raw:
                            code_mismatches[site] += 1
                        if status == "within-half-step" and delta > 0.5 / enc[1]:
                            epsilon_only[site] += 1
                        results[site][level][status] += 1
                        out.writerow([site, args.run, valid, lead, level, field, src["latitude"], src["longitude"],
                                      unit, normalized, raw, enc[1], delta, status, block_sha, offset])
    each = 14 if args.humidity_only else 56
    total = Counter()
    passed = not code_mismatches
    for by_level in results.values():
        for level in levels:
            count = by_level[level]
            total.update(count)
            if count["equal"] + count["within-half-step"] != each or sum(count.values()) != each:
                passed = False
    rows = sum(total.values())
    passed = passed and rows == expected_rows
    full = passed and scope == "catalogue-pressure" and rows == 51408
    report = dict(scope=scope, siteCount=len(sites), validTimeCount=len(steps), expectedRows=expected_rows,
                  rows=rows, fullPressurePassed=full, runAt=args.run, inputSha256=sha(payload), catalogueSha256=sha(args.catalogue.read_bytes()),
                  archive=assets, tableSha256=sha(table.read_bytes()), levels=list(levels), totals=total,
                  halfStepExtra=1e-4, epsilonOnlyBySite=epsilon_only, codeMismatches=code_mismatches,
                  bySite=results, ecCodes=codes.codes_get_api_version(), passed=passed,
                  requests=store.requests, retries=store.retries, bytes=store.bytes)
    (args.report / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"Scope: {scope}, pass: {passed}, rows: {rows}/{expected_rows}, full 17-layer audit: {full}, totals: {dict(total)}")
    return passed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("input", "catalogue", "archive", "report"):
        parser.add_argument("--" + flag, type=Path, required=True)
    parser.add_argument("--site", action="append")
    parser.add_argument("--run", required=True)
    parser.add_argument("--input-sha256", required=True)
    parser.add_argument("--offline", action="store_true", help="only verify stored archive ranges")
    parser.add_argument("--humidity-only", action="store_true", help="audit 725/775 hPa RH only")
    raise SystemExit(0 if audit(parser.parse_args()) else 1)
