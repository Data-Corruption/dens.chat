package chat.dens.shell

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.MediaStore
import android.provider.OpenableColumns
import java.security.SecureRandom
import java.util.Locale

// Share takes what another of the phone's apps shares to Dens: its text,
// and its files as content Uris that app granted the activity. The page
// is told how many files and the text by its address's fragment, with an
// ID made for the share, and asks for the files through a file chooser of
// its own, by that ID, which the activity answers with these Uris, so
// they reach only the place the member picks.
// Only a content Uri of another app's provider is kept, and none of
// MediaStore's that the app reads with no grant of the sender's: a file
// Uri, one of the app's own, or a picture the app saved itself, named by
// an app that couldn't grant it, is what the app keeps, and any app could
// name it.
object Share {
    // What the type the page's share picker asks its chooser for starts
    // with, the share's ID after it: no file has such a type, and a chooser
    // asking for one alone never shows Android's picker. It's answered
    // with a share's files only where it names the ID the shell made for
    // that share, which the shell's own load of the page carried: an
    // address anything else wrote, as a link in a message, can't name it.
    const val ACCEPT = "application/x-dens-share-"
    // The most files a share brings, which is the most a message holds:
    // more would be refused by every place the member picked. And the
    // most text its fragment carries, as the page reads it.
    const val MOST_FILES = 10
    const val MOST_TEXT = 20_000

    // Taken is what a share brought: the files the activity can read, and
    // the text; and what it left out, which the member is told of: files
    // refused, as not another app's content or not its sender's to share,
    // or that couldn't be opened, all of them where there were too many,
    // and text that was too long.
    class Taken(val files: ArrayList<Uri>, val text: String, val refused: Int, val unreadable: Int, val tooMany: Boolean, val tooLong: Boolean) {
        // left says what was left out, for the member, or null for nothing.
        fun left(): String? {
            val parts = listOfNotNull(
                if (tooMany) "the files, since a message holds $MOST_FILES at most" else null,
                (refused + unreadable).takeIf { it > 0 }?.let { "$it ${if (it == 1) "file" else "files"} it couldn't open" },
                if (tooLong) "the text, since it takes ${String.format(Locale.US, "%,d", MOST_TEXT)} characters at most" else null,
            )
            return if (parts.isEmpty()) null else "Dens left out ${parts.joinToString(" and ")}"
        }
    }

    fun isShare(i: Intent?) = i?.action == Intent.ACTION_SEND || i?.action == Intent.ACTION_SEND_MULTIPLE

    // take reads a share, whatever its sender put in it: an extra of the
    // wrong type reads as none, and one that won't unparcel leaves the
    // whole share out, as unreadable.
    fun take(ctx: Context, i: Intent): Taken? {
        val named: List<Uri>
        val text: String
        try {
            named = streams(i)
            text = i.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() ?: ""
        } catch (e: RuntimeException) {
            Dens.log(ctx, "share: couldn't read it: ${e.javaClass.simpleName}")
            return null
        }
        val tooMany = named.size > MOST_FILES
        val files = ArrayList<Uri>()
        var refused = 0
        var unreadable = 0
        if (!tooMany) {
            for (u in named) {
                when {
                    !elsewhere(ctx, u) -> refused++
                    !readable(ctx, u) -> unreadable++
                    saved(ctx, u) -> refused++
                    else -> files += u
                }
            }
        }
        val tooLong = text.length > MOST_TEXT
        return Taken(files, if (tooLong) "" else text, refused, unreadable, tooMany, tooLong)
    }

    // streams is every Uri a share names, once: its stream, one Uri or a
    // list, whichever the sender sent, and its ClipData, which Android
    // fills from the stream and grants. Past MOST_FILES it stops counting.
    private fun streams(i: Intent): List<Uri> {
        val out = LinkedHashSet<Uri>()
        if (Build.VERSION.SDK_INT >= 34) {
            // From 14 alone, as AndroidX takes them, for a bug in 13's
            // (b/232589966). Each reads a value of another type as none.
            i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)?.let { out += it }
            i.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)?.let { l -> l.take(MOST_FILES + 1).forEach { if (it != null) out += it } }
        } else {
            @Suppress("DEPRECATION")
            when (val v = i.extras?.get(Intent.EXTRA_STREAM)) {
                is Uri -> out += v
                is List<*> -> v.asSequence().take(MOST_FILES + 1).forEach { if (it is Uri) out += it }
            }
        }
        val clip = i.clipData
        if (clip != null) {
            for (n in 0 until minOf(clip.itemCount, MOST_FILES + 1)) {
                if (out.size > MOST_FILES) break
                clip.getItemAt(n)?.uri?.let { out += it }
            }
        }
        return out.toList()
    }

    // elsewhere says a Uri may be read for a share: a content Uri whose
    // provider isn't the app's own.
    private fun elsewhere(ctx: Context, u: Uri): Boolean {
        if (u.scheme != ContentResolver.SCHEME_CONTENT) return false
        // The resolver drops a user's number before an @, as in
        // content://0@authority, and finds the provider by what follows.
        val authority = u.authority?.substringAfterLast('@')?.takeIf { it.isNotEmpty() } ?: return false
        @Suppress("DEPRECATION")
        val owner = ctx.packageManager.resolveContentProvider(authority, 0)?.packageName
        return owner != ctx.packageName
    }

    // saved says a Uri the app can read is one it saved itself: MediaStore's,
    // with no grant from the share's sender. MediaStore gives an app what it
    // saved there, so any app could name a picture the member saved from
    // Dens for them to send on; a gallery's share of one comes with its
    // grant. Any other provider the app reads with no grant is anyone's to
    // read.
    private fun saved(ctx: Context, u: Uri) =
        u.authority?.substringAfterLast('@') == MediaStore.AUTHORITY &&
            ctx.checkUriPermission(u, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED

    // readable says the app can open a Uri and read its name, which the
    // WebView reads as the page gets it: answering the page's chooser with
    // a Uri the app can't read takes the app down. It opens and closes,
    // never reads, since the chooser's answer runs on the UI thread.
    fun readable(ctx: Context, u: Uri): Boolean = try {
        val r = ctx.contentResolver
        r.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.close()
        r.openInputStream(u)?.use { true } ?: false
    } catch (e: Exception) {
        false
    }

    // newId is an ID for a share's files: 32 hex digits no page can guess.
    fun newId(): String {
        val bytes = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val hex = "0123456789abcdef"
        return buildString(32) {
            for (b in bytes) {
                append(hex[(b.toInt() shr 4) and 0xf])
                append(hex[b.toInt() and 0xf])
            }
        }
    }

    // Told is what tells the page of a share: how many files the activity
    // holds for it, the ID the page asks for them by, and the text.
    class Told(val files: Int, val text: String, val id: String) {
        fun fragment() = "share=$files" + (if (files > 0) "&id=$id" else "") + if (text.isEmpty()) "" else "&text=" + Uri.encode(text)
    }
}
