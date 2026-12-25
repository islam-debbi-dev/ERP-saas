import 'dart:typed_data';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/printing/escpos.dart';
import 'package:orvynt_starter/core/printing/ticket.dart';
import 'package:orvynt_starter/core/printing/ticket_printer.dart';
import 'package:orvynt_starter/core/printing/ticket_raster.dart';

import '../../helpers/fake_ticket_printer.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(loadTicketFont);

  const raster = TicketRaster();

  bool black(List<TicketBand> bands, int x, int y) {
    final b = bands[y ~/ TicketRaster.bandHeight];
    final row = y % TicketRaster.bandHeight;
    return b.bits[row * b.widthBytes + (x >> 3)] & (0x80 >> (x & 7)) != 0;
  }

  int height(List<TicketBand> bands) =>
      bands.fold(0, (sum, b) => sum + b.height);

  int inkedColumns(List<TicketBand> bands, int from, int to) {
    var n = 0;
    for (var x = from; x < to; x++) {
      for (var y = 0; y < height(bands); y++) {
        if (black(bands, x, y)) {
          n++;
          break;
        }
      }
    }
    return n;
  }

  test('an amount touches the right edge, its label the left', () async {
    final bands = await raster.render(
      const Ticket([TicketPair('Total', '1 920,00 DA')]),
    );
    expect(bands.single.widthBytes, 72);
    expect(inkedColumns(bands, 0, 60), greaterThan(20));
    expect(inkedColumns(bands, 100, 380), 0);
    expect(inkedColumns(bands, 540, 576), greaterThan(10));
  });

  test('light letters have no stroke thinner than 2 dots', () async {
    for (final size in [TicketSize.small, TicketSize.normal]) {
      // Upright strokes only, apart from each other.
      final bands = await raster.render(
        Ticket([TicketText('l l l l l l l l', size: size)]),
      );
      final y = height(bands) ~/ 2;
      final strokes = <int>[];
      var run = 0;
      for (var x = 0; x < 576; x++) {
        if (black(bands, x, y)) {
          run++;
        } else if (run > 0) {
          strokes.add(run);
          run = 0;
        }
      }
      expect(strokes, hasLength(8));
      expect(strokes, everyElement(greaterThanOrEqualTo(2)), reason: '$size');
    }
  });

  test('a long label wraps and never runs into the amount', () async {
    final short = await raster.render(
      const Ticket([TicketPair('Eau', '99 999 999,99')]),
    );
    final long = await raster.render(
      Ticket([TicketPair('Eau minérale ' * 8, '99 999 999,99')]),
    );
    expect(height(long), greaterThan(height(short) * 2));
  });

  test('Arabic letters are joined, not drawn one by one', () async {
    // Groups of black columns with white between them.
    Future<int> pieces(String s) async {
      final bands = await raster.render(Ticket([TicketText(s)]));
      var n = 0;
      var inside = false;
      for (var x = 0; x < 576; x++) {
        final ink = inkedColumns(bands, x, x + 1) == 1;
        if (ink && !inside) n++;
        inside = ink;
      }
      return n;
    }

    expect(await pieces('محل'), 1);
    expect(await pieces('م ح ل'), 3);
  });

  test('a bon of 300 lines: every slice, nothing lost', () async {
    final bands = await raster.render(
      Ticket([
        for (var i = 0; i < 300; i++) TicketPair('Produit $i', '1 000,00'),
      ]),
    );
    expect(height(bands), greaterThan(300 * 30));
    for (final b in bands.take(bands.length - 1)) {
      expect(b.height, TicketRaster.bandHeight);
    }
    // The last line is there.
    expect(bands.last.bits.any((b) => b != 0), isTrue);

    final job = EscPos.job(bands);
    expect(job.sublist(0, 2), [0x1B, 0x40]);
    // Reads the job back like the printer: only whole `GS v 0` images.
    var at = 2;
    var rows = 0;
    final image = BytesBuilder();
    while (job[at] == 0x1D) {
      expect(job.sublist(at, at + 4), [0x1D, 0x76, 0x30, 0x00]);
      final w = job[at + 4] | job[at + 5] << 8;
      final h = job[at + 6] | job[at + 7] << 8;
      expect(w, 72);
      expect(h, inInclusiveRange(1, EscPos.maxRows));
      image.add(job.sublist(at + 8, at + 8 + w * h));
      at += 8 + w * h;
      rows += h;
    }
    expect(rows, height(bands));
    expect(image.takeBytes(), [for (final b in bands) ...b.bits]);
    expect(job.sublist(at), EscPos.feedEnd);
  });

  group('Android channel', () {
    const channel = MethodChannel('com.debvora.app/bluetooth_printer');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    tearDown(() => messenger.setMockMethodCallHandler(channel, null));

    test('printers come first', () async {
      messenger.setMockMethodCallHandler(
        channel,
        (_) async => [
          {'address': 'A', 'name': 'Autoradio', 'printer': false},
          {'address': 'B', 'name': null, 'printer': false},
          {'address': 'C', 'name': 'XP-P801A', 'printer': true},
        ],
      );
      final list = await const AndroidTicketPrinter().paired();
      expect(list.map((p) => p.name), ['XP-P801A', 'Autoradio', 'B']);
    });

    test('native errors become problems', () async {
      const codes = {
        'PERMISSION': PrinterProblem.permission,
        'BLUETOOTH_OFF': PrinterProblem.bluetoothOff,
        'UNREACHABLE': PrinterProblem.unreachable,
        'NO_PAPER': PrinterProblem.noPaper,
        'PAPER_ENDED': PrinterProblem.paperEnded,
        'INTERRUPTED': PrinterProblem.interrupted,
        'UNKNOWN': PrinterProblem.unknown,
      };
      for (final MapEntry(key: code, value: problem) in codes.entries) {
        messenger.setMockMethodCallHandler(
          channel,
          (_) async => throw PlatformException(code: code),
        );
        await expectLater(
          const AndroidTicketPrinter().print('A', Uint8List(1), dots: 1),
          throwsA(
            isA<PrinterException>().having(
              (e) => e.problem,
              'problem',
              problem,
            ),
          ),
        );
      }
    });
  });
}
