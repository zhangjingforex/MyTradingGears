package com.mytradinggears.app

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.time.DayOfWeek
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.TreeMap
import java.util.concurrent.ConcurrentHashMap
import java.util.zip.GZIPInputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

object AltBarsFetcher {
    private const val HOUR_SEC = 3600L
    private const val DAY_SEC = 86400L
    private const val CACHE_TTL_MS = 90_000L
    private const val YAHOO_UA = "Mozilla/5.0"
    private val YAHOO_HOSTS = arrayOf("query1.finance.yahoo.com", "query2.finance.yahoo.com")

    private data class Spec(
        val yahooSym: String,
        val backfillYahooSym: String,
        val tvFallbackSym: String,
        val histVer: Int
    )

    private val SPECS: Map<String, Spec> = mapOf(
        "FUT:RTY1!" to Spec(
            yahooSym = "RTY=F",
            backfillYahooSym = "^RUT",
            tvFallbackSym = "CAPITALCOM:RTY",
            histVer = 4
        )
    )

    private data class CacheEntry(val savedMs: Long, val body: ByteArray)
    private data class HourlyAcc(val o: Double, var h: Double, var l: Double, var c: Double, var v: Double)

    private val cache = ConcurrentHashMap<String, CacheEntry>()
    private val backfillCache = ConcurrentHashMap<String, JSONArray>()
    private val keyLocks = ConcurrentHashMap<String, Any>()
    private val DATE_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd", Locale.US)

    fun isSupported(symId: String): Boolean =
        SPECS.containsKey(symId.trim().uppercase(Locale.US))

    fun fetchJsonBytes(symId: String, gran: String): Pair<Int, ByteArray> {
        val sid = symId.trim().uppercase(Locale.US)
        val g = gran.trim().lowercase(Locale.US)
        if ((g != "daily" && g != "hourly") || !SPECS.containsKey(sid)) {
            return 400 to """{"error":"invalid alt-bars parameters"}""".toByteArray(Charsets.UTF_8)
        }
        val key = "$sid|$g"
        val now = System.currentTimeMillis()
        cache[key]?.let { if (now - it.savedMs < CACHE_TTL_MS) return 200 to it.body }

        val lockObj = keyLocks.computeIfAbsent(key) { Any() }
        synchronized(lockObj) {
            val now2 = System.currentTimeMillis()
            cache[key]?.let { if (now2 - it.savedMs < CACHE_TTL_MS) return 200 to it.body }
            return try {
                val payload = fetchUncached(sid, g)
                val bytes = payload.toString().toByteArray(Charsets.UTF_8)
                cache[key] = CacheEntry(System.currentTimeMillis(), bytes)
                200 to bytes
            } catch (_: Exception) {
                val err = JSONObject()
                    .put("error", "upstream unavailable")
                    .put("symbol", sid)
                    .toString()
                    .toByteArray(Charsets.UTF_8)
                502 to err
            }
        }
    }

    private fun fetchUncached(sid: String, gran: String): JSONObject {
        val spec = SPECS[sid]!!
        val nowMs = System.currentTimeMillis()
        var lastErr: Exception? = null

        if (spec.yahooSym.isNotEmpty()) {
            try {
                var rows = fetchYahooChartRows(spec.yahooSym, gran, dropVolume = false)
                if (rows.length() > 0) {
                    var src = "Yahoo (${spec.yahooSym})"
                    if (gran == "daily" && spec.backfillYahooSym.isNotEmpty()) {
                        try {
                            val cutoff = rows.optJSONArray(0)?.optString(0) ?: ""
                            val bfKey = "${spec.backfillYahooSym}|$cutoff"
                            var bf = backfillCache[bfKey]
                            if (bf == null) {
                                val rawBf = fetchYahooChartRows(spec.backfillYahooSym, "daily", dropVolume = true)
                                val trimmed = JSONArray()
                                for (i in 0 until rawBf.length()) {
                                    val r = rawBf.optJSONArray(i) ?: continue
                                    val d = r.optString(0)
                                    if (d.isNotEmpty() && (cutoff.isEmpty() || d < cutoff)) trimmed.put(r)
                                }
                                if (trimmed.length() > 0) {
                                    backfillCache[bfKey] = trimmed
                                    bf = trimmed
                                }
                            }
                            if (bf != null && bf.length() > 0) {
                                rows = mergeBackfillDailyRows(rows, bf)
                                src = "Yahoo (${spec.yahooSym} + ${spec.backfillYahooSym})"
                            }
                        } catch (_: Exception) {
                            // Keep primary CME rows if backfill temporarily fails
                        }
                    }
                    return JSONObject()
                        .put("symbol", sid)
                        .put("gran", gran)
                        .put("source", src)
                        .put("rows", rows)
                        .put("exhausted", true)
                        .put("histVer", spec.histVer)
                        .put("fetchedMs", nowMs)
                }
            } catch (e: Exception) {
                lastErr = e
            }
        }

        if (spec.tvFallbackSym.isNotEmpty()) {
            try {
                val tvRes = CryptoIndexFetcher.fetchTvCandles(spec.tvFallbackSym, gran, 5000, true)
                if (tvRes.rows.length() > 0) {
                    return JSONObject()
                        .put("symbol", sid)
                        .put("gran", gran)
                        .put("source", "TradingView (${spec.tvFallbackSym})")
                        .put("rows", tvRes.rows)
                        .put("exhausted", tvRes.exhausted)
                        .put("histVer", spec.histVer)
                        .put("fetchedMs", nowMs)
                }
            } catch (e: Exception) {
                lastErr = e
            }
        }

        if (lastErr != null) throw lastErr
        return JSONObject()
            .put("symbol", sid)
            .put("gran", gran)
            .put("source", "Yahoo")
            .put("rows", JSONArray())
            .put("exhausted", false)
            .put("histVer", spec.histVer)
            .put("fetchedMs", nowMs)
    }

