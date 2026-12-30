package com.mytradinggears.app

import android.content.Context
import android.net.Uri
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.Locale

/**
 * Native Android GitHub Repository bidirectional sync client.
 *
 * Syncs ONLY `user_state.json` to a user-specified GitHub repository over HTTPS
 * using the GitHub Contents API (`GET`/`PUT /repos/{owner}/{repo}/contents/{path}`)
 * and a Personal Access Token (PAT). Historical market candle data is never
 * uploaded or synced. Uses `ETag` / `If-None-Match` conditional polling so idle
 * polls returning `304 Not Modified` cost zero GitHub API rate limit.
 */
object GitHubSyncClient {
    private const val PREFS_NAME = "mtg_github_sync"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_TOKEN = "token"
    private const val KEY_REPO = "repo"
    private const val KEY_PATH = "path"
    private const val KEY_LOGIN = "login"
    private const val KEY_SHA = "sha"
    private const val KEY_ETAG = "etag"
    private const val KEY_LAST_SYNC_MS = "last_sync_ms"

    private const val API_BASE = "https://api.github.com"
    private const val DEFAULT_PATH = "user_state.json"
    private const val MAX_RESP_BYTES = 16 * 1024 * 1024 // 16 MiB
    private const val CONNECT_TIMEOUT_MS = 8000
    private const val READ_TIMEOUT_MS = 18000

    private val OWNER_RE = Regex("^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")
    private val REPO_RE = Regex("^[A-Za-z0-9._-]{1,100}$")
    private val REPO_URL_RE = Regex(
        "^(?:https?://(?:www\\.)?github\\.com/|git@github\\.com:)([^/?#\\s]+)/([^/?#\\s]+)",
        RegexOption.IGNORE_CASE
    )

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

    private fun encSeg(seg: String): String = URLEncoder.encode(seg, "UTF-8").replace("+", "%20")

    private fun contentsApiPath(repoFull: String, filePath: String): String {
        val parts = repoFull.split("/", limit = 2)
        val owner = encSeg(parts[0])
        val repo = encSeg(parts[1])
        val encPath = filePath.trim('/').split('/').filter { it.isNotEmpty() }.joinToString("/") { encSeg(it) }
        return "/repos/$owner/$repo/contents/$encPath"
    }

    private fun decodeBase64Utf8(rawB64: String): String {
        val cleaned = rawB64.replace(Regex("\\s+"), "")
        if (cleaned.isEmpty()) return ""
        return String(Base64.decode(cleaned, Base64.DEFAULT), Charsets.UTF_8)
    }

    private data class ParsedRepo(val owner: String, val repo: String, val error: String)

    private fun parseRepoInput(rawRepo: String): ParsedRepo {
        val s = rawRepo.trim()
        if (s.isEmpty()) {
            return ParsedRepo("", "", "Please enter a GitHub repository name (e.g. owner/repo or repo-name)")
        }
        var owner: String
        var repo: String
        val m = REPO_URL_RE.find(s)
        if (m != null) {
            owner = m.groupValues[1].trim()
            repo = m.groupValues[2].trim()
        } else {
            val parts = s.trim('/').split('/').filter { it.isNotEmpty() }
            when (parts.size) {
                1 -> {
                    owner = ""
                    repo = parts[0]
                }
                2 -> {
                    owner = parts[0]
                    repo = parts[1]
                }
                else -> return ParsedRepo("", "", "Invalid repository format (use owner/repo or repo-name)")
            }
        }
        if (repo.endsWith(".git")) repo = repo.removeSuffix(".git")
        if (owner.isNotEmpty() && !OWNER_RE.matches(owner)) {
            return ParsedRepo("", "", "Invalid GitHub owner/username")
        }
        if (!REPO_RE.matches(repo) || repo == "." || repo == "..") {
            return ParsedRepo("", "", "Invalid GitHub repository name")
        }
        return ParsedRepo(owner, repo, "")
    }

