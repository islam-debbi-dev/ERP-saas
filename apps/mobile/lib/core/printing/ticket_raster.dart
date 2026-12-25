import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/painting.dart';

import 'ticket.dart';

/// One horizontal slice of the ticket: 1 bit per dot, 1 = black, rows padded
/// to whole bytes.
class TicketBand {
  const TicketBand({
    required this.widthBytes,
    required this.height,
    required this.bits,
  });

  final int widthBytes;
  final int height;
  final Uint8List bits;
}

/// Draws a [Ticket] as black and white dots.
///
/// The ticket is printed as an image and not as text: the printers' own fonts
/// have no reliable Arabic (letters unjoined or missing), and client and
/// product names are often in Arabic.
class TicketRaster {
  const TicketRaster({this.width = 576, this.fontFamily = 'Almarai'});

  /// Dots per line: 576 on 80 mm paper (72 mm printed at 203 dpi).
  final int width;
  final String fontFamily;

  /// Drawn slice by slice: a bon of 300 lines is far taller than the largest
  /// image a phone can draw.
  static const bandHeight = 512;

  static double fontSizeOf(TicketSize size) => switch (size) {
    TicketSize.small => 20,
    TicketSize.normal => 24,
    TicketSize.large => 34,
  };

  Future<List<TicketBand>> render(Ticket ticket) async {
    final placed = _layout(ticket);
    try {
      final bands = <TicketBand>[];
      for (var top = 0; top < placed.height; top += bandHeight) {
        final h = placed.height - top < bandHeight
            ? placed.height - top
            : bandHeight;
        bands.add(await _band(placed.items, top, h));
      }
      return bands;
    } finally {
      for (final i in placed.items) {
        i.dispose();
      }
    }
  }

  Future<TicketBand> _band(List<_Placed> items, int top, int height) async {
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    canvas.drawRect(
      Rect.fromLTWH(0, 0, width.toDouble(), height.toDouble()),
      Paint()..color = const Color(0xFFFFFFFF),
    );
    canvas.translate(0, -top.toDouble());
    for (final i in items) {
      if (i.top + i.height <= top || i.top >= top + height) continue;
      i.paint(canvas);
    }
    final picture = recorder.endRecording();
    final image = await picture.toImage(width, height);
    picture.dispose();
    final data = await image.toByteData();
    image.dispose();
    return _toBits(data!.buffer.asUint8List(), width, height);
  }

  /// RGBA to 1 bit per dot. The threshold keeps the thin strokes of small
  /// letters.
  static TicketBand _toBits(Uint8List rgba, int width, int height) {
    final widthBytes = (width + 7) ~/ 8;
    final bits = Uint8List(widthBytes * height);
    for (var y = 0; y < height; y++) {
      for (var x = 0; x < width; x++) {
        final p = (y * width + x) * 4;
        final luma =
            (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) ~/ 1000;
        if (luma < 160) bits[y * widthBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    return TicketBand(widthBytes: widthBytes, height: height, bits: bits);
  }

  _Layout _layout(Ticket ticket) {
    final items = <_Placed>[];
    var y = 0.0;
    for (final block in ticket.blocks) {
      final _Placed item = switch (block) {
        TicketGap(:final dots) => _Blank(y, dots.toDouble()),
        TicketRule() => _Rule(y, width.toDouble()),
        TicketText() => _text(block, y),
        TicketPair() => _pair(block, y),
      };
      items.add(item);
      y += item.height;
    }
    return _Layout(items, y.ceil());
  }

  TextPainter _painter(
    String text,
    TicketSize size,
    bool bold, {
    TextAlign align = TextAlign.left,
    double? maxWidth,
    double minWidth = 0,
  }) => TextPainter(
    text: TextSpan(
      text: _printable(text),
      style: TextStyle(
        fontFamily: fontFamily,
        fontSize: fontSizeOf(size),
        fontWeight: bold ? FontWeight.w800 : FontWeight.w400,
        color: const Color(0xFF000000),
        height: 1.3,
        // Drawn again one dot to the right: the printer (seen on the XP-P801A)
        // drops the thinnest strokes of light letters.
        shadows: bold
            ? null
            : const [Shadow(offset: Offset(1, 0), color: Color(0xFF000000))],
      ),
    ),
    // The documents are in French; an Arabic name keeps its own order.
    textDirection: TextDirection.ltr,
    textAlign: align,
  )..layout(minWidth: minWidth, maxWidth: maxWidth ?? width.toDouble());

  _Placed _text(TicketText b, double y) {
    final pad = b.boxed ? 8.0 : 0.0;
    final painter = _painter(
      b.text,
      b.size,
      b.bold,
      align: b.center ? TextAlign.center : TextAlign.left,
      minWidth: b.center && !b.boxed ? width.toDouble() : 0,
      maxWidth: width - pad * 2,
    );
    final x = b.boxed && b.center ? (width - painter.width) / 2 : pad;
    return _Text(y, painter, x, pad, boxed: b.boxed);
  }

  _Placed _pair(TicketPair b, double y) {
    const space = 12.0;
    final end = _painter(b.end, b.size, b.bold);
    final start = _painter(
      b.start,
      b.size,
      b.bold,
      maxWidth: (width - end.width - space).clamp(1, width.toDouble()),
    );
    return _Pair(y, start, end, width.toDouble());
  }

  /// The narrow no-break space of the amounts is missing from many fonts.
  static String _printable(String text) => text.replaceAll('\u202f', '\u00a0');
}

class _Layout {
  const _Layout(this.items, this.height);

  final List<_Placed> items;
  final int height;
}

abstract class _Placed {
  const _Placed(this.top);

  final double top;
  double get height;
  void paint(Canvas canvas);
  void dispose() {}
}

class _Blank extends _Placed {
  const _Blank(super.top, this.height);

  @override
  final double height;

  @override
  void paint(Canvas canvas) {}
}

class _Rule extends _Placed {
  const _Rule(super.top, this.width);

  final double width;

  @override
  double get height => 18;

  @override
  void paint(Canvas canvas) {
    final paint = Paint()..color = const Color(0xFF000000);
    for (var x = 0.0; x < width; x += 12) {
      canvas.drawRect(Rect.fromLTWH(x, top + 8, 8, 2), paint);
    }
  }
}

class _Text extends _Placed {
  const _Text(super.top, this.painter, this.x, this.pad, {required this.boxed});

  final TextPainter painter;
  final double x;
  final double pad;
  final bool boxed;

  @override
  double get height => (painter.height + pad * 2).ceilToDouble();

  @override
  void paint(Canvas canvas) {
    if (boxed) {
      canvas.drawRect(
        Rect.fromLTWH(
          x - pad + 1,
          top + 1,
          painter.width + pad * 2 - 2,
          height - 2,
        ),
        Paint()
          ..color = const Color(0xFF000000)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2,
      );
    }
    painter.paint(canvas, Offset(x, top + pad));
  }

  @override
  void dispose() => painter.dispose();
}

class _Pair extends _Placed {
  const _Pair(super.top, this.start, this.end, this.width);

  final TextPainter start;
  final TextPainter end;
  final double width;

  @override
  double get height =>
      (start.height > end.height ? start.height : end.height).ceilToDouble();

  @override
  void paint(Canvas canvas) {
    start.paint(canvas, Offset(0, top));
    // On the last line of a label that wraps.
    end.paint(canvas, Offset(width - end.width, top + height - end.height));
  }

  @override
  void dispose() {
    start.dispose();
    end.dispose();
  }
}
