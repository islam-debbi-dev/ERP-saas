import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/helpers/money.dart';
import 'package:orvynt_starter/core/printing/ticket.dart';
import 'package:orvynt_starter/features/payments/data/models/payment.dart';
import 'package:orvynt_starter/features/printing/data/bl_ticket.dart';
import 'package:orvynt_starter/features/printing/data/receipt_ticket.dart';
import 'package:orvynt_starter/features/printing/data/ticket_company.dart';
import 'package:orvynt_starter/features/sales/data/models/sale.dart';

import '../../helpers/fixtures.dart';

const company = TicketCompany(
  name: 'SARL Benali Distribution',
  address: 'Zone industrielle, Bordj Bou Arréridj',
  phone: '035 00 00 00',
  rc: '34/00-0000000B00',
  nif: '000000000000000',
  tvaMention: 'TVA non applicable',
);

Map<String, dynamic> saleJson([Map<String, dynamic> changes = const {}]) => {
  ...saleResultJson()['sale'] as Map<String, dynamic>,
  'tvaByRate': [
    {'rate': '19.00', 'baseHt': '1920.00', 'tva': '364.80'},
  ],
  'softwareVersion': '2026.12.22-7199d78',
  'fiscalHash': 'abcdef0123456789',
  ...changes,
};

Map<String, dynamic> lineJson(Map<String, dynamic> changes) => {
  ...(saleJson()['lines'] as List).first as Map<String, dynamic>,
  ...changes,
};

List<String> textsOf(Map<String, dynamic> json, {bool duplicate = false}) =>
    BlTicket(
      Sale.fromJson(json),
    ).build(company, duplicate: duplicate).texts.map(plain).toList();

/// Without the marks that keep amounts and names in order.
String plain(String s) => s
    .replaceAll(RegExp('[\u2066-\u2069]'), '')
    .replaceAll(RegExp('[\u202f\u00a0]'), ' ');

/// The amount printed in front of [label].
String? amount(List<String> texts, String label) {
  final i = texts.indexOf(label);
  return i < 0 ? null : texts[i + 1];
}

