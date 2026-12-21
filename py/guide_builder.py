"""Stdlib-only Markdown-to-HTML renderer for docs/USER_GUIDE.md -> docs/user_guide.html.

Produces a clean, self-contained HTML manual with:
  - Light/dark theme matching market_charts.html (sky-blue #0284c7 / #38bdf8 accents)
  - Sticky left Table of Contents sidebar with instant filter & active-section highlight
  - Click-to-zoom lightbox for screenshots & animated walkthrough GIFs
  - Zero external CSS/JS dependencies (works seamlessly from file:// and local HTTP)
"""

from __future__ import annotations

import html
from pathlib import Path
import re

from py.io_utils import write_text_atomic

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_GUIDE_MD = BASE_DIR / "docs" / "USER_GUIDE.md"
DEFAULT_GUIDE_HTML = BASE_DIR / "docs" / "user_guide.html"
DEFAULT_GUIDE_ZH_MD = BASE_DIR / "docs" / "USER_GUIDE_zh.md"
DEFAULT_GUIDE_ZH_HTML = BASE_DIR / "docs" / "user_guide_zh.html"

_HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")
_HR_RE = re.compile(r"^\s*([-*_])(?:\s*\1){2,}\s*$")
_OL_RE = re.compile(r"^(\s*)(\d+)\.\s+(.*)$")
_UL_RE = re.compile(r"^(\s*)[-*+]\s+(.*)$")
_IMG_ONLY_RE = re.compile(r"^!\[([^\]]*)\]\(([^)]+)\)\s*$")
_TABLE_SEP_RE = re.compile(r"^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$")


def _slugify(text: str, seen: dict[str, int]) -> str:
  plain = re.sub(r"`([^`]+)`", r"\1", text)
  plain = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", plain)
  plain = re.sub(r"[*_~]", "", plain)
  slug = re.sub(r"[^\w\s-]", "", plain.lower()).strip()
  slug = re.sub(r"[\s]+", "-", slug)
  slug = re.sub(r"-{2,}", "-", slug) or "section"
  cnt = seen.get(slug, 0)
  seen[slug] = cnt + 1
  return slug if cnt == 0 else f"{slug}-{cnt}"


def _render_inline(text: str) -> str:
  """Render inline Markdown (code, images, links, bold, italic) safely."""
  placeholders: list[str] = []

  def _hold(fragment: str) -> str:
    idx = len(placeholders)
    placeholders.append(fragment)
    return f"\x00H{idx}\x00"

  # 1. Inline code spans first so contents are never further parsed
  def _code_sub(m: re.Match[str]) -> str:
    return _hold(f"<code>{html.escape(m.group(1), quote=False)}</code>")

  s = re.sub(r"`([^`]+)`", _code_sub, text)

  # 2. Inline images ![alt](src)
  def _img_sub(m: re.Match[str]) -> str:
    alt = html.escape(m.group(1), quote=True)
    src = html.escape(m.group(2).strip(), quote=True)
    return _hold(f'<img src="{src}" alt="{alt}" loading="lazy">')

  s = re.sub(r"!\[([^\]]*)\]\(([^)]+)\)", _img_sub, s)

  # 3. Links [label](href)
  def _link_sub(m: re.Match[str]) -> str:
    label_html = _render_inline_emph(html.escape(m.group(1), quote=False))
    href = m.group(2).strip()
    if href.lower().startswith(("javascript:", "data:", "vbscript:")):
      href = "#"
    elif href == "USER_GUIDE_zh.md":
      href = "user_guide_zh.html"
    elif href == "USER_GUIDE.md":
      href = "user_guide.html"
    href_esc = html.escape(href, quote=True)
    ext = ' target="_blank" rel="noopener noreferrer"' if href.startswith(("http://", "https://")) else ""
    return _hold(f'<a href="{href_esc}"{ext}>{label_html}</a>')

  s = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", _link_sub, s)

  # 4. Escape remaining HTML and apply bold/italic emphasis
  s = _render_inline_emph(html.escape(s, quote=False))

  # 5. Restore placeholders
  for idx, frag in enumerate(placeholders):
    s = s.replace(f"\x00H{idx}\x00", frag)
  return s


