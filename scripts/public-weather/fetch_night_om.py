"""Explicit local GFS night capture. No HTTP handler or scheduled refresh."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, time, timedelta, timezone
import json
import math
from pathlib import Path

from omfiles import OmFileReader
from fetch_public_om import (
    BUCKET, PRESSURE, SHANGHAI, SURFACE, WORKERS, OpenDataReader, TrafficBudget,
    grid_point, parse_utc, read_points, read_surface, read_terrain, utc_text,
)

ENSEMBLE = "ncep_gefs025"
FIELDS = {
    SURFACE: {
        "cloud_cover": "%", "cloud_cover_low": "%", "cloud_cover_mid": "%", "cloud_cover_high": "%",
        "precipitation": "mm", "showers": "mm", "snowfall_water_equivalent": "mm",
        "temperature_2m": "°C", "relative_humidity_2m": "%", "boundary_layer_height": "m",
        "wind_u_component_10m": "m/s", "wind_v_component_10m": "m/s",
    },
    PRESSURE: {
        "wind_gusts_10m": "m/s", "visibility": "m", "cape": "J/kg", "lifted_index": "",
        "convective_inhibition": "J/kg", "categorical_freezing_rain": "",
    },
}


def probability(run, valid, points, budget):
    path = f"{BUCKET}/data_spatial/{ENSEMBLE}/{run:%Y/%m/%d/%H%MZ}/{valid:%Y-%m-%dT%H%M}.om"
    with OpenDataReader(budget) as reader, OmFileReader.from_fsspec(reader, path) as root:
        for name, instant in (("forecast_reference_time", run), ("valid_time", valid)):
            with root.get_child_by_name(name) as value:
                if value.read_scalar() != int(instant.timestamp()):
                    raise ValueError(f"Wrong GEFS {name}")
        with root.get_child_by_name("precipitation_probability") as field:
            with field.get_child_by_name("unit") as unit:
                if unit.read_scalar() != "%" or field.shape != (721, 1440):
                    raise ValueError("Unexpected GEFS grid or unit")
            return read_points(field, points)


def capture(sites, night, output):
    if not sites or len({site["id"] for site in sites}) != len(sites):
        raise ValueError("Empty or duplicate catalogue")
    started = datetime.now(timezone.utc)
    evening = datetime.combine(night, time(20), SHANGHAI).astimezone(timezone.utc)
    budget = TrafficBudget()
    with OpenDataReader(budget) as reader:
        manifests = {d: reader.json(f"{BUCKET}/data_spatial/{d}/latest.json") for d in (*FIELDS, ENSEMBLE)}
        if not all(meta.get("completed") is True for meta in manifests.values()):
            raise ValueError("Incomplete GFS or GEFS publication")
        # The ensemble can arrive after the deterministic run. Choose one issue for all files.
        run = min(parse_utc(m["reference_time"]) for m in manifests.values())
        if run >= evening:
            run = evening - timedelta(hours=6)
        if not timedelta(0) <= started - run <= timedelta(hours=18) or run.minute or run.hour % 6:
            raise ValueError("No recent common issue covering the full observing night")
        # Include the current daytime clock. GEFS interpolation needs an earlier 3h anchor.
        start = max(evening - timedelta(hours=15), run + timedelta(hours=6))
        lead = int((evening - start).total_seconds() // 3600)
        times = [start + timedelta(hours=i) for i in range(lead + 82)]
        prefixes = {d: f"{BUCKET}/data_run/{d}/{run:%Y/%m/%d/%H%MZ}/" for d in FIELDS}
        for domain, prefix in prefixes.items():
            meta = reader.json(prefix + "meta.json")
            if parse_utc(meta["reference_time"]) != run or not set(FIELDS[domain]).issubset(meta["variables"]):
                raise ValueError(f"Missing weather fields for {domain}")
            if not set(times).issubset(map(parse_utc, meta["valid_times"])):
                raise ValueError(f"Incomplete hourly coverage for {domain}")
    points = {d: sorted({grid_point(site, d) for site in sites}) for d in FIELDS}
    anchors = [start + timedelta(hours=i) for i in range(-3, lead + 85, 3)]
    print(f"Run {utc_text(run)}. {len(sites)} points, {len(times)} hours", flush=True)
    fields, probabilities, encoding = {}, {}, {}
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        jobs = {pool.submit(read_surface, name, prefixes[d], points[d], times, budget, run, unit): name
                for d, names in FIELDS.items() for name, unit in names.items()}
        terrain = pool.submit(read_terrain, SURFACE, points[SURFACE], budget)
        rain = {pool.submit(probability, run, t, points[PRESSURE], budget): t for t in anchors}
        for job in as_completed(jobs):
            name, fields_data, codec = job.result()
            fields[name] = fields_data
            encoding[name] = codec
            print(name, budget.report(), flush=True)
        for job in as_completed(rain):
            probabilities[rain[job]] = job.result()
        elevations = terrain.result()
    rows = []
    for site in sites:
        grid = {d: grid_point(site, d) for d in FIELDS}
        raw = {key: fields[key][grid[d][:2]] for d, names in FIELDS.items() for key in names}
        values = [probabilities[t][grid[PRESSURE][:2]] for t in anchors]
        if any(v is None or not math.isfinite(v) for series in [*raw.values(), values] for v in series):
            raise ValueError(f"Missing native values for {site['id']}")
        rows.append({"site": site, "grid": grid, "terrain": elevations[grid[SURFACE][:2]],
                     "raw": raw, "probabilities": values})
    result = {"runAt": utc_text(run), "fetchedAt": utc_text(started), "completedAt": utc_text(datetime.now(timezone.utc)),
              "times": [utc_text(t) for t in times], "anchors": [utc_text(t) for t in anchors], "rows": rows,
              "objects": budget.object_report(), "traffic": budget.report(), "encoding": encoding}
    with output.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, allow_nan=False, separators=(",", ":"))
    print("Completed", budget.report(), flush=True)


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("catalogue", type=Path)
    args.add_argument("night", type=date.fromisoformat)
    args.add_argument("output", type=Path)
    options = args.parse_args()
    if options.output.exists() or not options.output.parent.is_dir():
        args.error("Use a new output file in an existing download folder")
    data = json.loads(options.catalogue.read_text(encoding="utf-8-sig"))
    # One fixed, labelled 5 by 6 overview, independent of the phone viewport.
    grid = [{"id": f"grid-{i}", "latitude": 15 + (i // 6) * 10, "longitude": 73 + (i % 6) * 13}
            for i in range(30)]
    capture(data["fireglow"] + data.get("mapGrid", grid), options.night, options.output)
