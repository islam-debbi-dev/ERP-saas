import 'dart:async';
import 'dart:io';

import 'package:decimal/decimal.dart';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/geo/geo_service.dart';
import 'package:orvynt_starter/core/helpers/client_changes.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/idempotency_key.dart';
import 'package:orvynt_starter/features/catalog/data/models/product.dart';
import 'package:orvynt_starter/features/clients/data/repo/clients_repository.dart';
import 'package:orvynt_starter/features/delivery/ui/order_delivery_screen.dart';
import 'package:orvynt_starter/features/orders/data/repo/orders_repository.dart';
import 'package:orvynt_starter/features/payments/data/repo/payments_repository.dart';
import 'package:orvynt_starter/features/payments/ui/versement_screen.dart';
import 'package:orvynt_starter/features/sales/data/repo/sales_repository.dart';
import 'package:orvynt_starter/features/sales/logic/basket.dart';
import 'package:orvynt_starter/features/sales/logic/sale_basket_cubit.dart';
import 'package:orvynt_starter/features/sales/ui/sale_result_view.dart';
import 'package:orvynt_starter/features/sales/ui/sale_screen.dart';
import 'package:orvynt_starter/features/today/data/repo/today_repository.dart';
import 'package:orvynt_starter/features/truck/data/current_truck.dart';
import 'package:orvynt_starter/features/visits/data/visits_repository.dart';
import 'package:orvynt_starter/features/visits/logic/visit_form.dart';
import 'package:orvynt_starter/features/visits/ui/visit_sheet.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fake_geo.dart';
import '../../helpers/fixtures.dart';
import '../../helpers/pump_app.dart';
import '../delivery/delivery_test.dart' as delivery;
import '../payments/versement_test.dart' as versement;
import 'lost_answer_test.dart' show IdemServer;

const drop = FakeReply.error(SocketException('Connection reset by peer'));
const client = BasketClient(id: 'c1', code: 'CL-001', name: 'Chaabane');

late MovingGeo geo;
late FakeAdapter api;
late Map<String, IdemServer> servers;

FakeReply answer(RequestOptions o) {
  final saved = servers[o.path]?.handle(o);
  if (saved != null) return saved;
  switch (o.path) {
    case '/me/today':
      return const FakeReply(200, {
        'day': '2026-12-21',
        'weekday': 0,
        'routes': <Object>[],
        'stops': <Object>[],
        'planned': 0,
        'visited': 0,
        'vehicle': null,
      });
    case '/pricing/preview':
      return FakeReply(200, {
        'lines': [pricedLine(index: 0, qty: '1.000', lineHt: '40.00')],
        'totalHt': '40.00',
        'totalTva': '7.60',
        'totalTtc': '47.60',
      });
    case '/packaging-types':
      return const FakeReply(200, <Object>[]);
    case '/clients/c1/unpaid-documents':
      return const FakeReply(200, <Object>[]);
    case '/orders/o1':
      return FakeReply(200, delivery.deliveryOrderJson());
    case '/sales/sale-1':
      return FakeReply(200, saleResultJson()['sale']);
  }
  return const FakeReply(404, {'code': 'NOT_FOUND', 'message': ''});
}

/// Lets Dio (real async) answer, then draws the frames.
Future<void> settle(WidgetTester tester, [int rounds = 12]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 15)),
    );
    await tester.pump();
  }
  await tester.pumpAndSettle();
}

/// [screen] pushed over a home page, so Back has somewhere to go.
Widget opener(Widget screen) => Builder(
  builder: (context) => Scaffold(
    body: Center(
      child: TextButton(
        onPressed: () => Navigator.of(
          context,
        ).push(MaterialPageRoute<Object?>(builder: (_) => screen)),
        child: const Text('open'),
      ),
    ),
  ),
);

/// The phone's Back (button or gesture): the route is asked to pop.
Future<void> systemBack(WidgetTester tester) async {
  await tester.binding.handlePopRoute();
  await tester.pumpAndSettle();
}

List<SentRequest> posts(String path) =>
    api.sent.where((r) => r.path == path).toList();

void expectSameRequest(String path, int count) {
  final sent = posts(path);
  expect(sent, hasLength(count));
  for (final p in sent) {
    expect(
      p.headers[IdempotencyKey.header],
      sent.first.headers[IdempotencyKey.header],
    );
    expect(listEquals(p.bytes, sent.first.bytes), isTrue);
  }
}

