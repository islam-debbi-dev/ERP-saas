import 'dart:typed_data';

import 'ticket_raster.dart';

/// The few ESC/POS commands a ticket printed as an image needs.
class EscPos {
  EscPos._();

  /// `ESC @`: forgets what an earlier job left.
  static const init = [0x1B, 0x40];

  /// `ESC J n`: feeds the paper past the tear bar (12 mm).
  static const feedEnd = [0x1B, 0x4A, 96];

  /// The largest image of one `GS v 0`: small printers have a small memory.
  static const maxRows = 128;

  /// The whole job: init, the image in slices (`GS v 0`), feed.
  static Uint8List job(List<TicketBand> bands) {
    final out = BytesBuilder(copy: false)..add(init);
    for (final band in bands) {
      for (var row = 0; row < band.height; row += maxRows) {
        final rows = band.height - row < maxRows ? band.height - row : maxRows;
        out
          ..add([
            0x1D, 0x76, 0x30, 0x00, //
            band.widthBytes & 0xFF, band.widthBytes >> 8,
            rows & 0xFF, rows >> 8,
          ])
          ..add(
            Uint8List.sublistView(
              band.bits,
              row * band.widthBytes,
              (row + rows) * band.widthBytes,
            ),
          );
      }
    }
    out.add(feedEnd);
    return out.takeBytes();
  }
}
