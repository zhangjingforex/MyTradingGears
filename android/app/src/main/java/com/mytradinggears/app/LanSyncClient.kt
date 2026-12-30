package com.mytradinggears.app

import android.content.Context
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.util.Locale

/**
 * Native Android LAN / Tailscale / Direct Desktop Sync client (Option B).
 *
 * Syncs ONLY user_state.json (`/sync/ping`, `/sync/state`) — never historical market data.
 * Uses HttpsURLConnection for `https://` endpoints and a strict private-network-only
 * HTTP/1.1 socket client for `http://` LAN/Tailscale/loopback IPs so Android's
 * `usesCleartextTraffic="false"` policy stays intact for all WebView & internet traffic.
 */
object LanSyncClient {
    private const val PREFS_NAME = "mtg_lan_sync"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_URL = "url"
    private const val KEY_TOKEN = "token"
    private const val KEY_LAST_SYNC_MS = "last_sync_ms"
    private const val KEY_LAST_REV = "last_rev"
    private const val MAX_RESP_BYTES = 16 * 1024 * 1024 // 16 MiB
    private const val CONNECT_TIMEOUT_MS = 5000
    private const val READ_TIMEOUT_MS = 12000

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun normalizeBaseUrl(raw: String): Pair<String?, String> {
        var s = raw.trim()
        if (s.isEmpty()) return Pair(null, "Please enter your Desktop Sync URL")
        if (!s.contains("://")) s = "http://$s"
        val parsed = try {
            URL(s)
        } catch (_: Exception) {
            return Pair(null, "Invalid URL format")
        }
        val proto = parsed.protocol.lowercase(Locale.US)
        if (proto != "http" && proto != "https") {
            return Pair(null, "URL must start with http:// or https://")
        }
        val host = parsed.host.orEmpty().trim()
        if (host.isEmpty()) return Pair(null, "Missing host in URL")
        val port = parsed.port
        val defaultPort = if (proto == "https") 443 else 80
        val portPart = if (port > 0 && port != defaultPort) ":$port" else ""
        val hostFmt = if (host.contains(":") && !host.startsWith("[")) "[$host]" else host
        return Pair("$proto://$hostFmt$portPart", "")
    }

    fun getConfig(context: Context): JSONObject {
        val p = prefs(context)
        val url = p.getString(KEY_URL, "").orEmpty().trim()
        val token = p.getString(KEY_TOKEN, "").orEmpty().trim()
        val enabled = p.getBoolean(KEY_ENABLED, false) && url.isNotEmpty() && token.isNotEmpty()
        return JSONObject()
            .put("enabled", enabled)
            .put("configured", url.isNotEmpty() && token.isNotEmpty())
            .put("url", url)
            .put("token", token)
            .put("lastSyncMs", p.getLong(KEY_LAST_SYNC_MS, 0L))
            .put("lastRev", p.getLong(KEY_LAST_REV, -1L))
    }

    fun saveConfig(context: Context, enabled: Boolean, rawUrl: String, rawToken: String): JSONObject {
        val token = rawToken.trim()
        if (enabled || rawUrl.trim().isNotEmpty()) {
            val (normUrl, err) = normalizeBaseUrl(rawUrl)
            if (normUrl == null) {
                return JSONObject().put("ok", false).put("error", err)
            }
            if (enabled && token.length < 8) {
                return JSONObject().put("ok", false).put("error", "Please enter the pairing token from Desktop")
            }
            val prevUrl = prefs(context).getString(KEY_URL, "").orEmpty()
            val ed = prefs(context).edit()
                .putBoolean(KEY_ENABLED, enabled)
                .putString(KEY_URL, normUrl)
                .putString(KEY_TOKEN, token)
            if (prevUrl != normUrl) {
                ed.putLong(KEY_LAST_REV, -1L)
            }
            ed.apply()
            return JSONObject().put("ok", true).put("enabled", enabled).put("url", normUrl)
        }
        prefs(context).edit().putBoolean(KEY_ENABLED, false).apply()
        return JSONObject().put("ok", true).put("enabled", false).put("url", "")
    }

    fun clearConfig(context: Context): JSONObject {
        prefs(context).edit().clear().apply()
        return JSONObject().put("ok", true)
    }

    private fun recordSyncSuccess(context: Context, rev: Long) {
        val ed = prefs(context).edit().putLong(KEY_LAST_SYNC_MS, System.currentTimeMillis())
        if (rev >= 0) ed.putLong(KEY_LAST_REV, rev)
        ed.apply()
    }

    private fun isPrivateOrTailscaleAddress(addr: InetAddress): Boolean {
        if (addr.isLoopbackAddress || addr.isSiteLocalAddress || addr.isLinkLocalAddress) return true
        if (addr is Inet4Address) {
            val b = addr.address
            val b0 = b[0].toInt() and 0xFF
            val b1 = b[1].toInt() and 0xFF
            // 100.64.0.0/10 (RFC 6598 / Tailscale CGNAT)
            if (b0 == 100 && (b1 and 0xC0) == 64) return true
        } else if (addr is Inet6Address) {
            val b0 = addr.address[0].toInt() and 0xFF
            // fc00::/7 Unique Local Address
            if ((b0 and 0xFE) == 0xFC) return true
        }
        return false
    }

