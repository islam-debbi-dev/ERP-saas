import 'package:flutter/services.dart';
import 'package:orvynt_starter/core/printing/ticket_printer.dart';

/// A printer that records its jobs, or fails with the next of [failures].
class FakeTicketPrinter implements TicketPrinter {
  FakeTicketPrinter({
    this.supported = true,
    this.devices = const [
      PairedPrinter(
        address: '66:22:11:00:AA:BB',
        name: 'XP-P801A',
        likelyPrinter: true,
      ),
      PairedPrinter(address: '10:20:30:40:50:60', name: 'Autoradio Hyundai'),
    ],
  });

  @override
  final bool supported;
  List<PairedPrinter> devices;
  PrinterProblem? pairedProblem;
  final failures = <PrinterProblem>[];
  final jobs = <({String address, Uint8List bytes, int dots})>[];
  int attempts = 0;
  int bluetoothSettings = 0;
  int appSettings = 0;

  @override
  Future<List<PairedPrinter>> paired() async {
    if (pairedProblem case final problem?) throw PrinterException(problem);
    return devices;
  }

  @override
  Future<void> openBluetoothSettings() async => bluetoothSettings++;

  @override
  Future<void> openAppSettings() async => appSettings++;

  @override
  Future<void> print(
    String address,
    Uint8List bytes, {
    required int dots,
  }) async {
    attempts++;
    if (failures.isNotEmpty) throw PrinterException(failures.removeAt(0));
    jobs.add((address: address, bytes: bytes, dots: dots));
  }
}

/// The app's font: without it a test draws every letter as a box.
Future<void> loadTicketFont() async {
  final loader = FontLoader('Almarai');
  for (final f in ['Regular', 'Bold', 'ExtraBold']) {
    loader.addFont(rootBundle.load('fonts/Almarai-$f.ttf'));
  }
  await loader.load();
}
