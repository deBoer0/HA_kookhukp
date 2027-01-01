package nl.kookhulp.app

import android.content.Context
import android.util.Log
import com.chaquo.python.PyObject
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import org.json.JSONObject
import java.io.File
import java.util.TimeZone
import java.util.concurrent.Executors

/** The part in Python, which has the database. See kookhulp_local.py. */
object Kookhulp {
    private const val TAG = "Kookhulp"

    /** One thread, so that only one call runs at a time. */
    private val executor = Executors.newSingleThreadExecutor()
    private var local: PyObject? = null

    /** Gets what the button on a reminder changes, while the app is open. */
    @Volatile
    var onChanged: ((String) -> Unit)? = null

    /** Answer a question of the app. */
    fun ask(context: Context, message: String, onAnswer: (String) -> Unit) =
        run(context, "handle", message) { onAnswer(answer(it)) }

    /** Write a copy of everything to a new file. */
    fun backup(context: Context, file: File, onAnswer: (String) -> Unit) =
        run(context, "backup", file.path) { onAnswer(answer(it)) }

    /** Use the copy in this file instead of what is here now. */
    fun restore(context: Context, file: File, onAnswer: (String) -> Unit) =
        run(context, "restore", file.path) { onAnswer(answer(it)) }

    /** What the page gets to know of an answer. */
    private fun answer(reply: JSONObject?): String {
        val answer = JSONObject()
        when {
            reply == null -> answer.put("error", "failed")
            reply.has("error") -> answer.put("error", reply.get("error"))
            else -> answer.put("result", reply.get("result"))
        }
        return answer.toString()
    }

    /** Show the reminders that are due, and set the alarm for the next. */
    fun check(context: Context, onDone: () -> Unit) = run(context, "check") { onDone() }

    /** Someone took out of the freezer what this meal needs. */
    fun thawed(context: Context, mealId: String, onDone: () -> Unit) =
        run(context, "thawed", mealId) { reply ->
            reply?.let { onChanged?.invoke(it.get("changes").toString()) }
            onDone()
        }

    private fun run(
        context: Context,
        method: String,
        vararg values: String,
        onReply: (JSONObject?) -> Unit,
    ) {
        val app = context.applicationContext
        executor.execute {
            val reply = try {
                val zone = TimeZone.getDefault().id
                JSONObject(open(app).callAttr(method, *values, zone).toString())
            } catch (err: Exception) {
                Log.e(TAG, "$method failed", err)
                null
            }
            try {
                reply?.let { Reminders.update(app, it) }
            } catch (err: Exception) {
                Log.e(TAG, "Reminders failed", err)
            }
            onReply(reply)
        }
    }

    private fun open(context: Context): PyObject =
        local ?: run {
            if (!Python.isStarted()) {
                Python.start(AndroidPlatform(context))
            }
            val path = File(context.filesDir, "kookhulp/kookhulp.db").path
            Python.getInstance().getModule("kookhulp_local").callAttr("Local", path)
                .also { local = it }
        }
}
