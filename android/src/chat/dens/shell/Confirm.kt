package chat.dens.shell

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK
import android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal

// Confirm asks the member for the phone's screen lock, by Android's own
// prompt over the page, where Dens needs their word and no local password
// is set. Dens names each ask and what it's for, and hears one answer to
// it: yes, no, none for a phone with no screen lock, or failed for a
// prompt that never showed. The page has no part in it. Everything here
// runs on the main thread.
object Confirm {
    // Android shows the prompt over the activity in front.
    private var over: Activity? = null
    private var asked: Ask? = null

    private class Ask(val id: String) {
        val stop = CancellationSignal()
    }

    fun shown(a: Activity) {
        over = a
    }

    // The prompt stays: a phone whose maker shows it as a screen of its own
    // stops the page's activity under it.
    fun hidden(a: Activity) {
        if (over === a) over = null
    }

    // title is what the prompt says an act is, or null for one this shell
    // doesn't know, which it asks nobody for.
    private fun title(act: String) = when (act) {
        "show_key" -> "Show your DM recovery key"
        "add_device" -> "Add a device"
        "set_password" -> "Set a local password"
        else -> null
    }

    fun ask(ctx: Context, id: String, act: String) {
        val a = over
        val title = title(act)
        if (a == null || title == null) {
            Dens.log(ctx, "confirm: couldn't ask for the screen lock, ${if (a == null) "with no page in front" else "for an act it doesn't know"}")
            return DensService.confirmed(id, "failed")
        }
        if (!a.getSystemService(KeyguardManager::class.java).isDeviceSecure) {
            Dens.log(ctx, "confirm: the phone has no screen lock")
            return DensService.confirmed(id, "none")
        }
        takeBack()
        val ask = Ask(id)
        asked = ask
        Dens.log(ctx, "confirm: asking for the screen lock, for $act")
        // The ask is this call's own, so a prompt that ends as another
        // starts answers for itself, once.
        val answer = fun(said: String) {
            if (asked !== ask) return
            asked = null
            Dens.log(ctx, "confirm: answered $said")
            DensService.confirmed(ask.id, said)
        }
        try {
            BiometricPrompt.Builder(a)
                .setTitle(title)
                .setAllowedAuthenticators(BIOMETRIC_WEAK or DEVICE_CREDENTIAL)
                .build()
                .authenticate(ask.stop, a.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = answer("yes")

                    override fun onAuthenticationError(code: Int, message: CharSequence?) {
                        Dens.log(ctx, "confirm: the prompt ended, $code")
                        answer(
                            when (code) {
                                BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL -> "none"
                                BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED, BiometricPrompt.BIOMETRIC_ERROR_CANCELED,
                                BiometricPrompt.BIOMETRIC_ERROR_TIMEOUT, BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT,
                                BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT -> "no"
                                else -> "failed"
                            }
                        )
                    }
                })
        } catch (e: RuntimeException) {
            Dens.log(ctx, "confirm: Android refused the prompt: ${e.javaClass.simpleName}")
            answer("failed")
        }
    }

    // takeBack takes down the prompt of the ask id, or of any, which then
    // answers nothing.
    fun takeBack(id: String? = null) {
        val ask = asked ?: return
        if (id != null && id != ask.id) return
        asked = null
        ask.stop.cancel()
    }
}
