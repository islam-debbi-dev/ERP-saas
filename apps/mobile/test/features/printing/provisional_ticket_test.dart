import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:drift/drift.dart' show Value;
import 'package:drift/native.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/offline/offline_db.dart';
import 'package:orvynt_starter/core/offline/offline_queue.dart';
import 'package:orvynt_starter/core/printing/ticket_printer.dart';
import 'package:orvynt_starter/features/offline/ui/my_operations_screen.dart';
import 'package:orvynt_starter/features/offline/ui/provisional_document_view.dart';
import 'package:orvynt_starter/features/printing/data/bl_ticket.dart';
import 'package:orvynt_starter/features/printing/data/printer_store.dart';
import 'package:orvynt_starter/features/printing/data/provisional_ticket.dart';
import 'package:orvynt_starter/features/printing/data/ticket_company.dart';
import 'package:orvynt_starter/features/printing/data/ticket_document.dart';
import 'package:orvynt_starter/features/printing/data/ticket_print_service.dart';
import 'package:orvynt_starter/features/printing/ui/ticket_print_button.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fake_offline_api.dart';
import '../../helpers/fake_ticket_printer.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';

const _company = TicketCompany(name: 'Nom enregistré', footer: 'Merci');

const _head = {
  'company': 'SARL Benali Distribution',
  'address': 'Sétif',
  'phone': '035 00 00 00',
  'ids': ['RC 19/00-123', 'NIF 000019'],
  'seller': 'Karim Vendeur',
  'truck': 'VAN-1',
};

/// What the queue keeps of a sale: 2 cartons at 19 %, 1 at 9 %, 1 free.
OfflineDraft saleDraft({bool assujetti = true, String? client = 'محل البركة'}) {
  Map<String, dynamic> line(
    String name,
    String qty,
    String price,
    String ht, {
    bool free = false,
  }) => {
    'designation': name,
    'unit': 'CARTON',
    'qty': qty,
    'unitPriceHt': price,
    'discountPct': '0',
    'lineHt': ht,
    'isFree': free,
    'promotion': free ? 'Ramadan' : null,
  };
  return OfflineDraft(
    kind: OfflineKind.sale,
    path: '/sales/quick',
    clientId: client == null ? null : 'c1',
    clientName: client,
    amount: assujetti ? '3470.00' : '3000.00',
    display: {
      ..._head,
      'lines': [
        line('Eau minérale 1,5 L', '2', '1000.00', '2000.00'),
        line('Lait 1 L', '1', '1000.00', '1000.00'),
        line('Lessive', '1', '0.00', '0.00', free: true),
      ],
      'totalHt': '3000.00',
      'totalTva': assujetti ? '470.00' : '0.00',
      'totalTtc': assujetti ? '3470.00' : '3000.00',
      'paid': '1000.00',
      'rest': assujetti ? '2470.00' : '2000.00',
      'change': '0.00',
      'mode': 'ESPECES',
    },
    body: const {'note': 'Livrer derrière'},
    offline: {
      'assujettiTva': assujetti,
      'lines': [
        for (final (id, rate) in const [
          ('p1', '19.00'),
          ('p2', '9.00'),
          ('p3', '19.00'),
        ])
          {'productId': id, 'tvaRate': rate},
      ],
    },
  );
}

