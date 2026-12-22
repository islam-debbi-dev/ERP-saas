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
    ...legalIds(company.rc, company.nif, company.nis, company.ai, center: true),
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

  static List<TicketBlock> legalIds(
    String? rc,
    String? nif,
    String? nis,
    String? ai, {
    bool center = false,
  }) => [
    for (final (label, value) in [
      ('RC', rc),
      ('NIF', nif),
      ('NIS', nis),
      ('AI', ai),
    ])
      if (_has(value))
        TicketText('$label : $value', size: TicketSize.small, center: center),
  ];

  /// Signatures, the company's own footer, then what the fiscal rules ask on
  /// every document (phase 45).
  static List<TicketBlock> footer(
    TicketCompany company, {
    required String right,
    required String? softwareVersion,
    required String? fiscalHash,
  }) => [
    const TicketGap(12),
    TicketPair('Le client', right, size: TicketSize.small),
    const TicketGap(110),
    if (_has(company.footer))
      TicketText(company.footer!, size: TicketSize.small, center: true),
    TicketText(
      [
        _has(softwareVersion) ? 'Debvora v$softwareVersion' : 'Debvora',
        if (_has(fiscalHash))
          'Empreinte : ${fiscalHash!.length > 8 ? fiscalHash.substring(0, 8) : fiscalHash}',
      ].join(' · '),
      size: TicketSize.small,
      center: true,
    ),
  ];
}
