#!/usr/bin/env python3
"""Fetch the home page plates from Wikimedia Commons and cut two widths.

Sources live in scripts/art-sources.json (key -> Commons file). Output goes to
img/art as <key>-600.jpg and <key>-1200.jpg, plus credits.json with hashes.
Commons rate-limits anonymous API calls, so the download goes through
Special:FilePath with a contact User-Agent and a pause between files.
"""

import hashlib
import io
import json
import pathlib
import sys
import time
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "img" / "art"
UA = "ChiavabileArtFetcher/1.0 (https://chiavabile.com; contact in repo)"
WIDTHS = (1200, 600)

try:
    from PIL import Image
except ImportError:
    sys.exit("Pillow is required: python3 -m pip install pillow")

force = "--force" in sys.argv
sources = json.loads((ROOT / "scripts" / "art-sources.json").read_text())
OUT.mkdir(parents=True, exist_ok=True)
credits_path = OUT / "credits.json"
credits = json.loads(credits_path.read_text()) if credits_path.exists() else {}

for key, name in sources.items():
    if not force and all((OUT / f"{key}-{w}.jpg").exists() for w in WIDTHS):
        continue
    url = (
        "https://commons.wikimedia.org/wiki/Special:FilePath/"
        + urllib.parse.quote(name)
        + "?width=1800"
    )
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        raw = urllib.request.urlopen(req, timeout=120).read()
    except Exception as err:
        print(f"FAIL {key}: {err}")
        continue
    image = Image.open(io.BytesIO(raw)).convert("RGB")
    for width in WIDTHS:
        out = image.copy() if image.width <= width else image.resize(
            (width, round(image.height * width / image.width)), Image.LANCZOS
        )
        out.save(OUT / f"{key}-{width}.jpg", "JPEG", quality=76, optimize=True, progressive=True)
    credits[key] = {
        "commons": "https://commons.wikimedia.org/wiki/File:" + urllib.parse.quote(name.replace(" ", "_")),
        "file": name,
        "sha256": hashlib.sha256(raw).hexdigest(),
    }
    print(f"ok {key}")
    time.sleep(1)

credits_path.write_text(json.dumps(dict(sorted(credits.items())), indent=2) + "\n")
print(f"{len(sources)} sources")
