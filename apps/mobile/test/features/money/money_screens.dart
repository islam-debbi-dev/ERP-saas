/// The fake API and screens shared by the money widget tests.
library;

import 'dart:io';

import 'package:shared_preferences/shared_preferences.dart';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:orvynt_starter/core/di/dependency_injection.dart';
import 'package:orvynt_starter/core/geo/geo_service.dart';
import 'package:orvynt_starter/core/network/api_client.dart';
import 'package:orvynt_starter/core/network/idempotency_key.dart';
import 'package:orvynt_starter/features/clients/data/repo/clients_repository.dart';
import 'package:orvynt_starter/features/orders/data/repo/orders_repository.dart';
import 'package:orvynt_starter/features/payments/data/repo/payments_repository.dart';
import 'package:orvynt_starter/features/sales/data/repo/sales_repository.dart';
import 'package:orvynt_starter/features/sales/logic/basket.dart';
import 'package:orvynt_starter/features/today/data/repo/today_repository.dart';
import 'package:orvynt_starter/features/truck/data/current_truck.dart';
import 'package:orvynt_starter/features/visits/data/visits_repository.dart';

import '../../helpers/fake_adapter.dart';
import '../../helpers/fake_geo.dart';
import '../../helpers/fixtures.dart';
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

/// A fresh fake API (one [IdemServer] per money endpoint) for each test.
void setUpMoneyScreens() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    geo = MovingGeo();
    servers = {
      '/sales/quick': IdemServer('/sales/quick', saleResultJson),
      '/payments': IdemServer('/payments', versement.paymentJson),
      '/clients': IdemServer('/clients', clientJson),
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
}
