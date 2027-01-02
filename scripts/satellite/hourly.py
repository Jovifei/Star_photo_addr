"""Run one short-lived GPU process per hour with bounded retries. No listener."""

import argparse
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path


def main(folder):
    program = Path(__file__).with_name("produce.py")
    while True:
        hour = int(time.time() // 3600)
        for delay in (0, 120, 480, 1200):
            if delay:
                time.sleep(min(delay, max(0, (hour + 1) * 3600 - time.time())))
            if int(time.time() // 3600) != hour:
                break
            try:
                subprocess.run(
                    [sys.executable, "-B", str(program), "--output", str(folder)],
                    check=True,
                    timeout=210,
                )
                break
            except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as err:
                print(
                    datetime.now(timezone.utc).isoformat(),
                    type(err).__name__,
                    flush=True,
                )
        time.sleep(max(0, (hour + 1) * 3600 + 2 - time.time()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    folder = parser.parse_args().output
    if not folder.is_absolute() or not folder.is_dir():
        parser.error("existing absolute local output directory required")
    main(folder)
