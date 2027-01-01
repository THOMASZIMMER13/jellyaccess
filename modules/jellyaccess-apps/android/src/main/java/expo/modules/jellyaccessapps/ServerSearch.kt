package expo.modules.jellyaccessapps

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.util.Collections
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

private const val QUESTION = "Who is JellyfinServer?" // message prévu par Jellyfin
private const val QUESTION_PORT = 7359
private const val LISTEN_MS = 2500
private const val CONNECT_MS = 1200
private const val THREADS = 85 // 254 adresses en trois passages

/**
 * Cherche des serveurs Jellyfin sur le Wi-Fi ou le câble, de deux façons :
 *  - la question prévue par Jellyfin, envoyée à tout le réseau. Un serveur dans
 *    Docker n'y répond pas, en général : le message n'entre pas dans le conteneur ;
 *  - un essai de connexion au port habituel, sur chaque adresse du réseau local.
 * Ne dit que qui répond : src/utils/serverSearch.js vérifie que c'est Jellyfin.
 * Jamais sur le réseau mobile ni dans un VPN, et seulement des adresses privées.
 */
internal object ServerSearch {
  private class Lan(val own: Int, val prefix: Int)

  fun run(context: Context, port: Int): Map<String, Any> {
    val lans = localNetworks(context)
    val replies = Collections.synchronizedList(mutableListOf<Map<String, String>>())
    val open = Collections.synchronizedList(mutableListOf<String>())
    if (lans.isNotEmpty()) {
      val pool = Executors.newFixedThreadPool(THREADS)
      pool.execute { ask(lans, replies) }
      lans.flatMap { hosts(it) }.distinct().forEach { host ->
        pool.execute { if (answers(host, port)) open.add(text(host)) }
      }
      pool.shutdown()
      if (!pool.awaitTermination(15, TimeUnit.SECONDS)) pool.shutdownNow()
    }
    return mapOf(
      "connected" to lans.isNotEmpty(),
      "replies" to synchronized(replies) { replies.toList() },
      "open" to synchronized(open) { open.toList() },
    )
  }

  @Suppress("DEPRECATION") // allNetworks : seul moyen de lire l'état à un instant donné
  private fun localNetworks(context: Context): List<Lan> {
    val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    return manager.allNetworks.flatMap { network ->
      val caps = manager.getNetworkCapabilities(network)
      val local = caps != null &&
        !caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) &&
        (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))
      if (!local) return@flatMap emptyList<Lan>()
      manager.getLinkProperties(network)?.linkAddresses.orEmpty()
        .filter { it.address is Inet4Address && it.address.isSiteLocalAddress && it.prefixLength in 8..30 }
        .map { Lan(number(it.address), it.prefixLength) }
    }
  }

  /** Adresses à essayer. Grand réseau : seulement les 254 voisines du téléphone. */
  private fun hosts(lan: Lan): List<Int> {
    val bits = mask(maxOf(lan.prefix, 24))
    val first = lan.own and bits
    return (first + 1 until (first or bits.inv())).filter { it != lan.own }
  }

  private fun answers(host: Int, port: Int): Boolean =
    try {
      Socket().use { it.connect(InetSocketAddress(address(host), port), CONNECT_MS) }
      true
    } catch (e: Exception) {
      false
    }

  private fun ask(lans: List<Lan>, replies: MutableList<Map<String, String>>) {
    try {
      DatagramSocket().use { socket ->
        socket.broadcast = true
        val question = QUESTION.toByteArray()
        lans.forEach {
          val everyone = address(it.own or mask(it.prefix).inv())
          socket.send(DatagramPacket(question, question.size, everyone, QUESTION_PORT))
        }
        val end = System.currentTimeMillis() + LISTEN_MS
        val buffer = ByteArray(4096)
        while (replies.size < 20) {
          val left = end - System.currentTimeMillis()
          if (left <= 0) break
          socket.soTimeout = left.toInt()
          val packet = DatagramPacket(buffer, buffer.size)
          socket.receive(packet) // fin du délai : exception, et on s'arrête
          replies.add(
            mapOf(
              "from" to packet.address.hostAddress.orEmpty(),
              "text" to String(packet.data, 0, packet.length, Charsets.UTF_8),
            )
          )
        }
      }
    } catch (e: Exception) {
      // Délai écoulé, ou envoi refusé par le réseau : l'autre recherche continue.
    }
  }

  private fun mask(prefix: Int): Int = -1 shl (32 - prefix)

  private fun number(address: InetAddress): Int =
    address.address.fold(0) { n, byte -> (n shl 8) or (byte.toInt() and 0xff) }

  private fun address(n: Int): InetAddress =
    InetAddress.getByAddress(byteArrayOf((n shr 24).toByte(), (n shr 16).toByte(), (n shr 8).toByte(), n.toByte()))

  private fun text(n: Int): String = address(n).hostAddress.orEmpty()
}
