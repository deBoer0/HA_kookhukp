package nl.kookhulp.app

import android.util.Base64
import android.util.Log
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

private const val MAX_SIZE = 5_000_000
private const val MAX_REDIRECTS = 8

/** Gets a page of a website, like webpage.py does in Home Assistant. */
object WebPage {
    private class Refused(val code: String) : Exception(code)

    /** Apart from the database, which has to go on while a site is slow. */
    private val executor = Executors.newSingleThreadExecutor()

    fun read(address: String, onAnswer: (String) -> Unit) = executor.execute {
        val answer = JSONObject()
        try {
            answer.put("result", get(address))
        } catch (err: Refused) {
            answer.put("error", err.code)
        } catch (err: Exception) {
            // No reception, a wrong address, or anything that a site can do.
            Log.w("Kookhulp", "Cannot read the page", err)
            answer.put("error", "page_unreachable")
        }
        onAnswer(answer.toString())
    }

    private fun get(address: String): JSONObject {
        var url = URL(address)
        repeat(MAX_REDIRECTS) {
            if (url.protocol != "https") {
                throw IOException("Not a website")
            }
            val connection = url.openConnection() as HttpURLConnection
            try {
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 10_000
                connection.readTimeout = 15_000
                connection.setRequestProperty("User-Agent", "Mozilla/5.0 (compatible; Kookhulp)")
                connection.setRequestProperty("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5")
                connection.setRequestProperty("Accept-Language", "nl,en;q=0.7")
                when (connection.responseCode) {
                    200 -> return page(connection)
                    301, 302, 303, 307, 308 -> {
                        val target = URL(url, connection.getHeaderField("Location") ?: "").toString()
                        url = URL(target.replaceFirst(Regex("^http:"), "https:"))
                    }
                    404, 410 -> throw Refused("page_missing")
                    401, 402, 403, 405, 406, 429, 451, 503 -> throw Refused("page_blocked")
                    else -> throw IOException("Status ${connection.responseCode}")
                }
            } finally {
                connection.disconnect()
            }
        }
        throw IOException("Too many redirects")
    }

    private fun page(connection: HttpURLConnection): JSONObject {
        val body = ByteArrayOutputStream()
        connection.inputStream.use { input ->
            val buffer = ByteArray(65536)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) {
                    break
                }
                body.write(buffer, 0, count)
                if (body.size() > MAX_SIZE) {
                    throw Refused("no_recipe")
                }
            }
        }
        return JSONObject()
            .put("body", Base64.encodeToString(body.toByteArray(), Base64.NO_WRAP))
            .put("content_type", connection.contentType ?: "")
    }
}
