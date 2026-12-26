"""Read only the native GFS pressure messages needed for a local audit."""
import hashlib
import json
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import requests
from urllib3.exceptions import ProtocolError, ReadTimeoutError

# Use the existing native product policy. Only transport receipts and
# optional humidity-only byte ranges differ from the research downloader.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "research"))
from cloudsea_grib_b import BRIDGE_LEVELS, INDEX_FIELDS, PROVIDERS, plan_b_ranges

HOST = PROVIDERS["aws"].rstrip("/")
KEYS = INDEX_FIELDS


def sha(data):
    return hashlib.sha256(data).hexdigest()


def groups(idx, run, lead, levels):
    start = datetime.strptime(run, "%Y%m%d%H").replace(tzinfo=timezone.utc)
    ranges = plan_b_ranges(idx.decode("ascii"), start, lead, levels, max_bytes=96 * 1024 * 1024)
    return [(m["level"], m["field"], m["start"], m["end"] + 1)
            for block in ranges for m in block["messages"]]


def spans(records, rh_only):
    # HGT:1000 mb is separated from TMP/RH/TCDC in the original inventory.
    previous, part = None, []
    for level, key, start, end in records:
        if rh_only and key != "RH":
            continue
        if part and (level != previous or start != part[-1][2]):
            yield previous, part
            part = []
        previous = level
        part.append((key, start, end))
    if part:
        yield previous, part


class Archive:
    """Bounded requests for contiguous messages, one shared backoff per archive."""
    def __init__(self, cache, *, offline=False):
        self.offline = offline
        self.cache = Path(cache)
        self.local = threading.local()
        self.lock = threading.Lock()
        self.until = 0
        self.requests = self.retries = self.bytes = 0

    def request(self, url, headers, limit):
        if self.offline:
            raise FileNotFoundError(f"offline evidence not present: {url}")
        if not hasattr(self.local, "session"):
            self.local.session = requests.Session()
        for attempt in range(4):
            while True:
                with self.lock:
                    delay = self.until - time.monotonic()
                    if delay <= 0:
                        self.requests += 1
                        self.retries += int(attempt > 0)
                        break
                time.sleep(delay)
            try:
                with self.local.session.get(url, headers={"Accept-Encoding": "identity", **headers},
                                            allow_redirects=False, stream=True, timeout=(12, 70)) as response:
                    if response.status_code in (429, 500, 502, 503, 504):
                        backoff = int(response.headers.get("Retry-After", 2 ** (attempt + 1)))
                        if not 0 <= backoff <= 120:
                            raise ValueError("provider backoff exceeds run budget")
                        with self.lock:
                            self.until = max(self.until, time.monotonic() + max(backoff, 1))
                        continue
                    if response.status_code != (206 if "Range" in headers else 200):
                        raise ValueError(f"archive HTTP {response.status_code} for {url}")
                    if int(response.headers.get("Content-Length", 0)) > limit:
                        raise ValueError("unexpected response size")
                    data = response.raw.read(limit + 1)
                    with self.lock:
                        self.bytes += len(data)
                    if not data or len(data) > limit:
                        raise ValueError("archive length")
                    return data, response.headers
            except (requests.exceptions.ConnectionError, requests.exceptions.Timeout, ProtocolError, ReadTimeoutError, OSError):
                if attempt == 3:
                    raise
                time.sleep(2 ** (attempt + 1))
        raise RuntimeError("archive retry budget exhausted")

    def get_group(self, run, lead, family, levels, rh_only):
        start = datetime.strptime(run, "%Y%m%d%H").replace(tzinfo=timezone.utc)
        if family not in ("pgrb2", "pgrb2b"):
            raise ValueError("invalid archive family")
        if start.hour not in (0, 6, 12, 18) or not 0 < lead <= 120:
            raise ValueError("requires an hourly forecast with a GFS issue")
        key = f"gfs.{start:%Y%m%d}/{start:%H}/atmos/gfs.t{start:%H}z.{family}.0p25.f{lead:03d}"
        folder = self.cache / key
        if not self.offline:
            folder.mkdir(exist_ok=True, parents=True)
        url = f"{HOST}/{key}"
        index = folder / "inventory.idx"
        if not index.exists():
            data, _ = self.request(url + ".idx", {}, 256_000)
            groups(data, run, lead, levels)
            with index.open("xb") as f:
                f.write(data)
        data = index.read_bytes()
        records = groups(data, run, lead, levels)
        etag = None
        receipts = []
        for level, messages in spans(records, rh_only):
            lo, hi = messages[0][1], messages[-1][2] - 1
            size = hi - lo + 1
            if not 16 < size <= 8_000_000:
                raise ValueError("GRIB range limit")
            path = folder / f"{lo}-{hi}.grib2"
            info = path.with_suffix(".json")
            expected = dict(key=key, inventory=sha(data), range=[lo, hi], level=level, run=run, lead=lead)
            if info.exists():
                receipt = json.loads(info.read_text("utf-8"))
                if (not all(receipt[k] == v for k, v in expected.items()) or
                        sha(path.read_bytes()) != receipt["sha256"] or path.stat().st_size != size):
                    raise ValueError("cached range failed integrity check")
            else:
                if path.exists():
                    raise ValueError("incomplete archive cache entry, use a new directory")
                request = {"Range": f"bytes={lo}-{hi}"}
                if etag:
                    request["If-Match"] = etag
                chunk, h = self.request(url, request, size)
                cr = h.get("Content-Range", "")
                match = re.fullmatch(fr"bytes {lo}-{hi}/(\d+)", cr)
                if (not match or int(match[1]) <= hi or len(chunk) != size or
                        not h.get("ETag") or h["ETag"].startswith("W/")):
                    raise ValueError("unverified partial response")
                for k, a, b in messages:
                    block = chunk[a-lo:b-lo]
                    if (not block.startswith(b"GRIB") or block[7] != 2 or not block.endswith(b"7777") or
                            int.from_bytes(block[8:16], "big") != len(block)):
                        raise ValueError(f"bad {k} message framing")
                receipt = dict(**expected, etag=h["ETag"], sha256=sha(chunk), received=h["Date"])
                with path.open("xb") as f:
                    f.write(chunk)
                with info.open("x", encoding="utf-8") as f:
                    json.dump(receipt, f)
            if etag is not None and etag != receipt["etag"]:
                raise ValueError("archive changed within one forecast hour")
            etag = receipt["etag"]
            receipts.append((level, path, receipt))
        print(f"{run} f{lead:03d} {family} {len(receipts)} ranges verified", flush=True)
        return receipts

    def fetch(self, run, leads, levels, rh_only=False):
        work = []
        for lead in sorted(set(leads)):
            for family in ("pgrb2", "pgrb2b"):
                subset = [p for p in levels if (p in BRIDGE_LEVELS) == (family == "pgrb2b")]
                if subset:
                    work.append((run, lead, family, subset, rh_only))
        out = {}
        with ThreadPoolExecutor(max_workers=4) as pool:
            for args, group in zip(work, pool.map(lambda a: self.get_group(*a), work)):
                for level, path, receipt in group:
                    out.setdefault((args[1], level), []).append((path, receipt))
        return out
