#!/usr/bin/env python3
"""Sync built market_charts.html and offline User Guide assets into the Android APK project."""

from __future__ import annotations

import argparse
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DEST = ROOT / "android" / "app" / "src" / "main" / "assets"


def sync_android_assets(dest: Path = DEFAULT_DEST, root: Path = ROOT) -> dict[str, int]:
  """Copy market_charts.html and docs/user_guide* + docs/guide/* into Android assets/."""
  html_src = root / "market_charts.html"
  if not html_src.is_file():
    raise FileNotFoundError(f"Missing built chart HTML: {html_src}. Run python3 build_market_charts.py first.")

  if dest.exists():
    shutil.rmtree(dest)
  dest.mkdir(parents=True, exist_ok=True)

  shutil.copy2(html_src, dest / "market_charts.html")
  copied_files = 1

  docs_dst = dest / "docs"
  docs_dst.mkdir(parents=True, exist_ok=True)
  for guide_name in ("user_guide.html", "user_guide_zh.html"):
    src = root / "docs" / guide_name
    if src.is_file():
      shutil.copy2(src, docs_dst / guide_name)
      copied_files += 1

  guide_media_src = root / "docs" / "guide"
  guide_media_count = 0
  if guide_media_src.is_dir():
    guide_media_dst = docs_dst / "guide"
    guide_media_dst.mkdir(parents=True, exist_ok=True)
    for item in sorted(guide_media_src.iterdir()):
      if item.is_file() and item.suffix.lower() in {".png", ".gif", ".jpg", ".jpeg", ".webp", ".svg"}:
        shutil.copy2(item, guide_media_dst / item.name)
        guide_media_count += 1
        copied_files += 1

  return {"files": copied_files, "guide_media": guide_media_count}


def main(argv: list[str] | None = None) -> int:
  ap = argparse.ArgumentParser(description="Sync MyTradingGears assets into Android app assets/")
  ap.add_argument("--dest", type=Path, default=DEFAULT_DEST, help="Destination Android assets directory")
  args = ap.parse_args(argv)
  stats = sync_android_assets(dest=args.dest)
  print(f"Synced {stats['files']} asset file(s) ({stats['guide_media']} guide media) to {args.dest}")
  return 0


if __name__ == "__main__":
  raise SystemExit(main(sys.argv[1:]))
