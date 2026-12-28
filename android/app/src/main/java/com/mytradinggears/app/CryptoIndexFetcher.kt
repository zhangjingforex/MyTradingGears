package com.mytradinggears.app

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.URL
import java.net.URLEncoder
import java.security.SecureRandom
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale
import java.util.TreeMap
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

object CryptoIndexFetcher {
    private const val HOUR_SEC = 3600L
    private const val DAY_SEC = 86400L
    private const val TV_WS_HOST = "data.tradingview.com"
    private const val TV_WS_PATH = "/socket.io/websocket?from=chart%2F&type=chart"
    private const val TV_WS_ORIGIN = "https://www.tradingview.com"
    private const val USER_AGENT =
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    private const val CMC_GLOBAL_HIST_URL =
        "https://api.coinmarketcap.com/data-api/v3/global-metrics/quotes/historical"
    private const val CMC_ALTSEASON_URL =
        "https://api.coinmarketcap.com/data-api/v3/altcoin-season/chart"
    private const val CMC_TOP100_URL =
        "https://api.coinmarketcap.com/data-api/v3/top100/historical/chart"
    private const val CMC_TOP20_URL =
        "https://api.coinmarketcap.com/data-api/v3/top20/historical/chart"
    private const val DEFILLAMA_STABLES_URL =
        "https://stablecoins.llama.fi/stablecoincharts/all"
    private const val DEFILLAMA_STABLE_COIN_URL =
        "https://stablecoins.llama.fi/stablecoin"
    private const val CACHE_TTL_MS = 90_000L
    private const val FALLBACK_CMC_TTL_MS = 180_000L
    private const val FALLBACK_DL_TTL_MS = 900_000L

    private val DATE_FMT: DateTimeFormatter =
        DateTimeFormatter.ofPattern("yyyy-MM-dd", Locale.US).withZone(ZoneOffset.UTC)
    private val rng = SecureRandom()

    private val INDEX_TV_SYM_MAP: Map<String, String> = mapOf(
        "TOTAL" to "CRYPTOCAP:TOTAL",
        "TOTALES" to "CRYPTOCAP:TOTALES",
        "TOTAL2" to "CRYPTOCAP:TOTAL2",
        "TOTAL2ES" to "CRYPTOCAP:TOTAL2ES",
        "TOTAL3" to "CRYPTOCAP:TOTAL3",
        "TOTAL3ES" to "CRYPTOCAP:TOTAL3ES",
        "OTHERS" to "CRYPTOCAP:OTHERS",
        "BTC.M" to "CRYPTOCAP:BTC",
        "ETH.M" to "CRYPTOCAP:ETH",
        "STABLES" to "CRYPTOCAP:STABLE.C",
        "USDT.M" to "CRYPTOCAP:USDT",
        "USDC.M" to "CRYPTOCAP:USDC",
        "BTC.D" to "CRYPTOCAP:BTC.D",
        "ETH.D" to "CRYPTOCAP:ETH.D",
        "OTHERS.D" to "CRYPTOCAP:OTHERS.D",
        "STABLES.D" to "CRYPTOCAP:STABLE.C.D",
        "TOTALES.D" to "CRYPTOCAP:TOTALES.D",
        "USDT.D" to "CRYPTOCAP:USDT.D",
        "USDC.D" to "CRYPTOCAP:USDC.D",
        "SOL.D" to "CRYPTOCAP:SOL.D",
        "BNB.D" to "CRYPTOCAP:BNB.D",
        "XRP.D" to "CRYPTOCAP:XRP.D",
        "DOGE.D" to "CRYPTOCAP:DOGE.D",
        "TRX.D" to "CRYPTOCAP:TRX.D",
        "ADA.D" to "CRYPTOCAP:ADA.D",
        "LINK.D" to "CRYPTOCAP:LINK.D",
        "AVAX.D" to "CRYPTOCAP:AVAX.D",
        "LTC.D" to "CRYPTOCAP:LTC.D",
        "BCH.D" to "CRYPTOCAP:BCH.D",
        "SUI.D" to "CRYPTOCAP:SUI.D",
        "SHIB.D" to "CRYPTOCAP:SHIB.D",
    )

    private val INDEX_VOL_IDS: Set<String> = setOf(
        "TOTAL", "TOTALES", "TOTAL2", "TOTAL2ES", "TOTAL3", "TOTAL3ES"
    )

    private val BENCH_IDS: Set<String> = setOf("ALTSEASON", "CMC100", "CMC20")

