package com.mytradinggears.app

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONArray
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object NoteAlertScheduler {
    const val CHANNEL_ID = "mtg_note_alerts"
    private const val PREFS_NAME = "mtg_note_alerts_prefs"
    private const val KEY_ALERTS_JSON = "alerts_json"
    private const val KEY_SCHEDULED_IDS = "scheduled_ids"

    const val EXTRA_ALERT_ID = "extra_alert_id"
    const val EXTRA_SYM_ID = "extra_sym_id"
    const val EXTRA_LABEL = "extra_label"
    const val EXTRA_TF = "extra_tf"
    const val EXTRA_NOTE_ID = "extra_note_id"
    const val EXTRA_TEXT = "extra_text"
    const val EXTRA_AT_MS = "extra_at_ms"

    fun ensureChannel(context: Context) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val ch = NotificationChannel(
            CHANNEL_ID,
            context.getString(R.string.notif_channel_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.notif_channel_desc)
            enableVibration(true)
        }
        nm.createNotificationChannel(ch)
    }

    fun requestCodeFor(alertId: String): Int {
        val code = alertId.hashCode() and 0x7fffffff
        return if (code == 0) 1 else code
    }

    fun formatLocalTime(atMs: Long): String {
        return try {
            SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.getDefault()).format(Date(atMs))
        } catch (_: Exception) {
            ""
        }
    }

    fun syncFromJson(context: Context, rawJson: String): Int {
        ensureChannel(context)
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val prevIds = prefs.getStringSet(KEY_SCHEDULED_IDS, emptySet())?.toSet() ?: emptySet()
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager

        val parsed = try {
            JSONArray(rawJson)
        } catch (_: Exception) {
            JSONArray()
        }

        val now = System.currentTimeMillis()
        val nextIds = LinkedHashSet<String>()
        val kept = JSONArray()
        var scheduledCount = 0

        for (i in 0 until parsed.length()) {
            val obj = parsed.optJSONObject(i) ?: continue
            val id = obj.optString("id", "").trim()
            val atMs = obj.optLong("atMs", 0L)
            if (id.isEmpty() || atMs <= now) continue
            nextIds.add(id)
            kept.put(obj)
            if (am != null) {
                val pi = buildAlarmPendingIntent(
                    context = context,
                    id = id,
                    symId = obj.optString("symId", ""),
                    label = obj.optString("label", ""),
                    tf = obj.optString("tf", "1D"),
                    noteId = obj.optString("noteId", ""),
                    text = obj.optString("text", ""),
                    atMs = atMs
                )
                scheduleAlarmCompat(am, atMs, pi)
                scheduledCount++
            }
        }

        if (am != null) {
            for (oldId in prevIds) {
                if (oldId !in nextIds) {
                    val cancelIntent = Intent(context, NoteAlertReceiver::class.java).apply {
                        action = "com.mytradinggears.app.NOTE_ALERT_$oldId"
                    }
                    val pi = PendingIntent.getBroadcast(
                        context,
                        requestCodeFor(oldId),
                        cancelIntent,
                        PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
                    )
                    if (pi != null) {
                        am.cancel(pi)
                        pi.cancel()
                    }
                }
            }
        }

        prefs.edit()
            .putString(KEY_ALERTS_JSON, kept.toString())
            .putStringSet(KEY_SCHEDULED_IDS, nextIds)
            .apply()

        return scheduledCount
    }

    fun rescheduleSaved(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_ALERTS_JSON, null) ?: return
        syncFromJson(context, raw)
    }

    private fun buildAlarmPendingIntent(
        context: Context,
        id: String,
        symId: String,
        label: String,
        tf: String,
        noteId: String,
        text: String,
        atMs: Long
    ): PendingIntent {
        val intent = Intent(context, NoteAlertReceiver::class.java).apply {
            action = "com.mytradinggears.app.NOTE_ALERT_$id"
            putExtra(EXTRA_ALERT_ID, id)
            putExtra(EXTRA_SYM_ID, symId)
            putExtra(EXTRA_LABEL, label)
            putExtra(EXTRA_TF, tf)
            putExtra(EXTRA_NOTE_ID, noteId)
            putExtra(EXTRA_TEXT, text)
            putExtra(EXTRA_AT_MS, atMs)
        }
        return PendingIntent.getBroadcast(
            context,
            requestCodeFor(id),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun scheduleAlarmCompat(am: AlarmManager, atMs: Long, pi: PendingIntent) {
        val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
        if (canExact) {
            try {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
                return
            } catch (_: SecurityException) {
                // Fall back to inexact alarm if exact alarms are restricted on this device.
            }
        }
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
    }
}
