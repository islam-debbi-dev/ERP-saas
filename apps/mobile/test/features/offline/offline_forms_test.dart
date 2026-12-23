import 'dart:convert';

import 'package:decimal/decimal.dart';
import 'package:dio/dio.dart';
import 'package:drift/drift.dart' show Value;
import 'package:drift/native.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/money_action.dart';
import 'package:orvynt_starter/core/offline/day_store.dart' hide Json;
import 'package:orvynt_starter/core/offline/offline_db.dart';
import 'package:orvynt_starter/core/offline/offline_queue.dart';
import 'package:orvynt_starter/core/offline/offline_rules.dart';
import 'package:orvynt_starter/features/catalog/data/models/product.dart';
import 'package:orvynt_starter/features/clients/data/repo/clients_repository.dart';
import 'package:orvynt_starter/features/offline/ui/my_operations_screen.dart';
import 'package:orvynt_starter/features/offline/ui/provisional_document_view.dart';
import 'package:orvynt_starter/features/payments/data/repo/payments_repository.dart';
import 'package:orvynt_starter/features/payments/logic/payment_offline_sender.dart';
import 'package:orvynt_starter/features/payments/logic/versement_cubit.dart';
import 'package:orvynt_starter/features/printing/data/provisional_ticket.dart';
import 'package:orvynt_starter/features/printing/data/ticket_company.dart';
import 'package:orvynt_starter/features/sales/data/repo/sales_repository.dart';
import 'package:orvynt_starter/features/sales/logic/basket.dart';
import 'package:orvynt_starter/features/sales/logic/sale_basket_cubit.dart';
import 'package:orvynt_starter/features/sales/logic/sale_offline_sender.dart';

import '../../helpers/day_fixture.dart';
import '../../helpers/fake_adapter.dart';
import '../../helpers/fake_offline_api.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';

const client = BasketClient(
  id: 'c1',
  code: 'CL-1',
  name: 'Supérette El Baraka',
);
const runner = MoneyActionRunner(askGeoNote: _noNote);
Future<String?> _noNote(Object _) async => null;