    private val CMC_DERIVED_IDS: Set<String> = setOf(
        "TOTAL", "TOTALES", "TOTAL2", "TOTAL2ES", "TOTAL3", "TOTAL3ES",
        "BTC.M", "ETH.M", "STABLES", "USDT.M", "USDC.M",
        "BTC.D", "ETH.D", "STABLES.D", "TOTALES.D", "USDT.D", "USDC.D"
    )

    private data class CacheEntry(val savedMs: Long, val body: ByteArray)
    private data class CmcPt(
        val ts: Long,
        val tot: Double,
        val alt: Double,
        val btcD: Double,
        val ethD: Double,
        val tvol: Double,
        val avol: Double
    )
    internal data class TvResult(val rows: JSONArray, val exhausted: Boolean)

    private val cache = ConcurrentHashMap<String, CacheEntry>()
    private val keyLocks = ConcurrentHashMap<String, Any>()
    private val fbLock = Any()
    private var dlStablesSavedMs = 0L
    private var dlStablesMap: TreeMap<String, Double> = TreeMap()
    private val dlCoinCache = HashMap<Int, Pair<Long, TreeMap<String, Double>>>()
    private val cmcCache = HashMap<String, Pair<Long, List<CmcPt>>>()

    fun isSupported(symId: String): Boolean {
        val sid = symId.trim().uppercase(Locale.US)
        return INDEX_TV_SYM_MAP.containsKey(sid) || BENCH_IDS.contains(sid)
    }

