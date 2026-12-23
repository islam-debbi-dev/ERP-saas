import 'package:decimal/decimal.dart';

import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/printing/ticket.dart';
import '../../sales/data/models/sale.dart';
import 'ticket_company.dart';
import 'ticket_document.dart';

/// A validated BL as the API saved it, on an 80 mm ticket. TTC only, the
/// owner's choice: the client reads what he pays; HT and TVA are on the PDF. The
/// totals are the API's own; the TTC of a line does not exist there and is
/// worked out here.
class BlTicket extends TicketDocument {
  const BlTicket(this.sale, {this.provisional});

  final Sale sale;

  /// Set for the bon provisoire of a sale the API does not have yet.
  final TicketProvisional? provisional;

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
    final amounts = lineAmounts(sale);
    final client = sale.clientSnapshot?.name ?? sale.client?.name;
    final date = AlgiersDay.display(sale.documentDate);
    return Ticket([
      ...TicketParts.header(
        company,
        title: provisional == null ? 'BON DE LIVRAISON' : 'BON PROVISOIRE',
        number: sale.number,
        date: provisional != null
            ? 'Date : ${AlgiersDay.displayDateTime(provisional!.at)}'
            : backdated
            ? 'Date du document : $date (saisie le '
                  '${AlgiersDay.display(AlgiersDay.of(sale.validatedAt))}, '
                  'motif : ${sale.backdateReason})'
            : 'Date : $date',
        duplicate: duplicate,
        cancelled: sale.status == 'CANCELLED' ? 'ANNULÉ' : null,
      ),
      // The name only, as frozen at the sale: the owner's choice for the ticket.
      // The PDF carries the client's address and legal ids.
      TicketText(
        client == null
            ? 'Client comptoir'
            : 'Client : ${Money.isolated(client)}',
        bold: true,
      ),
      if (sale.seller != null)
        TicketText(
          'Vendeur : ${sale.seller!.fullName}',
          size: TicketSize.small,
        ),
      if (provisional?.truck != null)
        TicketText('Camion : ${provisional!.truck}', size: TicketSize.small),
      const TicketRule(),
      TicketPair(
        'Désignation',
        sale.assujettiTva ? 'Montant TTC' : 'Montant',
        size: TicketSize.small,
        bold: true,
      ),
      for (final (i, l) in sale.lines.indexed) ..._line(l, amounts[i]),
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
        fiscalHash: sale.fiscalHash,
        provisional: provisional,
      ),
    ]);
  }

  /// The TTC of each line, rounded, adding up to the document's own total. The
  /// API rounds the TVA once per rate, not per line, so a few centimes can be
  /// missing or too many: they go on the largest line.
  static List<Decimal> lineAmounts(Sale sale) {
    final amounts = [
      for (final l in sale.lines)
        sale.assujettiTva ? _withTva(l.lineHt, l.tvaRate) : l.lineHt,
    ];
    final gap = sale.totalTtc - Money.sum(amounts);
    // Half a centime per line and per rate at most; more is not rounding.
    final most = Decimal.parse('0.01') * Decimal.fromInt(amounts.length);
    if (gap == Decimal.zero || gap.abs() > most) return amounts;
    var largest = 0;
    for (var i = 1; i < amounts.length; i++) {
      if (amounts[i] > amounts[largest]) largest = i;
    }
    amounts[largest] += gap;
    return amounts;
  }

  static Decimal _withTva(Decimal ht, Decimal rate) =>
      Money.round2(ht + ht * rate * Decimal.parse('0.01'));

  Decimal _ttc(Decimal ht, SaleLine l) =>
      sale.assujettiTva ? _withTva(ht, l.tvaRate) : ht;

  List<TicketBlock> _line(SaleLine l, Decimal amount) {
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
        '${_amount(_ttc(l.unitPriceHt, l))}'
        '${l.discountPct == Decimal.zero ? '' : ' − ${_rate(l.discountPct)} %'}',
        _amount(amount),
      ),
    ];
  }

  List<TicketBlock> _totals() {
    final timbre = sale.timbre > Decimal.zero;
    final due = sale.totalTtc + sale.timbre;
    final rest = due - sale.paidAmount;
    final total = sale.assujettiTva ? 'Total TTC' : 'Total';
    return [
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
