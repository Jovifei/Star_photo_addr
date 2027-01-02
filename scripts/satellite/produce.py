"""Generate a small, atomic cloud-trend report on the home GPU. No network listener."""

import argparse
import hashlib
import json
import os
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
from fetch_mask import UTC, fetch, frames, iso, root, target
from gfs import forecast, run_time, sites
from motion import fraction, motion

PARAMS = ((1.0, 0.7), (0.9, 0.95), (0.55, 0.4))


def infer(issue, now):
    if now < issue or now >= issue + timedelta(hours=1):
        raise ValueError("expired issue")
    masks = []
    sources = []
    for t in frames(issue):
        fetch(t)
        with np.load(target(t)) as f:
            if (
                not str(f["start"]).startswith(iso(t)[:16])
                or datetime.fromisoformat(str(f["available"])) > issue
            ):
                raise ValueError("missing timely observation")
            masks.append(f["mask"].copy())
            sources.append(
                dict(
                    start=str(f["start"]),
                    end=str(f["end"]),
                    published=str(f["available"]),
                )
            )
    gfs = forecast(issue)
    latest = fraction(masks[-1], sites)
    flows, valid, shifts, _ = motion(*masks, sites)
    if (
        not np.isfinite(gfs).all()
        or not np.isfinite(latest).all()
        or not np.isfinite(flows).all()
    ):
        raise ValueError("partial batch")
    rows = []
    for k, s in enumerate(sites):
        points = []
        for j, (a, b) in enumerate(PARAMS):
            estimate = (
                gfs[k, j] * (1 - a) + latest[k] * a + b * (flows[k, j] - latest[k])
            )
            points.append(
                dict(
                    gfs=round(float(gfs[k, j]), 1),
                    estimate=round(float(np.clip(estimate, 0, 100)), 1),
                    motion=bool(valid[k, j]),
                )
            )
        rows.append(
            dict(
                id=s["id"],
                observed=round(float(latest[k]), 1),
                dx=int(shifts[k, 0]),
                dy=int(shifts[k, 1]),
                points=points,
            )
        )
    run = run_time(issue)
    return dict(schema=1, issue=iso(issue), run=iso(run), source=sources, sites=rows)


def write_batch(folder, payload, stamp):
    issue = datetime.fromisoformat(payload["issue"])
    if not issue <= stamp < issue + timedelta(hours=1):
        raise ValueError("issue has changed")
    payload["generated"] = iso(stamp)
    body = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode()
    if len(body) > 32768 or len(payload["sites"]) != 22:
        raise ValueError("invalid output")
    dest = folder / "satellite-v1.json"
    if dest.is_file() and json.loads(dest.read_bytes())["issue"] > payload["issue"]:
        raise ValueError("older issue")
    tmp = folder / ("satellite-" + str(os.getpid()) + ".tmp")
    with tmp.open("xb") as handle:
        handle.write(body)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, dest)
    print(payload["issue"], len(body), hashlib.sha256(body).hexdigest(), flush=True)


def once(folder):
    now = datetime.now(UTC)
    issue = now.replace(minute=0, second=0, microsecond=0)
    report = infer(issue, now)
    write_batch(folder, report, datetime.now(UTC))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not args.output.is_absolute() or not args.output.is_dir():
        parser.error("existing absolute local output directory required")
    for name in ["frames", "forecast"]:
        (root / name).mkdir(parents=True, exist_ok=True)
    once(args.output)