OfflineDraft paymentDraft() => const OfflineDraft(
  kind: OfflineKind.payment,
  path: '/payments',
  clientId: 'c1',
  clientName: 'Supérette El Baraka',
  amount: '5000.00',
  display: {..._head, 'mode': 'CHEQUE', 'reference': '778899'},
  body: {'reference': '778899', 'bank': 'BNA', 'dueDate': '2026-12-30'},
);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late OfflineQueue queue;

  Future<OfflineOp> keep(OfflineDraft draft) async {
    final api = FakeOfflineApi()..net = Net.down;
    queue = OfflineQueue(
      OfflineDb(NativeDatabase.memory()),
      api.client,
      answerWait: const Duration(seconds: 1),
    );
    await queue.open();
    await queue.submit(OfflineTicket(), () => draft);
    return (await queue.waiting()).single;
  }

  /// The texts of the ticket, without the marks that keep names in order.
  List<String> textsOf(TicketDocument ticket, {bool duplicate = false}) => [
    for (final t in ticket.build(_company, duplicate: duplicate).texts)
      t
          .replaceAll(RegExp('[\u2066-\u2069]'), '')
          .replaceAll(RegExp('[\u202f\u00a0]'), ' '),
  ];
  String amount(List<String> texts, String label) =>
      texts[texts.indexOf(label) + 1];

  test('the bon provisoire: phone reference, TTC, never a BL number', () async {
    final op = await keep(saleDraft());
    final ticket = ticketOfOperation(op)!;
    expect(ticket.key, 'offline:${op.opId}');
    final t = textsOf(ticket);
    expect(
      t,
      containsAll(<String>[
        'SARL Benali Distribution',
        'Tél. : 035 00 00 00',
        'BON PROVISOIRE',
        'N° ${op.ref}',
        'Camion : VAN-1',
        'Client : محل البركة',
        'Eau minérale 1,5 L',
        'Note : Livrer derrière',
      ]),
    );
    expect(amount(t, 'Total TTC'), '3 470,00 DA');
    expect(t.join('\n'), contains('2 380,00'));
    expect(t.join('\n'), contains('1 090,00'));
    expect(t.join('\n'), contains('établi à la synchronisation'));
    // No fingerprint yet: the API makes it with the number.
    expect(t.last, 'Debvora');
    final all = t.join('\n');
    expect(all, isNot(contains('BL-')));
    expect(all, isNot(contains('BON DE LIVRAISON')));
    expect(all.toLowerCase(), isNot(contains('facture')));
    expect(all, isNot(contains('NIF')));
    expect(all, isNot(contains('DUPLICATA')));
    expect(textsOf(ticket, duplicate: true).join(), contains('DUPLICATA'));
    await queue.close();
  });

  test('a company without TVA, a sale at the counter', () async {
    final op = await keep(saleDraft(assujetti: false, client: null));
    final t = textsOf(ticketOfOperation(op)!);
    expect(t.join('\n'), contains('3 000,00 DA'));
    expect(t.join('\n'), isNot(contains('2 380,00')));
    await queue.close();
  });

  test('the reçu provisoire', () async {
    final op = await keep(paymentDraft());
    final t = textsOf(ticketOfOperation(op)!);
    expect(
      t,
      containsAll(<String>[
        'REÇU PROVISOIRE',
        'N° ${op.ref}',
        'Reçu de : Supérette El Baraka',
      ]),
    );
    expect(amount(t, 'Mode'), 'Chèque');
    expect(amount(t, 'Chèque n°'), '778899');
    expect(amount(t, 'Banque'), 'BNA');
    expect(amount(t, 'Montant'), '5 000,00 DA');
    expect(t.last, 'Debvora');
    await queue.close();
  });

  test('once sent the ticket is the numbered document', () async {
    final op = await keep(saleDraft());
    final sent = op.copyWith(
      state: OfflineOpState.sent,
      resultBody: Value(jsonEncode(saleResultJson())),
    );
    final ticket = ticketOfOperation(sent)!;
    expect(ticket, isA<BlTicket>());
    expect(ticket.key, 'sale:sale-1');
    // Refused by the API: the client still holds the bon provisoire.
    expect(
      ticketOfOperation(op.copyWith(state: OfflineOpState.refused)),
      isA<ProvisionalTicket>(),
    );
    expect(ticketOfOperation(op.copyWith(kind: OfflineKind.visit)), isNull);
    await queue.close();
  });

  for (final locale in ['ar', 'fr', 'en']) {
    testWidgets('prints without a connection from Mes opérations, $locale', (
      tester,
    ) async {
      SharedPreferences.setMockInitialValues({});
      final printer = FakeTicketPrinter();
      getIt.registerSingleton<TicketPrintService>(
        TicketPrintService(
          printer,
          ApiClient(
            dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
              ..httpClientAdapter = FakeAdapter(
                (_) => const FakeReply.fail(DioExceptionType.connectionError),
              ),
          ),
        ),
      );
      addTearDown(getIt.reset);
      late OfflineOp op;
      await tester.runAsync(() async {
        await const PrinterStore().savePrinter(
          const PairedPrinter(address: '66:22:11:00:AA:BB', name: 'XP-P801A'),
        );
        op = await keep(saleDraft());
      });
      await pumpScreen(
        tester,
        ProvisionalDocumentView(op: op, onDone: () {}),
        locale: locale,
      );
      expect(find.byType(TicketPrintButton), findsOneWidget);
      expectNoOverflow(tester);

      await pumpScreen(
        tester,
        MyOperationsScreen(key: const ValueKey('ops'), queue: queue),
        locale: locale,
      );
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 60)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.hourglass_top));
      await tester.pumpAndSettle();
      expect(find.byType(ProvisionalDocumentView), findsOneWidget);
      await tester.tap(find.byType(TicketPrintButton));
      for (var i = 0; i < 30 && printer.jobs.isEmpty; i++) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 50)),
        );
        await tester.pump(const Duration(milliseconds: 60));
      }
      expect(printer.jobs, hasLength(1));
      expect(
        await tester.runAsync(
          () => const PrinterStore().wasPrinted('offline:${op.opId}'),
        ),
        isTrue,
      );
      expectNoOverflow(tester);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 1));
      final closed = queue.close();
      await tester.pump(const Duration(seconds: 1));
      await tester.runAsync(
        () => closed.timeout(const Duration(seconds: 5), onTimeout: () {}),
      );
    });
  }
}
