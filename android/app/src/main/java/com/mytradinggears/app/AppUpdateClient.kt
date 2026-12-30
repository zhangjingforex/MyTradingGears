package com.mytradinggears.app

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.pm.PackageInfoCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.Locale

/**
 * Native Android self-updater that checks GitHub Releases for newer APKs,
 * downloads the APK over HTTPS with SHA-256 verification and live progress,
 * and saves it into cacheDir/apk_updates/ for FileProvider package installation.
 */
object AppUpdateClient {
    private const val GITHUB_REPO = "zhangjingforex/MyTradingGears"
    private const val RELEASES_API = "https://api.github.com/repos/$GITHUB_REPO/releases/latest"
    private const val PREFS_NAME = "mtg_app_update"
    private const val KEY_LAST_CHECK_MS = "last_check_ms"
    private const val KEY_CACHED_JSON = "cached_json"

    private const val CONNECT_TIMEOUT_MS = 10000
    private const val READ_TIMEOUT_MS = 20000
    private const val DOWNLOAD_READ_TIMEOUT_MS = 45000
    private const val MAX_JSON_BYTES = 2 * 1024 * 1024 // 2 MiB
    private const val MIN_APK_BYTES = 100 * 1024L // 100 KiB
    private const val MAX_APK_BYTES = 150L * 1024L * 1024L // 150 MiB

    private val SHA256_RE = Regex("SHA-256:\\s*([0-9a-fA-F]{64})", RegexOption.IGNORE_CASE)
    private val VERSION_NUM_RE = Regex("(\\d+(?:\\.\\d+)+)")

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun isAllowedGitHubHost(host: String): Boolean {
        val h = host.lowercase(Locale.US)
        return h == "api.github.com" ||
            h == "github.com" ||
            h.endsWith(".github.com") ||
            h == "githubusercontent.com" ||
            h.endsWith(".githubusercontent.com")
    }

    data class InstalledInfo(val versionName: String, val versionCode: Long)