    private data class HttpResp(val status: Int, val body: String, val error: String = "")

    private fun readLineCrlf(input: InputStream): String? {
        val buf = ByteArrayOutputStream()
        var prevCr = false
        while (true) {
            val b = input.read()
            if (b == -1) {
                return if (buf.size() == 0) null else buf.toString("ISO-8859-1")
            }
            if (b == '\n'.code) {
                val arr = buf.toByteArray()
                val len = if (prevCr && arr.isNotEmpty()) arr.size - 1 else arr.size
                return String(arr, 0, len, Charsets.ISO_8859_1)
            }
            prevCr = (b == '\r'.code)
            buf.write(b)
            if (buf.size() > 65536) throw IllegalStateException("HTTP header line too long")
        }
    }

    private fun readExactBytes(input: InputStream, count: Int): ByteArray {
        if (count > MAX_RESP_BYTES) throw IllegalStateException("Response too large")
        val out = ByteArray(count)
        var off = 0
        while (off < count) {
            val n = input.read(out, off, count - off)
            if (n <= 0) break
            off += n
        }
        return if (off == count) out else out.copyOf(off)
    }

    private fun readChunkedBody(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        while (true) {
            val sizeLine = readLineCrlf(input)?.trim() ?: break
            val semi = sizeLine.indexOf(';')
            val hex = if (semi >= 0) sizeLine.substring(0, semi).trim() else sizeLine
            if (hex.isEmpty()) continue
            val chunkLen = hex.toInt(16)
            if (chunkLen <= 0) {
                // Consume trailing headers until blank line
                while (true) {
                    val tr = readLineCrlf(input)
                    if (tr == null || tr.isEmpty()) break
                }
                break
            }
            if (out.size() + chunkLen > MAX_RESP_BYTES) throw IllegalStateException("Response too large")
            out.write(readExactBytes(input, chunkLen))
            readLineCrlf(input) // trailing CRLF after chunk
        }
        return out.toByteArray()
    }

    private fun readAllCapped(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16384)
        while (true) {
            val n = input.read(buf)
            if (n <= 0) break
            if (out.size() + n > MAX_RESP_BYTES) throw IllegalStateException("Response too large")
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    private fun doPrivateHttpSocket(
        baseUrl: URL,
        method: String,
        pathWithQuery: String,
        token: String,
        bodyBytes: ByteArray?
    ): HttpResp {
        val host = baseUrl.host
        val port = if (baseUrl.port > 0) baseUrl.port else 80
        val resolved = try {
            InetAddress.getByName(host)
        } catch (_: Exception) {
            return HttpResp(0, "", "Could not resolve host $host")
        }
        if (!isPrivateOrTailscaleAddress(resolved)) {
            return HttpResp(
                0,
                "",
                "Cleartext http:// is only allowed on local LAN / Tailscale IPs (use https:// for remote hosts)"
            )
        }
        Socket().use { sock ->
            sock.connect(InetSocketAddress(resolved, port), CONNECT_TIMEOUT_MS)
            sock.soTimeout = READ_TIMEOUT_MS
            val out = sock.getOutputStream()
            val hostHdr = if (host.contains(":") && !host.startsWith("[")) "[$host]:$port" else "$host:$port"
            val sb = StringBuilder()
            sb.append(method).append(' ').append(pathWithQuery).append(" HTTP/1.1\r\n")
            sb.append("Host: ").append(hostHdr).append("\r\n")
            sb.append("Authorization: Bearer ").append(token).append("\r\n")
            sb.append("Accept: application/json\r\n")
            sb.append("Connection: close\r\n")
            if (bodyBytes != null) {
                sb.append("Content-Type: application/json; charset=utf-8\r\n")
                sb.append("Content-Length: ").append(bodyBytes.size).append("\r\n")
            }
            sb.append("\r\n")
            out.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
            if (bodyBytes != null) out.write(bodyBytes)
            out.flush()

            val inp = BufferedInputStream(sock.getInputStream(), 16384)
            val statusLine = readLineCrlf(inp) ?: return HttpResp(0, "", "Empty response from Desktop")
            val parts = statusLine.split(' ')
            val code = parts.getOrNull(1)?.toIntOrNull() ?: return HttpResp(0, "", "Malformed HTTP response")
            var contentLen = -1
            var isChunked = false
            while (true) {
                val line = readLineCrlf(inp) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) {
                    val k = line.substring(0, colon).trim().lowercase(Locale.US)
                    val v = line.substring(colon + 1).trim()
                    if (k == "content-length") contentLen = v.toIntOrNull() ?: -1
                    else if (k == "transfer-encoding" && v.lowercase(Locale.US).contains("chunked")) isChunked = true
                }
            }
            if (code == 204 || code == 304) {
                return HttpResp(code, "")
            }
            val respBytes = when {
                isChunked -> readChunkedBody(inp)
                contentLen >= 0 -> readExactBytes(inp, contentLen)
                else -> readAllCapped(inp)
            }
            return HttpResp(code, respBytes.toString(Charsets.UTF_8))
        }
    }

