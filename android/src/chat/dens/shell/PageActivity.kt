package chat.dens.shell

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import java.net.HttpURLConnection
import java.net.URL

// PageActivity shows Dens's page, which the service serves on loopback, in
// a WebView with no JavaScript bridge: the page talks to the service
// alone, as in a desktop browser, and the shell answers only what the
// WebView asks of the app. The WebView stays on the page: every other
// address opens in the phone's browser, but YouTube's player in its frame.
// The page gets the microphone for its calls, and while it has it, the
// activity holds it as shown, whatever the screen does. A notification's
// tap opens the page at its message. Back walks the page's history
// down to Home, its root, then leaves the page. The status and
// navigation bars take the page's background, with icons to match, so
// they follow its theme, the phone's light or dark or one the member
// picks. What the page plays full screen turns with the phone.
// While the page plays another of the member's devices' sound,
// the activity holds it as shown, as for a call, and as the member first
// wants Relay, it asks Android to let the app reach its network.
// A share from another app tells the page what it holds, which the page's
// share picker asks for (see Share).
class PageActivity : Activity() {
    private companion object {
        const val FILES = 1
        const val MIC = 2
        const val NOTIFY_ASK = 3
        const val LOCAL_ASK = 4
        const val CAMERA_ASK = 5
        // The saved state's share: that the intent the activity was made
        // with is taken, and a share no page has been told of yet, its
        // files, their ID and its text.
        const val SHARE_TAKEN = "share.taken"
        const val SHARE_FILES = "share.files"
        const val SHARE_ID = "share.id"
        const val UNTOLD_FILES = "share.untold.files"
        const val UNTOLD_TEXT = "share.untold.text"
    }