def _render_inline_emph(escaped: str) -> str:
  s = re.sub(r"\*\*\*([^*]+)\*\*\*", r"<strong><em>\1</em></strong>", escaped)
  s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
  s = re.sub(r"(?<!\w)\*([^*\n]+)\*(?!\w)", r"<em>\1</em>", s)
  return s


def _split_table_row(line: str) -> list[str]:
  s = line.strip()
  if s.startswith("|"):
    s = s[1:]
  if s.endswith("|"):
    s = s[:-1]
  return [cell.strip() for cell in s.split("|")]


def markdown_to_html(md_text: str, lang: str = "en") -> tuple[str, list[tuple[int, str, str]], str]:
  """Convert Markdown text to (body_html, toc_items[(level, id, title)], doc_title)."""
  is_zh = lang.lower().startswith("zh")
  lines = md_text.splitlines()
  n = len(lines)
  i = 0
  out: list[str] = []
  toc: list[tuple[int, str, str]] = []
  slug_seen: dict[str, int] = {}
  doc_title = "MyTradingGears — 使用指南" if is_zh else "MyTradingGears — User Guide"
  in_toc_section = False

  while i < n:
    line = lines[i]
    stripped = line.strip()

    if not stripped:
      i += 1
      continue

    # Fenced code block
    if stripped.startswith("```"):
      lang = stripped[3:].strip()
      i += 1
      code_lines: list[str] = []
      while i < n and not lines[i].strip().startswith("```"):
        code_lines.append(lines[i])
        i += 1
      if i < n:
        i += 1
      cls = f' class="lang-{html.escape(lang, quote=True)}"' if lang else ""
      out.append(f"<pre><code{cls}>{html.escape(chr(10).join(code_lines), quote=False)}</code></pre>")
      continue

    # Horizontal rule
    if _HR_RE.match(line):
      if not in_toc_section:
        out.append("<hr>")
      i += 1
      continue

    # Heading
    hm = _HEADING_RE.match(line)
    if hm:
      lvl = len(hm.group(1))
      raw_title = hm.group(2).strip()
      hid = _slugify(raw_title, slug_seen)
      if lvl == 1:
        doc_title = raw_title
      # Skip duplicating the markdown Table of Contents since we render a sticky sidebar TOC
      if lvl == 2 and raw_title.lower() in ("table of contents", "目录"):
        in_toc_section = True
        i += 1
        continue
      in_toc_section = False
      if lvl in (2, 3):
        toc.append((lvl, hid, raw_title))
      out.append(f'<h{lvl} id="{hid}">{_render_inline(raw_title)}<a class="h-anch" href="#{hid}" aria-label="Link to section">#</a></h{lvl}>')
      i += 1
      continue

    if in_toc_section:
      i += 1
      continue

    # Standalone image -> figure with click-to-zoom & caption
    im = _IMG_ONLY_RE.match(stripped)
    if im:
      alt_raw = im.group(1).strip()
      src_raw = im.group(2).strip()
      alt_esc = html.escape(alt_raw, quote=True)
      src_esc = html.escape(src_raw, quote=True)
      is_gif = src_raw.lower().endswith(".gif")
      gif_lbl = "动态演示" if is_zh else "Animated Demo"
      badge = f'<span class="fig-badge">{gif_lbl}</span>' if is_gif else ""
      cap = f"<figcaption>{badge}{html.escape(alt_raw, quote=False)}</figcaption>" if alt_raw else ""
      out.append(
          f'<figure class="guide-fig{" is-gif" if is_gif else ""}">'
          f'<img src="{src_esc}" alt="{alt_esc}" loading="lazy" data-zoom="1">'
          f"{cap}</figure>"
      )
      i += 1
      continue

    # Blockquote
    if stripped.startswith(">"):
      q_lines: list[str] = []
      while i < n and lines[i].strip().startswith(">"):
        q_lines.append(re.sub(r"^\s*>\s?", "", lines[i]))
        i += 1
      out.append(f"<blockquote><p>{_render_inline(' '.join(q_lines).strip())}</p></blockquote>")
      continue

    # Pipe table
    if "|" in line and i + 1 < n and _TABLE_SEP_RE.match(lines[i + 1]):
      headers = _split_table_row(line)
      i += 2
      rows: list[list[str]] = []
      while i < n and lines[i].strip() and "|" in lines[i]:
        rows.append(_split_table_row(lines[i]))
        i += 1
      ths = "".join(f"<th>{_render_inline(h)}</th>" for h in headers)
      trs = []
      for r in rows:
        # Pad or trim cells to match header count
        padded = r + [""] * max(0, len(headers) - len(r))
        tds = "".join(f"<td>{_render_inline(c)}</td>" for c in padded[: len(headers)])
        trs.append(f"<tr>{tds}</tr>")
      out.append(
          '<div class="tbl-wrap"><table>'
          f"<thead><tr>{ths}</tr></thead>"
          f"<tbody>{''.join(trs)}</tbody>"
          "</table></div>"
      )
      continue

    # Ordered or unordered list (supports 1 level of nested sub-bullets)
    if _OL_RE.match(line) or _UL_RE.match(line):
      is_ol = bool(_OL_RE.match(line))
      tag = "ol" if is_ol else "ul"
      base_indent = len(line) - len(line.lstrip(" "))
      items: list[str] = []
      while i < n:
        cur = lines[i]
        if not cur.strip():
          # Peek ahead to see if list continues cleanly
          if i + 1 < n and (_OL_RE.match(lines[i + 1]) or _UL_RE.match(lines[i + 1])):
            i += 1
            continue
          break
        indent = len(cur) - len(cur.lstrip(" "))
        om = _OL_RE.match(cur)
        um = _UL_RE.match(cur)
        if indent == base_indent and ((is_ol and om) or ((not is_ol) and um)):
          txt = (om.group(3) if is_ol else um.group(2)).strip()
          i += 1
          # Collect continuation lines & nested sub-bullets
          sub_bullets: list[str] = []
          cont_parts = [txt]
          while i < n and lines[i].strip():
            nxt = lines[i]
            n_indent = len(nxt) - len(nxt.lstrip(" "))
            if n_indent > base_indent:
              sub_um = _UL_RE.match(nxt)
              if sub_um:
                sub_bullets.append(sub_um.group(2).strip())
              elif sub_bullets:
                sub_bullets[-1] += " " + nxt.strip()
              else:
                cont_parts.append(nxt.strip())
              i += 1
            else:
              break
          li_html = _render_inline(" ".join(cont_parts))
          if sub_bullets:
            sub_lis = "".join(f"<li>{_render_inline(sb)}</li>" for sb in sub_bullets)
            li_html += f"<ul>{sub_lis}</ul>"
          items.append(f"<li>{li_html}</li>")
        else:
          break
      out.append(f"<{tag}>{''.join(items)}</{tag}>")
      continue

    # Paragraph
    p_lines = [stripped]
    i += 1
    while i < n:
      nxt = lines[i]
      ns = nxt.strip()
      if (
          not ns
          or ns.startswith("```")
          or ns.startswith(">")
          or _HEADING_RE.match(nxt)
          or _HR_RE.match(nxt)
          or _IMG_ONLY_RE.match(ns)
          or _OL_RE.match(nxt)
          or _UL_RE.match(nxt)
          or ("|" in nxt and i + 1 < n and _TABLE_SEP_RE.match(lines[i + 1]))
      ):
        break
      p_lines.append(ns)
      i += 1
    out.append(f"<p>{_render_inline(' '.join(p_lines))}</p>")

  return "\n".join(out), toc, doc_title