    private fun doHttpsRequest(
        fullUrl: String,
        method: String,
        token: String,
        bodyBytes: ByteArray?
    ): HttpResp {
        val conn = (URL(fullUrl).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            useCaches = false
            instanceFollowRedirects = false
            setRequestProperty("Authorization", "Bearer $token")
            setRequestProperty("Accept", "application/json")
            if (bodyBytes != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setFixedLengthStreamingMode(bodyBytes.size)
            }
        }
        return try {
            if (bodyBytes != null) {
                conn.outputStream.use { os ->
                    os.write(bodyBytes)
                    os.flush()
                }
            }
            val code = conn.responseCode
            if (code == 204 || code == 304) {
                HttpResp(code, "")
            } else {
                val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
                val body = stream?.use { readAllCapped(it).toString(Charsets.UTF_8) }.orEmpty()
                HttpResp(code, body)
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun performRequest(
        rawBaseUrl: String,
        token: String,
        method: String,
        pathWithQuery: String,
        bodyJson: String? = null
    ): HttpResp {
        val (normUrl, err) = normalizeBaseUrl(rawBaseUrl)
        if (normUrl == null) return HttpResp(0, "", err)
        if (token.isBlank()) return HttpResp(0, "", "Missing pairing token")
        val bodyBytes = bodyJson?.toByteArray(Charsets.UTF_8)
        return try {
            val base = URL(normUrl)
            if (base.protocol.equals("https", ignoreCase = true)) {
                doHttpsRequest("$normUrl$pathWithQuery", method, token, bodyBytes)
            } else {
                doPrivateHttpSocket(base, method, pathWithQuery, token, bodyBytes)
            }
        } catch (e: Exception) {
            HttpResp(0, "", e.message ?: "Connection failed")
        }
    }

    private fun errorResult(resp: HttpResp, fallback: String): JSONObject {
        val obj = JSONObject().put("ok", false).put("status", resp.status)
        val msg = when {
            resp.status == 401 -> "Invalid pairing token (check Desktop LAN Sync token)"
            resp.status == 429 -> "Too many auth failures — wait 60s and retry"
            resp.error.isNotEmpty() -> resp.error
            else -> fallback
        }
        return obj.put("error", msg)
    }

    fun ping(context: Context, rawUrl: String, rawToken: String): JSONObject {
        val resp = performRequest(rawUrl, rawToken.trim(), "GET", "/sync/ping")
        if (resp.status != 200) return errorResult(resp, "Desktop unreachable")
        return try {
            val j = JSONObject(resp.body)
            j.put("ok", j.optBoolean("ok", true))
            j.put("status", 200)
            j
        } catch (_: Exception) {
            JSONObject().put("ok", false).put("status", resp.status).put("error", "Invalid server response")
        }
    }

    fun pull(context: Context, sinceRev: Long): JSONObject {
        val cfg = getConfig(context)
        if (!cfg.optBoolean("enabled", false)) {
            return JSONObject().put("ok", false).put("error", "not_enabled")
        }
        val url = cfg.optString("url", "")
        val token = cfg.optString("token", "")
        val path = if (sinceRev >= 0) "/sync/state?since=$sinceRev" else "/sync/state"
        val resp = performRequest(url, token, "GET", path)
        if (resp.status == 304) {
            recordSyncSuccess(context, sinceRev)
            return JSONObject().put("ok", true).put("status", 304).put("notModified", true).put("rev", sinceRev)
        }
        if (resp.status != 200) return errorResult(resp, "Could not pull from Desktop")
        return try {
            val j = JSONObject(resp.body)
            val rev = j.optLong("rev", -1L)
            recordSyncSuccess(context, rev)
            j.put("ok", true)
            j.put("status", 200)
            j.put("notModified", false)
            j
        } catch (_: Exception) {
            JSONObject().put("ok", false).put("status", resp.status).put("error", "Invalid JSON from Desktop")
        }
    }

    fun push(context: Context, bodyJson: String): JSONObject {
        val cfg = getConfig(context)
        if (!cfg.optBoolean("enabled", false)) {
            return JSONObject().put("ok", false).put("error", "not_enabled")
        }
        val url = cfg.optString("url", "")
        val token = cfg.optString("token", "")
        val resp = performRequest(url, token, "POST", "/sync/state", bodyJson)
        if (resp.status != 200) return errorResult(resp, "Could not push to Desktop")
        return try {
            val j = JSONObject(resp.body)
            val rev = j.optLong("rev", -1L)
            recordSyncSuccess(context, rev)
            j.put("ok", true)
            j.put("status", 200)
            j
        } catch (_: Exception) {
            JSONObject().put("ok", false).put("status", resp.status).put("error", "Invalid response from Desktop")
        }
    }
}
