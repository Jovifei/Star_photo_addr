import io
import os
import threading
import xml.etree.ElementTree as et
from datetime import timedelta, timezone
from pathlib import Path
from urllib.parse import quote

import h5py
import numpy as np
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry


class RangeFile(io.RawIOBase):
    def __init__(self, session, url, size, tag, trace=False):
        self.s, self.url, self.size, self.tag, self.trace = (
            session,
            url,
            size,
            tag,
            trace,
        )
        self.pos = 0
        self.spans = []

    def tell(self):
        return self.pos

    def seek(self, n, w=0):
        self.pos = [0, self.pos, self.size][w] + n
        return self.pos

    def fetch(self, start, end):
        for p, b in self.spans:
            if p <= start and p + len(b) >= end:
                return b[start - p : end - p]
        if not 0 <= start < end <= self.size or end - start > 6000000:
            raise ValueError("range")
        with self.s.get(
            self.url,
            headers={"Range": f"bytes={start}-{end - 1}", "If-Match": self.tag},
            timeout=20,
            stream=True,
        ) as r:
            if (
                r.status_code != 206
                or r.headers.get("Content-Range")
                != f"bytes {start}-{end - 1}/{self.size}"
                or r.headers.get("ETag") != self.tag
            ):
                raise ValueError(
                    ("range response", r.status_code, r.headers.get("Content-Range"))
                )
            b = r.content
        if len(b) != end - start:
            raise ValueError("short")
        if self.trace:
            print(start, len(b), flush=True)
        self.spans.append((start, b))
        return b

    def readinto(self, view):
        n = len(view)
        start = self.pos
        end = start + n
        if not any(p <= start and p + len(b) >= end for p, b in self.spans):
            self.fetch(start, min(self.size, start + max(n, 8192)))
        view[:] = self.fetch(start, end)
        self.pos = end
        return n


root = Path(os.environ["STAR_SAT_DOWNLOAD"])
if not root.is_absolute():
    raise ValueError("absolute download directory required")
UTC = timezone.utc
LO = threading.local()


def session():
    if not hasattr(LO, "session"):
        s = requests.Session()
        s.mount(
            "https://",
            HTTPAdapter(
                max_retries=Retry(
                    total=2,
                    backoff_factor=1,
                    status_forcelist=[429, 502, 503, 504],
                    respect_retry_after_header=True,
                )
            ),
        )
        LO.session = s
    return LO.session


def save(path, data):
    tmp = path.with_suffix(".part")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def key(d):
    return d.strftime("%Y%m%d%H%M")


def target(d):
    return root / "frames" / (key(d) + ".npz")


def fetch(d):
    path = target(d)
    if path.is_file():
        return "cached"
    s = session()
    base = "https://noaa-himawari9.s3.amazonaws.com/"
    prefix = d.strftime("AHI-L2-FLDK-Clouds/%Y/%m/%d/%H%M/AHI-CMSK")
    r = s.get(
        base, params={"list-type": "2", "prefix": prefix, "max-keys": 4}, timeout=22
    )
    r.raise_for_status()
    entries = et.fromstring(r.content).findall("{*}Contents")
    if len(entries) != 1:
        raise ValueError("absent or ambiguous")
    x = entries[0]
    obj = x.findtext("{*}Key")
    if not obj.startswith(prefix) or not obj.endswith(".nc"):
        raise ValueError("key")
    v = RangeFile(
        s,
        base + quote(obj, safe="/"),
        int(x.findtext("{*}Size")),
        x.findtext("{*}ETag"),
    )
    v.fetch(0, 131072)
    with h5py.File(v, "r") as f:
        start = f.attrs["time_coverage_start"].decode()
        end = f.attrs["time_coverage_end"].decode()
        if (
            not (iso(d) <= start < end <= iso(d + timedelta(minutes=10)))
            or f.attrs["satellite_name"] != b"Himawari-9"
        ):
            raise ValueError("time")
        if f["CloudMask"].attrs[
            "flag_meanings"
        ] != b"clear probably_clear probably_cloudy cloudy" or f["CloudMask"].shape != (
            5500,
            5500,
        ):
            raise ValueError("schema")
        pix = f["CloudMask"][1200:1400, 1600:1800]
        qual = f["CloudMaskQualFlag"][1200:1400, 1600:1800]
        mask = np.where((qual == 0) & (pix >= 0) & (pix <= 3), pix, -1).astype("int8")
    if np.mean(mask >= 0) < 0.9:
        raise ValueError("quality")
    buf = io.BytesIO()
    np.savez_compressed(
        buf,
        mask=mask,
        start=start,
        end=end,
        available=x.findtext("{*}LastModified"),
        source=obj,
        etag=v.tag,
        nbytes=sum(len(b) for _, b in v.spans),
        requests=len(v.spans) + 1,
    )
    save(path, buf.getvalue())
    return "ok"


def frames(d):
    return [d + timedelta(minutes=dt) for dt in (-60, -30)]