    private fun resolveZone(tzName: String?, gmtOffset: Int): ZoneId {
        if (!tzName.isNullOrBlank()) {
            try {
                return ZoneId.of(tzName)
            } catch (_: Exception) {
            }
        }
        return try {
            ZoneOffset.ofTotalSeconds(gmtOffset)
        } catch (_: Exception) {
            ZoneOffset.UTC
        }
    }

    private fun fetchYahooJson(yahooSym: String, queryStr: String): JSONObject {
        val enc = URLEncoder.encode(yahooSym, "UTF-8")
        var lastErr: Exception? = null
        for (host in YAHOO_HOSTS) {
            val urlStr = "https://$host/v8/finance/chart/$enc?$queryStr"
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 12_000
                    readTimeout = 15_000
                    setRequestProperty("User-Agent", YAHOO_UA)
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("Accept-Encoding", "gzip")
                }
                val code = conn.responseCode
                if (code == 400 || code == 404) {
                    throw RuntimeException("Yahoo HTTP $code")
                }
                if (code !in 200..299) {
                    throw RuntimeException("Yahoo HTTP $code")
                }
                val encHdr = conn.contentEncoding?.lowercase(Locale.US) ?: ""
                val rawStream = if (encHdr == "gzip") GZIPInputStream(conn.inputStream) else conn.inputStream
                val out = ByteArrayOutputStream()
                val buf = ByteArray(16384)
                rawStream.use { inp ->
                    while (true) {
                        val n = inp.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                    }
                }
                return JSONObject(out.toString("UTF-8"))
            } catch (e: Exception) {
                lastErr = e
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Exception) {
                }
            }
        }
        throw lastErr ?: RuntimeException("Yahoo Finance fetch failed for $yahooSym")
    }

    private fun fetchYahooChartRows(yahooSym: String, gran: String, dropVolume: Boolean): JSONArray {
        val nowSec = System.currentTimeMillis() / 1000L
        val qs = if (gran == "daily") {
            "period1=0&period2=${nowSec + 2L * DAY_SEC}&interval=1d"
        } else {
            "range=730d&interval=1h"
        }
        val root = fetchYahooJson(yahooSym, qs)
        val res = root.optJSONObject("chart")?.optJSONArray("result")?.optJSONObject(0) ?: return JSONArray()
        val meta = res.optJSONObject("meta")
        val zone = resolveZone(meta?.optString("exchangeTimezoneName"), meta?.optInt("gmtoffset", 0) ?: 0)
        val timestamps = res.optJSONArray("timestamp") ?: return JSONArray()
        val quote = res.optJSONObject("indicators")?.optJSONArray("quote")?.optJSONObject(0) ?: return JSONArray()
        val opens = quote.optJSONArray("open") ?: return JSONArray()
        val highs = quote.optJSONArray("high") ?: return JSONArray()
        val lows = quote.optJSONArray("low") ?: return JSONArray()
        val closes = quote.optJSONArray("close") ?: return JSONArray()
        val vols = quote.optJSONArray("volume")
        val n = minOf(timestamps.length(), opens.length(), highs.length(), lows.length(), closes.length())

        if (gran == "daily") {
            val isFuture = (meta?.optString("instrumentType")?.equals("FUTURE", ignoreCase = true) == true) ||
                yahooSym.uppercase(Locale.US).endsWith("=F")
            val nowZdt = Instant.ofEpochSecond(nowSec).atZone(zone)
            val nowDow = nowZdt.dayOfWeek
            val rollNow = isFuture && nowZdt.hour >= 18 &&
                (nowDow == DayOfWeek.SUNDAY || nowDow == DayOfWeek.MONDAY || nowDow == DayOfWeek.TUESDAY ||
                    nowDow == DayOfWeek.WEDNESDAY || nowDow == DayOfWeek.THURSDAY)
            val maxExchIso = DATE_FMT.format(if (rollNow) nowZdt.toLocalDate().plusDays(1) else nowZdt.toLocalDate())
            val byDate = TreeMap<String, JSONArray>()
            for (i in 0 until n) {
                if (timestamps.isNull(i) || opens.isNull(i) || highs.isNull(i) || lows.isNull(i) || closes.isNull(i)) continue
                val ts = timestamps.optDouble(i, Double.NaN)
                val o = opens.optDouble(i, Double.NaN)
                val h = highs.optDouble(i, Double.NaN)
                val l = lows.optDouble(i, Double.NaN)
                val c = closes.optDouble(i, Double.NaN)
                if (!ts.isFinite() || !o.isFinite() || !h.isFinite() || !l.isFinite() || !c.isFinite()) continue
                if (o <= 0.0 || h <= 0.0 || l <= 0.0 || c <= 0.0) continue
                val zdt = Instant.ofEpochSecond(ts.roundToLong()).atZone(zone)
                val zDow = zdt.dayOfWeek
                val rollBar = isFuture && zdt.hour >= 18 &&
                    (zDow == DayOfWeek.SUNDAY || zDow == DayOfWeek.MONDAY || zDow == DayOfWeek.TUESDAY ||
                        zDow == DayOfWeek.WEDNESDAY || zDow == DayOfWeek.THURSDAY)
                val barDate = if (rollBar) zdt.toLocalDate().plusDays(1) else zdt.toLocalDate()
                if (barDate.dayOfWeek == DayOfWeek.SATURDAY || barDate.dayOfWeek == DayOfWeek.SUNDAY) continue
                val dIso = DATE_FMT.format(barDate)
                if (dIso > maxExchIso) continue
                val hi = max(max(o, c), max(h, l))
                val lo = min(min(o, c), min(h, l))
                val vRaw = if (!dropVolume && vols != null && i < vols.length() && !vols.isNull(i)) vols.optDouble(i, 0.0) else 0.0
                val v = if (vRaw.isFinite() && vRaw >= 0.0) vRaw else 0.0
                if (!dropVolume && v == 0.0 && (dIso.endsWith("-01-01") || dIso.endsWith("-07-04") || dIso.endsWith("-12-25"))) continue
                byDate[dIso] = JSONArray().put(dIso).put(o).put(hi).put(lo).put(c).put(v)
            }
            val out = JSONArray()
            for (row in byDate.values) out.put(row)
            return out
        }

        val nowHr = (nowSec / HOUR_SEC) * HOUR_SEC
        val byHr = TreeMap<Long, HourlyAcc>()
        for (i in 0 until n) {
            if (timestamps.isNull(i) || opens.isNull(i) || highs.isNull(i) || lows.isNull(i) || closes.isNull(i)) continue
            val tsD = timestamps.optDouble(i, Double.NaN)
            val o = opens.optDouble(i, Double.NaN)
            val h = highs.optDouble(i, Double.NaN)
            val l = lows.optDouble(i, Double.NaN)
            val c = closes.optDouble(i, Double.NaN)
            if (!tsD.isFinite() || !o.isFinite() || !h.isFinite() || !l.isFinite() || !c.isFinite()) continue
            if (o <= 0.0 || h <= 0.0 || l <= 0.0 || c <= 0.0) continue
            val hrTs = (tsD.roundToLong() / HOUR_SEC) * HOUR_SEC
            if (hrTs <= 0L || hrTs > nowHr + HOUR_SEC) continue
            val hi = max(max(o, c), max(h, l))
            val lo = min(min(o, c), min(h, l))
            val vRaw = if (!dropVolume && vols != null && i < vols.length() && !vols.isNull(i)) vols.optDouble(i, 0.0) else 0.0
            val v = if (vRaw.isFinite() && vRaw >= 0.0) vRaw else 0.0
            val zdtH = Instant.ofEpochSecond(hrTs).atZone(zone)
            val dow = zdtH.dayOfWeek
            val hr = zdtH.hour
            val isClosed = (dow == DayOfWeek.SATURDAY) ||
                (dow == DayOfWeek.FRIDAY && hr >= 17) ||
                (dow == DayOfWeek.SUNDAY && hr < 18) ||
                (hr == 17)
            if (isClosed && (hi == lo || v <= 10.0)) continue
            val prev = byHr[hrTs]
            if (prev != null) {
                if (hi > prev.h) prev.h = hi
                if (lo < prev.l) prev.l = lo
                prev.c = c
                prev.v += v
            } else {
                byHr[hrTs] = HourlyAcc(o, hi, lo, c, v)
            }
        }
        val out = JSONArray()
        for ((hrTs, acc) in byHr) {
            out.put(JSONArray().put(hrTs).put(acc.o).put(acc.h).put(acc.l).put(acc.c).put(acc.v))
        }
        return out
    }

    private fun mergeBackfillDailyRows(primary: JSONArray, backfill: JSONArray): JSONArray {
        if (primary.length() == 0) return backfill
        if (backfill.length() == 0) return primary
        val cutoff = primary.optJSONArray(0)?.optString(0) ?: ""
        val out = JSONArray()
        for (i in 0 until backfill.length()) {
            val row = backfill.optJSONArray(i) ?: continue
            val d = row.optString(0)
            if (d.isNotEmpty() && d < cutoff) out.put(row)
        }
        for (i in 0 until primary.length()) {
            val row = primary.optJSONArray(i) ?: continue
            out.put(row)
        }
        return out
    }
}
