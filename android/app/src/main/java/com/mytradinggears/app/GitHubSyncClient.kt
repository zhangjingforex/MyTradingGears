package com.mytradinggears.app

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.ProtocolException
import java.net.URL
import java.net.URLEncoder
import java.util.Locale
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * Native Android private GitHub Gist bidirectional sync client (Option A).
 *
 * Syncs ONLY user_state.json (`mytradinggears_user_state.json`) inside a secret
 * (`public: false`) GitHub Gist over HTTPS. Historical market candle data is
 * never uploaded or synced. Uses ETag / If-None-Match conditional polling so
 * idle polls returning 304 Not Modified cost zero GitHub API rate limit.
 */
object GitHubSyncClient {
    private const val PREFS_NAME = "mtg_github_sync"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_TOKEN = "token"
    private const val KEY_GIST_ID = "gist_id"
    private const val KEY_FILENAME = "filename"
    private const val KEY_LOGIN = "login"
    private const val KEY_ETAG = "etag"
    private const val KEY_LAST_SYNC_MS = "last_sync_ms"

    private const val API_BASE = "https://api.github.com"
    private const val GIST_FILENAME = "mytradinggears_user_state.json"
    private const val GIST_DESCRIPTION = "MyTradingGears Sync State (auto-managed)"
    private const val MAX_RESP_BYTES = 16 * 1024 * 1024 // 16 MiB
    private const val CONNECT_TIMEOUT_MS = 8000
    private const val READ_TIMEOUT_MS = 18000
    private val GIST_ID_RE = Regex("^[A-Fa-f0-9]{16,64}$")
    private val GIST_URL_ID_RE = Regex("([A-Fa-f0-9]{20,64})(?:[/?#]|$)")

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun maskToken(token: String): String {
        val t = token.trim()
        if (t.isEmpty()) return ""
        if (t.length <= 10) return "••••••"
        return "${t.take(4)}••••${t.takeLast(4)}"
    }

    private fun isAllowedGitHubHost(host: String): Boolean {
        val h = host.lowercase(Locale.US)
        return h == "api.github.com" ||
            h == "github.com" ||
            h.endsWith(".github.com") ||
            h == "githubusercontent.com" ||
            h.endsWith(".githubusercontent.com")
    }

    fun getConfig(context: Context): JSONObject {
        val p = prefs(context)
        val token = p.getString(KEY_TOKEN, "").orEmpty().trim()
        val gistId = p.getString(KEY_GIST_ID, "").orEmpty().trim()
        val filename = p.getString(KEY_FILENAME, GIST_FILENAME).orEmpty().ifBlank { GIST_FILENAME }
        val login = p.getString(KEY_LOGIN, "").orEmpty().trim()
        val etag = p.getString(KEY_ETAG, "").orEmpty().trim()
        val enabled = p.getBoolean(KEY_ENABLED, false) && token.isNotEmpty() && gistId.isNotEmpty()
        return JSONObject()
            .put("enabled", enabled)
            .put("configured", token.isNotEmpty() && gistId.isNotEmpty())
            .put("gistId", gistId)
            .put("gistUrl", if (gistId.isNotEmpty()) "https://gist.github.com/$gistId" else "")
            .put("filename", filename)
            .put("login", login)
            .put("tokenMask", maskToken(token))
            .put("etag", etag)
            .put("lastSyncMs", p.getLong(KEY_LAST_SYNC_MS, 0L))
    }

    fun getPairCode(context: Context): JSONObject {
        val p = prefs(context)
        val token = p.getString(KEY_TOKEN, "").orEmpty().trim()
        val gistId = p.getString(KEY_GIST_ID, "").orEmpty().trim()
        val enabled = p.getBoolean(KEY_ENABLED, false) && token.isNotEmpty() && gistId.isNotEmpty()
        if (!enabled) {
            return JSONObject().put("ok", false).put("error", "GitHub Sync is not connected")
        }
        val encTok = URLEncoder.encode(token, "UTF-8")
        val encGist = URLEncoder.encode(gistId, "UTF-8")
        return JSONObject()
            .put("ok", true)
            .put("pairCode", "mtg-gh://pair?token=$encTok&gist=$encGist")
            .put("gistId", gistId)
    }

    fun clearConfig(context: Context): JSONObject {
        prefs(context).edit().clear().apply()
        return JSONObject().put("ok", true)
    }

