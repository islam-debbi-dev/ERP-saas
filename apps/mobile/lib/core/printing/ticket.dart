/// A narrow printed document (80 mm ticket), as a list of blocks from top to
/// bottom. It says what to print, not how: `ticket_raster.dart` draws it.
class Ticket {
  const Ticket(this.blocks);

  final List<TicketBlock> blocks;

  /// Every text of the ticket, for tests.
  List<String> get texts => [
    for (final b in blocks)
      ...switch (b) {
        TicketText(:final text) => [text],
        TicketPair(:final start, :final end) => [start, end],
        TicketRule() || TicketGap() => const <String>[],
      },
  ];
}

enum TicketSize { small, normal, large }

sealed class TicketBlock {
  const TicketBlock();
}

/// A text that wraps on the width of the paper.
class TicketText extends TicketBlock {
  const TicketText(
    this.text, {
    this.size = TicketSize.normal,
    this.bold = false,
    this.center = false,
    this.boxed = false,
  });

  final String text;
  final TicketSize size;
  final bool bold;
  final bool center;

  /// In a frame (DUPLICATA).
  final bool boxed;
}

/// A label on the left and an amount on the right. The amount never wraps;
/// the label takes the width that is left.
class TicketPair extends TicketBlock {
  const TicketPair(
    this.start,
    this.end, {
    this.size = TicketSize.normal,
    this.bold = false,
  });

  final String start;
  final String end;
  final TicketSize size;
  final bool bold;
}

class TicketRule extends TicketBlock {
  const TicketRule();
}

/// Blank paper, in dots (8 dots = 1 mm).
class TicketGap extends TicketBlock {
  const TicketGap(this.dots);

  final int dots;
}