    private lateinit var root: FrameLayout
    private var web: HeldWebView? = null
    // The page's request for the microphone, while Android asks the member
    // for it.
    private var micAsk: PermissionRequest? = null
    // cameraAsk is the page's ask for the camera, to scan a sign-in's code,
    // while Android asks the member.
    private var cameraAsk: PermissionRequest? = null
    // asking is whether Android is asking the member for a permission the
    // activity asked for, which takes one request at a time.
    private var asking = false
    // What shows over the page, or instead of it: Dens starting, or why it
    // can't show the page.
    private var note: View? = null
    // The page's origin, once the WebView has it, and whether its last load
    // failed, as when Dens started again under it.
    private var origin: Uri? = null
    // target is where a notification's tap asks the page to open, until
    // it's loaded; started is whether the activity shows.
    private var target: String? = null
    private var started = false
    private var failed = false
    // loadedAt is the index in the WebView's history where the page's
    // latest load began, as Home: what's below it is a page that's gone.
    private var loadedAt = 0
    private var toldOld = false
    private var files: ValueCallback<Array<Uri>>? = null
    // A share's files, which answer the page's share picker's chooser
    // once, where it asks by their ID; untold is what the page's next
    // load tells it, and carrying what its latest load did, which the
    // next tells again should that one fail.
    private var shared: ArrayList<Uri>? = null
    private var shareId = ""
    private var untold: Share.Told? = null
    private var carrying: Share.Told? = null
    private var fullScreen: View? = null
    private var fullScreenDone: WebChromeClient.CustomViewCallback? = null
    private val watcher: () -> Unit = {
        runOnUiThread {
            if (!isDestroyed) {
                show()
                hold()
                askToNotify()
                askForLocal()
                paintBars()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        root = FrameLayout(this)
        setContentView(root)
        // Android 15 and later draw every app edge to edge, and the older
        // ones do here too, so the shell keeps the page clear of the bars,
        // the cutout and the keyboard itself.
        window.setDecorFitsSystemWindows(false)
        root.setOnApplyWindowInsetsListener { _, insets ->
            inset(insets)
            WindowInsets.CONSUMED
        }
        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        }
        // The browser checks' driver reaches a development build's page
        // over adb, as it reaches Chromium.
        if (Dens.debuggable(this)) WebView.setWebContentsDebuggingEnabled(true)
        target = tapped(intent)
        restoreShare(savedInstanceState)
        // An activity made again has the intent it was made with, as does
        // one Recents opens after Back closed it: a share there was taken.
        if (savedInstanceState?.getBoolean(SHARE_TAKEN) != true && (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) {
            takeShare(intent)
        }
        DensService.watch(watcher)
        DensService.start(this)
        show()
        paintBars()
        installTapped(intent)
    }

    // paintBars paints the bars, which show the root behind them, with the
    // page's background, once Dens has said it, and has their icons dark
    // on a light one. Until then they're the window's, light or dark as
    // the phone is.
    private fun paintBars() {
        val color = DensService.bars ?: return
        root.setBackgroundColor(color)
        val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
        window.insetsController?.setSystemBarsAppearance(if (Color.luminance(color) > 0.5f) light else 0, light)
    }

    // installTapped installs the update a notification's tap names,
    // now the activity is in front, where Android lets the app start its
    // installer's confirmation.
    private fun installTapped(i: Intent?) {
        if (i?.action != Updates.INSTALL) return
        Dens.log(this, "page: installing a notification's update")
        Updates.install(this, i.getStringExtra(Updates.VERSION) ?: "", i.getStringExtra(Updates.APK))
    }

    // tapped is the page's path a notification's tap opens, or null for any
    // other way in.
    private fun tapped(i: Intent?): String? = if (i?.action == Notes.OPEN) Notes.openable(i.getStringExtra(Notes.PATH)) else null

    // show puts up what the activity has to show: the page, once Dens has
    // said where it is, or what keeps it from showing.
    private fun show() {
        val webView = WebView.getCurrentWebViewPackage()
        val major = webView?.versionName?.substringBefore('.')?.toIntOrNull() ?: 0
        if (major < Dens.WEBVIEW_FLOOR) {
            if (!toldOld) Dens.log(this, "page: the WebView is $major, older than ${Dens.WEBVIEW_FLOOR}")
            toldOld = true
            val have = if (webView == null) "no Android System WebView" else "Android System WebView $major"
            return note("Dens needs Android System WebView ${Dens.WEBVIEW_FLOOR} or later, and this phone has $have. Update it, then open Dens again.", "Update it") {
                updateWebView(webView?.packageName)
            }
        }
        DensService.problem?.let { why ->
            return note(why, "Try again") { DensService.start(this) }
        }
        val page = DensService.page
        if (page == null) {
            // Dens starting again under a page that's showing: the page
            // reconnects by itself.
            if (web == null) note("Starting Dens…")
            return
        }
        note(null)
        val at = Uri.parse(page)
        if (web == null || failed || at != origin) {
            failed = false
            open(at)
        }
    }

    // open loads the page in the WebView: as it is, or at a notification's
    // message, while the WebView's session still opens it, or else at a
    // pairing link Dens gives the shell, as dens open gives a desktop's
    // browser. A page that shows, at the address shown, takes the message
    // in place instead, as a link on it would, so a call on it goes on and
    // its history keeps its root.
    private fun open(page: Uri, shown: String? = null) {
        val w = webView()
        origin = page
        val path = target
        target = null
        if (path != null) Dens.log(this, "page: opening a notification's message")
        val share = untold
        untold = null
        // Carried from here, not from the load: an activity made again
        // while the page's session is asked after still holds it.
        if (share != null) carrying = share
        Thread {
            val (url, fresh) = try {
                when {
                    !paired(page) -> pairingLink(path) to true
                    (path != null || share != null) && shown != null -> inPlace(shown, path) to false
                    else -> addressAt(page, path) to true
                }
            } catch (e: Exception) {
                Dens.log(this, "page: couldn't check the page's session: ${e.javaClass.simpleName}")
                addressAt(page, path) to true
            }
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                val told = if (share == null) url else url + (if ('#' in url) "&" else "#") + share.fragment()
                // A fragment on the page that shows reaches it whatever
                // Dens does; a load can fail, and one before it may have
                // finished meanwhile, which lets go of what's carried.
                if (share != null) carrying = if (fresh) share else null
                if (fresh) load(w, told) else w.loadUrl(told)
            }
        }.start()
    }

    // load loads the page anew, which begins its history again.
    private fun load(w: WebView, url: String) {
        loadedAt = w.copyBackForwardList().currentIndex + 1
        w.loadUrl(url)
    }

    // inPlace is the address shown, with a fragment that says where to
    // open, and the message, where path names one: the page reads it, and
    // goes there.
    private fun inPlace(shown: String, path: String?): String {
        val at = shown.substringBefore('#')
        if (path == null) return at
        val rest = path.substringAfter('#', "")
        return at + "#open=" + path.substringBefore('#') + if (rest.isEmpty()) "" else "&$rest"
    }

    // addressAt is the page's address at path, which a notification's tap
    // opens, or the page's own.
    private fun addressAt(page: Uri, path: String?) = if (path == null) page.toString() else page.toString().trimEnd('/') + path

    // paired asks the page's API whether the WebView's session cookie still
    // opens it: none, or one Dens forgot, as when the member logged out,
    // needs pairing again.
    private fun paired(page: Uri): Boolean {
        val cookie = CookieManager.getInstance().getCookie(page.toString()) ?: return false
        val c = URL(page.buildUpon().path("/api/status").build().toString()).openConnection() as HttpURLConnection
        c.setRequestProperty("Cookie", cookie)
        c.connectTimeout = 5_000
        c.readTimeout = 10_000
        return try {
            c.responseCode != HttpURLConnection.HTTP_UNAUTHORIZED
        } finally {
            c.disconnect()
        }
    }

    // pairingLink is a link that pairs the page, at path where a
    // notification's tap opens one: the page takes both from the fragment.
    private fun pairingLink(path: String? = null): String {
        val link = Control.call(this, "pair").getString("url")
        Dens.log(this, "page: pairing the page")
        if (path == null) return link
        val token = link.substringAfter("#token=", "")
        return link.substringBefore("/#") + path.substringBefore('#') + "#token=" + token + "&" + path.substringAfter('#')
    }

    // repair pairs the page again, once it's shown, where its session no
    // longer opens it: the member opening the app again after logging out
    // does.
    private fun repair() {
        val page = origin ?: return
        val w = web ?: return
        Thread {
            try {
                if (!paired(page)) {
                    val link = pairingLink()
                    runOnUiThread { if (!isDestroyed) load(w, link) }
                }
            } catch (e: Exception) {
                Dens.log(this, "page: couldn't check the page's session: ${e.javaClass.simpleName}")
            }
        }.start()
    }

    // takeShare keeps what a share brought in place of any share before
    // it, tells the member what it left out, and tells the page of the
    // rest: in place on a page that shows, or with its next load.
    private fun takeShare(i: Intent?) {
        if (!Share.isShare(i)) return
        val got = Share.take(this, i!!)
        if (got == null) {
            Toast.makeText(this, "Dens couldn't read what was shared", Toast.LENGTH_LONG).show()
            return
        }
        Dens.log(this, "share: took ${got.files.size} files, ${if (got.text.isEmpty()) "no text" else "text"}; refused ${got.refused}, " +
            "couldn't open ${got.unreadable}${if (got.tooMany) ", too many files" else ""}${if (got.tooLong) ", text too long" else ""}")
        got.left()?.let { Toast.makeText(this, it, Toast.LENGTH_LONG).show() }
        shared = got.files.takeIf { it.isNotEmpty() }
        shareId = if (shared == null) "" else Share.newId()
        untold = if (got.files.isEmpty() && got.text.isEmpty()) null else Share.Told(got.files.size, got.text, shareId)
        if (untold == null) return
        // The page that shows takes it in place; else the page's next
        // load does.
        val page = origin ?: return
        open(page, web?.url?.takeIf { !failed && isPage(Uri.parse(it)) })
    }

    // restoreShare takes back a share no page was told of, which an
    // activity made again held. One a page was told of goes with that
    // page, as its drafts do: the shell can't tell a picker the member
    // dismissed from one still open, and would show it again.
    private fun restoreShare(saved: Bundle?) {
        if (saved == null || !saved.containsKey(UNTOLD_FILES)) return
        @Suppress("DEPRECATION")
        shared = saved.getParcelableArrayList<Uri>(SHARE_FILES)
        shareId = if (shared == null) "" else saved.getString(SHARE_ID) ?: ""
        untold = Share.Told(shared?.size ?: 0, saved.getString(UNTOLD_TEXT) ?: "", shareId)
        Dens.log(this, "share: telling the page made again of ${shared?.size ?: 0} files")
    }

    override fun onSaveInstanceState(out: Bundle) {
        super.onSaveInstanceState(out)
        out.putBoolean(SHARE_TAKEN, true)
        (untold ?: carrying)?.let {
            shared?.let { files -> out.putParcelableArrayList(SHARE_FILES, files) }
            out.putString(SHARE_ID, shareId)
            out.putInt(UNTOLD_FILES, it.files)
            out.putString(UNTOLD_TEXT, it.text)
        }
    }

    // answerShare answers the page's share picker's chooser, which asked
    // by id, with the files of the share that ID was made for, those the
    // app can still read, once: then it lets them go, so no later chooser
    // gets them. With none, or asked by another ID, as a page told of a
    // share by an address the shell didn't write asks, it answers with
    // nothing.
    private fun answerShare(callback: ValueCallback<Array<Uri>>, id: String) {
        val all = shared
        if (all == null || id.isEmpty() || id != shareId) {
            Dens.log(this, if (all == null) "share: a chooser asked for a share's files, and the app holds none" else "share: a chooser asked by another share's ID, and got none")
            callback.onReceiveValue(null)
            return
        }
        shared = null
        shareId = ""
        val readable = all.filter { Share.readable(this, it) }
        Dens.log(this, "share: answered the page's chooser with ${readable.size} of ${all.size} files")
        callback.onReceiveValue(readable.takeIf { it.isNotEmpty() }?.toTypedArray())
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (Share.isShare(intent)) return takeShare(intent)
        if (intent.action == Updates.INSTALL) return installTapped(intent)
        val at = tapped(intent)
        if (at == null) return repair()
        // The page loads at the message once Dens says where the page is.
        target = at
        open(origin ?: return, web?.url?.takeIf { !failed && isPage(Uri.parse(it)) })
    }

    override fun onStart() {
        super.onStart()
        started = true
        Confirm.shown(this)
        DensService.inFront(true)
        // The member may have let the app post notifications, or stopped
        // it, in Android's settings meanwhile, or let it reach its network.
        DensService.tellAllowed(this)
        DensService.tellLocal(this)
        askToNotify()
        askForLocal()
    }

    override fun onStop() {
        started = false
        Confirm.hidden(this)
        DensService.inFront(false)
        super.onStop()
    }

    // askToNotify asks Android to let the app post notifications once the
    // member turns some on, unless it asked before, as at their first call:
    // a member who refused then finds where to allow them in the
    // settings.
    private fun askToNotify() {
        if (Build.VERSION.SDK_INT < 33 || !started || !DensService.notifying || micAsk != null || cameraAsk != null || asking) return
        val prefs = DensService.prefs(this)
        if (prefs.getBoolean("askedToNotify", false) || checkSelfPermission(NOTIFY) == PackageManager.PERMISSION_GRANTED) return
        prefs.edit().putBoolean("askedToNotify", true).apply()
        Dens.log(this, "page: asking Android for POST_NOTIFICATIONS")
        asking = true
        requestPermissions(arrayOf(NOTIFY), NOTIFY_ASK)
    }

    // askForLocal asks Android to let the app reach its network as the
    // member first wants Relay, which Dens says, once: a member
    // who refused finds where to allow it in the Relay settings.
    private fun askForLocal() {
        if (!Local.asks() || !started || !DensService.relaying || micAsk != null || cameraAsk != null || asking || Local.allowed(this) || Local.asked(this)) return
        Local.markAsked(this)
        Dens.log(this, "page: asking Android for ACCESS_LOCAL_NETWORK")
        asking = true
        requestPermissions(arrayOf(Local.PERMISSION), LOCAL_ASK)
    }

    override fun onRestart() {
        super.onRestart()
        repair()
    }

    private fun onPage(u: Uri): Boolean {
        val o = origin ?: return false
        return u.scheme == o.scheme && u.host == o.host && u.port == o.port
    }

    // isPage says an address is the page itself, at a path Dens serves it
    // at, which reads what its fragment tells it. Another document of the
    // page's address, as the licenses its link opens here, reads none, so
    // a share or a notification's message loads the page anew over it.
    private fun isPage(u: Uri): Boolean {
        val path = u.path ?: return false
        return onPage(u) && (path == "/" || path == "/settings" || path.startsWith("/den/"))
    }

    private fun webView(): WebView {
        web?.let { return it }
        val w = HeldWebView(this)
        web = w
        root.addView(w, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.requestApplyInsets()
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            // A video plays, and a call's sound starts, when someone else
            // talks, not on a tap.
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            setGeolocationEnabled(false)
            safeBrowsingEnabled = false
        }
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame || onPage(request.url)) return false
                outward(request.url)
                return true
            }

