package nl.kookhulp.app

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import org.json.JSONObject

private const val CHANNEL = "thaw"
private const val ID = 1
private const val ACTION_THAWED = "nl.kookhulp.app.THAWED"
private const val ACTION_CHECK = "nl.kookhulp.app.CHECK"

/** The notifications about the freezer. What they say and when comes from Python. */
object Reminders {
    fun allowed(context: Context): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java)
        createChannel(manager)
        return manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(CHANNEL).importance !=
            NotificationManager.IMPORTANCE_NONE
    }

    fun mustAskPermission(context: Context) =
        Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED

    /** Do what an answer of Python says about notifications. */
    fun update(context: Context, reply: JSONObject) {
        val manager = context.getSystemService(NotificationManager::class.java)
        createChannel(manager)
        val clear = reply.getJSONArray("clear")
        for (index in 0 until clear.length()) {
            manager.cancel(clear.getString(index), ID)
        }
        val show = reply.getJSONArray("show")
        for (index in 0 until show.length()) {
            val row = show.getJSONObject(index)
            // A newer message about the same meal takes the place of this one.
            manager.notify(row.getString("meal_id"), ID, notification(context, row))
        }
        setAlarm(context, if (reply.isNull("next_check")) null else reply.getLong("next_check"))
    }

    private fun notification(context: Context, row: JSONObject): Notification {
        val open = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val text = row.getString("text")
        val builder = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(context.getColor(R.color.brand))
            .setContentTitle(row.getString("title"))
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setContentIntent(open)
            .setAutoCancel(true)
        if (row.getBoolean("button")) {
            val meal = Uri.fromParts("meal", row.getString("meal_id"), null)
            val thawed = PendingIntent.getBroadcast(
                context,
                0,
                Intent(ACTION_THAWED, meal, context, ReminderReceiver::class.java)
                    .addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
                PendingIntent.FLAG_IMMUTABLE,
            )
            builder.addAction(Notification.Action.Builder(null, "Ligt eruit", thawed).build())
        } else {
            builder.setOnlyAlertOnce(true)
        }
        return builder.build()
    }

    private fun createChannel(manager: NotificationManager) =
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, "Ontdooien", NotificationManager.IMPORTANCE_HIGH),
        )

    private fun setAlarm(context: Context, moment: Long?) {
        val manager = context.getSystemService(AlarmManager::class.java)
        val check = PendingIntent.getBroadcast(
            context,
            0,
            Intent(ACTION_CHECK, null, context, ReminderReceiver::class.java)
                .addFlags(Intent.FLAG_RECEIVER_FOREGROUND),
            PendingIntent.FLAG_IMMUTABLE,
        )
        if (moment == null) {
            manager.cancel(check)
        } else if (Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms()) {
            manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, moment, check)
        } else {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, moment, check)
        }
    }
}

/** Runs when an alarm goes off, after a restart, and for the button on a reminder. */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        // The phone must not fall asleep again before the notification is there.
        val lock = context.getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "kookhulp:reminder")
        lock.acquire(60_000)
        val done = {
            if (lock.isHeld) {
                lock.release()
            }
            pending.finish()
        }
        val meal = intent.data?.schemeSpecificPart
        if (intent.action == ACTION_THAWED && meal != null) {
            Kookhulp.thawed(context, meal, done)
        } else {
            Kookhulp.check(context, done)
        }
    }
}
