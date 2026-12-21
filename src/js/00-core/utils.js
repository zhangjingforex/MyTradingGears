  // Shared escaping, math, binary-search & UI utility helpers
  const _ESC_HTML_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (ch) => _ESC_HTML_MAP[ch]);
  }

  function clampNum(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function binarySearchLower(arr, target, keyFn) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (keyFn(arr[mid]) < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function binarySearchUpper(arr, target, keyFn) {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (keyFn(arr[mid]) <= target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // Reusable scratch Date for zero-allocation UTC/local calendar lookups in render hot paths
  const _SCRATCH_DATE = new Date(0);
  function isUtcSundayIso(iso) {
    const ts = tsFromDateIso(iso);
    const dayNum = Math.floor(ts / 86400);
    return (((dayNum + 4) % 7) + 7) % 7 === 0;
  }
