package nl.kookhulp.app

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Log
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors

private const val CANCELLED = "{\"result\": false}"
private const val FAILED = "{\"error\": \"failed\"}"
private val CAMERA = arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)

/**
 * Files that the user sends to someone, keeps or opens, and the camera for barcodes. Make
 * this with the activity.
 */
class Files(
    private val activity: ComponentActivity,
    private val onAnswer: (id: Int, answer: String) -> Unit,
) {
    /** Reading from something like Google Drive can take a while. */
    private val executor = Executors.newSingleThreadExecutor()

    /** The question of the page that the open screen is for. */
    private var question = 0
    private var chosen: ValueCallback<Array<Uri>>? = null

    private val save: ActivityResultLauncher<String> = activity.registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/octet-stream"),
    ) { uri -> if (uri == null) answer(CANCELLED) else writeBackup(uri) }

    private val open: ActivityResultLauncher<Array<String>> = activity.registerForActivityResult(
        ActivityResultContracts.OpenDocument(),
    ) { uri -> if (uri == null) answer(CANCELLED) else readBackup(uri) }

    private val choose: ActivityResultLauncher<Array<String>> = activity.registerForActivityResult(
        ActivityResultContracts.OpenDocument(),
    ) { uri ->
        chosen?.onReceiveValue(if (uri == null) null else arrayOf(uri))
        chosen = null
    }

    /** What the page wants to do with the camera, while the user decides. */
    private var filming: PermissionRequest? = null

    private val askCamera: ActivityResultLauncher<String> = activity.registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { allowed ->
        filming?.let { if (allowed) it.grant(CAMERA) else it.deny() }
        filming = null
    }

    /** For the page itself, when it asks for a file or the camera. */
    val chooser = object : WebChromeClient() {
        /** Only our own page opens in this app, and it needs nothing but the picture. */
        override fun onPermissionRequest(request: PermissionRequest) {
            val known = activity.checkSelfPermission(Manifest.permission.CAMERA)
            if (!request.resources.contentEquals(CAMERA)) {
                request.deny()
            } else if (known == PackageManager.PERMISSION_GRANTED) {
                request.grant(CAMERA)
            } else {
                filming?.deny()
                filming = request
                askCamera.launch(Manifest.permission.CAMERA)
            }
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) {
            if (filming === request) {
                filming = null
            }
        }

        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            params: FileChooserParams,
        ): Boolean {
            chosen?.onReceiveValue(null)
            chosen = callback
            return try {
                choose.launch(arrayOf("*/*"))
                true
            } catch (_: ActivityNotFoundException) {
                chosen = null
                false
            }
        }
    }

    fun share(name: String, text: String) {
        val folder = File(activity.cacheDir, "shared")
        folder.deleteRecursively()
        folder.mkdirs()
        val file = File(folder, File(name).name)
        file.writeText(text)
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", file)
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        // This is what gives the other app access.
        send.clipData = ClipData.newRawUri(file.name, uri)
        activity.startActivity(Intent.createChooser(send, null))
    }

    fun saveBackup(id: Int, name: String) = launch(id) { save.launch(name) }

    fun restoreBackup(id: Int) = launch(id) { open.launch(arrayOf("*/*")) }

    private fun launch(id: Int, start: () -> Unit) {
        question = id
        try {
            start()
        } catch (_: ActivityNotFoundException) {
            answer(FAILED)
        }
    }

    private fun answer(answer: String) = onAnswer(question, answer)

    private fun writeBackup(uri: Uri) {
        val id = question
        val copy = temporary()
        Kookhulp.backup(activity, copy) { answer ->
            executor.execute {
                onAnswer(id, if (transfer { copyTo(copy, uri) }) answer else FAILED)
                copy.delete()
            }
        }
    }

    private fun readBackup(uri: Uri) {
        val id = question
        val copy = temporary()
        executor.execute {
            if (!transfer { copyFrom(uri, copy) }) {
                copy.delete()
                onAnswer(id, FAILED)
                return@execute
            }
            Kookhulp.restore(activity, copy) { answer ->
                copy.delete()
                onAnswer(id, answer)
            }
        }
    }

    /** A name for a file that does not exist yet. */
    private fun temporary() = File(activity.cacheDir, "backup-${System.nanoTime()}.db")

    private fun copyTo(file: File, uri: Uri) {
        // "wt": a file that is there already can be longer.
        val output = activity.contentResolver.openOutputStream(uri, "wt")
            ?: throw IOException("Cannot write")
        output.use { file.inputStream().use { input -> input.copyTo(it) } }
    }

    private fun copyFrom(uri: Uri, file: File) {
        val input = activity.contentResolver.openInputStream(uri)
            ?: throw IOException("Cannot read")
        input.use { file.outputStream().use { output -> it.copyTo(output) } }
    }

    private fun transfer(action: () -> Unit): Boolean =
        try {
            action()
            true
        } catch (err: Exception) {
            // The app that has the file can do anything here.
            Log.e("Kookhulp", "Cannot copy", err)
            false
        }
}