void main() {
  setUp(() {
    geo = MovingGeo();
    servers = {
      '/sales/quick': IdemServer('/sales/quick', saleResultJson),
      '/payments': IdemServer('/payments', versement.paymentJson),
      '/orders/o1/deliver': IdemServer(
        '/orders/o1/deliver',
        () => delivery.deliverResultJson(),
      ),
      '/visits': IdemServer(
        '/visits',
        () => {'id': 'visit-1', 'outcome': 'NO_SALE', 'geoCheck': null},
      ),
    };
    api = FakeAdapter(answer);
    final http = ApiClient(
      dio: Dio(BaseOptions(baseUrl: 'http://api.test'))
        ..httpClientAdapter = api,
    );
    getIt
      ..registerSingleton<ApiClient>(http)
      ..registerSingleton<GeoService>(geo)
      ..registerSingleton<SalesRepository>(SalesRepository(http))
      ..registerSingleton<CurrentTruck>(CurrentTruck(TodayRepository(http)))
      ..registerSingleton<PaymentsRepository>(PaymentsRepository(http))
      ..registerSingleton<ClientsRepository>(ClientsRepository(http))
      ..registerSingleton<OrdersRepository>(OrdersRepository(http))
      ..registerSingleton<VisitsRepository>(VisitsRepository(http));
  });
  tearDown(() => getIt.reset());

  final product = Product.fromJson(productJson());

  Future<SaleBasketCubit> openSale(WidgetTester tester) async {
    await pumpScreen(
      tester,
      opener(const SaleScreen(client: client)),
      locale: 'fr',
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    final cubit = tester
        .element(
          find.byType(BasketLineTile).evaluate().isEmpty
              ? find.byType(ListView).first
              : find.byType(BasketLineTile).first,
        )
        .read<SaleBasketCubit>();
    cubit.add(product, product.unitById('u-pce')!, Decimal.one);
    await tester.runAsync(cubit.priceNow);
    await settle(tester);
    return cubit;
  }

  testWidgets('sale: lost answer, locked basket, one big retry, same body', (
    tester,
  ) async {
    servers['/sales/quick']!.lose.add(drop);
    final cubit = await openSale(tester);

    await tester.tap(find.text('Valider la vente'));
    await settle(tester);
    expect(find.text('Connexion coupée'), findsOneWidget);
    expect(
      find.textContaining('ne sera pas enregistrée deux fois'),
      findsOneWidget,
    );
    expect(find.text('Valider la vente'), findsNothing);
    expect(geo.reads, 1);

    // The basket does not move.
    final qty = cubit.state.lines.single.qty;
    await tester.tap(find.byTooltip('Plus').first, warnIfMissed: false);
    await tester.pump();
    expect(cubit.state.lines.single.qty, qty);

    await tester.tap(find.text('Réessayer'));
    await settle(tester);
    expect(find.byType(SaleResultView), findsOneWidget);
    expect(find.text('BL-2026-000130'), findsOneWidget);
    expect(geo.reads, 1, reason: 'no new position on the retry');
    expect(servers['/sales/quick']!.documents, 1);
    expectSameRequest('/sales/quick', 2);
    expectNoOverflow(tester);
  });

  testWidgets('sale: Back in doubt asks; staying retries', (tester) async {
    servers['/sales/quick']!.lose.add(drop);
    await openSale(tester);
    await tester.tap(find.text('Valider la vente'));
    await settle(tester);

    await systemBack(tester);
    await tester.pumpAndSettle();
    expect(find.text('Quitter maintenant ?'), findsOneWidget);
    expect(find.textContaining('Mes ventes'), findsOneWidget);
    await tester.tap(find.text('Rester et réessayer'));
    await settle(tester);
    expect(find.byType(SaleResultView), findsOneWidget);
    expectSameRequest('/sales/quick', 2);
  });

  testWidgets('sale: leaving in doubt is possible, and the client reloads', (
    tester,
  ) async {
    final changed = <String>[];
    final sub = ClientChanges.stream.listen(changed.add);
    servers['/sales/quick']!.lose.add(drop);
    await openSale(tester);
    await tester.tap(find.text('Valider la vente'));
    await settle(tester);
    expect(changed, ['c1']);

    await systemBack(tester);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Quitter quand même'));
    await tester.pumpAndSettle();
    expect(find.text('open'), findsOneWidget);
    expect(find.byType(SaleScreen), findsNothing);
    // Not awaited: under the test's fake clock the cancel never completes.
    unawaited(sub.cancel());
  });

  testWidgets('versement: lost answer, retry, same body', (tester) async {
    servers['/payments']!.lose.add(
      const FakeReply.fail(DioExceptionType.receiveTimeout),
    );
    await pumpScreen(
      tester,
      opener(
        VersementScreen(
          client: BasketClient(
            id: 'c1',
            code: 'CL-001',
            name: 'Chaabane',
            balance: Decimal.parse('47.60'),
          ),
        ),
      ),
      locale: 'fr',
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    await tester.enterText(find.byType(TextField).first, '10');
    await tester.tap(find.text('Enregistrer le versement'));
    await settle(tester);
    expect(find.text('Connexion coupée'), findsOneWidget);
    expect(
      find.textContaining('ne sera pas enregistré deux fois'),
      findsOneWidget,
    );

    // The amount is locked.
    await tester.enterText(find.byType(TextField).first, '99');
    await tester.pump();
    expect(find.text('99'), findsNothing);

    await tester.tap(find.text('Réessayer'));
    await settle(tester);
    expect(find.text('Connexion coupée'), findsNothing);
    expect(geo.reads, 1);
    expect(servers['/payments']!.documents, 1);
    expectSameRequest('/payments', 2);
  });

  testWidgets('delivery: lost answer, no second question, same body', (
    tester,
  ) async {
    servers['/orders/o1/deliver']!.lose.add(
      const FakeReply(502, '<html>Bad gateway</html>'),
    );
    await pumpScreen(
      tester,
      opener(const OrderDeliveryScreen(orderId: 'o1')),
      locale: 'fr',
      user: livreur(),
    );
    await tester.tap(find.text('open'));
    await settle(tester);
    await tester.tap(find.text('Valider la livraison'));
    await tester.pumpAndSettle();
    await tester.tap(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.text('Valider la livraison'),
      ),
    );
    await settle(tester);
    expect(find.text('Connexion coupée'), findsOneWidget);

    await tester.tap(find.text('Réessayer'));
    await settle(tester);
    expect(find.byType(AlertDialog), findsNothing);
    expect(find.text('BL-2026-000130'), findsOneWidget);
    expect(geo.reads, 1);
    expect(servers['/orders/o1/deliver']!.documents, 1);
    expectSameRequest('/orders/o1/deliver', 2);
  });

  testWidgets('visit: a sheet closed in doubt reopens on the same request', (
    tester,
  ) async {
    servers['/visits']!.lose.add(drop);
    final draft = VisitDraft();
    VisitSaved? saved;
    await pumpScreen(
      tester,
      Builder(
        builder: (context) => Scaffold(
          body: Center(
            child: TextButton(
              onPressed: () async {
                saved = await showVisitSheet(
                  context,
                  clientId: 'c1',
                  start: VisitStart(startedAt: DateTime.utc(2026, 12, 21, 21)),
                  docs: const VisitDocs(),
                  draft: draft,
                );
              },
              child: const Text('end'),
            ),
          ),
        ),
      ),
      locale: 'fr',
    );
    await tester.tap(find.text('end'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Fermé'));
    await tester.pumpAndSettle();
    final save = find.text('Enregistrer la visite');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await settle(tester);
    expect(find.text('Connexion coupée'), findsOneWidget);

    // Closed, then opened again: still the same visit.
    await systemBack(tester);
    await tester.pumpAndSettle();
    expect(find.text('Connexion coupée'), findsNothing);
    await tester.tap(find.text('end'));
    await tester.pumpAndSettle();
    expect(find.text('Connexion coupée'), findsOneWidget);
    final retry = find.text('Réessayer');
    await tester.ensureVisible(retry);
    await tester.tap(retry);
    await settle(tester);
    expect(saved?.id, 'visit-1');
    expect(geo.reads, 1);
    expect(servers['/visits']!.documents, 1);
    expectSameRequest('/visits', 2);
  });
}
