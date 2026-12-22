import 'package:decimal/decimal.dart';

import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/printing/ticket.dart';
import '../../sales/data/models/sale.dart';
import 'ticket_company.dart';
import 'ticket_document.dart';

/// A validated BL as the API saved it, on an 80 mm ticket. Every amount is
/// the API's own; only what is left to pay is subtracted here, like the PDF.
class BlTicket extends TicketDocument {
  const BlTicket(this.sale);

  final Sale sale;

  @override
  String get key => 'sale:${sale.id}';

  /// The default units are stored as codes; the PDF prints these names.
  static const _units = {
    'PIECE': 'Pièce',
    'KG': 'Kg',
    'LITRE': 'Litre',
    'METRE': 'Mètre',
    'CARTON': 'Carton',
    'FARDEAU': 'Fardeau',
    'SAC': 'Sac',
    'BOITE': 'Boîte',
    'PAQUET': 'Paquet',
  };

  @override
  Ticket build(TicketCompany company, {required bool duplicate}) {
    final backdated = sale.backdateReason != null && sale.validatedAt != null;
    final date = AlgiersDay.display(sale.documentDate);
    return Ticket([
      ...TicketParts.header(
        company,
        title: 'BON DE LIVRAISON',
        number: sale.number,
        date: backdated
            ? 'Date du document : $date (saisie le '
                  '${AlgiersDay.display(AlgiersDay.of(sale.validatedAt))}, '
                  'motif : ${sale.backdateReason})'
            : 'Date : $date',
        duplicate: duplicate,
        cancelled: sale.status == 'CANCELLED' ? 'ANNULÉ' : null,
      ),
      ..._client(),
      if (sale.seller != null)
        TicketText(
          'Vendeur : ${sale.seller!.fullName}',
          size: TicketSize.small,
        ),
      const TicketRule(),
      const TicketPair(
        'Désignation',
        'Montant HT',
        size: TicketSize.small,
        bold: true,
      ),
      for (final l in sale.lines) ..._line(l),
      const TicketRule(),
      ..._totals(),
      if (!sale.assujettiTva && (company.tvaMention ?? '').isNotEmpty)
        TicketText(company.tvaMention!, size: TicketSize.small),
      if (sale.packaging.isNotEmpty) ...[
        const TicketRule(),
        const TicketPair(
          'Emballages',
          'Donnés / Rendus',
          size: TicketSize.small,
          bold: true,
        ),
        for (final p in sale.packaging)
          TicketPair(p.name, '${p.given} / ${p.returned}'),
      ],
      if ((sale.note ?? '').isNotEmpty)
        TicketText('Note : ${sale.note}', size: TicketSize.small),
      ...TicketParts.footer(
        company,
        right: 'Cachet et signature',
        softwareVersion: sale.softwareVersion,
        fiscalHash: sale.fiscalHash,
      ),
    ]);
  }

  List<TicketBlock> _client() {
    final c = sale.clientSnapshot;
    if (c == null) {
      final ref = sale.client;
      return [
        TicketText(
          ref == null ? 'Client comptoir' : _named(ref.name, ref.code),
          bold: true,
        ),
      ];
    }
    final address = [
      c.address,
      c.commune,
      c.wilaya,
    ].where((s) => s != null && s.trim().isNotEmpty).join(', ');
    return [
      TicketText(_named(c.name, c.code), bold: true),
      if (address.isNotEmpty) TicketText(address, size: TicketSize.small),
      if ((c.phone ?? '').isNotEmpty)
        TicketText('Tél. : ${c.phone}', size: TicketSize.small),
      ...TicketParts.legalIds(c.rc, c.nif, c.nis, c.ai),
    ];
  }

  static String _named(String name, String? code) =>
      'Client : ${Money.isolated(name)}${code == null ? '' : ' ($code)'}';

  List<TicketBlock> _line(SaleLine l) {
    final promo = l.promotion?.name;
    final name = Money.isolated(l.designation);
    final unit = l.unitName ?? _units[l.unitCode] ?? l.unitCode;
    return [
      const TicketGap(6),
      TicketText(
        l.isFree
            ? '$name — UG${promo == null ? '' : ' ($promo)'}'
            : promo == null
            ? name
            : '$name — $promo',
        bold: true,
      ),
      TicketPair(
        '${Qty.format(l.qty, isolate: false)} ${Money.isolated(unit)} × '
        '${_amount(l.unitPriceHt)}'
        '${l.discountPct == Decimal.zero ? '' : ' − ${_rate(l.discountPct)} %'}',
        _amount(l.lineHt),
      ),
    ];
  }

  List<TicketBlock> _totals() {
    final timbre = sale.timbre > Decimal.zero;
    final due = sale.totalTtc + sale.timbre;
    final rest = due - sale.paidAmount;
    final total = sale.assujettiTva ? 'Total TTC' : 'Total';
    return [
      if (sale.assujettiTva) ...[
        TicketPair('Total HT', _da(sale.totalHt)),
        for (final t in sale.tvaByRate)
          TicketPair('TVA ${_rate(t.rate)} %', _da(t.tva)),
      ],
      timbre
          ? TicketPair(total, _da(sale.totalTtc))
          : _grand(total, sale.totalTtc),
      if (timbre) ...[
        TicketPair('Timbre fiscal', _da(sale.timbre)),
        _grand('Net à payer', due),
      ],
      if (sale.paidAmount > Decimal.zero) ...[
        TicketPair('Montant versé', _da(sale.paidAmount)),
        if (rest > Decimal.zero)
          TicketPair('Reste à payer', _da(rest), bold: true),
      ],
    ];
  }

  static TicketPair _grand(String label, Decimal amount) =>
      TicketPair(label, _da(amount), size: TicketSize.large, bold: true);

  static String _da(Decimal v) => Money.format(v, isolate: false);
  static String _amount(Decimal v) =>
      Money.format(v, isolate: false, currency: false);
  static String _rate(Decimal v) => Qty.format(v, isolate: false);
}