void main() {
  late FakeOfflineApi api;
  late OfflineQueue queue;
  late OfflineRules rules;
  final product = Product.fromJson(productJson());

  /// The API of the online calls (prices): it still answers.
  final prices = ApiClient(
    dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
      ..httpClientAdapter = FakeAdapter(
        (o) => FakeReply(200, {
          'assujettiTva': true,
          'lines': [
            pricedLine(index: 0, qty: '10.000', lineHt: '9120.00')
              ..['factorToBase'] = '24.000',
            pricedLine(index: 0, qty: '1.000', lineHt: '0.00', isFree: true)
              ..['factorToBase'] = '24.000',
          ],
          'totalHt': '9120.00',
          'totalTva': '1732.80',
          'totalTtc': '10852.80',
        }),
      ),
  );

  Future<void> open() async {
    api = FakeOfflineApi()..net = Net.down;
    queue = OfflineQueue(
      OfflineDb(NativeDatabase.memory()),
      api.client,
      answerWait: const Duration(seconds: 1),
    );
    await queue.open();
    api
      ..sync = dayFixture(DateTime.now())
      ..net = Net.up;
    final day = DayStore(queue, api.client);
    await day.download();
    api.net = Net.down;
    rules = OfflineRules(day, queue, can: (_) => false);
  }

  SaleBasketCubit basket() => SaleBasketCubit(
    SalesRepository(prices),
    client: client,
    offline: SaleOfflineSender(queue, rules),
  )..add(product, product.unitById('u-crt')!, Decimal.fromInt(10));

  test(
    'a sale without network: frozen bon, provisional result, then the BL',
    () async {
      await open();
      final cubit = basket()..setPaid(Decimal.fromInt(11000));
      final result = await cubit.submit(
        truckId: 'v1',
        geo: null,
        runner: runner,
      );
      final op = cubit.state.issued!;
      expect(OfflineQueue.isLocalId(result!.sale.id), isTrue);
      expect(result.sale.totalTtc, Decimal.parse('10852.80'));
      expect(result.sale.paidAmount, Decimal.parse('10852.80'));
      expect(result.change, Decimal.parse('147.20'));
      // The ticket says the same as the bon on the screen.
      final ticket = ticketOfOperation(op)!
          .build(const TicketCompany(name: 'X'), duplicate: false)
          .texts
          .join(' | ')
          .replaceAll(RegExp('[\u202f\u00a0]'), ' ');
      expect(ticket, contains('BON PROVISOIRE'));
      expect(ticket, contains(op.ref));
      expect(ticket, contains('Total TTC | 10 852,80 DA'));
      expect(ticket, contains('Grossiste Demo'));

      api.net = Net.up;
      await queue.drain(force: true);
      final body = api.of('/sales/quick').single['body'] as Json;
      expect(body['paidAmount'], '11000.00');
      expect(body['warehouseId'], 'v1');
      final offline = body['offline'] as Json;
      expect(offline['ref'], op.ref);
      expect(offline['expectedTtc'], '10852.80');
      expect(offline['assujettiTva'], isTrue);
      final lines = offline['lines'] as List<dynamic>;
      expect(lines, hasLength(2));
      expect(lines.first, containsPair('factorToBase', '24'));
      expect(lines.last, containsPair('isFree', true));
      await cubit.close();
      await queue.close();
    },
  );

  test('comptoir not fully paid: no bon, the basket stays open', () async {
    await open();
    final cubit = basket()
      ..setClient(null)
      ..setPaid(Decimal.fromInt(100));
    await cubit.submit(truckId: null, geo: null, runner: runner);
    expect(cubit.state.error!.code, 'CLIENT_REQUIRED_FOR_CREDIT');
    expect(cubit.state.issued, isNull);
    expect(cubit.state.locked, isFalse);
    expect(await queue.waiting(), isEmpty);
    await cubit.close();
    await queue.close();
  });

  test('a versement without network is kept and sent once', () async {
    await open();
    final cubit = VersementCubit(
      PaymentsRepository(prices),
      ClientsRepository(prices),
      clientId: 'c1',
      offline: PaymentOfflineSender(queue, rules, client: client),
    )..setAmount(Decimal.fromInt(5000));
    final paid = await cubit.submit(geo: null, runner: runner);
    expect(paid!.number, startsWith('HL-'));
    expect(cubit.state.issued, isNotNull);
    final ticket = ticketOfOperation(cubit.state.issued!)!
        .build(const TicketCompany(name: 'X'), duplicate: false)
        .texts
        .join(' | ')
        .replaceAll(RegExp('[\u202f\u00a0]'), ' ');
    expect(ticket, contains('REÇU PROVISOIRE'));
    expect(ticket, contains('Montant | 5 000,00 DA'));
    api.net = Net.up;
    await queue.drain(force: true);
    await queue.drain(force: true);
    expect(api.of('/payments'), hasLength(1));
    await cubit.close();
    await queue.close();
  });

  for (final locale in ['ar', 'fr', 'en']) {
    testWidgets('Mes opérations and the bon at 360 dp in $locale', (
      tester,
    ) async {
      late OfflineOp sale;
      await tester.runAsync(() async {
        await open();
        final cubit = basket()..setPaid(Decimal.fromInt(5000));
        await cubit.submit(truckId: null, geo: null, runner: runner);
        sale = cubit.state.issued!;
        await cubit.close();
        api
          ..net = Net.up
          ..refuseAll = 'NOT_FOUND';
        await queue.drain(force: true);
        api
          ..refuseAll = null
          ..net = Net.down;
        await queue.submit(
          OfflineTicket(),
          () => const OfflineDraft(
            kind: OfflineKind.payment,
            path: '/payments',
            body: {'clientId': 'c1', 'amount': '50.00'},
            clientName: 'Alimentation générale Ben Abdelkader et Fils',
            amount: '1234567.89',
          ),
        );
        // The API failed several times on the versement.
        final db = queue.db;
        await (db.update(
          db.offlineOps,
        )..where((o) => o.opId.isNotValue(sale.opId))).write(
          const OfflineOpsCompanion(
            serverErrors: Value(OfflineQueue.problemTries),
          ),
        );
      });
      await pumpScreen(
        tester,
        MyOperationsScreen(queue: queue),
        locale: locale,
      );
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 60)),
      );
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.hourglass_top), findsOneWidget);
      expect(find.byIcon(Icons.warning_amber_rounded), findsOneWidget);
      expect(find.byIcon(Icons.cloud_upload_outlined), findsOneWidget);
      expect(
        find.textContaining(switch (locale) {
          'ar' => 'اتصل بالمكتب',
          'fr' => 'Appelez le bureau',
          _ => 'Call the office',
        }),
        findsOneWidget,
      );
      expectNoOverflow(tester);

      await pumpScreen(
        tester,
        ProvisionalDocumentView(op: sale, queue: queue, onDone: () {}),
        locale: locale,
      );
      expect(find.text(sale.ref), findsOneWidget);
      expect(find.text('Grossiste Demo'), findsOneWidget);
      expect(find.textContaining('Vendeur'), findsOneWidget);
      final shown = jsonDecode(sale.display) as Map<String, dynamic>;
      for (final l in shown['lines'] as List<dynamic>) {
        expect(
          find.text((l as Map<String, dynamic>)['designation'] as String),
          findsWidgets,
        );
      }
      // Never the name of a numbered document before the API gave the number.
      expect(find.textContaining('BL-'), findsNothing);
      expect(
        find.textContaining(RegExp('facture', caseSensitive: false)),
        findsNothing,
      );
      expectNoOverflow(tester);

      await pumpScreen(
        tester,
        ProvisionalDocumentView(
          op: sale.copyWith(
            state: OfflineOpState.sent,
            resultNumber: const Value('BL-2026-000042'),
          ),
          key: const ValueKey('sent'),
        ),
        locale: locale,
      );
      expect(find.text('BL-2026-000042'), findsOneWidget);
      // No longer called provisional in the title.
      expect(
        find.descendant(
          of: find.byType(AppBar),
          matching: find.text(switch (locale) {
            'ar' => 'بيع',
            'fr' => 'Vente',
            _ => 'Sale',
          }),
        ),
        findsOneWidget,
      );
      expect(find.textContaining(sale.ref), findsOneWidget);
      expectNoOverflow(tester);
      await tester.pumpWidget(const SizedBox());
      // The stream's cancel timer runs on the fake clock: first the clock, then close.
      await tester.pump(const Duration(seconds: 1));
      final closed = queue.close();
      await tester.pump(const Duration(seconds: 1));
      await tester.runAsync(
        () => closed.timeout(const Duration(seconds: 5), onTimeout: () {}),
      );
    });
  }
}
