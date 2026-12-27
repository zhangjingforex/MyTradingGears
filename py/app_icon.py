"""Stdlib-only app icon renderer (PNG + SVG) for MyTradingGears.

Matches android/app/src/main/res/drawable/ic_launcher_foreground.xml on a
deep-slate (#0F172A) rounded-square background so ChromeOS Launcher/Shelf icons,
browser favicons, and Web App Manifest icons share a single cohesive design.
"""

from __future__ import annotations

from functools import lru_cache
import math
import struct
import zlib

APP_ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108">
  <rect x="4" y="4" width="100" height="100" rx="22" fill="#0F172A" stroke="#1E293B" stroke-width="1.5"/>
  <path d="M18 39 H90 M18 55 H90 M18 71 H90" stroke="#1E293B" stroke-width="1.3"/>
  <path d="M30 47 V77" stroke="#10B981" stroke-width="2.6" stroke-linecap="round"/>
  <rect x="25" y="53" width="10" height="17" rx="1.5" fill="#10B981"/>
  <path d="M46 43 V70" stroke="#F43F5E" stroke-width="2.6" stroke-linecap="round"/>
  <rect x="41" y="49" width="10" height="14" rx="1.5" fill="#F43F5E"/>
  <path d="M62 30 V64" stroke="#10B981" stroke-width="2.6" stroke-linecap="round"/>
  <rect x="57" y="37" width="10" height="19" rx="1.5" fill="#10B981"/>
  <path d="M78 21 V51" stroke="#38BDF8" stroke-width="2.6" stroke-linecap="round"/>
  <rect x="73" y="27" width="10" height="17" rx="1.5" fill="#0284C7" stroke="#38BDF8" stroke-width="1.8"/>
  <path d="M18 74 C32 69 44 59 56 49 C67 40 76 32 90 24" fill="none" stroke="#38BDF8" stroke-width="3.4" stroke-linecap="round"/>