            // The WebView writes its cookies out lazily, and as the
            // activity pauses: a session the page just paired for is kept
            // even should the app be killed in its first seconds.
            override fun onPageFinished(view: WebView, url: String) {
                view.postDelayed({ CookieManager.getInstance().flush() }, 2_000)
                if (!failed) carrying = null
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame) return
                Dens.log(this@PageActivity, "page: the page didn't load: ${error.errorCode}")
                failed = true
                if (untold == null) untold = carrying
                carrying = null
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                Dens.log(this@PageActivity, "page: the WebView's renderer went, crashed ${detail.didCrash()}")
                root.removeView(view)
                view.destroy()
                web = null
                origin = null
                // A share the page that went was still being told of is
                // told to the next.
                if (untold == null) untold = carrying
                carrying = null
                show()
                return true
            }
        }
        w.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                // The page asks for the microphone in a call, and the camera
                // to scan a sign-in's code, each of which it gets
                // once Android lets the app have it; anything else is
                // refused.
                val resources = request.resources.toList()
                val mic = resources == listOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                val camera = resources == listOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                if (!(mic || camera) || !onPage(request.origin)) {
                    Dens.log(this@PageActivity, "page: refused it ${request.resources.joinToString { it.substringAfterLast('.') }}")
                    request.deny()
                    return
                }
                if (camera) {
                    cameraAsk?.deny()
                    cameraAsk = request
                    askForCamera()
                    return
                }
                micAsk?.deny()
                micAsk = request
                askForMic()
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (micAsk == request) micAsk = null
                if (cameraAsk == request) cameraAsk = null
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                val asked = params.acceptTypes.singleOrNull()
                if (asked != null && asked.startsWith(Share.ACCEPT)) {
                    answerShare(callback, asked.removePrefix(Share.ACCEPT))
                    return true
                }
                files?.onReceiveValue(null)
                files = callback
                val pick = params.createIntent()
                if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                return try {
                    @Suppress("DEPRECATION") startActivityForResult(pick, FILES)
                    true
                } catch (e: ActivityNotFoundException) {
                    files = null
                    false
                }
            }

            // Full screen, as a video or a share docked above a channel
            // plays, turns with the phone, whatever its rotation is
            // locked to, as video apps' do.
            override fun onShowCustomView(view: View, callback: CustomViewCallback) {
                fullScreen?.let { root.removeView(it) }
                fullScreen = view
                fullScreenDone = callback
                root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
                window.insetsController?.apply {
                    systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(WindowInsets.Type.systemBars())
                }
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR
                Dens.log(this@PageActivity, "page: full screen")
            }

            override fun onHideCustomView() {
                fullScreen?.let { root.removeView(it) }
                fullScreen = null
                fullScreenDone = null
                window.insetsController?.show(WindowInsets.Type.systemBars())
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                Dens.log(this@PageActivity, "page: out of full screen")
            }

            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR || m.messageLevel() == ConsoleMessage.MessageLevel.WARNING) {
                    // A message may quote what a member wrote, so only where
                    // it comes from goes in the log, by the file's name: the
                    // page's address carries its token while it pairs.
                    val source = m.sourceId().substringBefore('#').substringBefore('?').substringAfterLast('/')
                    Dens.log(this@PageActivity, "page: a console ${m.messageLevel().name.lowercase()} from $source:${m.lineNumber()}")
                }
                return true
            }
        }
        w.setDownloadListener { url, _, disposition, _, _ -> Downloads.save(this, origin, url, disposition) }
        return w
    }

    // outward opens an address that isn't the page's in the app that takes
    // it, the phone's browser for most.
    private fun outward(u: Uri) {
        Dens.log(this, "page: a ${u.scheme} link went out")
        try {
            startActivity(Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(this, "No app on this phone opens that link", Toast.LENGTH_SHORT).show()
        }
    }

    // askForMic asks Android for the microphone where the app hasn't it
    // yet, and, the first time, to let the app show notifications, since
    // the call's holds the buttons that move its sound; then it answers the
    // page.
    private fun askForMic() {
        // Android asks one thing at a time: the microphone waits for the
        // answer to what it asks now.
        if (asking) return
        val want = mutableListOf<String>()
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) want += Manifest.permission.RECORD_AUDIO
        val prefs = DensService.prefs(this)
        if (Build.VERSION.SDK_INT >= 33 && !prefs.getBoolean("askedToNotify", false) && checkSelfPermission(NOTIFY) != PackageManager.PERMISSION_GRANTED) {
            want += NOTIFY
            prefs.edit().putBoolean("askedToNotify", true).apply()
        }
        if (want.isEmpty()) return answerMic()
        Dens.log(this, "page: asking Android for ${want.joinToString(" and ") { it.substringAfterLast('.') }}")
        asking = true
        requestPermissions(want.toTypedArray(), MIC)
    }

    // answerMic grants the page the microphone if Android gave the app it,
    // once the service has the microphone's type, which keeps the page
    // recording off screen; and holds the page as shown while it records.
    private fun answerMic() {
        val request = micAsk ?: return
        micAsk = null
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            Dens.log(this, "page: Android refused the app the microphone")
            Toast.makeText(this, "Calls need the microphone: allow it for Dens in Android's settings, under Apps", Toast.LENGTH_LONG).show()
            request.deny()
            return
        }
        DensService.call(this)
        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
        Dens.log(this, "page: granted it the microphone")
    }

    // askForCamera asks Android for the camera where the app hasn't it yet,
    // then answers the page. Unlike the microphone, it holds nothing past
    // the page being shown.
    private fun askForCamera() {
        if (asking) return
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) return answerCamera()
        Dens.log(this, "page: asking Android for CAMERA")
        asking = true
        requestPermissions(arrayOf(Manifest.permission.CAMERA), CAMERA_ASK)
    }

    private fun answerCamera() {
        val request = cameraAsk ?: return
        cameraAsk = null
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            Dens.log(this, "page: Android refused the app the camera")
            request.deny()
            return
        }
        request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
        Dens.log(this, "page: granted it the camera")
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
        asking = false
        if (requestCode == MIC) answerMic()
        if (requestCode == CAMERA_ASK) answerCamera()
        if (requestCode == LOCAL_ASK) Dens.log(this, "page: Android ${if (Local.allowed(this)) "lets" else "doesn't let"} the app reach its network")
        DensService.tellAllowed(this)
        DensService.tellLocal(this)
        // What waited for this one's answer, the page's microphone first.
        if (micAsk != null) return askForMic()
        if (cameraAsk != null) return askForCamera()
        askToNotify()
        askForLocal()
    }

    // hold holds the page as shown while it has the microphone, as in a
    // call, or plays another device's sound, and lets it go after:
    // Chromium freezes a hidden page a minute after its sound stops, which
    // stops a call sending, and leaves it silent once the page thaws.
    private fun hold() {
        val w = web ?: return
        val on = DensService.calling || DensService.listening
        if (w.held == on) return
        w.held = on
        Dens.log(this, if (on) "page: held as shown, for ${if (DensService.calling) "its call" else "the sound it plays"}" else "page: no longer held")
    }

    private fun updateWebView(pkg: String?) {
        val name = pkg ?: "com.google.android.webview"
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$name")))
        } catch (e: ActivityNotFoundException) {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$name")))
        }
    }

    // note shows text over the page, with a button where there's something
    // to do about it, or with text null, takes it away.
    private fun note(text: String?, action: String? = null, run: (() -> Unit)? = null) {
        note?.let { root.removeView(it) }
        note = null
        if (text == null) return
        val background = TypedValue().also { theme.resolveAttribute(android.R.attr.colorBackground, it, true) }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(background.data)
            val pad = (32 * resources.displayMetrics.density).toInt()
            setPadding(pad, pad, pad, pad)
            isClickable = true
        }
        box.addView(TextView(this).apply {
            this.text = text
            textSize = 16f
            gravity = Gravity.CENTER
            setTextIsSelectable(true)
        })
        if (action != null && run != null) {
            box.addView(Button(this).apply {
                this.text = action
                isAllCaps = false
                setOnClickListener { run() }
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = (16 * resources.displayMetrics.density).toInt()
            })
        }
        root.addView(box, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        note = box
    }

    private fun inset(insets: WindowInsets) {
        val i = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime() or WindowInsets.Type.displayCutout())
        web?.let {
            val lp = it.layoutParams as ViewGroup.MarginLayoutParams
            lp.setMargins(i.left, i.top, i.right, i.bottom)
            it.layoutParams = lp
        }
    }

    // back walks the page's history down to its root, Home, then leaves
    // the page, as in a browser; full screen goes first. A page in a call,
    // or playing another device's sound, goes behind the phone's
    // other apps instead, as Home sends it, and its call or sound goes on.
    // The page steps back itself: the WebView's own Back skips each entry
    // the page added with no tap since, as for a share's picker or the
    // place it opened at, and with only those behind it, does nothing. A
    // document that runs no script, as a file of the page's own address in
    // the main frame, says nothing back, and the WebView steps back.
    private fun back() {
        val w = web
        when {
            fullScreen != null -> fullScreenDone?.onCustomViewHidden()
            w != null && w.copyBackForwardList().currentIndex > loadedAt ->
                if (failed) w.goBack()
                else w.evaluateJavascript("history.back(), 1") {
                    if (it != "1" && web === w && w.canGoBack()) {
                        Dens.log(this, "page: stepped back from a document that runs no script")
                        w.goBack()
                    }
                }
            DensService.calling || DensService.listening -> moveTaskToBack(true)
            else -> finish()
        }
    }

    @Deprecated("Android 12 sends Back here, and later ones to the callback")
    override fun onBackPressed() = back()

    @Deprecated("the shell has no AndroidX")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != FILES) return
        val callback = files ?: return
        files = null
        var picked: Array<Uri>? = null
        if (resultCode == RESULT_OK && data != null) {
            val clip = data.clipData
            picked = if (clip != null) Array(clip.itemCount) { clip.getItemAt(it).uri } else data.data?.let { arrayOf(it) }
        }
        callback.onReceiveValue(picked)
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        DensService.unwatch(watcher)
        micAsk?.deny()
        micAsk = null
        web?.destroy()
        web = null
        super.onDestroy()
    }
}

// The permission to show notifications, from Android 13.
private const val NOTIFY = "android.permission.POST_NOTIFICATIONS"

// HeldWebView tells Chromium its window shows while it's held, whatever the
// window does, and passes the window's own visibility on otherwise.
class HeldWebView(ctx: Context) : WebView(ctx) {
    private var shown = View.VISIBLE
    var held = false
        set(on) {
            if (field == on) return
            field = on
            super.onWindowVisibilityChanged(if (on) View.VISIBLE else shown)
        }

    override fun onWindowVisibilityChanged(visibility: Int) {
        shown = visibility
        super.onWindowVisibilityChanged(if (held) View.VISIBLE else visibility)
    }
}
