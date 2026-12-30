package com.mytradinggears.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.io.OutputStream
import java.security.MessageDigest

/**
 * Persistent Android Storage Access Framework (SAF) helper for Option C:
 * auto-syncing `user_state.json` via a Google Drive, Syncthing, or local synced file.
 * Market candle caches are never read or written here.
 */
object StateFileSyncHelper {
    private const val PREFS_NAME = "mtg_state_file_sync"
    private const val KEY_URI = "linked_uri"
    private const val KEY_NAME = "linked_name"
    private const val MAX_READ_BYTES = 16 * 1024 * 1024 // 16 MB safety guard

    data class DocMeta(val name: String, val lastModified: Long, val size: Long)

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getStoredUri(context: Context): Uri? {
        val raw = prefs(context).getString(KEY_URI, null)?.trim().orEmpty()
        if (raw.isEmpty()) return null
        return try {
            Uri.parse(raw)
        } catch (_: Exception) {
            null
        }
    }

    fun getStoredName(context: Context): String {
        return prefs(context).getString(KEY_NAME, null)?.takeIf { it.isNotBlank() } ?: "user_state.json"
    }

    fun getPermissionFlags(context: Context, uri: Uri): Pair<Boolean, Boolean> {
        return try {
            val perms = context.contentResolver.persistedUriPermissions
            val match = perms.firstOrNull { it.uri == uri }
            if (match != null) {
                Pair(match.isReadPermission, match.isWritePermission)
            } else {
                Pair(false, false)
            }
        } catch (_: Exception) {
            Pair(false, false)
        }
    }

    fun getLinkedInfo(context: Context): JSONObject {
        val uri = getStoredUri(context)
        val name = getStoredName(context)
        val obj = JSONObject()
        if (uri == null) {
            obj.put("linked", false)
            obj.put("uri", "")
            obj.put("name", "")
            obj.put("hasRead", false)
            obj.put("hasWrite", false)
            return obj
        }
        val (hasRead, hasWrite) = getPermissionFlags(context, uri)
        obj.put("linked", true)
        obj.put("uri", uri.toString())
        obj.put("name", name)
        obj.put("hasRead", hasRead)
        obj.put("hasWrite", hasWrite)
        return obj
    }

    fun takePersistablePermissions(context: Context, uri: Uri): Pair<Boolean, Boolean> {
        val cr = context.contentResolver
        val rwFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        try {
            cr.takePersistableUriPermission(uri, rwFlags)
        } catch (_: Exception) {
            // Some providers only grant read when WRITE flag is rejected — try READ alone so caller sees exact flags
            try {
                cr.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (_: Exception) {
            }
        }
        return getPermissionFlags(context, uri)
    }

    fun isEmptyOrValidJsonObject(text: String): Boolean {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return true
        return try {
            JSONObject(trimmed)
            true
        } catch (_: Exception) {
            false
        }
    }

    fun saveLinkedUri(context: Context, uri: Uri, displayName: String) {
        val prev = getStoredUri(context)
        if (prev != null && prev != uri) {
            releaseUriPermissionQuietly(context, prev)
        }
        val safeName = displayName.ifBlank { "user_state.json" }
        prefs(context).edit()
            .putString(KEY_URI, uri.toString())
            .putString(KEY_NAME, safeName)
            .apply()
    }

    fun clearLinkedUri(context: Context) {
        val prev = getStoredUri(context)
        if (prev != null) {
            releaseUriPermissionQuietly(context, prev)
        }
        prefs(context).edit()
            .remove(KEY_URI)
            .remove(KEY_NAME)
            .apply()
    }

    private fun releaseUriPermissionQuietly(context: Context, uri: Uri) {
        try {
            context.contentResolver.releasePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            )
        } catch (_: Exception) {
        }
    }

