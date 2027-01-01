package expo.modules.jellyaccessapps

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.security.MessageDigest

// GET_SIGNATURES en plus : sans lui, Android 9 ne lit pas la signature d'un
// fichier APK. Sa valeur (`signatures`) n'est jamais utilisée.
@Suppress("DEPRECATION")
private const val ARCHIVE_FLAGS =
  PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES

private const val PICK_DOCUMENT = 4021 // numéro de demande, propre à ce module

/**
 * Ce que React Native ne sait pas dire des applications Android :
 *  - lire le paquet, la version et la signature d'un APK AVANT de l'installer ;
 *  - savoir si une application est installée, et l'ouvrir.
 * Et lire ou écrire un fichier texte choisi dans la fenêtre d'Android, où qu'il
 * soit : expo-file-system refuse Drive et les autres apps de stockage.
 * Et chercher un serveur sur le réseau local (ServerSearch.kt).
 * Ce module ne télécharge et n'installe rien. Les règles (quelle signature est
 * acceptée) sont dans src/utils/apkCheck.js, avec leurs tests.
 */
class JellyAccessAppsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private var pendingPick: Promise? = null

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

    /**
     * Fenêtre d'Android : où ranger un nouveau fichier. Renvoie son adresse, ou
     * null si l'utilisateur renonce. (expo-intent-launcher ne rend pas l'adresse.)
     */
    AsyncFunction("createDocument") { name: String, type: String, promise: Promise ->
      pickDocument(Intent(Intent.ACTION_CREATE_DOCUMENT).setType(type).putExtra(Intent.EXTRA_TITLE, name), promise)
    }

    /** Fenêtre d'Android : quel fichier ouvrir. Tous types proposés. */
    AsyncFunction("openDocument") { promise: Promise ->
      pickDocument(Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*"), promise)
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode == PICK_DOCUMENT) {
        val uri = if (payload.resultCode == Activity.RESULT_OK) payload.data?.data else null
        pendingPick?.resolve(uri?.toString())
        pendingPick = null
      }
    }

    /** Texte d'un document (content://), refusé au-delà de `maxBytes`. */
    AsyncFunction("readText") { uri: String, maxBytes: Int ->
      val input = context.contentResolver.openInputStream(Uri.parse(uri)) ?: throw IOException("Lecture impossible")
      input.use {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(64 * 1024)
        while (true) {
          val count = it.read(buffer)
          if (count < 0) break
          out.write(buffer, 0, count)
          if (out.size() > maxBytes) throw IOException("Fichier trop gros")
        }
        out.toString("UTF-8")
      }
    }

    /**
     * Qui, sur le réseau local, pourrait être un serveur Jellyfin. Dure quelques
     * secondes : sur son propre fil, pour ne pas bloquer les autres modules.
     */
    AsyncFunction("searchServers") { port: Int, promise: Promise ->
      val app = context
      Thread {
        try {
          promise.resolve(ServerSearch.run(app, port))
        } catch (e: Exception) {
          promise.reject(CodedException("Recherche impossible", e))
        }
      }.start()
    }

    /** Remplace le contenu d'un document (content://) par ce texte. */
    AsyncFunction("writeText") { uri: String, text: String ->
      val output = context.contentResolver.openOutputStream(Uri.parse(uri), "wt") ?: throw IOException("Écriture impossible")
      output.use { it.write(text.toByteArray()) }
    }
  }

  private fun pickDocument(intent: Intent, promise: Promise) {
    // Une fenêtre déjà ouverte est abandonnée : jamais de réponse croisée.
    pendingPick?.resolve(null)
    pendingPick = promise
    try {
      appContext.throwingActivity.startActivityForResult(intent.addCategory(Intent.CATEGORY_OPENABLE), PICK_DOCUMENT)
    } catch (e: Exception) {
      pendingPick = null
      promise.reject(CodedException("Aucune application pour choisir un fichier", e))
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