void main() {
  group('BL ticket', () {
    test('says who, what and how much, with the API figures', () {
      final t = textsOf(saleJson());
      expect(
        t,
        containsAll(<String>[
          'SARL Benali Distribution',
          'NIF : 000000000000000',
          'BON DE LIVRAISON',
          'N° BL-2026-000130',
          'Date : 22/11/2026',
          'Client : Supérette El Baraka (CL-001)',
          'Eau minérale 1,5 L',
        ]),
      );
      expect(amount(t, '2 CRT × 960,00'), '1 920,00');
      expect(amount(t, 'Total HT'), '1 920,00 DA');
      expect(amount(t, 'TVA 19 %'), '364,80 DA');
      expect(amount(t, 'Total TTC'), '2 284,80 DA');
      expect(amount(t, 'Montant versé'), '1 000,00 DA');
      expect(amount(t, 'Reste à payer'), '1 284,80 DA');
      expect(t.last, 'Debvora v2026.12.22-7199d78 · Empreinte : abcdef01');
      expect(t, isNot(contains('DUPLICATA')));
      expect(t, isNot(contains('TVA non applicable')));
    });

    test('timbre: net à payer, and the rest counts it', () {
      final t = textsOf(saleJson({'timbre': '23.00'}));
      expect(amount(t, 'Timbre fiscal'), '23,00 DA');
      expect(amount(t, 'Net à payer'), '2 307,80 DA');
      expect(amount(t, 'Reste à payer'), '1 307,80 DA');
    });

    test('paid in full: no rest; nothing paid: neither line', () {
      final full = textsOf(saleJson({'paidAmount': '2284.80'}));
      expect(amount(full, 'Montant versé'), '2 284,80 DA');
      expect(full, isNot(contains('Reste à payer')));
      final none = textsOf(saleJson({'paidAmount': '0.00'}));
      expect(none, isNot(contains('Montant versé')));
      expect(none, isNot(contains('Reste à payer')));
    });

    test('without TVA: one total and the mention', () {
      final t = textsOf(
        saleJson({
          'assujettiTva': false,
          'tvaByRate': <Object>[],
          'totalTva': '0.00',
          'totalTtc': '1920.00',
        }),
      );
      expect(amount(t, 'Total'), '1 920,00 DA');
      expect(t, isNot(contains('Total HT')));
      expect(t, contains('TVA non applicable'));
    });

    test('free goods, promotion, remise and units like the PDF', () {
      final t = textsOf(
        saleJson({
          'lines': [
            lineJson({
              'unitCode': 'CARTON',
              'discountPct': '5.00',
              'promotion': {'id': 'p', 'name': 'Ramadan'},
            }),
            lineJson({
              'id': 'l2',
              'isFree': true,
              'unitCode': 'PIECE',
              'qty': '6.000',
              'unitPriceHt': '0.00',
              'lineHt': '0.00',
              'promotion': {'id': 'p', 'name': 'Ramadan'},
            }),
          ],
        }),
      );
      expect(t, contains('Eau minérale 1,5 L — Ramadan'));
      expect(t, contains('2 Carton × 960,00 − 5 %'));
      expect(t, contains('Eau minérale 1,5 L — UG (Ramadan)'));
      expect(amount(t, '6 Pièce × 0,00'), '0,00');
    });

    test('client identity frozen on the document, crates, note', () {
      final t = textsOf(
        saleJson({
          'clientSnapshot': {
            'code': 'CL-001',
            'name': 'محل البركة',
            'phone': '0550 00 00 00',
            'address': 'Rue 1',
            'wilaya': 'Sétif',
            'commune': 'El Eulma',
            'rc': 'RC-9',
            'nif': null,
            'nis': null,
            'ai': null,
          },
          'packaging': [
            {
              'packagingTypeId': 'k',
              'name': 'Caisse 24',
              'given': 5,
              'returned': 3,
            },
          ],
          'note': 'Livrer derrière',
        }),
      );
      expect(t, contains('Client : محل البركة (CL-001)'));
      expect(t, contains('Rue 1, El Eulma, Sétif'));
      expect(t, contains('RC : RC-9'));
      expect(amount(t, 'Caisse 24'), '5 / 3');
      expect(t, contains('Note : Livrer derrière'));
    });

    test('cancelled, printed again, dated yesterday, counter sale', () {
      final t = textsOf(
        saleJson({
          'status': 'CANCELLED',
          'client': null,
          'backdateReason': 'Panne de réseau',
          'documentDate': '2026-11-21',
        }),
        duplicate: true,
      );
      expect(t, contains('ANNULÉ'));
      expect(t, contains('DUPLICATA'));
      expect(t, contains('Client comptoir'));
      expect(
        t,
        contains(
          'Date du document : 21/11/2026 (saisie le 22/11/2026, '
          'motif : Panne de réseau)',
        ),
      );
    });
  });

  test('versement receipt', () {
    Ticket build(String status) => ReceiptTicket(
      Payment.fromJson({
        'id': 'pay-1',
        'number': 'VER-2026-000012',
        'client': {'id': 'c1', 'code': 'CL-001', 'name': 'محل البركة'},
        'amount': '15000.50',
        'mode': 'CHEQUE',
        'status': status,
        'reference': '00123',
        'bank': 'BNA',
        'dueDate': '2026-12-30',
        'note': null,
        'receivedAt': '2026-12-22T09:31:00.000Z',
        'receivedBy': {'id': 'u', 'fullName': 'Karim'},
        'allocations': [
          {
            'saleId': 's1',
            'saleNumber': 'BL-2026-000130',
            'saleType': 'BL',
            'amount': '15000.50',
          },
        ],
        'softwareVersion': null,
        'fiscalHash': null,
      }),
    ).build(company, duplicate: false);
    final t = build('VALID').texts.map(plain).toList();
    expect(t, contains('REÇU DE VERSEMENT'));
    expect(t, contains('N° VER-2026-000012'));
    expect(t, contains('Reçu le 22/12/2026 10:31'));
    expect(t, contains('Reçu de : محل البركة (CL-001)'));
    expect(amount(t, 'Mode'), 'Chèque');
    expect(amount(t, 'Chèque n°'), '00123');
    expect(amount(t, 'Échéance'), '30/12/2026');
    expect(amount(t, 'Montant'), '15 000,50 DA');
    expect(amount(t, 'BL BL-2026-000130'), '15 000,50 DA');
    expect(t, isNot(contains('ANNULÉ')));
    expect(build('CANCELLED').texts, contains('ANNULÉ'));
    expect(build('BOUNCED').texts, contains('IMPAYÉ'));
  });

  test('names carry their own direction', () {
    final t = BlTicket(
      Sale.fromJson(saleJson()),
    ).build(company, duplicate: false).texts;
    expect(t, contains(Money.isolated('Eau minérale 1,5 L')));
  });
}