    private data class GhResp(
        val status: Int,
        val body: String,
        val etag: String = "",
        val error: String = ""
    )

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
                while (true) {
                    val tr = readLineCrlf(input)
                    if (tr == null || tr.isEmpty()) break
                }
                break
            }
            if (out.size() + chunkLen > MAX_RESP_BYTES) throw IllegalStateException("Response too large")
            out.write(readExactBytes(input, chunkLen))
            readLineCrlf(input)
        }
        return out.toByteArray()
    }

    /** Verified-TLS fallback for PATCH in case a vendor HttpURLConnection rejects non-standard verbs. */
    private fun doTlsPatchFallback(fullUrl: String, token: String, bodyBytes: ByteArray): GhResp {
        val parsed = URL(fullUrl)
        val host = parsed.host
        val port = if (parsed.port > 0) parsed.port else 443
        if (!parsed.protocol.equals("https", ignoreCase = true) || !isAllowedGitHubHost(host)) {
            return GhResp(0, "", "", "Disallowed GitHub URL")
        }
        val pathWithQuery = buildString {
            append(parsed.path.ifEmpty { "/" })
            if (!parsed.query.isNullOrEmpty()) append('?').append(parsed.query)
        }
        val factory = SSLSocketFactory.getDefault() as SSLSocketFactory
        val sock = factory.createSocket(host, port) as SSLSocket
        sock.use { s ->
            s.soTimeout = READ_TIMEOUT_MS
            s.startHandshake()
            if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, s.session)) {
                return GhResp(0, "", "", "TLS hostname verification failed")
            }
            val out = s.outputStream
            val sb = StringBuilder()
            sb.append("PATCH ").append(pathWithQuery).append(" HTTP/1.1\r\n")
            sb.append("Host: ").append(host).append("\r\n")
            sb.append("Authorization: Bearer ").append(token).append("\r\n")
            sb.append("Accept: application/vnd.github+json\r\n")
            sb.append("X-GitHub-Api-Version: 2022-11-28\r\n")
            sb.append("User-Agent: MyTradingGears-Sync\r\n")
            sb.append("Content-Type: application/json; charset=utf-8\r\n")
            sb.append("Content-Length: ").append(bodyBytes.size).append("\r\n")
            sb.append("Connection: close\r\n\r\n")
            out.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
            out.write(bodyBytes)
            out.flush()

            val inp = BufferedInputStream(s.inputStream, 16384)
            val statusLine = readLineCrlf(inp) ?: return GhResp(0, "", "", "Empty response from GitHub")
            val code = statusLine.split(' ').getOrNull(1)?.toIntOrNull()
                ?: return GhResp(0, "", "", "Malformed HTTP response")
            var contentLen = -1
            var isChunked = false
            var respEtag = ""
            while (true) {
                val line = readLineCrlf(inp) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) {
                    val k = line.substring(0, colon).trim().lowercase(Locale.US)
                    val v = line.substring(colon + 1).trim()
                    when (k) {
                        "content-length" -> contentLen = v.toIntOrNull() ?: -1
                        "transfer-encoding" -> if (v.lowercase(Locale.US).contains("chunked")) isChunked = true
                        "etag" -> respEtag = v
                    }
                }
            }
            if (code == 204 || code == 304) return GhResp(code, "", respEtag)
            val bytes = when {
                isChunked -> readChunkedBody(inp)
                contentLen >= 0 -> readExactBytes(inp, contentLen)
                else -> readAllCapped(inp)
            }
            return GhResp(code, bytes.toString(Charsets.UTF_8), respEtag)
        }
    }

    private fun performRequest(
        method: String,
        pathOrUrl: String,
        token: String,
        bodyJson: String? = null,
        etag: String = ""
    ): GhResp {
        var targetUrl = if (pathOrUrl.startsWith("https://")) pathOrUrl else "$API_BASE$pathOrUrl"
        val bodyBytes = bodyJson?.toByteArray(Charsets.UTF_8)
        for (attempt in 0 until 3) {
            val parsed = try {
                URL(targetUrl)
            } catch (_: Exception) {
                return GhResp(0, "", "", "Invalid GitHub URL")
            }
            if (!parsed.protocol.equals("https", ignoreCase = true) || !isAllowedGitHubHost(parsed.host)) {
                return GhResp(0, "", "", "Disallowed GitHub host")
            }
            val conn = (parsed.openConnection() as HttpURLConnection)
            try {
                try {
                    conn.requestMethod = method
                } catch (_: ProtocolException) {
                    conn.disconnect()
                    return if (method == "PATCH" && bodyBytes != null) {
                        doTlsPatchFallback(targetUrl, token, bodyBytes)
                    } else {
                        GhResp(0, "", "", "Unsupported HTTP method $method")
                    }
                }
                conn.connectTimeout = CONNECT_TIMEOUT_MS
                conn.readTimeout = READ_TIMEOUT_MS
                conn.useCaches = false
                conn.instanceFollowRedirects = false
                conn.setRequestProperty("Authorization", "Bearer $token")
                conn.setRequestProperty("Accept", "application/vnd.github+json")
                conn.setRequestProperty("X-GitHub-Api-Version", "2022-11-28")
                conn.setRequestProperty("User-Agent", "MyTradingGears-Sync")
                if (etag.isNotEmpty()) {
                    conn.setRequestProperty("If-None-Match", etag)
                }
                if (bodyBytes != null) {
                    conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    conn.setFixedLengthStreamingMode(bodyBytes.size)
                    conn.outputStream.use { os ->
                        os.write(bodyBytes)
                        os.flush()
                    }
                }
                val code = conn.responseCode
                if ((code == 301 || code == 302 || code == 303 || code == 307 || code == 308) && method == "GET") {
                    val loc = conn.getHeaderField("Location").orEmpty().trim()
                    if (loc.startsWith("https://")) {
                        val locUrl = URL(loc)
                        if (isAllowedGitHubHost(locUrl.host)) {
                            targetUrl = loc
                            continue
                        }
                    }
                }
                val respEtag = conn.getHeaderField("ETag").orEmpty().trim()
                if (code == 204 || code == 304) {
                    return GhResp(code, "", respEtag)
                }
                val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
                val body = stream?.use { readAllCapped(it).toString(Charsets.UTF_8) }.orEmpty()
                return GhResp(code, body, respEtag)
            } catch (e: Exception) {
                return GhResp(0, "", "", e.message ?: "Could not reach GitHub")
            } finally {
                conn.disconnect()
            }
        }
        return GhResp(0, "", "", "Too many redirects from GitHub")
    }

    private fun extractGistFileContent(
        gistObj: JSONObject,
        token: String,
        preferredName: String
    ): Pair<String, String> {
        val files = gistObj.optJSONObject("files") ?: return Pair(preferredName, "")
        var fname = preferredName
        var fObj = files.optJSONObject(preferredName)
        if (fObj == null) {
            for (cand in listOf(GIST_FILENAME, "user_state.json")) {
                val c = files.optJSONObject(cand)
                if (c != null) {
                    fObj = c
                    fname = cand
                    break
                }
            }
        }
        if (fObj == null) {
            val keys = files.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                if (k.lowercase(Locale.US).endsWith(".json")) {
                    val c = files.optJSONObject(k)
                    if (c != null) {
                        fObj = c
                        fname = k
                        break
                    }
                }
            }
        }
        if (fObj == null) return Pair(preferredName, "")
        val truncated = fObj.optBoolean("truncated", false)
        val rawUrl = fObj.optString("raw_url", "").trim()
        if (truncated && rawUrl.startsWith("https://")) {
            val rawResp = performRequest("GET", rawUrl, token)
            if (rawResp.status == 200) {
                return Pair(fname, rawResp.body)
            }
        }
        return Pair(fname, fObj.optString("content", ""))
    }

    private fun discoverExistingGist(token: String): Pair<String, String> {
        val resp = performRequest("GET", "/gists?per_page=100", token)
        if (resp.status != 200) return Pair("", GIST_FILENAME)
        return try {
            val arr = JSONArray(resp.body)
            for (i in 0 until arr.length()) {
                val g = arr.optJSONObject(i) ?: continue
                val files = g.optJSONObject("files") ?: continue
                if (files.has(GIST_FILENAME)) {
                    return Pair(g.optString("id", "").trim(), GIST_FILENAME)
                }
                val desc = g.optString("description", "")
                if (files.has("user_state.json") && desc.contains("MyTradingGears")) {
                    return Pair(g.optString("id", "").trim(), "user_state.json")
                }
            }
            Pair("", GIST_FILENAME)
        } catch (_: Exception) {
            Pair("", GIST_FILENAME)
        }
    }

    private fun parseTokenAndGist(rawToken: String, rawGistId: String): Pair<String, String> {
        var token = rawToken.trim()
        var gistId = rawGistId.trim()
        if (token.lowercase(Locale.US).startsWith("mtg-gh://")) {
            try {
                val uri = Uri.parse(token)
                val pTok = uri.getQueryParameter("token").orEmpty().trim()
                val pGist = (uri.getQueryParameter("gist") ?: uri.getQueryParameter("gistId")).orEmpty().trim()
                if (pTok.isNotEmpty()) token = pTok
                if (pGist.isNotEmpty() && gistId.isEmpty()) gistId = pGist
            } catch (_: Exception) {
            }
        }
        if (gistId.isNotEmpty() && !GIST_ID_RE.matches(gistId)) {
            val m = GIST_URL_ID_RE.find(gistId)
            if (m != null) gistId = m.groupValues[1]
        }
        return Pair(token, gistId)
    }

    fun connect(
        context: Context,
        rawToken: String,
        rawGistId: String,
        initialContent: String
    ): JSONObject {
        val (token, initialGistId) = parseTokenAndGist(rawToken, rawGistId)
        if (token.length < 10) {
            return JSONObject().put("ok", false).put("error", "Please enter a valid GitHub Personal Access Token")
        }
        if (initialGistId.isNotEmpty() && !GIST_ID_RE.matches(initialGistId)) {
            return JSONObject().put("ok", false).put("error", "Invalid Gist ID (leave blank to auto-find or create one)")
        }

        // Best-effort /user lookup (fine-grained PATs with Gists-only scope may return 403 here)
        var login = ""
        val userResp = performRequest("GET", "/user", token)
        if (userResp.status == 0) {
            return JSONObject().put("ok", false).put("error", userResp.error.ifEmpty { "Could not reach GitHub" })
        }
        if (userResp.status == 401) {
            return JSONObject().put("ok", false).put("error", "Invalid GitHub token")
        }
        if (userResp.status == 200) {
            try {
                login = JSONObject(userResp.body).optString("login", "").trim()
            } catch (_: Exception) {
            }
        }

        var gistId = initialGistId
        var filename = GIST_FILENAME
        var etag = ""
        var content = ""
        var created = false

        if (gistId.isEmpty()) {
            val (foundId, foundName) = discoverExistingGist(token)
            if (foundId.isNotEmpty()) {
                gistId = foundId
                filename = foundName
            }
        }

        if (gistId.isNotEmpty()) {
            val gResp = performRequest("GET", "/gists/${URLEncoder.encode(gistId, "UTF-8")}", token)
            if (gResp.status == 401) {
                return JSONObject().put("ok", false).put("error", "Invalid GitHub token")
            }
            if (gResp.status != 200) {
                val msg = if (gResp.status == 0) gResp.error.ifEmpty { "Could not reach GitHub" }
                else "Could not access Gist $gistId (HTTP ${gResp.status})"
                return JSONObject().put("ok", false).put("status", gResp.status).put("error", msg)
            }
            etag = gResp.etag
            try {
                val gObj = JSONObject(gResp.body)
                val (fn, txt) = extractGistFileContent(gObj, token, filename)
                filename = fn
                content = txt
            } catch (_: Exception) {
                return JSONObject().put("ok", false).put("error", "Invalid response from GitHub Gist")
            }
        } else {
            val seedText = initialContent.ifBlank { "{\"version\":1,\"state\":{}}\n" }
            val filesObj = JSONObject().put(GIST_FILENAME, JSONObject().put("content", seedText))
            val reqBody = JSONObject()
                .put("description", GIST_DESCRIPTION)
                .put("public", false)
                .put("files", filesObj)
                .toString()
            val cResp = performRequest("POST", "/gists", token, reqBody)
            if (cResp.status !in 200..201) {
                val msg = when (cResp.status) {
                    0 -> cResp.error.ifEmpty { "Could not reach GitHub" }
                    401 -> "Invalid GitHub token"
                    403, 404, 422 -> "GitHub token needs Gists (Read and write) permission"
                    else -> "GitHub API error (HTTP ${cResp.status})"
                }
                return JSONObject().put("ok", false).put("status", cResp.status).put("error", msg)
            }
            etag = cResp.etag
            try {
                val createdObj = JSONObject(cResp.body)
                gistId = createdObj.optString("id", "").trim()
            } catch (_: Exception) {
            }
            if (gistId.isEmpty()) {
                return JSONObject().put("ok", false).put("error", "Unexpected response when creating Gist")
            }
            filename = GIST_FILENAME
            content = seedText
            created = true
        }

        val nowMs = System.currentTimeMillis()
        prefs(context).edit()
            .putBoolean(KEY_ENABLED, true)
            .putString(KEY_TOKEN, token)
            .putString(KEY_GIST_ID, gistId)
            .putString(KEY_FILENAME, filename)
            .putString(KEY_LOGIN, login)
            .putString(KEY_ETAG, etag)
            .putLong(KEY_LAST_SYNC_MS, nowMs)
            .apply()

        return JSONObject()
            .put("ok", true)
            .put("created", created)
            .put("gistId", gistId)
            .put("gistUrl", "https://gist.github.com/$gistId")
            .put("filename", filename)
            .put("login", login)
            .put("tokenMask", maskToken(token))
            .put("etag", etag)
            .put("content", content)
            .put("lastSyncMs", nowMs)
    }

    fun pull(context: Context, useEtag: Boolean): JSONObject {
        val p = prefs(context)
        val token = p.getString(KEY_TOKEN, "").orEmpty().trim()
        val gistId = p.getString(KEY_GIST_ID, "").orEmpty().trim()
        val filename = p.getString(KEY_FILENAME, GIST_FILENAME).orEmpty().ifBlank { GIST_FILENAME }
        val curEtag = p.getString(KEY_ETAG, "").orEmpty().trim()
        val enabled = p.getBoolean(KEY_ENABLED, false) && token.isNotEmpty() && gistId.isNotEmpty()
        if (!enabled) {
            return JSONObject().put("ok", false).put("error", "not_enabled")
        }
        val resp = performRequest(
            "GET",
            "/gists/${URLEncoder.encode(gistId, "UTF-8")}",
            token,
            etag = if (useEtag && curEtag.isNotEmpty()) curEtag else ""
        )
        if (resp.status == 304) {
            val nowMs = System.currentTimeMillis()
            p.edit().putLong(KEY_LAST_SYNC_MS, nowMs).apply()
            return JSONObject()
                .put("ok", true)
                .put("status", 304)
                .put("notModified", true)
                .put("gistId", gistId)
                .put("etag", curEtag)
                .put("lastSyncMs", nowMs)
        }
        if (resp.status != 200) {
            val msg = when (resp.status) {
                0 -> resp.error.ifEmpty { "GitHub unreachable" }
                401 -> "Invalid GitHub token"
                403 -> "GitHub token lacks Gists permission"
                404 -> "Synced Gist not found"
                else -> "GitHub sync error (HTTP ${resp.status})"
            }
            return JSONObject().put("ok", false).put("status", resp.status).put("error", msg)
        }
        return try {
            val gObj = JSONObject(resp.body)
            val (actualName, content) = extractGistFileContent(gObj, token, filename)
            val newEtag = resp.etag.ifEmpty { curEtag }
            val nowMs = System.currentTimeMillis()
            p.edit()
                .putString(KEY_FILENAME, actualName)
                .putString(KEY_ETAG, newEtag)
                .putLong(KEY_LAST_SYNC_MS, nowMs)
                .apply()
            JSONObject()
                .put("ok", true)
                .put("status", 200)
                .put("notModified", false)
                .put("gistId", gistId)
                .put("filename", actualName)
                .put("content", content)
                .put("etag", newEtag)
                .put("lastSyncMs", nowMs)
        } catch (_: Exception) {
            JSONObject().put("ok", false).put("status", resp.status).put("error", "Invalid Gist JSON")
        }
    }

    fun push(context: Context, content: String): JSONObject {
        val p = prefs(context)
        val token = p.getString(KEY_TOKEN, "").orEmpty().trim()
        val gistId = p.getString(KEY_GIST_ID, "").orEmpty().trim()
        val filename = p.getString(KEY_FILENAME, GIST_FILENAME).orEmpty().ifBlank { GIST_FILENAME }
        val curEtag = p.getString(KEY_ETAG, "").orEmpty().trim()
        val enabled = p.getBoolean(KEY_ENABLED, false) && token.isNotEmpty() && gistId.isNotEmpty()
        if (!enabled) {
            return JSONObject().put("ok", false).put("error", "not_enabled")
        }
        val reqBody = JSONObject()
            .put("files", JSONObject().put(filename, JSONObject().put("content", content)))
            .toString()
        val resp = performRequest(
            "PATCH",
            "/gists/${URLEncoder.encode(gistId, "UTF-8")}",
            token,
            bodyJson = reqBody
        )
        if (resp.status != 200) {
            val msg = when (resp.status) {
                0 -> resp.error.ifEmpty { "GitHub unreachable" }
                401 -> "Invalid GitHub token"
                403 -> "GitHub token needs Gists write permission"
                404 -> "Synced Gist not found or token lacks Gists write permission"
                else -> "GitHub update failed (HTTP ${resp.status})"
            }
            return JSONObject().put("ok", false).put("status", resp.status).put("error", msg)
        }
        val newEtag = resp.etag.ifEmpty { curEtag }
        val nowMs = System.currentTimeMillis()
        p.edit()
            .putString(KEY_ETAG, newEtag)
            .putLong(KEY_LAST_SYNC_MS, nowMs)
            .apply()
        return JSONObject()
            .put("ok", true)
            .put("status", 200)
            .put("gistId", gistId)
            .put("filename", filename)
            .put("etag", newEtag)
            .put("lastSyncMs", nowMs)
    }
}
