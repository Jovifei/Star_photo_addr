import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from gfs import forecast, run_time, sites
from produce import infer, write_batch


class BatchTests(unittest.TestCase):
    def setUp(self):
        self.issue = datetime(2026, 10, 1, 0, tzinfo=timezone.utc)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.payload = {"sites": sites, "issue": "2026-10-01T00:00:00Z"}

    def test_cycle_crosses_midnight(self):
        for h in range(24):
            stamp = self.issue + timedelta(hours=h)
            run = run_time(stamp)
            self.assertEqual(run.hour % 6, 0)
            self.assertTrue(6 <= (stamp - run).total_seconds() / 3600 < 12)

    def test_expiration_preserves_previous(self):
        write_batch(self.root, self.payload, self.issue)
        dest = self.root / "satellite-v1.json"
        prev = dest.read_bytes()
        with self.assertRaises(ValueError):
            write_batch(self.root, self.payload, self.issue + timedelta(hours=1))
        with self.assertRaises(ValueError):
            write_batch(
                self.root,
                {**self.payload, "issue": "2026-09-30T23:00:00Z"},
                self.issue - timedelta(minutes=1),
            )
        with self.assertRaises(ValueError):
            infer(self.issue, self.issue - timedelta(minutes=1))
        self.assertEqual(dest.read_bytes(), prev)

    def test_missing_forecast_does_not_poison_cache(self):
        with patch("gfs.root", self.root), patch("gfs.session") as client:
            (self.root / "forecast").mkdir()
            result = client.return_value.get.return_value
            result.json.return_value = [
                dict(
                    latitude=s["lat"],
                    longitude=s["lon"],
                    utc_offset_seconds=0,
                    hourly=dict(
                        time=[
                            "2026-09-30T18:00",
                            "2026-10-01T01:00",
                            "2026-10-01T02:00",
                            "2026-10-01T03:00",
                        ],
                        cloud_cover=[35, 0, 5, None],
                    ),
                )
                for s in sites
            ]
            result.url = "fixture"
            with self.assertRaises(ValueError):
                forecast(self.issue)
            self.assertEqual(list((self.root / "forecast").iterdir()), [])
            for x in result.json.return_value:
                x["hourly"]["cloud_cover"][-1] = 100
            self.assertEqual(forecast(self.issue)[0].tolist(), [0, 5, 100])
            p = next((self.root / "forecast").iterdir())
            payload = json.loads(p.read_bytes())
            payload["data"][0]["latitude"] += 1
            p.write_text(json.dumps(payload))
            with self.assertRaises(ValueError):
                forecast(self.issue)