    fun queryMeta(context: Context, uri: Uri, fallbackName: String = "user_state.json"): DocMeta {
        var name = fallbackName.ifBlank { "user_state.json" }
        var lastMod = 0L
        var size = -1L
        val cols = arrayOf(
            OpenableColumns.DISPLAY_NAME,
            OpenableColumns.SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        )
        try {
            context.contentResolver.query(uri, cols, null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val idxName = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idxName >= 0 && !c.isNull(idxName)) {
                        val n = c.getString(idxName)
                        if (!n.isNullOrBlank()) name = n
                    }
                    val idxSize = c.getColumnIndex(OpenableColumns.SIZE)
                    if (idxSize >= 0 && !c.isNull(idxSize)) {
                        size = c.getLong(idxSize)
                    }
                    val idxMod = c.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                    if (idxMod >= 0 && !c.isNull(idxMod)) {
                        lastMod = c.getLong(idxMod)
                    }
                }
            }
        } catch (_: Exception) {
            // Fall back to querying only OpenableColumns if provider rejects COLUMN_LAST_MODIFIED
            try {
                context.contentResolver.query(
                    uri,
                    arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                    null,
                    null,
                    null
                )?.use { c ->
                    if (c.moveToFirst()) {
                        val idxName = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        if (idxName >= 0 && !c.isNull(idxName)) {
                            val n = c.getString(idxName)
                            if (!n.isNullOrBlank()) name = n
                        }
                        val idxSize = c.getColumnIndex(OpenableColumns.SIZE)
                        if (idxSize >= 0 && !c.isNull(idxSize)) {
                            size = c.getLong(idxSize)
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }
        return DocMeta(name, lastMod, size)
    }

    private fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        val sb = StringBuilder(digest.size * 2)
        for (b in digest) {
            sb.append(String.format("%02x", b))
        }
        return sb.toString()
    }

    private fun openTruncatingOutputStream(context: Context, uri: Uri): OutputStream? {
        val cr = context.contentResolver
        for (mode in listOf("wt", "rwt", "w")) {
            try {
                val os = cr.openOutputStream(uri, mode)
                if (os != null) return os
            } catch (_: Exception) {
            }
        }
        return cr.openOutputStream(uri)
    }

    fun readLinkedFile(context: Context, explicitUri: Uri? = null): JSONObject {
        val uri = explicitUri ?: getStoredUri(context)
        val fallbackName = getStoredName(context)
        if (uri == null) {
            return JSONObject().put("ok", false).put("error", "not_linked")
        }
        val meta = queryMeta(context, uri, fallbackName)
        return try {
            val stream = context.contentResolver.openInputStream(uri)
                ?: return JSONObject()
                    .put("ok", false)
                    .put("error", "open_failed")
                    .put("name", meta.name)
            val baos = ByteArrayOutputStream()
            stream.use { input ->
                val buf = ByteArray(16384)
                var total = 0
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    total += n
                    if (total > MAX_READ_BYTES) {
                        return JSONObject()
                            .put("ok", false)
                            .put("error", "file_too_large")
                            .put("name", meta.name)
                    }
                    baos.write(buf, 0, n)
                }
            }
            val bytes = baos.toByteArray()
            val text = bytes.toString(Charsets.UTF_8)
            val hash = sha256Hex(bytes)
            val (hasRead, hasWrite) = getPermissionFlags(context, uri)
            JSONObject()
                .put("ok", true)
                .put("uri", uri.toString())
                .put("name", meta.name)
                .put("lastModified", meta.lastModified)
                .put("size", bytes.size.toLong())
                .put("hash", hash)
                .put("hasRead", hasRead)
                .put("hasWrite", hasWrite)
                .put("content", text)
        } catch (_: SecurityException) {
            JSONObject()
                .put("ok", false)
                .put("error", "permission_denied")
                .put("name", meta.name)
        } catch (_: FileNotFoundException) {
            JSONObject()
                .put("ok", false)
                .put("error", "not_found")
                .put("name", meta.name)
        } catch (e: Exception) {
            JSONObject()
                .put("ok", false)
                .put("error", e.message ?: "read_error")
                .put("name", meta.name)
        }
    }

    fun writeLinkedFile(context: Context, content: String, explicitUri: Uri? = null): JSONObject {
        val uri = explicitUri ?: getStoredUri(context)
        val fallbackName = getStoredName(context)
        if (uri == null) {
            return JSONObject().put("ok", false).put("error", "not_linked")
        }
        val bytes = content.toByteArray(Charsets.UTF_8)
        return try {
            val os = openTruncatingOutputStream(context, uri)
                ?: return JSONObject()
                    .put("ok", false)
                    .put("error", "open_write_failed")
                    .put("name", fallbackName)
            os.use { out ->
                out.write(bytes)
                out.flush()
            }
            val meta = queryMeta(context, uri, fallbackName)
            val hash = sha256Hex(bytes)
            val (hasRead, hasWrite) = getPermissionFlags(context, uri)
            JSONObject()
                .put("ok", true)
                .put("uri", uri.toString())
                .put("name", meta.name)
                .put("lastModified", meta.lastModified)
                .put("size", bytes.size.toLong())
                .put("hash", hash)
                .put("hasRead", hasRead)
                .put("hasWrite", hasWrite)
        } catch (_: SecurityException) {
            JSONObject()
                .put("ok", false)
                .put("error", "permission_denied")
                .put("name", fallbackName)
        } catch (e: Exception) {
            JSONObject()
                .put("ok", false)
                .put("error", e.message ?: "write_error")
                .put("name", fallbackName)
        }
    }
}
