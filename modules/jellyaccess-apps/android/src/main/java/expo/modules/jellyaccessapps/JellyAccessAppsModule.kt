package expo.modules.jellyaccessapps

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest

// GET_SIGNATURES en plus : sans lui, Android 9 ne lit pas la signature d'un
// fichier APK. Sa valeur (`signatures`) n'est jamais utilisée.
@Suppress("DEPRECATION")
private const val ARCHIVE_FLAGS =
  PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES

/**
 * Ce que React Native ne sait pas dire des applications Android :
 *  - lire le paquet, la version et la signature d'un APK AVANT de l'installer ;
 *  - savoir si une application est installée, et l'ouvrir.
 * Ce module ne télécharge et n'installe rien. Les règles (quelle signature est
 * acceptée) sont dans src/utils/apkCheck.js, avec leurs tests.
 */
class JellyAccessAppsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("JellyAccessApps")

    /** Processeurs du téléphone, du préféré au moins bon (« arm64-v8a »…). */
    Function("supportedAbis") {
      Build.SUPPORTED_ABIS.toList()
    }

    Function("isInstalled") { packageName: String ->
      context.packageManager.getLaunchIntentForPackage(packageName) != null
    }

    Function("openApp") { packageName: String ->
      val intent = context.packageManager.getLaunchIntentForPackage(packageName)
      if (intent != null) {
        context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
      intent != null
    }

    /** JellyAccess elle-même : pour comparer une mise à jour à l'app installée. */
    Function("ownApp") {
      describe(context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES))
    }

    /** Contenu d'un APK ; null si le fichier n'est pas un APK lisible et signé. */
    AsyncFunction("readApk") { uri: String ->
      val path = Uri.parse(uri).path
      path
        ?.let { context.packageManager.getPackageArchiveInfo(it, ARCHIVE_FLAGS) }
        ?.let { describe(it) }
    }
  }

  private fun describe(info: PackageInfo): Map<String, Any?> =
    mapOf(
      "packageName" to info.packageName,
      "versionName" to info.versionName,
      "versionCode" to info.longVersionCode.toDouble(),
      "minSdk" to info.applicationInfo?.minSdkVersion,
      // Le ou les signataires ACTUELS seulement. Jamais l'historique d'une rotation
      // de clé : l'ancienne clé de JellyAccess est publique.
      "signers" to info.signingInfo?.apkContentsSigners.orEmpty().map { sha256(it.toByteArray()) },
    )

  private fun sha256(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}
