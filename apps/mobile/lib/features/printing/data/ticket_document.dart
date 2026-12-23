import '../../../core/printing/ticket.dart';
import 'ticket_company.dart';

/// A document that can come out of the ticket printer. Printed documents are
/// in French, like the API's PDFs (`apps/api/src/printing/templates`), whose
/// wording the tickets keep.
abstract class TicketDocument {
  const TicketDocument();

  /// Names the document on this phone, to say DUPLICATA the second time.
  String get key;

  Ticket build(TicketCompany company, {required bool duplicate});
}

/// What a ticket says when the API has not given the document its number yet.
class TicketProvisional {
  const TicketProvisional({required this.notice, required this.at, this.truck});

  final String notice;

  /// When it happened, on the phone.
  final DateTime at;
  final String? truck;
}

/// The parts every ticket shares.
class TicketParts {
  TicketParts._();

  static bool _has(String? s) => s != null && s.trim().isNotEmpty;

  static List<TicketBlock> header(
    TicketCompany company, {
    required String title,
    required String? number,
    required String date,
    required bool duplicate,
    String? cancelled,
  }) => [
    TicketText(company.name, size: TicketSize.large, bold: true, center: true),
    if (_has(company.address))
      TicketText(company.address!, size: TicketSize.small, center: true),
    if (_has(company.phone))
      TicketText(
        'Tél. : ${company.phone}',
        size: TicketSize.small,
        center: true,
      ),
    const TicketRule(),
    TicketText(title, size: TicketSize.large, bold: true, center: true),
    if (_has(number)) TicketText('N° $number', bold: true, center: true),
    TicketText(date, center: true),
    if (cancelled != null) ...[
      const TicketGap(8),
      TicketText(
        cancelled,
        size: TicketSize.large,
        bold: true,
        center: true,
        boxed: true,
      ),
    ],
    if (duplicate) ...[
      const TicketGap(8),
      const TicketText('DUPLICATA', bold: true, center: true, boxed: true),
    ],
    const TicketRule(),
  ];

  /// Signatures, the company's own footer, then the fiscal fingerprint
  /// (phase 45). The software version is on the PDF only, the owner's choice.
  static List<TicketBlock> footer(
    TicketCompany company, {
    required String right,
    required String? fiscalHash,
    TicketProvisional? provisional,
  }) => [
    if (provisional != null) ...[
      const TicketRule(),
      TicketText(provisional.notice, size: TicketSize.small, center: true),
    ],
    const TicketGap(12),
    TicketPair('Le client', right, size: TicketSize.small),
    const TicketGap(110),
    if (_has(company.footer))
      TicketText(company.footer!, size: TicketSize.small, center: true),
    TicketText(
      _has(fiscalHash)
          ? 'Debvora · Empreinte : ${fiscalHash!.length > 8 ? fiscalHash.substring(0, 8) : fiscalHash}'
          : 'Debvora',
      size: TicketSize.small,
      center: true,
    ),
  ];
}
