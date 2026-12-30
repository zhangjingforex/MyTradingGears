"""Crash-safe atomic file I/O utilities (stdlib-only Python 3)."""

from __future__ import annotations

import csv
import json
import os
from pathlib import Path
import tempfile
from typing import Iterable, Mapping, Sequence


def write_bytes_atomic(
    path: Path,
    data: bytes,
    *,
    mode: int = 0o644,
    fsync: bool = False,
) -> None:
  """Atomically write bytes to path via temp file in the same directory.

  Falls back gracefully on cloud/FUSE mounts (e.g. ChromeOS Google Drive DriveFS)
  where chmod or cross-file atomic replace may raise EPERM/ENOTSUP.
  """
  path.parent.mkdir(parents=True, exist_ok=True)
  tmp_name = ""
  try:
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent)
    )
    with os.fdopen(fd, "wb") as f:
      f.write(data)
      if fsync:
        f.flush()
        try:
          os.fsync(f.fileno())
        except OSError:
          pass
    try:
      os.chmod(tmp_name, mode)
    except OSError:
      pass
    os.replace(tmp_name, path)
    tmp_name = ""
    return
  except OSError:
    if tmp_name and os.path.exists(tmp_name):
      try:
        os.unlink(tmp_name)
      except OSError:
        pass
    # Fallback direct write for FUSE / cloud-mounted folders that reject temp-file rename
    with open(path, "wb") as f:
      f.write(data)
      if fsync:
        f.flush()
        try:
          os.fsync(f.fileno())
        except OSError:
          pass
    try:
      os.chmod(path, mode)
    except OSError:
      pass
  finally:
    if tmp_name and os.path.exists(tmp_name):
      try:
        os.unlink(tmp_name)
      except OSError:
        pass


def write_text_atomic(
    path: Path,
    text: str,
    *,
    mode: int = 0o644,
    fsync: bool = False,
) -> None:
  write_bytes_atomic(path, text.encode("utf-8"), mode=mode, fsync=fsync)


def write_json_atomic(
    path: Path,
    payload: object,
    *,
    indent: int = 2,
    sort_keys: bool = True,
    mode: int = 0o644,
    fsync: bool = True,
) -> None:
  data = (
      json.dumps(payload, indent=indent, ensure_ascii=False, sort_keys=sort_keys)
      + "\n"
  ).encode("utf-8")
  write_bytes_atomic(path, data, mode=mode, fsync=fsync)


def write_csv_rows_atomic(
    path: Path,
    columns: Sequence[str],
    rows: Iterable[Sequence[object]],
    *,
    mode: int = 0o644,
) -> None:
  path.parent.mkdir(parents=True, exist_ok=True)
  fd, tmp_name = tempfile.mkstemp(
      prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent)
  )
  try:
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
      w = csv.writer(f, lineterminator="\n")
      w.writerow(columns)
      w.writerows(rows)
    os.chmod(tmp_name, mode)
    os.replace(tmp_name, path)
    tmp_name = ""
  finally:
    if tmp_name and os.path.exists(tmp_name):
      try:
        os.unlink(tmp_name)
      except OSError:
        pass


def write_csv_dicts_atomic(
    path: Path,
    columns: Sequence[str],
    rows_by_key: Mapping[str, Mapping[str, object]],
    *,
    mode: int = 0o644,
) -> None:
  path.parent.mkdir(parents=True, exist_ok=True)
  fd, tmp_name = tempfile.mkstemp(
      prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent)
  )
  try:
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
      w = csv.DictWriter(f, fieldnames=list(columns), lineterminator="\n")
      w.writeheader()
      for k in sorted(rows_by_key):
        w.writerow(rows_by_key[k])
    os.chmod(tmp_name, mode)
    os.replace(tmp_name, path)
    tmp_name = ""
  finally:
    if tmp_name and os.path.exists(tmp_name):
      try:
        os.unlink(tmp_name)
      except OSError:
        pass
