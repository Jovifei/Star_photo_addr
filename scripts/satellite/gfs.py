import json
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
from fetch_mask import UTC, iso, key, root, save, session

sites = json.loads((Path(__file__).parent / "sites.json").read_text("utf8"))


def run_time(d):
    return (d - timedelta(hours=6)).replace(hour=((d.hour - 6) % 24) // 6 * 6, minute=0)


def forecast(d):
    run = run_time(d)
    path = root / "forecast" / (key(run) + ".json")
    if not path.exists():
        args = dict(
            latitude=",".join(str(s["lat"]) for s in sites),
            longitude=",".join(str(s["lon"]) for s in sites),
            hourly="cloud_cover",
            run=run.strftime("%Y-%m-%dT%H:%M"),
            models="gfs_seamless",
            forecast_days=2,
        )
        r = session().get(
            "https://single-runs-api.open-meteo.com/v1/forecast",
            params=args,
            timeout=35,
        )
        r.raise_for_status()
        a = r.json()
        if not isinstance(a, list) or len(a) != len(sites):
            raise ValueError("bad response")
        blob = dict(data=a, url=r.url, run=iso(run), downloaded=iso(datetime.now(UTC)))
    else:
        blob = json.loads(path.read_bytes())
    if not (blob["run"] == iso(run) and run <= d - timedelta(hours=6)):
        raise ValueError("forecast cycle")
    rows = []
    for j, (s, p) in enumerate(zip(sites, blob["data"], strict=True)):
        if not (
            abs(s["lat"] - p["latitude"]) < 0.22
            and abs(s["lon"] - p["longitude"]) < 0.22
            and p["utc_offset_seconds"] == 0
        ):
            raise ValueError("forecast coordinates")
        hours = p["hourly"]
        axis = hours["time"]
        if not (axis[0] == iso(run)[:16] and len(axis) == len(set(axis))):
            raise ValueError("forecast times")
        vals = [
            hours["cloud_cover"][axis.index(iso(d + timedelta(hours=h))[:16])]
            for h in (1, 2, 3)
        ]
        if not all(type(v) in (int, float) and 0 <= v <= 100 for v in vals):
            raise ValueError("null or range")
        rows.append(vals)
    if not path.exists():
        save(path, json.dumps(blob).encode())
    return np.array(rows, dtype=float)