    fun getConfig(context: Context): JSONObject {
        val p = prefs(context)
        val token = p.getString(KEY_TOKEN, "").orEmpty().trim()
        val repo = p.getString(KEY_REPO, "").orEmpty().trim()
        val path = p.getString(KEY_PATH, DEFAULT_PATH).orEmpty().trim().trimStart('/').ifBlank { DEFAULT_PATH }
        val login = p.getString(KEY_LOGIN, "").orEmpty().trim()
        val sha = p.getString(KEY_SHA, "").orEmpty().trim()
        val etag = p.getString(KEY_ETAG, "").orEmpty().trim()
        val enabled = p.getBoolean(KEY_ENABLED, false) && token.isNotEmpty() && repo.isNotEmpty()
        return JSONObject()
            .put("enabled", enabled)
            .put("configured", token.isNotEmpty() && repo.isNotEmpty())
            .put("repo", repo)
            .put("repoUrl", if (repo.isNotEmpty()) "https://github.com/$repo" else "")
            .put("path", path)
            .put("login", login)
            .put("tokenMask", maskToken(token))
            .put("sha", sha)
            .put("etag", etag)
            .put("lastSyncMs", p.getLong(KEY_LAST_SYNC_MS, 0L))
    }

    fun getPairCode(context: Context): JSONObject {
        val p = prefs(context)
        val token = p.getString(KEY_TOKEN, "").orEmpty().trim()
        val repo = p.getString(KEY_REPO, "").orEmpty().trim()
        val path = p.getString(KEY_PATH, DEFAULT_PATH).orEmpty().trim().trimStart('/').ifBlank { DEFAULT_PATH }
        val enabled = p.getBoolean(KEY_ENABLED, false) && token.isNotEmpty() && repo.isNotEmpty()
        if (!enabled) {
            return JSONObject().put("ok", false).put("error", "GitHub Sync is not connected")
        }
        val encTok = URLEncoder.encode(token, "UTF-8")
        val encRepo = URLEncoder.encode(repo, "UTF-8")
        var pair = "mtg-gh://pair?token=$encTok&repo=$encRepo"
        if (path != DEFAULT_PATH) {
            pair += "&path=${URLEncoder.encode(path, "UTF-8")}"
        }
        return JSONObject()
            .put("ok", true)
            .put("pairCode", pair)
            .put("repo", repo)
            .put("path", path)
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
                conn.requestMethod = method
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

    private fun decodeContentsObject(
        obj: JSONObject,
        token: String,
        repoFull: String
    ): Pair<String, String> {
        val sha = obj.optString("sha", "").trim()
        val enc = obj.optString("encoding", "").trim().lowercase(Locale.US)
        val rawC = obj.optString("content", "")
        if (rawC.isNotEmpty() && enc == "base64") {
            return Pair(sha, decodeBase64Utf8(rawC))
        }
        val size = obj.optLong("size", 0L)
        if (size > 0L && sha.isNotEmpty()) {
            val parts = repoFull.split("/", limit = 2)
            val bResp = performRequest(
                "GET",
                "/repos/${encSeg(parts[0])}/${encSeg(parts[1])}/git/blobs/${encSeg(sha)}",
                token
            )
            if (bResp.status == 200) {
                try {
                    val bObj = JSONObject(bResp.body)
                    val bRaw = bObj.optString("content", "")
                    if (bRaw.isNotEmpty()) return Pair(sha, decodeBase64Utf8(bRaw))
                } catch (_: Exception) {
                }
            }
        }
        return Pair(sha, rawC)
    }

    private fun putRepoFile(
        token: String,
        repoFull: String,
        filePath: String,
        contentText: String,
        sha: String,
        message: String
    ): JSONObject {
        val b64 = Base64.encodeToString(contentText.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
        val reqObj = JSONObject()
            .put("message", message)
            .put("content", b64)
        if (sha.isNotEmpty()) reqObj.put("sha", sha)
        val resp = performRequest("PUT", contentsApiPath(repoFull, filePath), token, reqObj.toString())
        if (resp.status !in 200..201) {
            val msg = when (resp.status) {
                0 -> resp.error.ifEmpty { "GitHub unreachable" }
                401 -> "Invalid GitHub token"
                403 -> "GitHub token needs Contents (Read and write) permission for $repoFull"
                404 -> "Repository $repoFull not found or token lacks write permission"
                409 -> "Remote repository changed concurrently"
                else -> "GitHub push failed (HTTP ${resp.status})"
            }
            return JSONObject()
                .put("ok", false)
                .put("status", resp.status)
                .put("conflict", resp.status == 409)
                .put("error", msg)
        }
        var newSha = sha
        try {
            val j = JSONObject(resp.body)
            val cObj = j.optJSONObject("content")
            if (cObj != null) {
                val s = cObj.optString("sha", "").trim()
                if (s.isNotEmpty()) newSha = s
            }
        } catch (_: Exception) {
        }
        return JSONObject()
            .put("ok", true)
            .put("status", resp.status)
            .put("sha", newSha)
    }

    fun connect(
        context: Context,
        rawToken: String,
        rawRepo: String,
        initialContent: String
    ): JSONObject {
        var token = rawToken.trim()
        var repoIn = rawRepo.trim()
        var filePath = DEFAULT_PATH
        if (token.lowercase(Locale.US).startsWith("mtg-gh://")) {
            try {
                val uri = Uri.parse(token)
                val pTok = uri.getQueryParameter("token").orEmpty().trim()
                val pRepo = uri.getQueryParameter("repo").orEmpty().trim()
                val pPath = uri.getQueryParameter("path").orEmpty().trim().trimStart('/')
                if (pTok.isNotEmpty()) token = pTok
                if (pRepo.isNotEmpty() && repoIn.isEmpty()) repoIn = pRepo
                if (pPath.isNotEmpty()) filePath = pPath
            } catch (_: Exception) {
            }
        }
        if (token.length < 10) {
            return JSONObject().put("ok", false).put("error", "Please enter a valid GitHub Personal Access Token")
        }
        val parsedRepo = parseRepoInput(repoIn)
        if (parsedRepo.error.isNotEmpty()) {
            return JSONObject().put("ok", false).put("error", parsedRepo.error)
        }

        // Best-effort /user lookup (fine-grained repo PATs may return 403 here; only required if owner omitted)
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

        val owner = parsedRepo.owner.ifEmpty { login }
        if (owner.isEmpty()) {
            return JSONObject().put(
                "ok",
                false
            ).put(
                "error",
                "Enter repository as owner/repo (e.g. username/my-repo) when using a fine-grained token"
            )
        }
        val repoName = parsedRepo.repo
        var repoFull = "$owner/$repoName"

        // Verify repository access; if 404 and owned by authenticated user, try creating private repo
        val rResp = performRequest("GET", "/repos/${encSeg(owner)}/${encSeg(repoName)}", token)
        if (rResp.status == 0) {
            return JSONObject().put("ok", false).put("error", rResp.error.ifEmpty { "Could not reach GitHub" })
        }
        if (rResp.status == 401) {
            return JSONObject().put("ok", false).put("error", "Invalid GitHub token")
        }
        if (rResp.status == 404) {
            if (login.isNotEmpty() && owner.equals(login, ignoreCase = true)) {
                val createBody = JSONObject()
                    .put("name", repoName)
                    .put("private", true)
                    .put("auto_init", false)
                    .put("description", "MyTradingGears Sync State (user_state.json)")
                    .toString()
                val cResp = performRequest("POST", "/user/repos", token, createBody)
                if (cResp.status !in 200..201) {
                    return JSONObject().put("ok", false).put("status", cResp.status)
                        .put("error", "Repository $repoFull not found (create it on GitHub first or grant repo access)")
                }
                try {
                    val fn = JSONObject(cResp.body).optString("full_name", "").trim()
                    if (fn.isNotEmpty()) repoFull = fn
                } catch (_: Exception) {
                }
            } else {
                return JSONObject().put("ok", false).put("status", 404)
                    .put("error", "Repository $repoFull not found or token lacks access")
            }
        } else if (rResp.status != 200) {
            val msg = if (rResp.status == 403) "Token lacks access to repository $repoFull"
            else "Could not access repository $repoFull (HTTP ${rResp.status})"
            return JSONObject().put("ok", false).put("status", rResp.status).put("error", msg)
        } else {
            try {
                val fn = JSONObject(rResp.body).optString("full_name", "").trim()
                if (fn.isNotEmpty()) repoFull = fn
            } catch (_: Exception) {
            }
        }

        // Check existing user_state.json in repo
        val fResp = performRequest("GET", contentsApiPath(repoFull, filePath), token)
        var sha = ""
        var etag = ""
        var content = ""
        var created = false

        when (fResp.status) {
            200 -> {
                etag = fResp.etag
                try {
                    val fObj = JSONObject(fResp.body)
                    val (s, txt) = decodeContentsObject(fObj, token, repoFull)
                    sha = s
                    content = txt
                } catch (_: Exception) {
                    return JSONObject().put("ok", false).put("error", "Could not decode $filePath from repository")
                }
            }
            404, 409 -> {
                val seedText = initialContent.ifBlank { "{\"version\":1,\"state\":{}}\n" }
                val putRes = putRepoFile(token, repoFull, filePath, seedText, "", "Initialize user_state.json (Android)")
                if (!putRes.optBoolean("ok", false)) return putRes
                sha = putRes.optString("sha", "")
                etag = ""
                content = seedText
                created = true
            }
            else -> {
                val msg = when (fResp.status) {
                    0 -> fResp.error.ifEmpty { "Could not reach GitHub" }
                    401 -> "Invalid GitHub token"
                    403 -> "GitHub token lacks repository Contents read permission"
                    else -> "Could not read $filePath from $repoFull (HTTP ${fResp.status})"
                }
                return JSONObject().put("ok", false).put("status", fResp.status).put("error", msg)
            }
        }

        val nowMs = System.currentTimeMillis()
        val effectiveLogin = login.ifEmpty { owner }
        prefs(context).edit()
            .putBoolean(KEY_ENABLED, true)
            .putString(KEY_TOKEN, token)
            .putString(KEY_REPO, repoFull)
            .putString(KEY_PATH, filePath)
            .putString(KEY_LOGIN, effectiveLogin)
            .putString(KEY_SHA, sha)
            .putString(KEY_ETAG, etag)
            .putLong(KEY_LAST_SYNC_MS, nowMs)
            .apply()

        return JSONObject()
            .put("ok", true)
            .put("created", created)
            .put("repo", repoFull)
            .put("repoUrl", "https://github.com/$repoFull")
            .put("path", filePath)
            .put("login", effectiveLogin)
            .put("tokenMask", maskToken(token))
            .put("sha", sha)
            .put("etag", etag)
            .put("content", content)
            .put("lastSyncMs", nowMs)
    }

    fun pull(context: Context, useEtag: Boolean): JSONObject {
        val p = prefs(context)
        val token = p.getString(KEY_TOKEN, "").orEmpty().trim()
        val repoFull = p.getString(KEY_REPO, "").orEmpty().trim()
        val filePath = p.getString(KEY_PATH, DEFAULT_PATH).orEmpty().trim().trimStart('/').ifBlank { DEFAULT_PATH }
        val curSha = p.getString(KEY_SHA, "").orEmpty().trim()
        val curEtag = p.getString(KEY_ETAG, "").orEmpty().trim()
        val enabled = p.getBoolean(KEY_ENABLED, false) && token.isNotEmpty() && repoFull.isNotEmpty()
        if (!enabled) {
            return JSONObject().put("ok", false).put("error", "not_enabled")
        }
        val resp = performRequest(
            "GET",
            contentsApiPath(repoFull, filePath),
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
                .put("notFound", false)
                .put("repo", repoFull)
                .put("path", filePath)
                .put("sha", curSha)
                .put("etag", curEtag)
                .put("lastSyncMs", nowMs)
        }
        if (resp.status == 404 || resp.status == 409) {
            val nowMs = System.currentTimeMillis()
            p.edit().putString(KEY_SHA, "").putString(KEY_ETAG, "").putLong(KEY_LAST_SYNC_MS, nowMs).apply()
            return JSONObject()
                .put("ok", true)
                .put("status", 404)
                .put("notModified", false)
                .put("notFound", true)
                .put("repo", repoFull)
                .put("path", filePath)
                .put("sha", "")
                .put("etag", "")
                .put("content", "")
                .put("lastSyncMs", nowMs)
        }
        if (resp.status != 200) {
            val msg = when (resp.status) {
                0 -> resp.error.ifEmpty { "GitHub unreachable" }
                401 -> "Invalid GitHub token"
                403 -> "GitHub token lacks repository Contents read permission"
                else -> "GitHub sync error (HTTP ${resp.status})"
            }
            return JSONObject().put("ok", false).put("status", resp.status).put("error", msg)
        }
        return try {
            val fObj = JSONObject(resp.body)
            val (sha, content) = decodeContentsObject(fObj, token, repoFull)
            val newEtag = resp.etag.ifEmpty { curEtag }
            val nowMs = System.currentTimeMillis()
            p.edit()
                .putString(KEY_SHA, sha)
                .putString(KEY_ETAG, newEtag)
                .putLong(KEY_LAST_SYNC_MS, nowMs)
                .apply()
            JSONObject()
                .put("ok", true)
                .put("status", 200)
                .put("notModified", false)
                .put("notFound", false)
                .put("repo", repoFull)
                .put("path", filePath)
                .put("sha", sha)
                .put("etag", newEtag)
                .put("content", content)
                .put("lastSyncMs", nowMs)
        } catch (_: Exception) {
            JSONObject().put("ok", false).put("status", resp.status).put("error", "Invalid GitHub file payload")
        }
    }

    fun push(context: Context, content: String, shaOverride: String = ""): JSONObject {
        val p = prefs(context)
        val token = p.getString(KEY_TOKEN, "").orEmpty().trim()
        val repoFull = p.getString(KEY_REPO, "").orEmpty().trim()
        val filePath = p.getString(KEY_PATH, DEFAULT_PATH).orEmpty().trim().trimStart('/').ifBlank { DEFAULT_PATH }
        val enabled = p.getBoolean(KEY_ENABLED, false) && token.isNotEmpty() && repoFull.isNotEmpty()
        if (!enabled) {
            return JSONObject().put("ok", false).put("error", "not_enabled")
        }
        val sha = shaOverride.trim().ifEmpty { p.getString(KEY_SHA, "").orEmpty().trim() }
        val putRes = putRepoFile(token, repoFull, filePath, content, sha, "Sync user_state.json (Android)")
        if (!putRes.optBoolean("ok", false)) return putRes
        val newSha = putRes.optString("sha", sha)
        val nowMs = System.currentTimeMillis()
        p.edit()
            .putString(KEY_SHA, newSha)
            .putString(KEY_ETAG, "")
            .putLong(KEY_LAST_SYNC_MS, nowMs)
            .apply()
        return JSONObject()
            .put("ok", true)
            .put("status", putRes.optInt("status", 200))
            .put("repo", repoFull)
            .put("path", filePath)
            .put("sha", newSha)
            .put("lastSyncMs", nowMs)
    }
}
