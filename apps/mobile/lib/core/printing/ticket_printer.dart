import 'dart:io';

import 'package:flutter/services.dart';

/// A Bluetooth device paired with the phone.
class PairedPrinter {
  const PairedPrinter({
    required this.address,
    required this.name,
    this.likelyPrinter = false,
  });

  final String address;
  final String name;

  /// The device says it is a printer (its Bluetooth class).
  final bool likelyPrinter;
}

enum PrinterProblem {
  /// The user refused the "nearby devices" permission.
  permission,

  /// Bluetooth is off.
  bluetoothOff,

  /// Printer off, too far, or connected to another phone.
  unreachable,

  /// No paper; nothing was printed.
  noPaper,

  /// The roll ended during the ticket.
  paperEnded,

  /// The connection was cut during the ticket.
  interrupted,

  /// Anything else.
  unknown;

  /// Whether a ticket, whole or not, may have come out.
  bool get mayHavePrinted => this == paperEnded || this == interrupted;
}

class PrinterException implements Exception {
  const PrinterException(this.problem, [this.message]);

  final PrinterProblem problem;
  final String? message;

  @override
  String toString() => 'PrinterException($problem, $message)';
}

/// Sends bytes to a paired Bluetooth printer. A fake in tests.
abstract class TicketPrinter {
  /// Android only: iOS gives no access to these printers (Bluetooth SPP).
  bool get supported;

  /// The devices paired in the phone's settings. Asks for the permission.
  Future<List<PairedPrinter>> paired();

  /// Opens the phone's Bluetooth settings, to pair a new printer.
  Future<void> openBluetoothSettings();

  /// Opens this app's page in the phone's settings, to allow Bluetooth again
  /// after two refusals (Android then stops asking).
  Future<void> openAppSettings();

  /// Connects, prints [bytes] and disconnects. [dots] is the height of the
  /// paper to come: how long the printer may take before it answers.
  Future<void> print(String address, Uint8List bytes, {required int dots});
}

/// [TicketPrinter] over `BluetoothPrinterChannel.kt`.
class AndroidTicketPrinter implements TicketPrinter {
  const AndroidTicketPrinter();

  static const _channel = MethodChannel('com.debvora.app/bluetooth_printer');

  @override
  bool get supported => Platform.isAndroid;

  @override
  Future<List<PairedPrinter>> paired() => _call(() async {
    final list = await _channel.invokeListMethod<Map<Object?, Object?>>(
      'paired',
    );
    final printers = [
      for (final d in list ?? const <Map<Object?, Object?>>[])
        PairedPrinter(
          address: d['address']! as String,
          name: (d['name'] as String?) ?? d['address']! as String,
          likelyPrinter: d['printer'] == true,
        ),
    ];
    // Printers first, then by name.
    printers.sort((a, b) {
      if (a.likelyPrinter != b.likelyPrinter) return a.likelyPrinter ? -1 : 1;
      return a.name.toLowerCase().compareTo(b.name.toLowerCase());
    });
    return printers;
  });

  @override
  Future<void> openBluetoothSettings() =>
      _call(() => _channel.invokeMethod<void>('settings'));

  @override
  Future<void> openAppSettings() =>
      _call(() => _channel.invokeMethod<void>('appSettings'));

  @override
  Future<void> print(String address, Uint8List bytes, {required int dots}) =>
      _call(
        () => _channel.invokeMethod<void>('print', {
          'address': address,
          'bytes': bytes,
          'dots': dots,
        }),
      );

  static Future<T> _call<T>(Future<T> Function() run) async {
    try {
      return await run();
    } on PlatformException catch (e) {
      throw PrinterException(switch (e.code) {
        'PERMISSION' => PrinterProblem.permission,
        'BLUETOOTH_OFF' => PrinterProblem.bluetoothOff,
        'UNREACHABLE' => PrinterProblem.unreachable,
        'NO_PAPER' => PrinterProblem.noPaper,
        'PAPER_ENDED' => PrinterProblem.paperEnded,
        'INTERRUPTED' => PrinterProblem.interrupted,
        _ => PrinterProblem.unknown,
      }, e.message);
    }
  }
}
