package com.mytradinggears.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.provider.Settings
import android.util.Base64
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    companion object {
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val START_URL = "https://$ASSET_HOST/assets/market_charts.html"
    }

    private data class PendingSave(
        val filename: String,
        val mimeType: String,
        val content: String,
        val isBase64: Boolean
    )

    private data class NoteTarget(
        val symId: String,
        val noteId: String,
        val tf: String
    )

    private lateinit var rootView: FrameLayout
    private lateinit var assetLoader: WebViewAssetLoader
    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSave: PendingSave? = null
    private var pendingLinkedReqId: String? = null
    private var pendingLinkedCreateContent: String? = null
    private var pendingNoteTarget: NoteTarget? = null
    private var pendingInstallApkPath: String? = null
    private var pageLoaded = false
    private var notifPermissionPrompted = false
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val stateFileExecutor = Executors.newSingleThreadExecutor()
    private val updateExecutor = Executors.newSingleThreadExecutor()

    private val openFileLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = filePathCallback
        filePathCallback = null
        if (cb == null) return@registerForActivityResult
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            cb.onReceiveValue(null)
            return@registerForActivityResult
        }
        val data = result.data!!
        val uris = mutableListOf<Uri>()
        data.clipData?.let { clip ->
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        }
        if (uris.isEmpty()) {
            data.data?.let { uris.add(it) }
        }
        cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    private val createFileLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val item = pendingSave
        pendingSave = null
        val uri = result.data?.data
        if (item == null || result.resultCode != Activity.RESULT_OK || uri == null) return@registerForActivityResult
        ioExecutor.execute {
            val ok = try {
                val bytes = if (item.isBase64) {
                    Base64.decode(item.content, Base64.DEFAULT)
                } else {
                    item.content.toByteArray(Charsets.UTF_8)
                }
                contentResolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                    out.flush()
                }
                true
            } catch (_: Exception) {
                false
            }
            runOnUiThread {
                val msg = if (ok) "Saved ${item.filename}" else "Could not save ${item.filename}"
                Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
            }
        }
    }

    private val pickLinkedStateLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val reqId = pendingLinkedReqId
        pendingLinkedReqId = null
        if (reqId == null) return@registerForActivityResult
        val data = result.data
        val uri = data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) {
            dispatchStateFileCallback(reqId, JSONObject().put("ok", false).put("cancelled", true))
            return@registerForActivityResult
        }
        stateFileExecutor.execute {
            val (hasRead, hasWrite) = StateFileSyncHelper.takePersistablePermissions(
                applicationContext,
                uri
            )
            val meta = StateFileSyncHelper.queryMeta(applicationContext, uri)
            if (!hasRead) {
                dispatchStateFileCallback(
                    reqId,
                    JSONObject()
                        .put("ok", false)
                        .put("error", "permission_denied")
                        .put("name", meta.name)
                        .put("hasRead", false)
                        .put("hasWrite", hasWrite)
                )
                return@execute
            }
            val readRes = StateFileSyncHelper.readLinkedFile(applicationContext, uri)
            if (readRes.optBoolean("ok", false)) {
                val content = readRes.optString("content", "")
                if (!StateFileSyncHelper.isEmptyOrValidJsonObject(content)) {
                    dispatchStateFileCallback(
                        reqId,
                        JSONObject()
                            .put("ok", false)
                            .put("error", "invalid_json")
                            .put("name", readRes.optString("name", meta.name))
                    )
                    return@execute
                }
                StateFileSyncHelper.saveLinkedUri(applicationContext, uri, readRes.optString("name", meta.name))
                readRes.put("hasRead", hasRead)
                readRes.put("hasWrite", hasWrite)
            }
            dispatchStateFileCallback(reqId, readRes)
        }
    }

    private val createLinkedStateLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val reqId = pendingLinkedReqId
        val initialContent = pendingLinkedCreateContent
        pendingLinkedReqId = null
        pendingLinkedCreateContent = null
        if (reqId == null) return@registerForActivityResult
        val data = result.data
        val uri = data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null || initialContent == null) {
            dispatchStateFileCallback(reqId, JSONObject().put("ok", false).put("cancelled", true))
            return@registerForActivityResult
        }
        stateFileExecutor.execute {
            val (hasRead, hasWrite) = StateFileSyncHelper.takePersistablePermissions(
                applicationContext,
                uri
            )
            val writeRes = StateFileSyncHelper.writeLinkedFile(applicationContext, initialContent, uri)
            if (writeRes.optBoolean("ok", false)) {
                val name = writeRes.optString("name", "user_state.json")
                StateFileSyncHelper.saveLinkedUri(applicationContext, uri, name)
                writeRes.put("hasRead", hasRead)
                writeRes.put("hasWrite", hasWrite)
            }
            dispatchStateFileCallback(reqId, writeRes)
        }
    }

    private val requestNotifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* Permission result handled gracefully by NoteAlertReceiver */ }

    private val unknownSourcesLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        val apkPath = pendingInstallApkPath
        if (apkPath.isNullOrBlank()) return@registerForActivityResult
        if (packageManager.canRequestPackageInstalls()) {
            pendingInstallApkPath = null
            val f = File(apkPath)
            if (f.isFile) {
                launchApkInstaller(f)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)

        NoteAlertScheduler.ensureChannel(this)
        updateExecutor.execute { AppUpdateClient.cleanupCachedApks(applicationContext) }
        extractNoteTarget(intent)?.let { pendingNoteTarget = it }

        val root = FrameLayout(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }
        rootView = root
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime()
            )
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = createConfiguredWebView()
        root.addView(webView)
        setContentView(root)
        webView.loadUrl(START_URL)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!pageLoaded) {
                    finish()
                    return
                }
                webView.evaluateJavascript(
                    "(function(){ return (typeof window.__mtgHandleBack === 'function' && window.__mtgHandleBack()) ? '1' : '0'; })()"
                ) { raw ->
                    val handled = raw != null && raw.contains("1")
                    if (!handled) {
                        finish()
                    }
                }
            }
        })
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createConfiguredWebView(): WebView {
        return WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            overScrollMode = WebView.OVER_SCROLL_NEVER
            setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = true
                mediaPlaybackRequiresUserGesture = false
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                useWideViewPort = true
                loadWithOverviewMode = false
                setSupportMultipleWindows(true)
                userAgentString = userAgentString.replace("; wv)", ")")
            }
            addJavascriptInterface(AndroidJsBridge(), "MyTradingGearsAndroid")

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    val uri = request.url
                    if (uri.host == ASSET_HOST && uri.path == "/api/crypto-indices") {
                        val symId = (uri.getQueryParameter("id") ?: uri.getQueryParameter("symbol") ?: "").trim()
                        val gran = (uri.getQueryParameter("gran") ?: "daily").trim()
                        val bars = uri.getQueryParameter("bars")?.toIntOrNull() ?: 5000
                        val (status, bytes) = CryptoIndexFetcher.fetchJsonBytes(symId, gran, bars)
                        val reason = when (status) {
                            200 -> "OK"
                            400 -> "Bad Request"
                            else -> "Bad Gateway"
                        }
                        val hdrs = mapOf(
                            "Cache-Control" to "no-store",
                            "Access-Control-Allow-Origin" to "https://$ASSET_HOST"
                        )
                        return WebResourceResponse(
                            "application/json",
                            "utf-8",
                            status,
                            reason,
                            hdrs,
                            ByteArrayInputStream(bytes)
                        )
                    }
                    if (uri.host == ASSET_HOST && uri.path == "/api/alt-bars") {
                        val symId = (uri.getQueryParameter("id") ?: uri.getQueryParameter("symbol") ?: "").trim()
                        val gran = (uri.getQueryParameter("gran") ?: "daily").trim()
                        val (status, bytes) = AltBarsFetcher.fetchJsonBytes(symId, gran)
                        val reason = when (status) {
                            200 -> "OK"
                            400 -> "Bad Request"
                            else -> "Bad Gateway"
                        }
                        val hdrs = mapOf(
                            "Cache-Control" to "no-store",
                            "Access-Control-Allow-Origin" to "https://$ASSET_HOST"
                        )
                        return WebResourceResponse(
                            "application/json",
                            "utf-8",
                            status,
                            reason,
                            hdrs,
                            ByteArrayInputStream(bytes)
                        )
                    }
                    return assetLoader.shouldInterceptRequest(uri)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val uri = request.url
                    if (uri.host == ASSET_HOST) {
                        val path = uri.path.orEmpty()
                        if (path.contains("/docs/user_guide")) {
                            val rel = path.substringAfter("/assets/", "docs/user_guide.html")
                            openGuideActivity(rel)
                            return true
                        }
                        return false
                    }
                    if (uri.scheme == "http" || uri.scheme == "https") {
                        openExternalUri(uri)
                        return true
                    }
                    return false
                }

                override fun onPageFinished(view: WebView, url: String) {
                    super.onPageFinished(view, url)
                    pageLoaded = true
                    val target = pendingNoteTarget
                    if (target != null) {
                        pendingNoteTarget = null
                        view.postDelayed({ dispatchOpenNote(target) }, 650L)
                    }
                }

                override fun onRenderProcessGone(
                    view: WebView,
                    detail: RenderProcessGoneDetail
                ): Boolean {
                    // Gracefully recover if Android's OS reclaims the WebView renderer while backgrounded
                    runOnUiThread { recoverWebView(view) }
                    return true
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView,
                    filePathCallback: ValueCallback<Array<Uri>>,
                    fileChooserParams: FileChooserParams
                ): Boolean {
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = filePathCallback
                    val pickIntent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        putExtra(
                            Intent.EXTRA_MIME_TYPES,
                            arrayOf("text/csv", "text/comma-separated-values", "application/json", "text/plain", "*/*")
                        )
                    }
                    return try {
                        openFileLauncher.launch(pickIntent)
                        true
                    } catch (_: Exception) {
                        this@MainActivity.filePathCallback = null
                        false
                    }
                }

                override fun onCreateWindow(
                    view: WebView,
                    isDialog: Boolean,
                    isUserGesture: Boolean,
                    resultMsg: Message?
                ): Boolean {
                    val hr = view.hitTestResult
                    val extra = hr.extra
                    if (!extra.isNullOrBlank()) {
                        val uri = Uri.parse(extra)
                        if (uri.host == ASSET_HOST && uri.path.orEmpty().contains("/docs/user_guide")) {
                            openGuideActivity(uri.path.orEmpty().substringAfter("/assets/", "docs/user_guide.html"))
                        } else {
                            openExternalUri(uri)
                        }
                    }
                    return false
                }
            }
        }
    }

    private fun recoverWebView(deadView: WebView) {
        if (isFinishing || isDestroyed) return
        pageLoaded = false
        rootView.removeView(deadView)
        try { deadView.destroy() } catch (_: Exception) {}
        webView = createConfiguredWebView()
        rootView.addView(webView)
        webView.loadUrl(START_URL)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val target = extractNoteTarget(intent) ?: return
        if (pageLoaded) {
            dispatchOpenNote(target)
        } else {
            pendingNoteTarget = target
        }
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        if (pageLoaded) {
            webView.post {
                webView.evaluateJavascript(
                    "window.__mtgOnAppResume && window.__mtgOnAppResume();",
                    null
                )
            }
        }
    }

    override fun onPause() {
        if (pageLoaded) {
            try {
                webView.evaluateJavascript(
                    "window.__mtgFlushStateFile && window.__mtgFlushStateFile();",
                    null
                )
            } catch (_: Exception) {
            }
        }
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        ioExecutor.shutdown()
        stateFileExecutor.shutdown()
        updateExecutor.shutdown()
        webView.destroy()
        super.onDestroy()
    }

    private fun dispatchStateFileCallback(reqId: String, payload: JSONObject) {
        val jsonStr = payload.toString()
        runOnUiThread {
            if (isFinishing || isDestroyed || !::webView.isInitialized) return@runOnUiThread
            val js = "window.__mtgOnAndroidStateFileResult && window.__mtgOnAndroidStateFileResult(" +
                "${JSONObject.quote(reqId)}, ${JSONObject.quote(jsonStr)});"
            webView.evaluateJavascript(js, null)
        }
    }

    private fun dispatchLanSyncCallback(reqId: String, payload: JSONObject) {
        val jsonStr = payload.toString()
        runOnUiThread {
            if (isFinishing || isDestroyed || !::webView.isInitialized) return@runOnUiThread
            val js = "window.__mtgOnAndroidLanSyncResult && window.__mtgOnAndroidLanSyncResult(" +
                "${JSONObject.quote(reqId)}, ${JSONObject.quote(jsonStr)});"
            webView.evaluateJavascript(js, null)
        }
    }

    private fun dispatchGitHubSyncCallback(reqId: String, payload: JSONObject) {
        val jsonStr = payload.toString()
        runOnUiThread {
            if (isFinishing || isDestroyed || !::webView.isInitialized) return@runOnUiThread
            val js = "window.__mtgOnAndroidGitHubSyncResult && window.__mtgOnAndroidGitHubSyncResult(" +
                "${JSONObject.quote(reqId)}, ${JSONObject.quote(jsonStr)});"
            webView.evaluateJavascript(js, null)
        }
    }

    private fun dispatchAppUpdateCallback(reqId: String, payload: JSONObject) {
        val jsonStr = payload.toString()
        runOnUiThread {
            if (isFinishing || isDestroyed || !::webView.isInitialized) return@runOnUiThread
            val js = "window.__mtgOnAndroidUpdateResult && window.__mtgOnAndroidUpdateResult(" +
                "${JSONObject.quote(reqId)}, ${JSONObject.quote(jsonStr)});"
            webView.evaluateJavascript(js, null)
        }
    }

    private fun dispatchAppUpdateProgress(reqId: String, downloaded: Long, total: Long, pct: Int) {
        runOnUiThread {
            if (isFinishing || isDestroyed || !::webView.isInitialized) return@runOnUiThread
            val js = "window.__mtgOnAndroidUpdateProgress && window.__mtgOnAndroidUpdateProgress(" +
                "${JSONObject.quote(reqId)}, $downloaded, $total, $pct);"
            webView.evaluateJavascript(js, null)
        }
    }

    private fun launchApkInstaller(apkFile: File): Boolean {
        return try {
            val contentUri = FileProvider.getUriForFile(
                this,
                "${packageName}.fileprovider",
                apkFile
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun extractNoteTarget(intent: Intent?): NoteTarget? {
        if (intent == null) return null
        val symId = intent.getStringExtra(NoteAlertScheduler.EXTRA_SYM_ID).orEmpty()
        val noteId = intent.getStringExtra(NoteAlertScheduler.EXTRA_NOTE_ID).orEmpty()
        val tf = intent.getStringExtra(NoteAlertScheduler.EXTRA_TF).orEmpty()
        if (symId.isBlank()) return null
        return NoteTarget(symId, noteId, tf)
    }

    private fun dispatchOpenNote(target: NoteTarget) {
        val js = "window.__mtgOpenNote && window.__mtgOpenNote(" +
            "${JSONObject.quote(target.symId)}, " +
            "${JSONObject.quote(target.noteId)}, " +
            "${JSONObject.quote(target.tf)});"
        webView.evaluateJavascript(js, null)
    }

    private fun openGuideActivity(relPath: String) {
        val intent = Intent(this, GuideActivity::class.java).apply {
            putExtra(GuideActivity.EXTRA_GUIDE_PATH, relPath)
        }
        startActivity(intent)
    }

    private fun openExternalUri(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: Exception) {
        }
    }

    private fun maybeRequestNotificationPermission() {
        if (notifPermissionPrompted || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) {
            notifPermissionPrompted = true
            requestNotifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    inner class AndroidJsBridge {
        @JavascriptInterface
        fun syncNoteAlerts(json: String) {
            val scheduled = NoteAlertScheduler.syncFromJson(applicationContext, json)
            if (scheduled > 0) {
                runOnUiThread { maybeRequestNotificationPermission() }
            }
        }

        @JavascriptInterface
        fun saveFile(filename: String, mimeType: String, content: String, isBase64: Boolean) {
            val safeName = filename.ifBlank { "export.dat" }
            val safeMime = mimeType.ifBlank { "application/octet-stream" }
            runOnUiThread {
                pendingSave = PendingSave(safeName, safeMime, content, isBase64)
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = safeMime
                    putExtra(Intent.EXTRA_TITLE, safeName)
                }
                try {
                    createFileLauncher.launch(intent)
                } catch (_: Exception) {
                    pendingSave = null
                    Toast.makeText(this@MainActivity, "Could not open file saver", Toast.LENGTH_SHORT).show()
                }
            }
        }

        @JavascriptInterface
        fun openGuide(relPath: String) {
            runOnUiThread { openGuideActivity(relPath) }
        }

        @JavascriptInterface
        fun setSystemBarTheme(theme: String) {
            runOnUiThread { applySystemBarAppearance(theme) }
        }

        @JavascriptInterface
        fun getLinkedStateFileInfo(): String {
            return StateFileSyncHelper.getLinkedInfo(applicationContext).toString()
        }

        @JavascriptInterface
        fun pickLinkedStateFile(reqId: String) {
            val safeId = reqId.ifBlank { "pick" }
            runOnUiThread {
                pendingLinkedReqId = safeId
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(
                        Intent.EXTRA_MIME_TYPES,
                        arrayOf("application/json", "text/plain", "*/*")
                    )
                    addFlags(
                        Intent.FLAG_GRANT_READ_URI_PERMISSION or
                            Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                    )
                }
                try {
                    pickLinkedStateLauncher.launch(intent)
                } catch (_: Exception) {
                    pendingLinkedReqId = null
                    dispatchStateFileCallback(
                        safeId,
                        JSONObject().put("ok", false).put("error", "picker_unavailable")
                    )
                }
            }
        }

        @JavascriptInterface
        fun createLinkedStateFile(reqId: String, suggestedName: String, initialContent: String) {
            val safeId = reqId.ifBlank { "create" }
            val safeName = suggestedName.ifBlank { "user_state.json" }
            runOnUiThread {
                pendingLinkedReqId = safeId
                pendingLinkedCreateContent = initialContent
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "application/json"
                    putExtra(Intent.EXTRA_TITLE, safeName)
                    addFlags(
                        Intent.FLAG_GRANT_READ_URI_PERMISSION or
                            Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                    )
                }
                try {
                    createLinkedStateLauncher.launch(intent)
                } catch (_: Exception) {
                    pendingLinkedReqId = null
                    pendingLinkedCreateContent = null
                    dispatchStateFileCallback(
                        safeId,
                        JSONObject().put("ok", false).put("error", "picker_unavailable")
                    )
                }
            }
        }

        @JavascriptInterface
        fun readLinkedStateFile(reqId: String) {
            val safeId = reqId.ifBlank { "read" }
            stateFileExecutor.execute {
                val res = StateFileSyncHelper.readLinkedFile(applicationContext)
                dispatchStateFileCallback(safeId, res)
            }
        }

        @JavascriptInterface
        fun writeLinkedStateFile(reqId: String, content: String) {
            val safeId = reqId.ifBlank { "write" }
            stateFileExecutor.execute {
                val res = StateFileSyncHelper.writeLinkedFile(applicationContext, content)
                dispatchStateFileCallback(safeId, res)
            }
        }

        @JavascriptInterface
        fun unlinkLinkedStateFile(): String {
            StateFileSyncHelper.clearLinkedUri(applicationContext)
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun getLanSyncConfig(): String {
            return LanSyncClient.getConfig(applicationContext).toString()
        }

        @JavascriptInterface
        fun saveLanSyncConfig(enabled: Boolean, url: String, token: String): String {
            return LanSyncClient.saveConfig(applicationContext, enabled, url, token).toString()
        }

        @JavascriptInterface
        fun clearLanSyncConfig(): String {
            return LanSyncClient.clearConfig(applicationContext).toString()
        }

        @JavascriptInterface
        fun lanSyncPing(reqId: String, url: String, token: String) {
            val safeId = reqId.ifBlank { "lan_ping" }
            stateFileExecutor.execute {
                val res = LanSyncClient.ping(applicationContext, url, token)
                dispatchLanSyncCallback(safeId, res)
            }
        }

        @JavascriptInterface
        fun lanSyncPull(reqId: String, sinceRev: Long) {
            val safeId = reqId.ifBlank { "lan_pull" }
            stateFileExecutor.execute {
                val res = LanSyncClient.pull(applicationContext, sinceRev)
                dispatchLanSyncCallback(safeId, res)
            }
        }

        @JavascriptInterface
        fun lanSyncPush(reqId: String, bodyJson: String) {
            val safeId = reqId.ifBlank { "lan_push" }
            stateFileExecutor.execute {
                val res = LanSyncClient.push(applicationContext, bodyJson)
                dispatchLanSyncCallback(safeId, res)
            }
        }

        @JavascriptInterface
        fun getGitHubSyncConfig(): String {
            return GitHubSyncClient.getConfig(applicationContext).toString()
        }

        @JavascriptInterface
        fun getGitHubSyncPairCode(): String {
            return GitHubSyncClient.getPairCode(applicationContext).toString()
        }

        @JavascriptInterface
        fun clearGitHubSyncConfig(): String {
            return GitHubSyncClient.clearConfig(applicationContext).toString()
        }

        @JavascriptInterface
        fun githubSyncConnect(reqId: String, token: String, repo: String, initialContent: String) {
            val safeId = reqId.ifBlank { "gh_connect" }
            stateFileExecutor.execute {
                val res = GitHubSyncClient.connect(applicationContext, token, repo, initialContent)
                dispatchGitHubSyncCallback(safeId, res)
            }
        }

        @JavascriptInterface
        fun githubSyncPull(reqId: String, useEtag: Boolean) {
            val safeId = reqId.ifBlank { "gh_pull" }
            stateFileExecutor.execute {
                val res = GitHubSyncClient.pull(applicationContext, useEtag)
                dispatchGitHubSyncCallback(safeId, res)
            }
        }

        @JavascriptInterface
        fun githubSyncPush(reqId: String, content: String, sha: String) {
            val safeId = reqId.ifBlank { "gh_push" }
            stateFileExecutor.execute {
                val res = GitHubSyncClient.push(applicationContext, content, sha)
                dispatchGitHubSyncCallback(safeId, res)
            }
        }

        @JavascriptInterface
        fun getAppVersionInfo(): String {
            return AppUpdateClient.getVersionSummary(applicationContext).toString()
        }

        @JavascriptInterface
        fun checkAppUpdate(reqId: String) {
            val safeId = reqId.ifBlank { "upd_chk" }
            updateExecutor.execute {
                val res = AppUpdateClient.checkForUpdate(applicationContext)
                dispatchAppUpdateCallback(safeId, res)
            }
        }

        @JavascriptInterface
        fun downloadAndInstallAppUpdate(reqId: String, apkUrl: String, expectedSha256: String) {
            val safeId = reqId.ifBlank { "upd_dl" }
            updateExecutor.execute {
                val outcome = AppUpdateClient.downloadApk(
                    applicationContext,
                    apkUrl,
                    expectedSha256
                ) { downloaded, total, pct ->
                    dispatchAppUpdateProgress(safeId, downloaded, total, pct)
                }
                if (!outcome.ok || outcome.apkFile == null) {
                    dispatchAppUpdateCallback(
                        safeId,
                        JSONObject().put("ok", false).put("error", outcome.error.ifEmpty { "Download failed" })
                    )
                    return@execute
                }
                val apkFile = outcome.apkFile
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    if (!packageManager.canRequestPackageInstalls()) {
                        pendingInstallApkPath = apkFile.absolutePath
                        try {
                            val permIntent = Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:$packageName")
                            )
                            unknownSourcesLauncher.launch(permIntent)
                            dispatchAppUpdateCallback(
                                safeId,
                                JSONObject()
                                    .put("ok", true)
                                    .put("launched", false)
                                    .put("needsPermission", true)
                                    .put("sizeBytes", outcome.sizeBytes)
                            )
                        } catch (_: Exception) {
                            pendingInstallApkPath = null
                            dispatchAppUpdateCallback(
                                safeId,
                                JSONObject().put("ok", false).put("error", "Enable 'Install unknown apps' in Android Settings to install updates")
                            )
                        }
                        return@runOnUiThread
                    }
                    val okLaunch = launchApkInstaller(apkFile)
                    dispatchAppUpdateCallback(
                        safeId,
                        JSONObject()
                            .put("ok", okLaunch)
                            .put("launched", okLaunch)
                            .put("needsPermission", false)
                            .put("sizeBytes", outcome.sizeBytes)
                            .put("error", if (okLaunch) "" else "Could not open Android package installer")
                    )
                }
            }
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            val clean = url.trim()
            if (clean.startsWith("https://")) {
                runOnUiThread { openExternalUri(Uri.parse(clean)) }
            }
        }
    }

    private fun applySystemBarAppearance(theme: String) {
        val nightMode = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        val useDark = when (theme.lowercase(Locale.US)) {
            "dark" -> true
            "light" -> false
            else -> nightMode
        }
        if (::rootView.isInitialized) {
            rootView.setBackgroundColor(if (useDark) 0xFF14171C.toInt() else 0xFFFFFFFF.toInt())
        }
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = !useDark
        controller.isAppearanceLightNavigationBars = !useDark
    }
}
