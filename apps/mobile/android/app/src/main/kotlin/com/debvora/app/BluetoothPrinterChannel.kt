package com.debvora.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Prints on a paired Bluetooth ticket printer (serial port profile, ESC/POS). Dart side:
 * `lib/core/printing/ticket_printer.dart`. One job at a time, never on the main thread, one
 * connection per job: two phones may share a printer.
 */
@SuppressLint("MissingPermission") // Checked by withPermission before any Bluetooth call.
class BluetoothPrinterChannel(private val activity: Activity, messenger: BinaryMessenger) :
    MethodChannel.MethodCallHandler {

    private class PrinterError(val code: String, message: String) : Exception(message)

    private val channel = MethodChannel(messenger, CHANNEL)
    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    /** What waits for the answer to the permission dialog. */
    private val waiting = mutableListOf<(Boolean) -> Unit>()

    init {
        channel.setMethodCallHandler(this)
    }

    fun dispose() {
        channel.setMethodCallHandler(null)
        worker.shutdown()
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "paired" -> withPermission(result) { run(result) { paired() } }
            "settings" -> open(result, Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
            "appSettings" -> open(
                result,
                Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", activity.packageName, null),
                ),
            )
            "print" -> {
                val address = call.argument<String>("address")
                val bytes = call.argument<ByteArray>("bytes")
                val dots = call.argument<Int>("dots") ?: 0
                if (address == null || bytes == null) {
                    result.error("UNKNOWN", "address and bytes are required", null)
                    return
                }
                withPermission(result) {
                    run(result) {
                        print(address, bytes, dots)
                        null // Not Kotlin's Unit: Flutter cannot encode it and the app would crash.
                    }
                }
            }
            else -> result.notImplemented()
        }
    }

    private fun open(result: MethodChannel.Result, screen: Intent) {
        try {
            activity.startActivity(screen)
            result.success(null)
        } catch (e: Exception) {
            result.error("UNKNOWN", e.message, null)
        }
    }

    private fun run(result: MethodChannel.Result, work: () -> Any?) {
        worker.execute {
            try {
                val value = work()
                main.post { result.success(value) }
            } catch (e: PrinterError) {
                main.post { result.error(e.code, e.message, null) }
            } catch (e: SecurityException) {
                main.post { result.error("PERMISSION", e.message, null) }
            } catch (e: Exception) {
                main.post { result.error("UNKNOWN", e.message, null) }
            }
        }
    }

    // ------------------------------------------------------------- permission

    /** Before Android 12 the install permission is enough. */
    private fun withPermission(result: MethodChannel.Result, then: () -> Unit) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            activity.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            then()
            return
        }
        waiting.add { granted ->
            if (granted) then() else result.error("PERMISSION", "Bluetooth not allowed", null)
        }
        if (waiting.size == 1) {
            activity.requestPermissions(
                arrayOf(Manifest.permission.BLUETOOTH_CONNECT),
                REQUEST_CODE,
            )
        }
    }

    /** True when the answer was for this channel. */
    fun onRequestPermissionsResult(requestCode: Int, grantResults: IntArray): Boolean {
        if (requestCode != REQUEST_CODE) return false
        val granted = grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED
        val calls = waiting.toList()
        waiting.clear()
        calls.forEach { it(granted) }
        return true
    }

    // ------------------------------------------------------------- printer

    private fun adapter(): BluetoothAdapter {
        val manager = activity.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        val adapter = manager?.adapter
        if (adapter == null || !adapter.isEnabled) {
            throw PrinterError("BLUETOOTH_OFF", "Bluetooth is off")
        }
        return adapter
    }

    private fun paired(): List<Map<String, Any?>> = adapter().bondedDevices.map {
        mapOf(
            "address" to it.address,
            "name" to it.name,
            "printer" to
                (it.bluetoothClass?.majorDeviceClass == BluetoothClass.Device.Major.IMAGING),
        )
    }

    private fun print(address: String, bytes: ByteArray, dots: Int) {
        val socket = connect(address)
        val printing = dots * 1000L / DOTS_PER_SECOND + PRINT_MARGIN_MS
        // A printer that stops reading (cover open, roll ended) would block the write for ever:
        // closing the socket makes it fail.
        val giveUp = Runnable { close(socket) }
        main.postDelayed(giveUp, printing * 3 + GIVE_UP_MS)
        try {
            // Asked before the first byte: nothing is sent on an empty roll. A printer that
            // does not answer is taken as ready.
            if (paperOutNow(socket)) throw PrinterError("NO_PAPER", "No paper")
            val started = SystemClock.elapsedRealtime()
            var sent = 0
            while (sent < bytes.size) {
                val n = minOf(CHUNK, bytes.size - sent)
                socket.outputStream.write(bytes, sent, n)
                sent += n
            }
            socket.outputStream.flush()
            val written = SystemClock.elapsedRealtime()
            // `GS r 1` should wait its turn behind the image. Closing before the end of the
            // image would cut the end of the ticket, and a printer may answer early: an answer
            // never shortens the wait below the time the paper needs. Without an answer, that
            // time has passed already.
            val after = ask(socket, PAPER_IN_TURN, printing) { it and 0x90 == 0 }
            val earliest = maxOf(started + printing, written + DRAIN_MS)
            val left = earliest - SystemClock.elapsedRealtime()
            if (left > 0) Thread.sleep(left)
            val ended = if (after != null) after and 0x0C == 0x0C else paperOutNow(socket)
            if (ended) throw PrinterError("PAPER_ENDED", "The roll ended")
        } catch (e: IOException) {
            throw PrinterError("INTERRUPTED", e.message ?: "Connection lost")
        } finally {
            main.removeCallbacks(giveUp)
            close(socket)
        }
    }

    private fun paperOutNow(socket: BluetoothSocket): Boolean {
        val status = ask(socket, PAPER_NOW, STATUS_WAIT_MS) { it and 0x93 == 0x12 }
        return status != null && status and 0x60 == 0x60
    }

    private fun connect(address: String): BluetoothSocket {
        val adapter = adapter()
        val device = try {
            adapter.getRemoteDevice(address)
        } catch (e: IllegalArgumentException) {
            throw PrinterError("UNREACHABLE", "Bad address")
        }
        // Some cheap printers only accept the insecure socket.
        val sockets = listOf(
            { device.createRfcommSocketToServiceRecord(SERIAL_PORT) },
            { device.createInsecureRfcommSocketToServiceRecord(SERIAL_PORT) },
        )
        var last: IOException? = null
        for (open in sockets) {
            var socket: BluetoothSocket? = null
            try {
                socket = open()
                socket.connect()
                return socket
            } catch (e: IOException) {
                last = e
                socket?.let(::close)
            }
        }
        throw PrinterError("UNREACHABLE", last?.message ?: "Cannot connect")
    }

    /** Sends a status question and waits for a byte that is an answer to it; null when none came. */
    private fun ask(
        socket: BluetoothSocket,
        question: ByteArray,
        waitMs: Long,
        isAnswer: (Int) -> Boolean,
    ): Int? {
        val input = socket.inputStream
        while (input.available() > 0) input.read()
        socket.outputStream.write(question)
        socket.outputStream.flush()
        val end = SystemClock.elapsedRealtime() + waitMs
        while (SystemClock.elapsedRealtime() < end) {
            if (input.available() > 0) {
                val byte = input.read()
                if (byte >= 0 && isAnswer(byte)) return byte
            } else {
                Thread.sleep(POLL_MS)
            }
        }
        return null
    }

    private fun close(socket: BluetoothSocket) {
        try {
            socket.close()
        } catch (_: IOException) {
            // Already closed.
        }
    }

    private companion object {
        const val CHANNEL = "com.debvora.app/bluetooth_printer"
        const val REQUEST_CODE = 4780
        const val CHUNK = 1024
        const val POLL_MS = 20L
        const val STATUS_WAIT_MS = 700L
        const val PRINT_MARGIN_MS = 2_000L
        const val GIVE_UP_MS = 15_000L

        /** After the last byte is written, some still wait in the phone and in the printer. */
        const val DRAIN_MS = 3_000L

        /** Slower than any 80 mm printer (50 mm/s at 8 dots per mm). */
        const val DOTS_PER_SECOND = 400

        val SERIAL_PORT: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")

        /** `DLE EOT 4`, answered at once: `0xx1xx10`, bits 5 and 6 = no paper. */
        val PAPER_NOW = byteArrayOf(0x10, 0x04, 0x04)

        /** `GS r 1`, answered in its turn: `0xx0xxxx`, bits 2 and 3 = no paper. */
        val PAPER_IN_TURN = byteArrayOf(0x1D, 0x72, 0x01)
    }
}
