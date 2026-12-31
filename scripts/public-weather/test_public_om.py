"""Deterministic HTTP range failures, never uses the network."""
from io import BytesIO
import unittest
from unittest.mock import Mock, patch

from requests import Response
from urllib3.exceptions import ProtocolError

from fetch_public_om import OpenDataReader, TrafficBudget, field_time_slice, parse_utc, same_source


class TimeAxis(unittest.TestCase):
    def test_legacy_receipt_cannot_skip_recapture(self):
        reference = parse_utc("2026-12-31T06:00:00Z")
        previous = {"dates": ["2026-12-31"], "runAt": "2026-12-31T06:00:00Z"}
        self.assertFalse(same_source(None, previous, reference, [reference.date()], "", []))

    def test_each_variable_uses_its_own_first_valid_hour(self):
        hours = [parse_utc(f"2026-12-31T{hour:02}:00Z") for hour in range(6, 10)]
        axis = [int(hour.timestamp()) for hour in hours]
        self.assertEqual(field_time_slice(axis, hours[2:]), slice(2, 4))
        self.assertEqual(field_time_slice(axis[1:], hours[2:]), slice(1, 3))
        for invalid in (axis[1:], axis[:2] + axis[3:], axis + axis[-1:]):
            with self.assertRaises(ValueError):
                field_time_slice(invalid, hours)


def reply(body, status=206, etag='"original"'):
    result = Response()
    result.status_code = status
    result.headers.update({"Content-Range": "bytes 2-5/10", "ETag": etag})
    result.raw = BytesIO(body) if isinstance(body, bytes) else body
    return result


class RangeIntegrity(unittest.TestCase):
    def test_rejects_mid_batch_replacement(self):
        self.budget.note_object("file", 10, '"v1"')
        for size, version in [(11, '"v1"'), (10, '"v2"')]:
            with self.assertRaisesRegex(RuntimeError, "changed"):
                self.budget.note_object("file", size, version)
        self.assertEqual(self.budget.object_report()[0]["etag"], '"v1"')

    def setUp(self):
        self.budget = TrafficBudget()
        self.reader = OpenDataReader(self.budget)
        self.addCleanup(self.reader.session.close)
        self.reader.objects["test"] = 10, '"original"'
        self.request = self.reader.session.request = Mock()

    def read(self):
        return self.reader.spatial_range("test", 2, 6)

    @patch("fetch_public_om.monotonic.sleep")
    def test_truncated_or_disconnected_range_retries_exact_bytes(self, sleep):
        sleep.side_effect = lambda _: setattr(self.budget, "cooldown_until", 0)
        broken = Mock()
        broken.read.side_effect = ProtocolError("IncompleteRead")
        self.request.side_effect = [reply(broken), reply(b"ab"), reply(b"abcd")]
        self.assertEqual(self.read(), b"abcd")
        self.assertEqual(self.read(), b"abcd")
        self.assertEqual(self.request.call_count, 3)
        for call in self.request.call_args_list:
            self.assertEqual(call.kwargs["headers"]["Range"], "bytes=2-5")
            self.assertEqual(call.kwargs["headers"]["If-Match"], '"original"')
        self.assertEqual(self.budget.bytes, 12)
        self.assertEqual(len(self.budget.backoffs), 2)
        self.assertEqual(self.budget.object_report()[0]["rangeBytes"], 4)

    def test_mismatched_object_or_ignored_range_is_never_used(self):
        for response in [reply(b"abcd", etag='"other"'), reply(b"abcd", status=200)]:
            self.request.return_value = response
            with self.assertRaises(RuntimeError):
                self.read()
            self.assertFalse(self.reader.spatial_ranges)
        self.assertEqual(self.request.call_count, 2)

    @patch("fetch_public_om.monotonic.sleep")
    def test_exhaustion_never_caches_partial_response(self, sleep):
        sleep.side_effect = lambda _: setattr(self.budget, "cooldown_until", 0)
        self.request.side_effect = [reply(b"a") for _ in range(3)]
        with self.assertRaisesRegex(RuntimeError, "Incomplete"):
            self.read()
        self.assertEqual(self.request.call_count, 3)
        self.assertFalse(self.reader.spatial_ranges)


class FireScope(unittest.TestCase):
    def test_full_scope_is_explicit_and_not_compatible_with_a_tile(self):
        from fetch_public_om import select_sites
        points = [{"id": str(i), "latitude": lat, "longitude": 110} for i, lat in enumerate([30, 30, 45])]
        catalogue = {"cloudSea": points[:2], "fireglow": points}
        self.assertEqual(len(select_sites(catalogue, None)[1]), 2)
        _, fire, tile = select_sites(catalogue, None, all_fireglow=True)
        self.assertEqual(fire, points)
        self.assertIsNone(tile)
        with self.assertRaises(ValueError):
            select_sites(catalogue, [24, 59], all_fireglow=True)
        with self.assertRaises(ValueError):
            select_sites({**catalogue, "fireglow": points + points}, None, all_fireglow=True)