def render_guide_html(md_text: str, lang: str = "en") -> str:
  is_zh = lang.lower().startswith("zh")
  html_lang = "zh-CN" if is_zh else "en"
  pill_txt = "使用指南" if is_zh else "User Guide"
  open_charts_txt = "打开图表" if is_zh else "Open Charts"
  filter_ph = "筛选目录…" if is_zh else "Filter sections…"
  lang_href = "user_guide.html" if is_zh else "user_guide_zh.html"
  lang_lbl = "English" if is_zh else "简体中文"
  body_html, toc, doc_title = markdown_to_html(md_text, lang=html_lang)
  toc_parts: list[str] = []
  for lvl, hid, title in toc:
    cls = "toc-link sub" if lvl == 3 else "toc-link"
    plain_title = re.sub(r"`([^`]+)`", r"\1", title)
    toc_parts.append(f'<a class="{cls}" href="#{hid}" data-tid="{hid}">{html.escape(plain_title, quote=False)}</a>')
  toc_html = "\n".join(toc_parts)
  title_esc = html.escape(doc_title, quote=False)

  return f"""<!DOCTYPE html>
<html lang="{html_lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title_esc}</title>
<style>
  :root {{
    --bg: #ffffff;
    --surface: #f8fafc;
    --border: #e2e8f0;
    --text: #0f172a;
    --muted: #64748b;
    --accent: #0284c7;
    --accent-dark: #0369a1;
    --accent-soft: #e0f2fe;
    --code-bg: #f1f5f9;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }}
  @media (prefers-color-scheme: dark) {{
    :root {{
      --bg: #14171c;
      --surface: #1b1f26;
      --border: #2e343e;
      --text: #e6eaf0;
      --muted: #9aa3b0;
      --accent: #38bdf8;
      --accent-dark: #7dd3fc;
      --accent-soft: rgba(56, 189, 248, 0.14);
      --code-bg: #222731;
    }}
  }}
  * {{ box-sizing: border-box; }}
  html {{ scroll-behavior: smooth; }}
  body {{
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 15px;
    line-height: 1.65;
  }}
  .topbar {{
    position: sticky;
    top: 0;
    z-index: 30;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 20px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }}
  .brand {{
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-weight: 700;
    font-size: 15px;
    color: var(--text);
    text-decoration: none;
  }}
  .brand-pill {{
    font-size: 11px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent-dark);
  }}
  .topbar-acts {{
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }}
  .top-btn {{
    appearance: none;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    font-size: 12.5px;
    font-weight: 500;
    padding: 5px 11px;
    text-decoration: none;
    cursor: pointer;
  }}
  .top-btn:hover {{ background: var(--accent-soft); border-color: var(--accent); color: var(--accent-dark); }}
  .layout {{
    display: grid;
    grid-template-columns: 276px minmax(0, 1fr);
    max-width: 1420px;
    margin: 0 auto;
    min-height: calc(100vh - 49px);
  }}
  .toc-rail {{
    position: sticky;
    top: 49px;
    height: calc(100vh - 49px);
    overflow-y: auto;
    padding: 16px 14px 28px;
    border-right: 1px solid var(--border);
    background: var(--surface);
  }}
  .toc-search {{
    width: 100%;
    padding: 6px 9px;
    margin-bottom: 10px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text);
    font-size: 12.5px;
    outline: none;
  }}
  .toc-search:focus {{ border-color: var(--accent); }}
  .toc-nav {{
    display: flex;
    flex-direction: column;
    gap: 2px;
  }}
  .toc-link {{
    display: block;
    padding: 4px 8px;
    border-radius: 5px;
    color: var(--text);
    text-decoration: none;
    font-size: 12.5px;
    font-weight: 500;
    line-height: 1.35;
  }}
  .toc-link.sub {{
    padding-left: 18px;
    font-size: 11.8px;
    font-weight: 400;
    color: var(--muted);
  }}
  .toc-link:hover {{ background: var(--accent-soft); color: var(--accent-dark); }}
  .toc-link.active {{ background: var(--accent-soft); color: var(--accent-dark); font-weight: 600; }}
  .toc-link[hidden] {{ display: none; }}
  .content {{
    padding: 28px 42px 80px;
    max-width: 980px;
    min-width: 0;
  }}
  h1 {{
    margin: 0 0 12px;
    font-size: 28px;
    line-height: 1.25;
    letter-spacing: -0.015em;
  }}
  h2 {{
    margin: 40px 0 12px;
    padding-bottom: 7px;
    border-bottom: 1px solid var(--border);
    font-size: 21px;
    line-height: 1.3;
    scroll-margin-top: 66px;
  }}
  h3 {{
    margin: 24px 0 8px;
    font-size: 16.5px;
    line-height: 1.35;
    scroll-margin-top: 66px;
  }}
  h4 {{
    margin: 18px 0 6px;
    font-size: 14.5px;
    scroll-margin-top: 66px;
  }}
  .h-anch {{
    margin-left: 7px;
    color: var(--muted);
    text-decoration: none;
    opacity: 0;
    font-weight: 400;
  }}
  h1:hover .h-anch, h2:hover .h-anch, h3:hover .h-anch {{ opacity: 0.7; }}
  .h-anch:hover {{ color: var(--accent); opacity: 1; }}
  p {{ margin: 0 0 12px; }}
  a {{ color: var(--accent); }}
  hr {{ border: 0; border-top: 1px solid var(--border); margin: 24px 0; }}
  ul, ol {{ margin: 0 0 14px; padding-left: 24px; }}
  li {{ margin: 4px 0; }}
  li > ul {{ margin: 4px 0 4px; }}
  code {{
    font-family: var(--mono);
    font-size: 0.88em;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--code-bg);
  }}
  pre {{
    margin: 0 0 16px;
    padding: 12px 14px;
    border-radius: 7px;
    background: var(--code-bg);
    border: 1px solid var(--border);
    overflow-x: auto;
    line-height: 1.5;
  }}
  pre code {{ padding: 0; background: transparent; font-size: 13px; }}
  blockquote {{
    margin: 0 0 16px;
    padding: 10px 14px;
    border-left: 3px solid var(--accent);
    background: var(--accent-soft);
    border-radius: 0 6px 6px 0;
  }}
  blockquote p:last-child {{ margin-bottom: 0; }}
  .tbl-wrap {{
    overflow-x: auto;
    margin: 0 0 18px;
    border: 1px solid var(--border);
    border-radius: 7px;
  }}
  table {{
    width: 100%;
    border-collapse: collapse;
    font-size: 13.5px;
  }}
  th, td {{
    padding: 8px 11px;
    border-bottom: 1px solid var(--border);
    text-align: left;
    vertical-align: top;
  }}
  th {{
    background: var(--surface);
    font-weight: 600;
    white-space: nowrap;
  }}
  tbody tr:last-child td {{ border-bottom: 0; }}
  .guide-fig {{
    margin: 14px 0 22px;
    padding: 8px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
  }}
  .guide-fig img {{
    display: block;
    width: 100%;
    height: auto;
    border-radius: 5px;
    border: 1px solid var(--border);
    cursor: zoom-in;
    background: #ffffff;
  }}
  .guide-fig figcaption {{
    margin-top: 7px;
    font-size: 12.5px;
    color: var(--muted);
    display: flex;
    align-items: center;
    gap: 8px;
  }}
  .fig-badge {{
    display: inline-block;
    font-family: var(--mono);
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--accent-soft);
    color: var(--accent-dark);
    border: 1px solid var(--accent);
  }}
  .lightbox {{
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 20px;
    background: rgba(15, 23, 42, 0.86);
    cursor: zoom-out;
  }}
  .lightbox[hidden] {{ display: none; }}
  .lightbox img {{
    max-width: 96vw;
    max-height: 88vh;
    border-radius: 6px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55);
    background: #ffffff;
  }}
  .lightbox-cap {{
    color: #e2e8f0;
    font-size: 13px;
    text-align: center;
  }}
  @media (max-width: 960px) {{
    .layout {{ grid-template-columns: 1fr; }}
    .toc-rail {{ position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--border); }}
    .content {{ padding: 20px 18px 60px; }}
  }}
</style>
</head>
<body>
  <header class="topbar">
    <a class="brand" href="#top">
      <span>MyTradingGears</span>
      <span class="brand-pill">{pill_txt}</span>
    </a>
    <div class="topbar-acts">
      <a class="top-btn" href="{lang_href}">{lang_lbl}</a>
      <a class="top-btn" href="../market_charts.html">{open_charts_txt}</a>
    </div>
  </header>
  <div class="layout" id="top">
    <aside class="toc-rail" aria-label="Table of contents">
      <input type="search" id="toc-search" class="toc-search" placeholder="{filter_ph}" aria-label="{filter_ph}">
      <nav class="toc-nav" id="toc-nav">
{toc_html}
      </nav>
    </aside>
    <main class="content">
{body_html}
    </main>
  </div>
  <div class="lightbox" id="lightbox" hidden role="dialog" aria-label="Enlarged screenshot">
    <img id="lb-img" alt="">
    <div class="lightbox-cap" id="lb-cap"></div>
  </div>
<script>
(() => {{
  "use strict";
  const search = document.getElementById("toc-search");
  const links = Array.from(document.querySelectorAll("#toc-nav .toc-link"));
  if (search) {{
    search.addEventListener("input", () => {{
      const q = search.value.trim().toLowerCase();
      for (const a of links) {{
        a.hidden = Boolean(q && !a.textContent.toLowerCase().includes(q));
      }}
    }});
  }}
  const headings = links.map((a) => document.getElementById(a.dataset.tid)).filter(Boolean);
  const setActive = (id) => {{
    for (const a of links) a.classList.toggle("active", a.dataset.tid === id);
  }};
  if ("IntersectionObserver" in window && headings.length) {{
    const io = new IntersectionObserver((entries) => {{
      for (const en of entries) {{
        if (en.isIntersecting) {{ setActive(en.target.id); break; }}
      }}
    }}, {{ rootMargin: "-60px 0px -75% 0px", threshold: 0 }});
    for (const h of headings) io.observe(h);
  }}
  const lb = document.getElementById("lightbox");
  const lbImg = document.getElementById("lb-img");
  const lbCap = document.getElementById("lb-cap");
  document.addEventListener("click", (e) => {{
    const img = e.target.closest('img[data-zoom="1"]');
    if (img && lb && lbImg) {{
      lbImg.src = img.src;
      lbImg.alt = img.alt;
      if (lbCap) lbCap.textContent = img.alt || "";
      lb.hidden = false;
    }}
  }});
  if (lb) {{
    lb.addEventListener("click", () => {{ lb.hidden = true; }});
    window.addEventListener("keydown", (e) => {{ if (e.key === "Escape" && !lb.hidden) lb.hidden = true; }});
  }}
}})();
</script>
</body>
</html>
"""


def build_user_guide_html(
    md_path: Path = DEFAULT_GUIDE_MD,
    out_path: Path = DEFAULT_GUIDE_HTML,
    lang: str = "en",
) -> Path | None:
  if not md_path.is_file():
    return None
  md_text = md_path.read_text(encoding="utf-8")
  rendered = render_guide_html(md_text, lang=lang)
  write_text_atomic(out_path, rendered, mode=0o644)
  return out_path


def build_all_user_guides() -> list[Path]:
  built: list[Path] = []
  en_out = build_user_guide_html(DEFAULT_GUIDE_MD, DEFAULT_GUIDE_HTML, lang="en")
  if en_out:
    built.append(en_out)
  zh_out = build_user_guide_html(DEFAULT_GUIDE_ZH_MD, DEFAULT_GUIDE_ZH_HTML, lang="zh-CN")
  if zh_out:
    built.append(zh_out)
  return built
