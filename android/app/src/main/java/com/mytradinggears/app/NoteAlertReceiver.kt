package com.mytradinggears.app

import android.Manifest
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

class NoteAlertReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        NoteAlertScheduler.ensureChannel(context)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val nm = NotificationManagerCompat.from(context)
        if (!nm.areNotificationsEnabled()) return

        val alertId = intent.getStringExtra(NoteAlertScheduler.EXTRA_ALERT_ID).orEmpty()
        val symId = intent.getStringExtra(NoteAlertScheduler.EXTRA_SYM_ID).orEmpty()
        val label = intent.getStringExtra(NoteAlertScheduler.EXTRA_LABEL).orEmpty().ifBlank { symId }
        val tf = intent.getStringExtra(NoteAlertScheduler.EXTRA_TF).orEmpty().ifBlank { "1D" }
        val noteId = intent.getStringExtra(NoteAlertScheduler.EXTRA_NOTE_ID).orEmpty()
        val text = intent.getStringExtra(NoteAlertScheduler.EXTRA_TEXT).orEmpty().ifBlank { "Chart note reminder" }
        val atMs = intent.getLongExtra(NoteAlertScheduler.EXTRA_AT_MS, System.currentTimeMillis())

        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(NoteAlertScheduler.EXTRA_SYM_ID, symId)
            putExtra(NoteAlertScheduler.EXTRA_NOTE_ID, noteId)
            putExtra(NoteAlertScheduler.EXTRA_TF, tf)
        }
        val notifId = NoteAlertScheduler.requestCodeFor(alertId.ifBlank { "${symId}_${noteId}_$atMs" })
        val contentPi = PendingIntent.getActivity(
            context,
            notifId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val timeStr = NoteAlertScheduler.formatLocalTime(atMs)
        val title = if (label.isNotBlank()) "Note Alert · $label ($tf)" else "Note Alert"
        val fullBody = if (timeStr.isNotBlank()) "$text\n$timeStr" else text

        val notification = NotificationCompat.Builder(context, NoteAlertScheduler.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_alert)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(fullBody))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(contentPi)
            .build()

        nm.notify(notifId, notification)
    }
}
