package nl.kookhulp.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Color
import android.os.Bundle
import android.provider.Settings
import android.view.ViewGroup.LayoutParams
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader

private const val HOST = WebViewAssetLoader.DEFAULT_DOMAIN

/** Shows the screens, which are a web page inside the app. */
class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private val onChanged: (String) -> Unit = { call("kookhulpChanged($it)") }

    private val files = Files(this) { id, answer -> call("kookhulpAnswer($id, $answer)") }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val debuggable = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        WebView.setWebContentsDebuggingEnabled(debuggable)
        web = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            webViewClient = Client()
            webChromeClient = files.chooser
            addJavascriptInterface(Bridge(), "kookhulpAndroid")
        }
        val root = FrameLayout(this)
        root.addView(web, LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
        setContentView(root)
        // Keep clear of the bars of Android and of the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        onBackPressedDispatcher.addCallback(this) {
            if (web.canGoBack()) web.goBack() else moveTaskToBack(true)
        }
        Kookhulp.onChanged = onChanged
        web.loadUrl("https://$HOST/assets/app/android.html")
        if (savedInstanceState == null && Reminders.mustAskPermission(this)) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 0)
        }
    }

    override fun onDestroy() {
        if (Kookhulp.onChanged === onChanged) {
            Kookhulp.onChanged = null
        }
        web.destroy()
        super.onDestroy()
    }

    private fun call(script: String) = runOnUiThread {
        if (!isDestroyed) {
            web.evaluateJavascript(script, null)
        }
    }

    private inner class Client : WebViewClient() {
        private val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this@MainActivity))
            .build()

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
            loader.shouldInterceptRequest(request.url)

        /** Only the app itself opens here. The source of a recipe goes to the browser. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            if (url.host == HOST) {
                return false
            }
            if (url.scheme == "https" || url.scheme == "http") {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, url))
                } catch (_: ActivityNotFoundException) {
                    // Without a browser there is nothing to open it with.
                }
            }
            return true
        }
    }

    /** What the page can call; see local.ts. This runs on a thread of the page. */
    inner class Bridge {
        @JavascriptInterface
        fun ask(id: Int, message: String) =
            Kookhulp.ask(this@MainActivity, message) { call("kookhulpAnswer($id, $it)") }

        @JavascriptInterface
        fun notificationsAllowed(): Boolean = Reminders.allowed(this@MainActivity)

        @JavascriptInterface
        fun openNotificationSettings() = startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, packageName),
        )

        @JavascriptInterface
        fun shareFile(name: String, text: String) = files.share(name, text)

        @JavascriptInterface
        fun readPage(id: Int, url: String) =
            WebPage.read(url) { call("kookhulpAnswer($id, $it)") }

        @JavascriptInterface
        fun saveBackup(id: Int, name: String) = runOnUiThread { files.saveBackup(id, name) }

        @JavascriptInterface
        fun restoreBackup(id: Int) = runOnUiThread { files.restoreBackup(id) }
    }
}
