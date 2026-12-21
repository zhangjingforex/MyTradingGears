"""Shared stdlib-only HTTP fetching helpers with retry/backoff & gzip decoding."""

from __future__ import annotations

import gzip
import json
import time
import urllib.error
import urllib.request
from typing import Any, Callable, Mapping

DEFAULT_USER_AGENT = "MyTradingGears/2.0"
RETRYABLE_HTTP_CODES = frozenset({429, 500, 502, 503, 504})


def fetch_bytes(
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    timeout: float = 20.0,
    retries: int = 4,
    user_agent: str = DEFAULT_USER_AGENT,
    backoff_base: float = 1.25,
) -> bytes:
  """Fetch URL bytes with exponential backoff and transparent gzip decoding."""
  hdrs = {
      "User-Agent": user_agent,
      "Accept-Encoding": "gzip",
  }
  if headers:
    hdrs.update(headers)
  last_err: Exception | None = None
  for attempt in range(1, max(1, retries) + 1):
    req = urllib.request.Request(url, headers=hdrs)
    try:
      with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        if (resp.headers.get("Content-Encoding") or "").lower() == "gzip":
          raw = gzip.decompress(raw)
        return raw
    except urllib.error.HTTPError as exc:
      if exc.code not in RETRYABLE_HTTP_CODES or attempt == retries:
        body = ""
        try:
          body = exc.read().decode("utf-8", "replace")[:200]
        except Exception:
          pass
        raise RuntimeError(f"HTTP {exc.code} for {url}: {body}") from exc
      ra = exc.headers.get("Retry-After")
      delay = backoff_base * (2.0 ** (attempt - 1))
      if ra:
        try:
          delay = max(0.25, min(30.0, float(ra)))
        except ValueError:
          pass
      time.sleep(delay)
      last_err = exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
      last_err = exc
      if attempt == retries:
        raise RuntimeError(f"Network error for {url}: {exc}") from exc
      time.sleep(backoff_base * (2.0 ** (attempt - 1)))
  raise RuntimeError(f"Failed fetching {url}: {last_err}")


def fetch_text(
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    timeout: float = 20.0,
    retries: int = 3,
    user_agent: str = DEFAULT_USER_AGENT,
) -> str:
  raw = fetch_bytes(
      url,
      headers=headers,
      timeout=timeout,
      retries=retries,
      user_agent=user_agent,
  )
  return raw.decode("utf-8", errors="replace")


def fetch_json(
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    timeout: float = 25.0,
    retries: int = 5,
    user_agent: str = DEFAULT_USER_AGENT,
    parse_float: Callable[[str], Any] | None = None,
) -> Any:
  hdrs = {"Accept": "application/json"}
  if headers:
    hdrs.update(headers)
  text = fetch_text(
      url,
      headers=hdrs,
      timeout=timeout,
      retries=retries,
      user_agent=user_agent,
  )
  return json.loads(text, parse_float=parse_float) if parse_float else json.loads(text)