    fun fetchJsonBytes(symId: String, gran: String, bars: Int): Pair<Int, ByteArray> {
        val sid = symId.trim().uppercase(Locale.US)
        val g = gran.trim().lowercase(Locale.US)
        if ((g != "daily" && g != "hourly") || !isSupported(sid)) {
            return 400 to """{"error":"invalid crypto index parameters"}""".toByteArray(Charsets.UTF_8)
        }
        val reqBars = if (bars <= 5000) 5000 else 10000
        val key = "$sid|$g|$reqBars"
        val now = System.currentTimeMillis()
        cache[key]?.let { if (now - it.savedMs < CACHE_TTL_MS) return 200 to it.body }
        if (reqBars == 5000) {
            cache["$sid|$g|10000"]?.let { if (now - it.savedMs < CACHE_TTL_MS) return 200 to it.body }
        }

        val lockObj = keyLocks.computeIfAbsent(key) { Any() }
        synchronized(lockObj) {
            val now2 = System.currentTimeMillis()
            cache[key]?.let { if (now2 - it.savedMs < CACHE_TTL_MS) return 200 to it.body }
            return try {
                val payload = fetchUncached(sid, g, reqBars)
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

    private fun fetchUncached(sid: String, gran: String, bars: Int): JSONObject {
        val nowMs = System.currentTimeMillis()
        if (BENCH_IDS.contains(sid)) {
            if (gran == "hourly") {
                return JSONObject()
                    .put("symbol", sid)
                    .put("gran", gran)
                    .put("source", "CoinMarketCap")
                    .put("rows", JSONArray())
                    .put("exhausted", true)
                    .put("fetchedMs", nowMs)
            }
            val rows = fetchCmcBenchmarkDaily(sid)
            return JSONObject()
                .put("symbol", sid)
                .put("gran", gran)
                .put("source", "CoinMarketCap")
                .put("rows", rows)
                .put("exhausted", false)
                .put("fetchedMs", nowMs)
        }

        val tvSym = INDEX_TV_SYM_MAP[sid]!!
        val keepVol = INDEX_VOL_IDS.contains(sid)
        var lastErr: Exception? = null
        try {
            val tvRes = fetchTvCandles(tvSym, gran, bars, keepVol)
            if (tvRes.rows.length() > 0) {
                return JSONObject()
                    .put("symbol", sid)
                    .put("gran", gran)
                    .put("source", "TradingView")
                    .put("rows", tvRes.rows)
                    .put("exhausted", tvRes.exhausted)
                    .put("fetchedMs", nowMs)
            }
        } catch (e: Exception) {
            lastErr = e
        }

        if (CMC_DERIVED_IDS.contains(sid)) {
            try {
                val fbRows = fetchCmcDefiLlamaCandles(sid, gran)
                if (fbRows.length() > 0) {
                    return JSONObject()
                        .put("symbol", sid)
                        .put("gran", gran)
                        .put("source", "CoinMarketCap+DefiLlama")
                        .put("rows", fbRows)
                        .put("exhausted", true)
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
            .put("source", "TradingView")
            .put("rows", JSONArray())
            .put("exhausted", false)
            .put("fetchedMs", nowMs)
    }

    private fun wsEncodeFrame(opcode: Int, payload: ByteArray): ByteArray {
        val mask = ByteArray(4)
        rng.nextBytes(mask)
        val n = payload.size
        val out = ByteArrayOutputStream(n + 14)
        out.write(0x80 or (opcode and 0x0F))
        when {
            n < 126 -> out.write(0x80 or n)
            n < 65536 -> {
                out.write(0x80 or 126)
                out.write((n ushr 8) and 0xFF)
                out.write(n and 0xFF)
            }
            else -> {
                out.write(0x80 or 127)
                val ln = n.toLong()
                for (shift in 56 downTo 0 step 8) {
                    out.write(((ln ushr shift) and 0xFFL).toInt())
                }
            }
        }
        out.write(mask)
        val masked = ByteArray(n)
        for (i in 0 until n) {
            masked[i] = (payload[i].toInt() xor mask[i and 3].toInt()).toByte()
        }
        out.write(masked)
        return out.toByteArray()
    }

    private fun readExact(inp: InputStream, n: Int): ByteArray {
        val buf = ByteArray(n)
        var off = 0
        while (off < n) {
            val r = inp.read(buf, off, n - off)
            if (r < 0) throw EOFException("WebSocket EOF")
            off += r
        }
        return buf
    }

    private fun readWsMessage(inp: InputStream, out: OutputStream): Pair<Int, ByteArray> {
        val chunks = ByteArrayOutputStream()
        var msgOp = 1
        while (true) {
            val h = readExact(inp, 2)
            val b0 = h[0].toInt() and 0xFF
            val b1 = h[1].toInt() and 0xFF
            val fin = (b0 and 0x80) != 0
            val op = b0 and 0x0F
            val masked = (b1 and 0x80) != 0
            var ln = (b1 and 0x7F).toLong()
            if (ln == 126L) {
                val ext = readExact(inp, 2)
                ln = (((ext[0].toInt() and 0xFF) shl 8) or (ext[1].toInt() and 0xFF)).toLong()
            } else if (ln == 127L) {
                val ext = readExact(inp, 8)
                var v = 0L
                for (i in 0 until 8) v = (v shl 8) or (ext[i].toLong() and 0xFFL)
                ln = v
            }
            if (ln < 0L || ln > 32L * 1024L * 1024L) throw EOFException("Invalid WS frame length")
            val mask = if (masked) readExact(inp, 4) else null
            val payload = readExact(inp, ln.toInt())
            if (mask != null) {
                for (i in payload.indices) {
                    payload[i] = (payload[i].toInt() xor mask[i and 3].toInt()).toByte()
                }
            }
            when (op) {
                8 -> return 8 to payload
                9 -> {
                    out.write(wsEncodeFrame(10, payload))
                    out.flush()
                    continue
                }
                10 -> continue
                0 -> {}
                else -> msgOp = op
            }
            chunks.write(payload)
            if (fin) return msgOp to chunks.toByteArray()
        }
    }

    private fun tvPacket(method: String, params: JSONArray): String {
        val raw = JSONObject().put("m", method).put("p", params).toString()
        return "~m~${raw.length}~m~$raw"
    }

    private fun parseTvPackets(text: String): List<String> {
        val out = ArrayList<String>()
        var i = 0
        val n = text.length
        while (i < n) {
            if (!text.startsWith("~m~", i)) break
            val j = text.indexOf("~m~", i + 3)
            if (j < 0) break
            val segLen = text.substring(i + 3, j).toIntOrNull() ?: break
            val start = j + 3
            val end = start + segLen
            if (end > n) break
            out.add(text.substring(start, end))
            i = end
        }
        return out
    }

    internal fun fetchTvCandles(
        tvSym: String,
        gran: String,
        bars: Int,
        keepVolume: Boolean
    ): TvResult {
        val resolution = if (gran == "daily") "1D" else "60"
        val wantBars = bars.coerceIn(10, 12000)
        val firstBatch = min(5000, wantBars)
        val extraRounds = if (wantBars > firstBatch) {
            min(3, ceil((wantBars - firstBatch) / 5000.0).toInt())
        } else {
            0
        }

        val keyBytes = ByteArray(16)
        rng.nextBytes(keyBytes)
        val wsKey = Base64.encodeToString(keyBytes, Base64.NO_WRAP)

        val factory = SSLSocketFactory.getDefault() as SSLSocketFactory
        val sock = factory.createSocket() as SSLSocket
        val rawByTs = TreeMap<Long, DoubleArray>()
        var exhausted = false

        try {
            sock.connect(InetSocketAddress(TV_WS_HOST, 443), 10_000)
            sock.soTimeout = 10_000
            sock.startHandshake()

            val inp = BufferedInputStream(sock.inputStream, 32768)
            val out = sock.outputStream

            val req = "GET $TV_WS_PATH HTTP/1.1\r\n" +
                "Host: $TV_WS_HOST\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Key: $wsKey\r\n" +
                "Sec-WebSocket-Version: 13\r\n" +
                "Origin: $TV_WS_ORIGIN\r\n" +
                "User-Agent: $USER_AGENT\r\n\r\n"
            out.write(req.toByteArray(Charsets.US_ASCII))
            out.flush()

            // Read HTTP upgrade headers byte-by-byte until \r\n\r\n so stream stays aligned
            val hdrBuf = ByteArrayOutputStream(512)
            var matched = 0
            while (matched < 4) {
                val b = inp.read()
                if (b < 0) throw EOFException("TV WS handshake EOF")
                hdrBuf.write(b)
                matched = when {
                    matched == 0 && b == '\r'.code -> 1
                    matched == 1 && b == '\n'.code -> 2
                    matched == 2 && b == '\r'.code -> 3
                    matched == 3 && b == '\n'.code -> 4
                    b == '\r'.code -> 1
                    else -> 0
                }
                if (hdrBuf.size() > 16384) throw IllegalStateException("Oversized WS header")
            }
            val statusLine = hdrBuf.toString("ISO-8859-1").substringBefore("\r\n")
            if (!statusLine.contains("101")) {
                throw IllegalStateException("TV WS handshake failed: $statusLine")
            }

            fun sendText(txt: String) {
                out.write(wsEncodeFrame(1, txt.toByteArray(Charsets.UTF_8)))
                out.flush()
            }

            val cs = "cs_${System.nanoTime().toString(36)}"
            val symSpec = "=" + JSONObject()
                .put("symbol", tvSym)
                .put("adjustment", "splits")
                .put("session", "regular")
                .toString()

            sendText(tvPacket("set_auth_token", JSONArray().put("unauthorized_user_token")))
            sendText(tvPacket("chart_create_session", JSONArray().put(cs).put("")))
            sendText(tvPacket("resolve_symbol", JSONArray().put(cs).put("sym_1").put(symSpec)))
            sendText(
                tvPacket(
                    "create_series",
                    JSONArray().put(cs).put("sds_1").put("s1").put("sym_1").put(resolution).put(firstBatch).put("")
                )
            )

            var roundsDone = 0
            var prevCount = 0
            val deadline = System.currentTimeMillis() + 14_000L

            while (System.currentTimeMillis() < deadline) {
                val rem = max(500L, deadline - System.currentTimeMillis()).toInt()
                sock.soTimeout = rem
                val (op, payload) = try {
                    readWsMessage(inp, out)
                } catch (_: Exception) {
                    break
                }
                if (op == 8) break
                if (op != 1) continue

                val txt = String(payload, Charsets.UTF_8)
                var done = false
                for (pkt in parseTvPackets(txt)) {
                    if (pkt.startsWith("~h~")) {
                        sendText("~m~${pkt.length}~m~$pkt")
                        continue
                    }
                    if (!pkt.startsWith("{")) continue
                    val obj = try {
                        JSONObject(pkt)
                    } catch (_: Exception) {
                        continue
                    }
                    val m = obj.optString("m")
                    val p = obj.optJSONArray("p")
                    if ((m == "timescale_update" || m == "du") && p != null && p.length() >= 2) {
                        val sds = p.optJSONObject(1)?.optJSONObject("sds_1")
                        val arr = sds?.optJSONArray("s")
                        if (arr != null) {
                            for (i in 0 until arr.length()) {
                                val v = arr.optJSONObject(i)?.optJSONArray("v") ?: continue
                                if (v.length() < 5) continue
                                val tsD = v.optDouble(0, Double.NaN)
                                val o = v.optDouble(1, Double.NaN)
                                val h = v.optDouble(2, Double.NaN)
                                val lo = v.optDouble(3, Double.NaN)
                                val c = v.optDouble(4, Double.NaN)
                                val vol = if (v.length() > 5) v.optDouble(5, 0.0) else 0.0
                                if (!tsD.isFinite() || !c.isFinite() || c <= 0.0) continue
                                val opV = if (o.isFinite() && o > 0.0) o else c
                                val hiV = max(opV, max(c, if (h.isFinite() && h > 0.0) h else c))
                                val loV = min(opV, min(c, if (lo.isFinite() && lo > 0.0) lo else c))
                                val volV = if (keepVolume && vol.isFinite() && vol >= 0.0) vol else 0.0
                                rawByTs[tsD.roundToLong()] = doubleArrayOf(opV, hiV, loV, c, volV)
                            }
                        }
                    } else if (m == "symbol_error" || m == "series_error" || m == "critical_error" || m == "protocol_error") {
                        if (rawByTs.isEmpty()) throw IllegalStateException("TV $m")
                        done = true
                        break
                    } else if (m == "series_completed") {
                        val curCount = rawByTs.size
                        val added = curCount - prevCount
                        prevCount = curCount
                        if (roundsDone == 0 && curCount < firstBatch) {
                            exhausted = true
                            done = true
                            break
                        }
                        if (roundsDone > 0 && added <= 0) {
                            exhausted = true
                            done = true
                            break
                        }
                        if (roundsDone < extraRounds && curCount < wantBars) {
                            roundsDone++
                            val step = min(5000, wantBars - curCount + 200)
                            sendText(tvPacket("request_more_data", JSONArray().put(cs).put("sds_1").put(step)))
                        } else {
                            done = true
                            break
                        }
                    }
                }
                if (done) break
            }
        } finally {
            try {
                sock.close()
            } catch (_: Exception) {
            }
        }

        val rows = JSONArray()
        if (rawByTs.isEmpty()) return TvResult(rows, exhausted)

        if (gran == "daily") {
            val todayIso = DATE_FMT.format(Instant.now())
            val byDate = TreeMap<String, DoubleArray>()
            for ((ts, vals) in rawByTs) {
                val dIso = DATE_FMT.format(Instant.ofEpochSecond(ts))
                if (dIso <= todayIso) byDate[dIso] = vals
            }
            for ((dIso, vals) in byDate) {
                rows.put(
                    JSONArray()
                        .put(dIso)
                        .put(vals[0])
                        .put(vals[1])
                        .put(vals[2])
                        .put(vals[3])
                        .put(vals[4])
                )
            }
            return TvResult(rows, exhausted)
        }

        val nowHr = (System.currentTimeMillis() / 1000L / HOUR_SEC) * HOUR_SEC
        val byHr = TreeMap<Long, DoubleArray>()
        for ((ts, vals) in rawByTs) {
            val hrTs = (ts / HOUR_SEC) * HOUR_SEC
            if (hrTs > nowHr + HOUR_SEC) continue
            val prev = byHr[hrTs]
            if (prev != null) {
                prev[1] = max(prev[1], vals[1])
                prev[2] = min(prev[2], vals[2])
                prev[3] = vals[3]
                prev[4] = max(prev[4], vals[4])
            } else {
                byHr[hrTs] = vals.copyOf()
            }
        }
        for ((hrTs, vals) in byHr) {
            rows.put(
                JSONArray()
                    .put(hrTs)
                    .put(vals[0])
                    .put(vals[1])
                    .put(vals[2])
                    .put(vals[3])
                    .put(vals[4])
            )
        }
        return TvResult(rows, exhausted)
    }

    private fun httpGetText(urlStr: String, timeoutMs: Int = 15_000): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            setRequestProperty("User-Agent", USER_AGENT)
            setRequestProperty("Accept", "application/json")
        }
        return try {
            val code = conn.responseCode
            if (code !in 200..299) throw IllegalStateException("HTTP $code")
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun getDefiLlamaStablesCached(): TreeMap<String, Double> {
        val now = System.currentTimeMillis()
        synchronized(fbLock) {
            if (dlStablesMap.isNotEmpty() && now - dlStablesSavedMs < FALLBACK_DL_TTL_MS) {
                return dlStablesMap
            }
        }
        val arr = JSONArray(httpGetText(DEFILLAMA_STABLES_URL, 18_000))
        val out = TreeMap<String, Double>()
        for (i in 0 until arr.length()) {
            val row = arr.optJSONObject(i) ?: continue
            val ts = row.optString("date").toLongOrNull() ?: row.optLong("date", -1L)
            if (ts <= 0L) continue
            val pegs = row.optJSONObject("totalCirculatingUSD") ?: continue
            var sum = 0.0
            val keys = pegs.keys()
            while (keys.hasNext()) {
                val v = pegs.optDouble(keys.next(), 0.0)
                if (v.isFinite() && v > 0.0) sum += v
            }
            if (sum > 0.0) out[DATE_FMT.format(Instant.ofEpochSecond(ts))] = sum
        }
        if (out.isNotEmpty()) {
            synchronized(fbLock) {
                dlStablesMap = out
                dlStablesSavedMs = System.currentTimeMillis()
            }
        }
        return out
    }

    private fun getDefiLlamaCoinCached(coinId: Int): TreeMap<String, Double> {
        val now = System.currentTimeMillis()
        synchronized(fbLock) {
            dlCoinCache[coinId]?.let { (ts, m) ->
                if (m.isNotEmpty() && now - ts < FALLBACK_DL_TTL_MS) return m
            }
        }
        val obj = JSONObject(httpGetText("$DEFILLAMA_STABLE_COIN_URL/$coinId", 18_000))
        val tokens = obj.optJSONArray("tokens") ?: return TreeMap()
        val out = TreeMap<String, Double>()
        for (i in 0 until tokens.length()) {
            val row = tokens.optJSONObject(i) ?: continue
            val ts = row.optLong("date", -1L)
            val v = row.optJSONObject("circulating")?.optDouble("peggedUSD", 0.0) ?: 0.0
            if (ts > 0L && v.isFinite() && v > 0.0) {
                out[DATE_FMT.format(Instant.ofEpochSecond(ts))] = v
            }
        }
        if (out.isNotEmpty()) {
            synchronized(fbLock) {
                dlCoinCache[coinId] = System.currentTimeMillis() to out
            }
        }
        return out
    }

    private fun fetchCmcGlobalQuotes(interval: String, days: Int): List<CmcPt> {
        val ck = "$interval:$days"
        val now = System.currentTimeMillis()
        synchronized(fbLock) {
            cmcCache[ck]?.let { (ts, list) ->
                if (list.isNotEmpty() && now - ts < FALLBACK_CMC_TTL_MS) return list
            }
        }
        val endTs = System.currentTimeMillis() / 1000L
        val startTs = endTs - days.toLong() * DAY_SEC
        val url = "$CMC_GLOBAL_HIST_URL?format=chart_crypto_details" +
            "&interval=${URLEncoder.encode(interval, "UTF-8")}" +
            "&timeStart=$startTs&timeEnd=$endTs"
        val obj = JSONObject(httpGetText(url, 18_000))
        val quotes = obj.optJSONObject("data")?.optJSONArray("quotes") ?: return emptyList()
        val pts = ArrayList<CmcPt>(quotes.length())
        for (i in 0 until quotes.length()) {
            val item = quotes.optJSONObject(i) ?: continue
            val tsStr = item.optString("timestamp")
            val ts = try {
                Instant.parse(tsStr).epochSecond
            } catch (_: Exception) {
                continue
            }
            val qArr = item.optJSONArray("quote") ?: continue
            var usd: JSONObject? = null
            for (qi in 0 until qArr.length()) {
                val cand = qArr.optJSONObject(qi) ?: continue
                if (usd == null) usd = cand
                if (cand.optString("name") == "USD") {
                    usd = cand
                    break
                }
            }
            if (usd == null) continue
            val tot = usd.optDouble("totalMarketCap", 0.0)
            if (!tot.isFinite() || tot <= 0.0) continue
            val alt = usd.optDouble("altcoinMarketCap", 0.0).coerceIn(0.0, tot)
            val btcD = item.optDouble("btcDominance", 0.0).coerceIn(0.0, 100.0)
            val ethD = item.optDouble("ethDominance", 0.0).coerceIn(0.0, 100.0)
            val tvRaw = usd.optDouble("totalVolume24H", usd.optDouble("totalVolume24h", 0.0))
            val avRaw = usd.optDouble("altcoinVolume24H", usd.optDouble("altcoinVolume24h", 0.0))
            pts.add(
                CmcPt(
                    ts,
                    tot,
                    alt,
                    btcD,
                    ethD,
                    if (tvRaw.isFinite() && tvRaw >= 0.0) tvRaw else 0.0,
                    if (avRaw.isFinite() && avRaw >= 0.0) avRaw else 0.0
                )
            )
        }
        pts.sortBy { it.ts }
        if (pts.isNotEmpty()) {
            synchronized(fbLock) {
                cmcCache[ck] = System.currentTimeMillis() to pts
            }
        }
        return pts
    }

    private fun lookupStable(map: TreeMap<String, Double>, dIso: String): Double {
        if (map.isEmpty()) return 0.0
        return map.floorEntry(dIso)?.value ?: map.firstEntry()?.value ?: 0.0
    }

    private fun deriveSample(
        sid: String,
        pt: CmcPt,
        stable: Double,
        usdt: Double,
        usdc: Double
    ): Pair<Double, Double> {
        val t3 = max(0.0, pt.alt - pt.tot * (pt.ethD / 100.0))
        return when (sid) {
            "TOTAL" -> pt.tot to pt.tvol
            "TOTALES" -> max(0.0, pt.tot - stable) to pt.tvol
            "TOTAL2" -> pt.alt to pt.avol
            "TOTAL2ES" -> max(0.0, pt.alt - stable) to pt.avol
            "TOTAL3" -> t3 to pt.avol
            "TOTAL3ES" -> max(0.0, t3 - stable) to pt.avol
            "BTC.M" -> (pt.tot * (pt.btcD / 100.0)) to 0.0
            "ETH.M" -> (pt.tot * (pt.ethD / 100.0)) to 0.0
            "STABLES" -> stable to 0.0
            "USDT.M" -> usdt to 0.0
            "USDC.M" -> usdc to 0.0
            "BTC.D" -> pt.btcD to 0.0
            "ETH.D" -> pt.ethD to 0.0
            "STABLES.D" -> (if (pt.tot > 0 && stable > 0) stable / pt.tot * 100.0 else 0.0) to 0.0
            "TOTALES.D" -> (if (pt.tot > 0 && stable > 0) max(0.0, pt.tot - stable) / pt.tot * 100.0 else 0.0) to 0.0
            "USDT.D" -> (if (pt.tot > 0 && usdt > 0) usdt / pt.tot * 100.0 else 0.0) to 0.0
            "USDC.D" -> (if (pt.tot > 0 && usdc > 0) usdc / pt.tot * 100.0 else 0.0) to 0.0
            else -> 0.0 to 0.0
        }
    }

    private fun fetchCmcDefiLlamaCandles(sid: String, gran: String): JSONArray {
        val needSt = sid in setOf("TOTALES", "TOTAL2ES", "TOTAL3ES", "STABLES", "STABLES.D", "TOTALES.D")
        val needUsdt = sid == "USDT.M" || sid == "USDT.D"
        val needUsdc = sid == "USDC.M" || sid == "USDC.D"
        val stMap = if (needSt) getDefiLlamaStablesCached() else TreeMap()
        val usdtMap = if (needUsdt) getDefiLlamaCoinCached(1) else TreeMap()
        val usdcMap = if (needUsdc) getDefiLlamaCoinCached(2) else TreeMap()

        if (gran == "daily" && (sid == "STABLES" || sid == "USDT.M" || sid == "USDC.M")) {
            val src = when (sid) {
                "STABLES" -> stMap
                "USDT.M" -> usdtMap
                else -> usdcMap
            }
            val rows = JSONArray()
            var prevC: Double? = null
            for ((dIso, c) in src) {
                if (c <= 0.0) continue
                val o = prevC ?: c
                rows.put(JSONArray().put(dIso).put(o).put(max(o, c)).put(min(o, c)).put(c).put(0.0))
                prevC = c
            }
            return rows
        }

        val ptsByTs = TreeMap<Long, CmcPt>()
        for (pt in fetchCmcGlobalQuotes("1h", 85)) ptsByTs[pt.ts] = pt
        if (gran == "hourly") {
            try {
                for (pt in fetchCmcGlobalQuotes("15m", 14)) ptsByTs[pt.ts] = pt
            } catch (_: Exception) {
            }
        }
        if (ptsByTs.isEmpty()) return JSONArray()

        if (gran == "daily") {
            val buckets = TreeMap<String, MutableList<Pair<Double, Double>>>()
            for ((ts, pt) in ptsByTs) {
                val dIso = DATE_FMT.format(Instant.ofEpochSecond(ts))
                val (v, vol) = deriveSample(
                    sid,
                    pt,
                    if (needSt) lookupStable(stMap, dIso) else 0.0,
                    if (needUsdt) lookupStable(usdtMap, dIso) else 0.0,
                    if (needUsdc) lookupStable(usdcMap, dIso) else 0.0
                )
                if (v > 0.0) buckets.getOrPut(dIso) { ArrayList() }.add(v to vol)
            }
            val rows = JSONArray()
            for ((dIso, samps) in buckets) {
                val o = samps.first().first
                val c = samps.last().first
                var h = max(o, c)
                var lo = min(o, c)
                for ((sv, _) in samps) {
                    if (sv > h) h = sv
                    if (sv < lo) lo = sv
                }
                rows.put(JSONArray().put(dIso).put(o).put(h).put(lo).put(c).put(samps.last().second))
            }
            return rows
        }

        val buckets = TreeMap<Long, MutableList<Pair<Double, Double>>>()
        for ((ts, pt) in ptsByTs) {
            val hrTs = (ts / HOUR_SEC) * HOUR_SEC
            val dIso = DATE_FMT.format(Instant.ofEpochSecond(hrTs))
            val (v, vol) = deriveSample(
                sid,
                pt,
                if (needSt) lookupStable(stMap, dIso) else 0.0,
                if (needUsdt) lookupStable(usdtMap, dIso) else 0.0,
                if (needUsdc) lookupStable(usdcMap, dIso) else 0.0
            )
            if (v > 0.0) buckets.getOrPut(hrTs) { ArrayList() }.add(v to vol)
        }
        val rows = JSONArray()
        var prevC: Double? = null
        for ((hrTs, samps) in buckets) {
            val c = samps.last().first
            val o = if (samps.size >= 2) samps.first().first else (prevC ?: c)
            var h = max(o, c)
            var lo = min(o, c)
            for ((sv, _) in samps) {
                if (sv > h) h = sv
                if (sv < lo) lo = sv
            }
            rows.put(JSONArray().put(hrTs).put(o).put(h).put(lo).put(c).put(samps.last().second))
            prevC = c
        }
        return rows
    }

    private fun fetchCmcBenchmarkDaily(sid: String): JSONArray {
        val byDate = TreeMap<String, Double>()
        val nowTs = System.currentTimeMillis() / 1000L + DAY_SEC
        val allowZero = sid == "ALTSEASON"
        if (sid == "ALTSEASON") {
            val startTs = nowTs - 400L * DAY_SEC
            val obj = JSONObject(httpGetText("$CMC_ALTSEASON_URL?start=$startTs&end=$nowTs", 15_000))
            val pts = obj.optJSONObject("data")?.optJSONArray("points")
            if (pts != null) {
                for (i in 0 until pts.length()) {
                    val pt = pts.optJSONObject(i) ?: continue
                    val ts = pt.optString("timestamp").toLongOrNull() ?: pt.optLong("timestamp", 0L)
                    val v = pt.optString("altcoinIndex").toDoubleOrNull() ?: pt.optDouble("altcoinIndex", -1.0)
                    if (ts > 0L && v.isFinite() && v in 0.0..100.0) {
                        byDate[DATE_FMT.format(Instant.ofEpochSecond(ts))] = v
                    }
                }
            }
        } else if (sid == "CMC100" || sid == "CMC20") {
            val base = if (sid == "CMC100") CMC_TOP100_URL else CMC_TOP20_URL
            val obj = JSONObject(httpGetText("$base?range=1Y", 15_000))
            val vals = obj.optJSONObject("data")?.optJSONArray("values")
            if (vals != null) {
                for (i in 0 until vals.length()) {
                    val pt = vals.optJSONObject(i) ?: continue
                    val ts = pt.optString("timestamp").toLongOrNull() ?: pt.optLong("timestamp", 0L)
                    val v = pt.optString("value").toDoubleOrNull() ?: pt.optDouble("value", 0.0)
                    if (ts > 0L && v.isFinite() && v > 0.0) {
                        byDate[DATE_FMT.format(Instant.ofEpochSecond(ts))] = v
                    }
                }
            }
        }
        val rows = JSONArray()
        var prevC: Double? = null
        for ((dIso, c) in byDate) {
            if ((allowZero && c < 0.0) || (!allowZero && c <= 0.0)) continue
            val o = prevC ?: c
            rows.put(JSONArray().put(dIso).put(o).put(max(o, c)).put(min(o, c)).put(c).put(0.0))
            prevC = c
        }
        return rows
    }
}
