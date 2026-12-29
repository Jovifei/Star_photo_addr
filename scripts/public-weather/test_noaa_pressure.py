import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import noaa_archive as archive
import verify_noaa_pressure as audit


RUN = datetime(2026, 12, 24, 6, tzinfo=timezone.utc)
ISSUE = "2026-12-24T06:00:00Z"
ENCODING = ["pfor_delta_2d_int16", 0.9750000238418579, 0]


def inventory(names):
    return "".join(f"{i+1}:{i*20}:d=2026122406:{key}:1000 mb:15 hour fcst:\n"
                   for i, key in enumerate(names)).encode()


class PressureAudit(unittest.TestCase):
    def test_disjoint_inventory(self):
        idx = inventory(["TMP", "RH", "TCDC", "VVEL", "HGT", "WIND"])
        rows = archive.groups(idx, "2026122406", 15, [1000])
        self.assertEqual([len(part) for _, part in archive.spans(rows, False)], [3, 1])
        self.assertEqual(list(archive.spans(rows, True)), [(1000, [("RH", 20, 40)])])

    def test_inventory_wrong_hour_duplicate_or_missing(self):
        idx = inventory([*archive.KEYS, "WIND"])
        for data in (idx.replace(b"d=2026122406", b"d=2026122400"),
                     idx.replace(b"15 hour", b"16 hour"),
                     inventory([*archive.KEYS, "RH", "WIND"]),
                     inventory(["HGT", "TMP", "TCDC", "WIND"]),
                     idx.replace(b"2:20:", b"2:0:")):
            with self.assertRaises(ValueError):
                archive.groups(data, "2026122406", 15, [1000])

    def test_grib_header_needs_full_identity(self):
        header = dict(audit.GRID, dataDate=20261224, dataTime=600, forecastTime=15,
                      level=725, endStep=15, validityDate=20261224, validityTime=2100, units="%", shortName="r")
        with patch.object(audit, "codes") as codes:
            codes.codes_get.side_effect = lambda msg, k: msg[k]
            self.assertEqual(audit.check_header(header, RUN, 15, 725), "r")
            for field, bad in dict(dataTime=0, validityDate=20261225, validityTime=2200, level=775,
                                   forecastTime=16, scanningMode=64, shortName="q", units="K",
                                   centre="ecmf", stepType="avg", Ni=720).items():
                with self.subTest(field=field), self.assertRaises(ValueError):
                    audit.check_header({**header, field: bad}, RUN, 15, 725)

    def test_grid_must_be_native(self):
        site = {"latitude": 42.003, "longitude": 128.058}
        point = {"latitude": 42, "longitude": 128, "providerModel": "ncep_gfs025"}
        self.assertEqual(audit.index(point, site), 192 * 1440 + 512)
        for change in [{"latitude": 42.25}, {"providerModel": "ncep_gfs013"}]:
            with self.assertRaises(ValueError):
                audit.index({**point, **change}, site)

    def test_run_and_timeline_binding(self):
        start = datetime(2026, 12, 25, tzinfo=audit.SHANGHAI)
        times = [int((start + timedelta(hours=h)).timestamp()) for h in range(48)]
        refs = [{"etag": "a", "rangeRequests": 1, "path": audit.spatial_url(RUN,
                 (start + timedelta(hours=h)).astimezone(timezone.utc))}
                for h in range(48) if h % 24 in audit.CLOUD_HOURS]
        point = {"latitude": 42, "longitude": 128, "providerModel": "ncep_gfs025"}
        catalogue = {"cloudSea": [{"id": "a", **point}]}
        batch = dict(source="open-meteo-s3", model="gfs", runAt=ISSUE, dates=["2026-12-25", "2026-12-26"],
                     referenceByDomain={"ncep_gfs013": ISSUE, "ncep_gfs025": ISSUE}, times=times,
                     cloudSea={"a": {"pressure": point}}, sourceObjects=refs)
        self.assertEqual(len(audit.contract(batch, ISSUE, ["a"], catalogue)[-1]), 14)
        for mod in [dict(times=times[::-1]), dict(runAt=None), dict(source="forecast"),
                    dict(referenceByDomain={"ncep_gfs013": ISSUE, "ncep_gfs025": None}),
                    dict(sourceObjects=refs[1:]), dict(sourceObjects=refs + refs[:1]),
                    dict(dates=["2026-12-25", "2026-12-27"])]:
            with self.assertRaises(ValueError):
                audit.contract({**batch, **mod}, ISSUE, ["a"], catalogue)

    def test_only_full_catalogue_can_claim_all_pressure_values(self):
        ids = [f"site{i}" for i in range(54)]
        catalogue = {"cloudSea": [{"id": name} for name in ids]}
        batch = dict(cloudSeaScope="catalogue", cloudSea=dict.fromkeys(ids))
        self.assertEqual(audit.coverage(batch, catalogue, None, False, audit.LEVELS),
                         (ids, "catalogue-pressure", 51408))
        self.assertEqual(audit.coverage(batch, catalogue, None, True, (725, 775))[1:],
                         ("catalogue-humidity", 1512))
        for subset in [ids[:1], ids]:
            self.assertEqual(audit.coverage(batch, catalogue, subset, False, audit.LEVELS),
                             (subset, "selected-pressure", 952 * len(subset)))

    def test_partial_directory_wrong_ids_and_level_count_fail_closed(self):
        ids = list(map(str, range(54)))
        catalogue = {"cloudSea": [{"id": name} for name in ids]}
        batch = dict(cloudSeaScope="catalogue", cloudSea=dict.fromkeys(ids))
        for names in [ids[:-1], ids[:-1] + ["wrong"], ids + ["extra"]]:
            with self.assertRaises(ValueError):
                audit.coverage(dict(batch, cloudSea=dict.fromkeys(names)), catalogue, None, False, audit.LEVELS)
        for names in [ids[:-1], ids[:-1] + [ids[0]]]:
            with self.assertRaises(ValueError):
                audit.coverage(batch, {"cloudSea": [{"id": name} for name in names]}, None, False, audit.LEVELS)
        with self.assertRaises(ValueError):
            audit.coverage(dict(batch, cloudSeaScope="tile"), catalogue, None, False, audit.LEVELS)
        for levels in [audit.LEVELS[1:], (500,) * 17]:
            with self.assertRaises(ValueError):
                audit.coverage(batch, catalogue, None, False, levels)
        with self.assertRaises(ValueError):
            audit.coverage(batch, catalogue, None, True, (725,))

    def test_exact_float32_codes(self):
        self.assertEqual(audit.quantize(100, ENCODING[1], "%"), 100.5128173828125)
        self.assertEqual(audit.quantize(100, 0.925000011920929, "%"), 100.54054260253906)
        self.assertEqual(audit.quantize(245.42630859375, 5.428571701049805, "°C"), -27.63157844543457)
        self.assertEqual(audit.quantize(-0.5, 1, "m"), -1)

    def test_no_arbitrary_clamp(self):
        self.assertEqual(audit.classify(100, 100.5128173828125, ENCODING, True)[0], "within-half-step")
        self.assertEqual(audit.classify(100, 101, ENCODING, True)[0], "different")
        self.assertEqual(audit.classify(101, 101, ENCODING, True)[0], "invalid-reference")
        self.assertEqual(audit.classify(50, None, ENCODING, True)[0], "missing")
        self.assertEqual(audit.classify(0, 0, ENCODING, True)[0], "equal")
        for enc in [["pfor_delta_2d_int16", 0, 0], ["unknown", 1, 0], ["pfor_delta_2d_int16", 1, 5]]:
            with self.assertRaises(ValueError):
                audit.classify(100, 101, enc, True)

    def test_offline_missing_cache_never_fetches(self):
        with tempfile.TemporaryDirectory() as root, patch.object(archive.requests, "Session") as session:
            store = archive.Archive(root, offline=True)
            with self.assertRaises(FileNotFoundError):
                store.fetch("2026122406", [15], [1000])
            session.assert_not_called()
            self.assertEqual(list(Path(root).iterdir()), [])

    def test_bad_range_and_cache_tampering_are_not_accepted(self):
        idx = inventory([*archive.KEYS, "WIND"])
        message = b"GRIB\0\0\0\2" + (20).to_bytes(8, "big") + b"7777"
        with tempfile.TemporaryDirectory() as root:
            store = archive.Archive(root)
            headers = {"ETag": '"etag"', "Date": "test", "Content-Range": "bytes 1-80/120"}
            with patch.object(store, "request", side_effect=[(idx, {}), (message*4, headers)]):
                with self.assertRaises(ValueError):
                    store.fetch("2026122406", [15], [1000])
            headers["Content-Range"] = "bytes 0-79/120"
            with patch.object(store, "request", return_value=(message*4, headers)):
                paths = store.fetch("2026122406", [15], [1000])
            block = paths[15, 1000][0][0]
            self.assertEqual(json.loads(block.with_suffix(".json").read_bytes())["level"], 1000)
            block.write_bytes(message * 3)
            with self.assertRaises(ValueError):
                archive.Archive(root, offline=True).fetch("2026122406", [15], [1000])


if __name__ == "__main__":
    unittest.main()