</svg>
"""


def _png_chunk(tag: bytes, payload: bytes) -> bytes:
  crc = zlib.crc32(tag)
  crc = zlib.crc32(payload, crc) & 0xFFFFFFFF
  return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)


def _encode_rgba_png(size: int, buf: bytearray) -> bytes:
  stride = size * 4
  raw = bytearray((stride + 1) * size)
  for y in range(size):
    raw[y * (stride + 1)] = 0  # filter type 0 (None)
    src = y * stride
    dst = y * (stride + 1) + 1
    raw[dst : dst + stride] = buf[src : src + stride]
  ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)  # 8-bit RGBA
  idat = zlib.compress(bytes(raw), level=6)
  return (
      b"\x89PNG\r\n\x1a\n"
      + _png_chunk(b"IHDR", ihdr)
      + _png_chunk(b"IDAT", idat)
      + _png_chunk(b"IEND", b"")
  )


def _blend_pixel(buf: bytearray, idx: int, r: int, g: int, b: int, a: float) -> None:
  if a <= 0.0:
    return
  if a >= 0.999 and buf[idx + 3] == 255:
    buf[idx] = r
    buf[idx + 1] = g
    buf[idx + 2] = b
    buf[idx + 3] = 255
    return
  sa = min(1.0, a)
  da = buf[idx + 3] / 255.0
  oa = sa + da * (1.0 - sa)
  if oa <= 1e-6:
    return
  inv = 1.0 - sa
  buf[idx] = int((r * sa + buf[idx] * da * inv) / oa + 0.5)
  buf[idx + 1] = int((g * sa + buf[idx + 1] * da * inv) / oa + 0.5)
  buf[idx + 2] = int((b * sa + buf[idx + 2] * da * inv) / oa + 0.5)
  buf[idx + 3] = int(oa * 255.0 + 0.5)


def _sdf_rounded_rect(px: float, py: float, cx: float, cy: float, hx: float, hy: float, rad: float) -> float:
  qx = abs(px - cx) - (hx - rad)
  qy = abs(py - cy) - (hy - rad)
  ox = qx if qx > 0.0 else 0.0
  oy = qy if qy > 0.0 else 0.0
  inside = max(qx, qy)
  if inside > 0.0:
    inside = 0.0
  return math.hypot(ox, oy) + inside - rad


def _draw_rounded_rect(
    buf: bytearray,
    size: int,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    rad: float,
    fill: tuple[int, int, int] | None,
    stroke: tuple[int, int, int] | None = None,
    stroke_w: float = 0.0,
) -> None:
  sc = size / 108.0
  sx0, sy0, sx1, sy1 = x0 * sc, y0 * sc, x1 * sc, y1 * sc
  srad = rad * sc
  half_sw = 0.5 * stroke_w * sc
  cx, cy = 0.5 * (sx0 + sx1), 0.5 * (sy0 + sy1)
  hx, hy = 0.5 * (sx1 - sx0), 0.5 * (sy1 - sy0)
  pad = int(math.ceil(half_sw + 2.0))
  ix0 = max(0, int(math.floor(sx0)) - pad)
  iy0 = max(0, int(math.floor(sy0)) - pad)
  ix1 = min(size, int(math.ceil(sx1)) + pad)
  iy1 = min(size, int(math.ceil(sy1)) + pad)
  for y in range(iy0, iy1):
    py = y + 0.5
    row = y * size * 4
    for x in range(ix0, ix1):
      px = x + 0.5
      d = _sdf_rounded_rect(px, py, cx, cy, hx, hy, srad)
      if fill is not None:
        af = 0.5 - d
        if af > 0.0:
          _blend_pixel(buf, row + x * 4, fill[0], fill[1], fill[2], 1.0 if af >= 1.0 else af)
      if stroke is not None and half_sw > 0.0:
        as_ = 0.5 - (abs(d) - half_sw)
        if as_ > 0.0:
          _blend_pixel(buf, row + x * 4, stroke[0], stroke[1], stroke[2], 1.0 if as_ >= 1.0 else as_)


def _draw_capsule(
    buf: bytearray,
    size: int,
    x0: float,
    y0: float,
    x1: float,
    y1: float,
    width: float,
    col: tuple[int, int, int],
) -> None:
  sc = size / 108.0
  ax, ay, bx, by = x0 * sc, y0 * sc, x1 * sc, y1 * sc
  r = 0.5 * width * sc
  dx, dy = bx - ax, by - ay
  len2 = dx * dx + dy * dy
  pad = int(math.ceil(r + 2.0))
  ix0 = max(0, int(math.floor(min(ax, bx))) - pad)
  iy0 = max(0, int(math.floor(min(ay, by))) - pad)
  ix1 = min(size, int(math.ceil(max(ax, bx))) + pad)
  iy1 = min(size, int(math.ceil(max(ay, by))) + pad)
  r_col, g_col, b_col = col
  for y in range(iy0, iy1):
    py = y + 0.5
    row = y * size * 4
    for x in range(ix0, ix1):
      px = x + 0.5
      if len2 <= 1e-9:
        dist = math.hypot(px - ax, py - ay)
      else:
        t = ((px - ax) * dx + (py - ay) * dy) / len2
        if t < 0.0:
          t = 0.0
        elif t > 1.0:
          t = 1.0
        dist = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
      a = 0.5 - (dist - r)
      if a > 0.0:
        _blend_pixel(buf, row + x * 4, r_col, g_col, b_col, 1.0 if a >= 1.0 else a)


def _cubic_bezier_pts(
    p0: tuple[float, float],
    p1: tuple[float, float],
    p2: tuple[float, float],
    p3: tuple[float, float],
    steps: int = 24,
) -> list[tuple[float, float]]:
  pts: list[tuple[float, float]] = []
  for i in range(steps + 1):
    t = i / steps
    u = 1.0 - t
    x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0]
    y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]
    pts.append((x, y))
  return pts


def _draw_polyline(
    buf: bytearray,
    size: int,
    pts: list[tuple[float, float]],
    width: float,
    col: tuple[int, int, int],
) -> None:
  sc = size / 108.0
  spts = [(x * sc, y * sc) for x, y in pts]
  r = 0.5 * width * sc
  xs = [p[0] for p in spts]
  ys = [p[1] for p in spts]
  pad = int(math.ceil(r + 2.0))
  ix0 = max(0, int(math.floor(min(xs))) - pad)
  iy0 = max(0, int(math.floor(min(ys))) - pad)
  ix1 = min(size, int(math.ceil(max(xs))) + pad)
  iy1 = min(size, int(math.ceil(max(ys))) + pad)
  segs = []
  for i in range(len(spts) - 1):
    ax, ay = spts[i]
    bx, by = spts[i + 1]
    dx, dy = bx - ax, by - ay
    segs.append((ax, ay, dx, dy, dx * dx + dy * dy))
  r_col, g_col, b_col = col
  for y in range(iy0, iy1):
    py = y + 0.5
    row = y * size * 4
    for x in range(ix0, ix1):
      px = x + 0.5
      best = 1e9
      for ax, ay, dx, dy, len2 in segs:
        if len2 <= 1e-9:
          d = math.hypot(px - ax, py - ay)
        else:
          t = ((px - ax) * dx + (py - ay) * dy) / len2
          if t < 0.0:
            t = 0.0
          elif t > 1.0:
            t = 1.0
          d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
        if d < best:
          best = d
      a = 0.5 - (best - r)
      if a > 0.0:
        _blend_pixel(buf, row + x * 4, r_col, g_col, b_col, 1.0 if a >= 1.0 else a)


@lru_cache(maxsize=8)
def render_app_icon_png(size: int = 256) -> bytes:
  """Render the MyTradingGears icon as an RGBA PNG of ``size x size`` pixels."""
  size = max(16, min(1024, int(size)))
  buf = bytearray(size * size * 4)

  slate_bg = (15, 23, 42)     # #0F172A
  slate_grid = (30, 41, 59)   # #1E293B
  emerald = (16, 185, 129)    # #10B981
  rose = (244, 63, 94)        # #F43F5E
  sky_fill = (2, 132, 199)    # #0284C7
  sky_hi = (56, 189, 248)     # #38BDF8

  # 1. Rounded-square slate tile
  _draw_rounded_rect(buf, size, 4, 4, 104, 104, 22, fill=slate_bg, stroke=slate_grid, stroke_w=1.5)

  # 2. Subtle horizontal grid lines
  for gy in (39.0, 55.0, 71.0):
    _draw_capsule(buf, size, 18.0, gy, 90.0, gy, 1.3, slate_grid)

  # 3. Four candlesticks matching Android launcher icon
  _draw_capsule(buf, size, 30.0, 47.0, 30.0, 77.0, 2.6, emerald)
  _draw_rounded_rect(buf, size, 25.0, 53.0, 35.0, 70.0, 1.5, fill=emerald)

  _draw_capsule(buf, size, 46.0, 43.0, 46.0, 70.0, 2.6, rose)
  _draw_rounded_rect(buf, size, 41.0, 49.0, 51.0, 63.0, 1.5, fill=rose)

  _draw_capsule(buf, size, 62.0, 30.0, 62.0, 64.0, 2.6, emerald)
  _draw_rounded_rect(buf, size, 57.0, 37.0, 67.0, 56.0, 1.5, fill=emerald)

  _draw_capsule(buf, size, 78.0, 21.0, 78.0, 51.0, 2.6, sky_hi)
  _draw_rounded_rect(buf, size, 73.0, 27.0, 83.0, 44.0, 1.5, fill=sky_fill, stroke=sky_hi, stroke_w=1.8)

  # 4. Smooth sky-blue moving-average curve
  curve = _cubic_bezier_pts((18.0, 74.0), (32.0, 69.0), (44.0, 59.0), (56.0, 49.0), 18)[:-1]
  curve += _cubic_bezier_pts((56.0, 49.0), (67.0, 40.0), (76.0, 32.0), (90.0, 24.0), 18)
  _draw_polyline(buf, size, curve, 3.4, sky_hi)

  return _encode_rgba_png(size, buf)
