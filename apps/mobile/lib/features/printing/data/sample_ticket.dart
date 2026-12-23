import '../../../core/helpers/algiers_day.dart';
import '../../../core/printing/ticket.dart';
import 'ticket_company.dart';
import 'ticket_document.dart';

/// The test ticket: no sale, no number, no amount that could pass for one. It
/// shows Arabic, small and large letters and both edges of the paper.
class SampleTicket extends TicketDocument {
  const SampleTicket();

  @override
  String get key => 'sample';

  @override
  Ticket build(TicketCompany company, {required bool duplicate}) => Ticket([
    ...TicketParts.header(
      company,
      title: 'TICKET DE TEST',
      number: null,
      date: AlgiersDay.displayDateTime(DateTime.now()),
      duplicate: false,
    ),
    const TicketText('Ce ticket n’est pas un document de vente.'),
    const TicketGap(8),
    const TicketText(
      'Client : \u2068محل البركة للمواد الغذائية\u2069',
      bold: true,
    ),
    const TicketGap(8),
    const TicketText('Lait demi-écrémé 1 L', bold: true),
    const TicketPair('2 Carton × 0,00', '0,00'),
    const TicketText('\u2068زيت المائدة 5 لتر\u2069', bold: true),
    const TicketPair('10 Bidon × 0,00', '0,00'),
    const TicketRule(),
    const TicketPair(
      'Total',
      '0,00\u00a0DA',
      size: TicketSize.large,
      bold: true,
    ),
    const TicketRule(),
    const TicketPair('|<', '>|', size: TicketSize.small),
    const TicketText(
      'Si les deux bords et les noms en arabe sont nets, '
      'l’imprimante convient.',
      size: TicketSize.small,
      center: true,
    ),
  ]);
}