    fun getInstalledInfo(context: Context): InstalledInfo {
        return try {
            val pm = context.packageManager
            val pInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(context.packageName, 0)
            }
            val vName = pInfo.versionName?.trim().orEmpty().ifEmpty { "1.0.0" }
            val vCode = PackageInfoCompat.getLongVersionCode(pInfo)
            InstalledInfo(vName, vCode)
        } catch (_: Exception) {
            InstalledInfo("1.0.0", 1L)
        }
    }

    fun getVersionSummary(context: Context): JSONObject {
        val inst = getInstalledInfo(context)
        val p = prefs(context)
        val canInstall = try {
            context.packageManager.canRequestPackageInstalls()
        } catch (_: Exception) {
            false
        }
        val out = JSONObject()
            .put("versionName", inst.versionName)
            .put("versionCode", inst.versionCode)
            .put("repo", GITHUB_REPO)
            .put("canInstallPackages", canInstall)
            .put("lastCheckedMs", p.getLong(KEY_LAST_CHECK_MS, 0L))
        val cachedRaw = p.getString(KEY_CACHED_JSON, "").orEmpty()
        if (cachedRaw.isNotEmpty()) {
            try {
                val cached = JSONObject(cachedRaw)
                // Re-evaluate updateAvailable against current installed version (in case user just upgraded!)
                val latestVer = cached.optString("latestVersion", "")
                val latestCode = cached.optLong("latestCode", 0L)
                val updAvail = isNewerVersion(latestVer, latestCode, inst.versionName, inst.versionCode)
                cached.put("currentVersion", inst.versionName)
                cached.put("currentCode", inst.versionCode)
                cached.put("updateAvailable", updAvail)
                out.put("cached", cached)
            } catch (_: Exception) {
            }
        }
        return out
    }

    fun cleanupCachedApks(context: Context) {
        try {
            val dir = File(context.cacheDir, "apk_updates")
            if (dir.isDirectory) {
                dir.listFiles()?.forEach { f ->
                    try {
                        f.delete()
                    } catch (_: Exception) {
                    }
                }
            }
        } catch (_: Exception) {
        }
    }

    private fun parseVersionParts(raw: String): List<Long> {
        val m = VERSION_NUM_RE.find(raw.trim()) ?: return emptyList()
        return m.groupValues[1].split('.').mapNotNull { it.toLongOrNull() }
    }

    fun isNewerVersion(
        latestVer: String,
        latestCode: Long,
        currentVer: String,
        currentCode: Long
    ): Boolean {
        val lParts = parseVersionParts(latestVer)
        val cParts = parseVersionParts(currentVer)
        if (lParts.isNotEmpty() && cParts.isNotEmpty()) {
            val maxLen = maxOf(lParts.size, cParts.size)
            for (i in 0 until maxLen) {
                val lv = lParts.getOrElse(i) { 0L }
                val cv = cParts.getOrElse(i) { 0L }
                if (lv != cv) return lv > cv
            }
            return latestCode > currentCode && latestCode > 0L
        }
        if (latestCode > 0L && currentCode > 0L) return latestCode > currentCode
        return latestVer.isNotBlank() && latestVer != currentVer
    }

    private fun readAllCapped(input: InputStream, cap: Int): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16384)
        while (true) {
            val n = input.read(buf)
            if (n <= 0) break
            if (out.size() + n > cap) throw IllegalStateException("Response too large")
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    private fun openVerifiedGitHubGet(
        rawUrl: String,
        userAgent: String,
        accept: String,
        readTimeoutMs: Int
    ): Pair<HttpURLConnection?, String> {
        var curUrl = rawUrl.trim()
        for (hop in 0 until 6) {
            val parsed = try {
                URL(curUrl)
            } catch (_: Exception) {
                return Pair(null, "Invalid download URL")
            }
            if (!parsed.protocol.equals("https", ignoreCase = true) || !isAllowedGitHubHost(parsed.host)) {
                return Pair(null, "Blocked non-GitHub URL: ${parsed.host}")
            }
            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = CONNECT_TIMEOUT_MS
                readTimeout = readTimeoutMs
                useCaches = false
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", userAgent)
                if (accept.isNotEmpty()) setRequestProperty("Accept", accept)
            }
            val code = try {
                conn.responseCode
            } catch (e: Exception) {
                conn.disconnect()
                return Pair(null, e.message ?: "Could not reach GitHub")
            }
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                val loc = conn.getHeaderField("Location").orEmpty().trim()
                conn.disconnect()
                if (loc.isEmpty()) return Pair(null, "Empty redirect from GitHub")
                curUrl = if (loc.startsWith("https://")) loc else try {
                    URL(parsed, loc).toString()
                } catch (_: Exception) {
                    return Pair(null, "Invalid redirect URL")
                }
                continue
            }
            return Pair(conn, "")
        }
        return Pair(null, "Too many redirects from GitHub")
    }

    private fun pickApkAsset(assets: JSONArray?): JSONObject? {
        if (assets == null || assets.length() == 0) return null
        var exact: JSONObject? = null
        var releaseApk: JSONObject? = null
        var anyApk: JSONObject? = null
        for (i in 0 until assets.length()) {
            val a = assets.optJSONObject(i) ?: continue
            val name = a.optString("name", "").trim()
            val url = a.optString("browser_download_url", "").trim()
            if (!name.lowercase(Locale.US).endsWith(".apk") || !url.startsWith("https://")) continue
            if (name.equals("MyTradingGears.apk", ignoreCase = true)) {
                exact = a
                break
            }
            if (name.lowercase(Locale.US).contains("release") && releaseApk == null) {
                releaseApk = a
            }
            if (anyApk == null) anyApk = a
        }
        return exact ?: releaseApk ?: anyApk
    }

    fun checkForUpdate(context: Context): JSONObject {
        val inst = getInstalledInfo(context)
        val ua = "MyTradingGears-Android/${inst.versionName}"
        val (conn, openErr) = openVerifiedGitHubGet(
            RELEASES_API,
            ua,
            "application/vnd.github+json",
            READ_TIMEOUT_MS
        )
        if (conn == null) {
            return JSONObject()
                .put("ok", false)
                .put("currentVersion", inst.versionName)
                .put("currentCode", inst.versionCode)
                .put("error", openErr.ifEmpty { "Could not reach GitHub" })
        }
        return try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            val body = stream?.use { readAllCapped(it, MAX_JSON_BYTES).toString(Charsets.UTF_8) }.orEmpty()
            if (code == 404) {
                return JSONObject()
                    .put("ok", true)
                    .put("currentVersion", inst.versionName)
                    .put("currentCode", inst.versionCode)
                    .put("latestVersion", inst.versionName)
                    .put("updateAvailable", false)
                    .put("noReleases", true)
                    .put("checkedAtMs", System.currentTimeMillis())
            }
            if (code == 403) {
                return JSONObject()
                    .put("ok", false)
                    .put("status", 403)
                    .put("currentVersion", inst.versionName)
                    .put("currentCode", inst.versionCode)
                    .put("error", "GitHub API rate limit reached — try again in a few minutes")
            }
            if (code != 200) {
                return JSONObject()
                    .put("ok", false)
                    .put("status", code)
                    .put("currentVersion", inst.versionName)
                    .put("currentCode", inst.versionCode)
                    .put("error", "GitHub check failed (HTTP $code)")
            }

            val rel = JSONObject(body)
            val tag = rel.optString("tag_name", "").trim()
            val relName = rel.optString("name", "").trim().ifEmpty { tag }
            val notes = rel.optString("body", "").trim()
            val publishedAt = rel.optString("published_at", "").trim()
            val htmlUrl = rel.optString("html_url", "").trim()
            val apk = pickApkAsset(rel.optJSONArray("assets"))

            val verMatch = VERSION_NUM_RE.find(tag) ?: VERSION_NUM_RE.find(relName)
            val latestVer = verMatch?.groupValues?.get(1) ?: tag.removePrefix("android-v").removePrefix("v")
            val latestParts = parseVersionParts(latestVer)
            val latestCode = if (latestParts.size >= 3) latestParts.last() else 0L
            val apkUrl = apk?.optString("browser_download_url", "").orEmpty().trim()
            val apkName = apk?.optString("name", "").orEmpty().trim()
            val apkSize = apk?.optLong("size", 0L) ?: 0L
            val shaMatch = SHA256_RE.find(notes)
            val expectedSha = shaMatch?.groupValues?.get(1)?.lowercase(Locale.US).orEmpty()

            val hasApk = apkUrl.startsWith("https://")
            val updateAvailable = hasApk && isNewerVersion(latestVer, latestCode, inst.versionName, inst.versionCode)
            val nowMs = System.currentTimeMillis()

            val res = JSONObject()
                .put("ok", true)
                .put("currentVersion", inst.versionName)
                .put("currentCode", inst.versionCode)
                .put("latestVersion", latestVer)
                .put("latestCode", latestCode)
                .put("tag", tag)
                .put("releaseName", relName)
                .put("notes", notes)
                .put("publishedAt", publishedAt)
                .put("htmlUrl", htmlUrl)
                .put("apkName", apkName)
                .put("apkUrl", apkUrl)
                .put("apkSize", apkSize)
                .put("sha256", expectedSha)
                .put("updateAvailable", updateAvailable)
                .put("checkedAtMs", nowMs)

            prefs(context).edit()
                .putLong(KEY_LAST_CHECK_MS, nowMs)
                .putString(KEY_CACHED_JSON, res.toString())
                .apply()

            res
        } catch (e: Exception) {
            JSONObject()
                .put("ok", false)
                .put("currentVersion", inst.versionName)
                .put("currentCode", inst.versionCode)
                .put("error", e.message ?: "Failed to parse GitHub release")
        } finally {
            conn.disconnect()
        }
    }

    data class DownloadOutcome(
        val ok: Boolean,
        val apkFile: File? = null,
        val sha256: String = "",
        val sizeBytes: Long = 0L,
        val error: String = ""
    )

    fun downloadApk(
        context: Context,
        apkUrl: String,
        expectedSha256: String,
        onProgress: (downloaded: Long, total: Long, pct: Int) -> Unit
    ): DownloadOutcome {
        val inst = getInstalledInfo(context)
        val ua = "MyTradingGears-Android/${inst.versionName}"
        val cleanUrl = apkUrl.trim()
        val parsed = try {
            URL(cleanUrl)
        } catch (_: Exception) {
            return DownloadOutcome(false, error = "Invalid APK URL")
        }
        if (!parsed.protocol.equals("https", ignoreCase = true) || !isAllowedGitHubHost(parsed.host)) {
            return DownloadOutcome(false, error = "APK download must come from GitHub over HTTPS")
        }

        val (conn, openErr) = openVerifiedGitHubGet(
            cleanUrl,
            ua,
            "application/octet-stream",
            DOWNLOAD_READ_TIMEOUT_MS
        )
        if (conn == null) {
            return DownloadOutcome(false, error = openErr.ifEmpty { "Could not start APK download" })
        }

        val dir = File(context.cacheDir, "apk_updates")
        if (!dir.exists()) dir.mkdirs()
        val partFile = File(dir, "MyTradingGears-update.apk.part")
        val finalFile = File(dir, "MyTradingGears-update.apk")
        try {
            if (partFile.exists()) partFile.delete()
        } catch (_: Exception) {
        }

        return try {
            val code = conn.responseCode
            if (code != 200) {
                return DownloadOutcome(false, error = "Download failed (HTTP $code)")
            }
            val totalBytes = conn.contentLengthLong
            if (totalBytes > MAX_APK_BYTES) {
                return DownloadOutcome(false, error = "APK file exceeds safety size limit")
            }

            val digest = MessageDigest.getInstance("SHA-256")
            var downloaded = 0L
            var lastEmitMs = 0L
            var lastPct = -1
            val magic = ByteArray(4)
            var magicLen = 0

            conn.inputStream.use { inp ->
                FileOutputStream(partFile).use { fos ->
                    val buf = ByteArray(16384)
                    while (true) {
                        val n = inp.read(buf)
                        if (n <= 0) break
                        if (magicLen < 4) {
                            val take = minOf(4 - magicLen, n)
                            System.arraycopy(buf, 0, magic, magicLen, take)
                            magicLen += take
                        }
                        downloaded += n
                        if (downloaded > MAX_APK_BYTES) {
                            throw IllegalStateException("APK download exceeded safety size limit")
                        }
                        digest.update(buf, 0, n)
                        fos.write(buf, 0, n)

                        val now = System.currentTimeMillis()
                        val pct = if (totalBytes > 0L) ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 100) else -1
                        if (now - lastEmitMs >= 150L || (pct >= 0 && pct - lastPct >= 2)) {
                            lastEmitMs = now
                            lastPct = pct
                            onProgress(downloaded, totalBytes, pct)
                        }
                    }
                    fos.fd.sync()
                }
            }

            if (downloaded < MIN_APK_BYTES) {
                partFile.delete()
                return DownloadOutcome(false, error = "Downloaded APK is incomplete")
            }
            // Verify ZIP/APK header magic bytes ("PK\x03\x04")
            if (magicLen < 4 || magic[0] != 0x50.toByte() || magic[1] != 0x4B.toByte() ||
                magic[2] != 0x03.toByte() || magic[3] != 0x04.toByte()
            ) {
                partFile.delete()
                return DownloadOutcome(false, error = "Downloaded file is not a valid APK")
            }

            val actualSha = digest.digest().joinToString("") { "%02x".format(it) }
            val wantSha = expectedSha256.trim().lowercase(Locale.US)
            if (wantSha.length == 64 && actualSha != wantSha) {
                partFile.delete()
                return DownloadOutcome(false, error = "APK SHA-256 verification failed")
            }

            if (finalFile.exists()) finalFile.delete()
            if (!partFile.renameTo(finalFile)) {
                partFile.copyTo(finalFile, overwrite = true)
                partFile.delete()
            }
            onProgress(downloaded, if (totalBytes > 0L) totalBytes else downloaded, 100)
            DownloadOutcome(true, apkFile = finalFile, sha256 = actualSha, sizeBytes = downloaded)
        } catch (e: Exception) {
            try {
                partFile.delete()
            } catch (_: Exception) {
            }
            DownloadOutcome(false, error = e.message ?: "APK download failed")
        } finally {
            conn.disconnect()
        }
    }
}
