import '../../../core/helpers/algiers_day.dart';
import '../../../core/helpers/money.dart';
import '../../../core/printing/ticket.dart';
import '../../payments/data/models/payment.dart';
import 'ticket_company.dart';
import 'ticket_document.dart';

/// A versement as the API saved it, on an 80 mm ticket.
class ReceiptTicket extends TicketDocument {
  const ReceiptTicket(this.payment);

  final Payment payment;

  @override
  String get key => 'payment:${payment.id}';

  static const _modes = {
    'ESPECES': 'Espèces',
    'CHEQUE': 'Chèque',
    'VIREMENT': 'Virement',
  };

  @override
  Ticket build(TicketCompany company, {required bool duplicate}) {
    final p = payment;
    final client = p.client;
    return Ticket([
      ...TicketParts.header(
        company,
        title: 'REÇU DE VERSEMENT',
        number: p.number,
        date: 'Reçu le ${AlgiersDay.displayDateTime(p.receivedAt)}',
        duplicate: duplicate,
        cancelled: switch (p.status) {
          'VALID' => null,
          'BOUNCED' => 'IMPAYÉ',
          _ => 'ANNULÉ',
        },
      ),
      if (client != null)
        TicketText(
          'Reçu de : ${Money.isolated(client.name)} (${client.code})',
          bold: true,
        ),
      TicketPair('Mode', _modes[p.mode] ?? p.mode),
      if ((p.reference ?? '').isNotEmpty)
        TicketPair(
          p.mode == 'CHEQUE' ? 'Chèque n°' : 'Référence',
          p.reference!,
        ),
      if ((p.bank ?? '').isNotEmpty) TicketPair('Banque', p.bank!),
      if (p.dueDate != null)
        TicketPair('Échéance', AlgiersDay.display(p.dueDate!)),
      if (p.receivedBy != null) TicketPair('Reçu par', p.receivedBy!.fullName),
      const TicketRule(),
      TicketPair(
        'Montant',
        Money.format(p.amount, isolate: false),
        size: TicketSize.large,
        bold: true,
      ),
      if (p.allocations.isNotEmpty) ...[
        const TicketRule(),
        const TicketPair(
          'Document réglé',
          'Montant',
          size: TicketSize.small,
          bold: true,
        ),
        for (final a in p.allocations)
          TicketPair(
            '${a.saleType == 'FACTURE' ? 'Facture' : 'BL'} '
                    '${a.saleNumber ?? ''}'
                .trim(),
            Money.format(a.amount, isolate: false),
          ),
      ],
      if ((p.note ?? '').isNotEmpty)
        TicketText('Note : ${p.note}', size: TicketSize.small),
      ...TicketParts.footer(
        company,
        right: 'Le caissier',
        softwareVersion: p.softwareVersion,
        fiscalHash: p.fiscalHash,
      ),
    ]);
  }
}
